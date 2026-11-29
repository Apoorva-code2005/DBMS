"""Multi-turn agentic reasoning for complex legal queries.

This script defines the LegalAgent which manages a conversation loop with an LLM, 
giving it access to a `search_index` tool to autonomously gather context before 
generating a final answer.
"""

from __future__ import annotations

import json
import logging
import re
import time
from typing import Any, Literal

import httpx

from rag.generate import (
    CITE_REMINDER,
    CONTEXT_BUDGET,
    LLM,
    REFUSAL,
    SYSTEM_PROMPT,
    normalize_citation_brackets,
    translate_answer_to_kannada,
    translate_query_to_english,
)
from rag.retrieve import Result
from rag.stance import classify as stance_of
from rag.graph import GraphDB
from rag.treatment import DISTINGUISHED, OVERRULED, find_citations
from rag.treatment_db import worst_treatment

log = logging.getLogger(__name__)

# Per-source character cap for agent tool results. ParentExpandingRetriever
# widens each ~450-token chunk with its neighbours (often 5,000+ chars), so
# k=6 unbounded results exceed Groq's 8,000 TPM limit and fail with HTTP 413
# Payload Too Large. Keeping a centered slice preserves the matched middle
# chunk while letting multiple sources fit inside CONTEXT_BUDGET.
MAX_AGENT_CHUNK_CHARS = 1500

# System prompt is identical to normal RAG, but with added instructions for tool use.
AGENT_SYSTEM_PROMPT = SYSTEM_PROMPT + """
You have access to tools to search the legal database and submit your final answer.
If the user's question is complex, you must use the `search_index` tool multiple times to gather all necessary context.
You also have the `explore_network` tool. Use it when you find a highly relevant case (using its chunk_id) and want to traverse the GraphRAG citation network to find related precedents, dissenting opinions, or connected rules.
Once you have enough context, or if you cannot find any more relevant cases after 3 searches, you MUST use the `submit_final_answer` tool.

A source's header may include a line starting "CAUTION:". That means a citation appearing in that source's text was found elsewhere in this corpus described as overruled or distinguished, checked automatically against every other document, not by reading this one passage. If your answer relies on a citation flagged that way, say so explicitly rather than presenting it as settled law, for example "X [3] held this, though a CAUTION note indicates it may have been overruled elsewhere". Do not repeat the CAUTION note if the source's own text was never actually used in your answer.

CRITICAL INSTRUCTION:
Every time you use a tool, you must write a `scratchpad`. This is your ONLY memory. The raw search results will be deleted to save space, so you MUST extract and write down any key quotes, citations, and rules you want to remember in your `scratchpad`.
"""

SEARCH_TOOL = {
    "type": "function",
    "function": {
        "name": "search_index",
        "description": "Searches the legal database. Use this to gather context.",
        "parameters": {
            "type": "object",
            "properties": {
                "scratchpad": {
                    "type": "string",
                    "description": "Your memory. Summarize what you learned from the PREVIOUS search, extracting quotes and citations you want to keep."
                },
                "query": {
                    "type": "string",
                    "description": "The legal query to search for."
                }
            },
            "required": ["scratchpad", "query"],
        },
    },
}

EXPLORE_TOOL = {
    "type": "function",
    "function": {
        "name": "explore_network",
        "description": "Traverses the legal GraphRAG network. Given a chunk_id from a previous search, finds the top 5 most highly connected cases (citations and semantic neighbors).",
        "parameters": {
            "type": "object",
            "properties": {
                "scratchpad": {
                    "type": "string",
                    "description": "Your memory. Extract key quotes and citations before querying."
                },
                "chunk_id": {
                    "type": "string",
                    "description": "The exact chunk_id (e.g. 'https://indiankanoon.org/doc/12345/#0') of the case you want to explore around."
                }
            },
            "required": ["scratchpad", "chunk_id"],
        },
    },
}

ANSWER_TOOL = {
    "type": "function",
    "function": {
        "name": "submit_final_answer",
        "description": "Submit your final answer to the user once you have enough context.",
        "parameters": {
            "type": "object",
            "properties": {
                "scratchpad": {
                    "type": "string",
                    "description": "Final synthesis of what you learned."
                },
                "final_answer": {
                    "type": "string",
                    "description": "Your comprehensive final answer, adhering to all citation rules."
                }
            },
            "required": ["scratchpad", "final_answer"],
        },
    },
}

class LegalAgent:
    def __init__(
        self,
        llm: LLM,
        retriever: Any,
        k: int = 6,
        budget: int = CONTEXT_BUDGET,
        effective_lang: Literal["en", "kn"] = "en",
    ):
        self.llm = llm
        self.retriever = retriever
        self.k = k
        self.budget = budget
        self.effective_lang: Literal["en", "kn"] = effective_lang
        self.last_english_answer: str = ""
        self.retrieval_ms: int = 0
        self.messages: list[dict] = [
            {"role": "system", "content": AGENT_SYSTEM_PROMPT + CITE_REMINDER}
        ]
        self.all_sources: dict[str, Any] = {}
        # data/ is entirely gitignored, so graph.db (built by
        # scripts/build_graph.py, never committed) exists only on whatever
        # machine happened to run that script. Without this guard, cloning
        # this repo and constructing a LegalAgent raised FileNotFoundError
        # before a single query could run, on every machine except the one
        # that built it. explore_network degrades to "not available" at
        # call time instead of taking down the whole agent at construction.
        try:
            self.graph: GraphDB | None = GraphDB()
        except FileNotFoundError as exc:
            log.warning("GraphRAG unavailable, explore_network will report "
                        "no results: %s", exc)
            self.graph = None

    def _treatment_warning(self, text: str) -> str:
        """Cross-checks citations mentioned in this chunk against the
        corpus-wide citation-treatment graph (scripts/build_treatment_graph.py).

        This is deliberately not about how *this* chunk treats a citation,
        stance_of already covers the local voice. It is about whether that
        same citation was called into question *somewhere else* in the
        corpus, which nothing about reading this one passage in isolation
        could ever reveal. Degrades to no warnings, not an error, when
        data/treatment.db has not been built (see graph.db's identical
        situation above): a missing warning is a smaller failure than a
        crash on every query on a machine that never ran the builder.
        """
        seen: set[str] = set()
        flags = []
        for citation in find_citations(text):
            if citation.key in seen:
                continue
            seen.add(citation.key)
            treatment = worst_treatment(citation.key)
            if treatment in (OVERRULED, DISTINGUISHED):
                flags.append(f"{citation.raw} ({treatment} elsewhere in this corpus)")
        return "; ".join(flags)

    def format_search_results(
        self,
        results: list[Result],
        budget: int | None = None,
    ) -> str:
        """Format retrieved chunks within a character budget, preserving global indices.

        Numbers every source by its position in self.all_sources, not by
        position within this one call's result list. Multiple search_index
        calls each used to restart numbering at [1], so a citation the model
        wrote in its final answer could not be mapped back to a real source
        once more than one search had happened, since [1] meant a different
        chunk depending on which call it came from. self.all_sources
        preserves insertion order, so the index assigned here is the same
        one the citation parser and the API's sources event use later.

        Also enforces `budget` (defaulting to CONTEXT_BUDGET) and trims
        oversized parent-expanded chunks around their matched center so a
        single tool response cannot blow past provider TPM limits (e.g.
        Groq's 8,000 TPM cap returning 413 Payload Too Large).
        """
        if not results:
            return "No results found."

        limit = self.budget if budget is None else budget
        context_parts: list[str] = []
        spent = 0
        for r in results:
            index = list(self.all_sources.keys()).index(r.chunk_id) + 1
            stance = stance_of(r.text)
            meta = r.metadata
            court = meta.get("court", "Unknown Court")
            title = meta.get("title", "Unknown Title")
            warning = self._treatment_warning(r.text)
            warning_line = f"\nCAUTION: {warning}" if warning else ""
            text = r.text
            if len(text) > MAX_AGENT_CHUNK_CHARS:
                start = (len(text) - MAX_AGENT_CHUNK_CHARS) // 2
                text = "..." + text[start:start + MAX_AGENT_CHUNK_CHARS] + "..."
            entry = (
                f"--- Source [{index}] ({stance}) ---\n"
                f"Court: {court} | Title: {title} | Cited by: {meta.get('cited_by', 0)}"
                f"{warning_line}\n"
                f"{text}\n"
            )
            if context_parts and spent + len(entry) > limit:
                break
            context_parts.append(entry)
            spent += len(entry)
        return "\n".join(context_parts)

    def _synthesize_plain_answer(self, user_query: str) -> str:
        """Synthesize a cited answer directly without tool calling.

        Used on the final turn or if the provider rejects a tool call with
        HTTP 400 (e.g. Groq's intermittent `tool_use_failed` on long JSON
        arguments). Uses a clean system/user prompt with no `role: tool`
        messages so `tools=None` is always valid, and formats `self.all_sources`
        with their stable 1-based global indices.
        """
        if not self.all_sources:
            t_r = time.time()
            results = self.retriever.search(user_query, k=self.k)
            self.retrieval_ms += int((time.time() - t_r) * 1000)
            for r in results:
                if r.chunk_id not in self.all_sources:
                    self.all_sources[r.chunk_id] = r
        query_terms = {
            tok for tok in re.findall(r"[a-z0-9]{2,}", user_query.lower())
            if tok not in {"the", "of", "in", "to", "for", "and", "or", "is", "are", "how", "can", "what", "when", "under", "an", "by"}
        }
        ordered_sources = list(self.all_sources.values())
        if query_terms and len(ordered_sources) > 1:
            # Prefer chunks with highest query-term overlap (tie-breaking toward
            # later, more refined search turns) so relevant Turn 2/3 hits aren't
            # cut off by CONTEXT_BUDGET behind noisy Turn 1 results.
            indexed = list(enumerate(ordered_sources))
            indexed.sort(
                key=lambda pair: (
                    len(query_terms & set(re.findall(r"[a-z0-9]{2,}", pair[1].text.lower()))),
                    pair[0],
                ),
                reverse=True,
            )
            ordered_sources = [r for _, r in indexed]
        sources_text = self.format_search_results(ordered_sources)
        synth_messages = [
            {"role": "system", "content": SYSTEM_PROMPT + CITE_REMINDER},
            {
                "role": "user",
                "content": (
                    f"Sources:\n\n{sources_text}\n\n"
                    f"Question: {user_query}\n\n"
                    "Answer strictly using the numbered sources above, citing "
                    "every factual claim with its source number in square "
                    "brackets, e.g. [1]."
                ),
            },
        ]
        msg = self.llm.chat(synth_messages, tools=None)
        return (msg.get("content") or "").strip()

    def _finalize_answer(
        self,
        text: str,
        target_lang: Literal["en", "kn"],
    ) -> str:
        """Normalize citation brackets to ASCII `[n]` and translate to Kannada when requested."""
        text = normalize_citation_brackets(text)
        self.last_english_answer = text
        stripped = text.strip()
        if target_lang == "kn" and stripped and not stripped.startswith(REFUSAL):
            return translate_answer_to_kannada(text, self.llm)
        return text

    def stream(
        self,
        user_query: str,
        effective_lang: Literal["en", "kn"] | None = None,
    ):
        """Executes the autonomous reasoning loop and yields events."""
        target_lang: Literal["en", "kn"] = (
            self.effective_lang if effective_lang is None else effective_lang
        )
        english_query = translate_query_to_english(user_query, self.llm)
        self.messages.append({"role": "user", "content": english_query})
        
        # Guard against infinite loops
        max_turns = 5
        turn = 0
        
        while turn < max_turns:
            turn += 1
            log.info(f"Agent turn {turn}...")
            
            # On the final turn, synthesize directly without tool calling so
            # the model cannot keep searching or fail JSON tool serialization.
            if turn == max_turns - 1:
                final_answer = self._finalize_answer(
                    self._synthesize_plain_answer(english_query), target_lang
                )
                yield {"type": "final_answer", "content": final_answer}
                return

            # Send current memory to LLM
            try:
                response_msg = self.llm.chat(
                    self.messages,
                    tools=[SEARCH_TOOL, EXPLORE_TOOL, ANSWER_TOOL],
                )
            except httpx.HTTPStatusError as exc:
                if exc.response.status_code == 400:
                    log.warning(
                        "Tool-calling request returned 400 (%s); falling back "
                        "to direct synthesis.",
                        exc.response.text[:200],
                    )
                    final_answer = self._finalize_answer(
                        self._synthesize_plain_answer(english_query), target_lang
                    )
                    yield {"type": "final_answer", "content": final_answer}
                    return
                raise
            
            # Append LLM's response to memory (required for function calling),
            # dropping provider-specific reasoning traces that bloat later turns.
            stored_msg = {k: v for k, v in response_msg.items() if k != "reasoning"}
            self.messages.append(stored_msg)

            if "tool_calls" in response_msg and response_msg["tool_calls"]:
                # Memory Pruning: Once the LLM has consumed prior tool output
                # and recorded notes in its scratchpad, excise verbose results
                # so subsequent turns don't resend multiple full searches.
                for msg in self.messages[:-1]:
                    if msg.get("role") == "tool" and len(msg.get("content", "")) > 500:
                        msg["content"] = "[Raw search results excised for memory pruning. Key information was preserved by the agent in its scratchpad argument.]"

                for tool_call in response_msg["tool_calls"]:
                    try:
                        args = json.loads(tool_call["function"]["arguments"])
                        scratchpad = args.get("scratchpad", "")
                        if scratchpad:
                            yield {"type": "scratchpad", "content": scratchpad}
                    except json.JSONDecodeError:
                        args = {}

                    if tool_call["function"]["name"] == "search_index":
                        search_query = args.get("query", "")
                        yield {"type": "search", "content": search_query}
                        
                        if search_query:
                            t_r = time.time()
                            results = self.retriever.search(search_query, k=self.k)
                            self.retrieval_ms += int((time.time() - t_r) * 1000)
                            for r in results:
                                if r.chunk_id not in self.all_sources:
                                    self.all_sources[r.chunk_id] = r
                            formatted_context = self.format_search_results(results)
                        else:
                            formatted_context = "Error: Invalid query provided."
                            
                        self.messages.append({
                            "role": "tool",
                            "tool_call_id": tool_call["id"],
                            "content": formatted_context,
                        })
                        
                    elif tool_call["function"]["name"] == "explore_network":
                        chunk_id = args.get("chunk_id", "")
                        yield {"type": "search", "content": f"[GraphRAG] Traversing network for {chunk_id}"}
                        
                        if chunk_id and self.graph is None:
                            formatted_context = (
                                "GraphRAG network unavailable on this "
                                "deployment (graph.db not built).")
                        elif chunk_id:
                            neighbors = self.graph.get_neighbors(chunk_id)
                            if not neighbors:
                                formatted_context = f"No connected cases found in the GraphRAG network for {chunk_id}."
                            else:
                                context_parts = [f"GraphRAG Network Results for {chunk_id}:"]
                                for n in neighbors:
                                    context_parts.append(f"- Related Case [{n.chunk_id}]: {n.court} | {n.title} (Relevance Score: {n.score:.2f})")
                                formatted_context = "\n".join(context_parts)
                        else:
                            formatted_context = "Error: Invalid chunk_id provided."
                            
                        self.messages.append({
                            "role": "tool",
                            "tool_call_id": tool_call["id"],
                            "content": formatted_context,
                        })
                        
                    elif tool_call["function"]["name"] == "submit_final_answer":
                        final_answer = self._finalize_answer(
                            args.get("final_answer", ""), target_lang
                        )
                        self.messages.append({
                            "role": "tool",
                            "tool_call_id": tool_call["id"],
                            "content": "Final answer submitted successfully.",
                        })
                        yield {"type": "final_answer", "content": final_answer}
                        return
                        
                # Loop continues so LLM can read the tool result and act again
                continue

            # If the model already answered in plain text after gathering
            # sources, accept it instead of wasting extra turns retrying.
            plain_content = (response_msg.get("content") or "").strip()
            if plain_content and self.all_sources:
                yield {
                    "type": "final_answer",
                    "content": self._finalize_answer(plain_content, target_lang),
                }
                return

            # If no sources have been gathered yet, nudge it to search first.
            log.warning("Agent failed to use a tool before searching. Forcing retry.")
            self.messages.append({
                "role": "user",
                "content": "Please use the `search_index` tool first to retrieve relevant court judgments before answering."
            })
        yield {"type": "error", "content": "Agent stopped: Reached maximum turn limit without returning an answer."}

    def run(self, user_query: str) -> str:
        """Synchronous wrapper for stream() for CLI usage."""
        for event in self.stream(user_query):
            if event["type"] == "scratchpad":
                print(f"\n[Agent Scratchpad]: {event['content']}")
            elif event["type"] == "search":
                print(f"[Turn] Agent searching index for: {event['content']!r}")
            elif event["type"] == "final_answer":
                return event["content"]
            elif event["type"] == "error":
                return event["content"]
        return "Unknown error"
