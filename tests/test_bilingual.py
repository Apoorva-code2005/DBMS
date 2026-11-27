"""Tests for English/Kannada bilingual support across generation, agent, cache, audit DB, and API."""

from __future__ import annotations

import json
import sqlite3

import numpy as np
from fastapi.testclient import TestClient

import rag.api as api
import rag.audit as audit
from rag.agent import LegalAgent
from rag.cache import SemanticCache
from rag.corrective import corrective_answer
from rag.generate import (
    REFUSAL,
    Answer,
    answer,
    answer_structured,
    contains_kannada,
    translate_answer_to_kannada,
    translate_query_to_english,
)
from rag.retrieve import Result


def _chunk(chunk_id: str, text: str) -> Result:
    return Result(
        rank=1,
        score=0.85,
        chunk_id=chunk_id,
        doc_id=chunk_id,
        text=text,
        metadata={"court": "Supreme Court", "title": "Test v. State", "cited_by": 10},
        score_type="cosine",
    )


class _DummyRetriever:
    def __init__(self, chunks: list[Result]) -> None:
        self.chunks = chunks
        self.seen_queries: list[str] = []
        self.payloads = [{"id": c.chunk_id} for c in chunks]

    def search(self, query: str, k: int = 6) -> list[Result]:
        self.seen_queries.append(query)
        return self.chunks[:k]


class _StubBilingualLLM:
    model = "stub-bilingual"

    def __init__(
        self,
        *,
        english_query: str = "What are the grounds for temporary injunction under Order 39 Rule 1 CPC?",
        english_answer: str = "Under Order 39 Rule 1 CPC, courts grant temporary injunctions to prevent irreparable injury [1].",
        kannada_answer: str = "Order 39 Rule 1 CPC ಅಡಿಯಲ್ಲಿ ನ್ಯಾಯಾಲಯಗಳು ತಾತ್ಕಾಲಿಕ ತಡೆಯಾಜ್ಞೆ ನೀಡುತ್ತವೆ [1].",
        structured_result: dict | None = None,
        chat_turns: list[dict] | None = None,
    ) -> None:
        self.english_query = english_query
        self.english_answer = english_answer
        self.kannada_answer = kannada_answer
        self.structured_result = structured_result or {
            "refused": False,
            "claims": [
                {
                    "text": "Order 39 Rule 1 CPC governs temporary injunctions.",
                    "source_ids": [1],
                }
            ],
        }
        self.chat_turns = chat_turns or []
        self.chat_calls = 0
        self.complete_calls: list[tuple[str, str]] = []

    def complete(self, system: str, user: str) -> str:
        self.complete_calls.append((system, user))
        if "from Kannada to clear" in system:
            return self.english_query
        if "from English into formal, clear Kannada" in system:
            return self.kannada_answer
        if "independent sub-questions" in system:
            return "temporary injunction Order 39 Rule 1 CPC"
        return self.english_answer

    def complete_structured(self, system: str, user: str, schema: dict) -> dict:
        return self.structured_result

    def chat(self, messages: list[dict], tools=None) -> dict:
        msg = self.chat_turns[self.chat_calls]
        self.chat_calls += 1
        return msg


def test_contains_kannada_detects_script():
    assert contains_kannada("ತಾತ್ಕಾಲಿಕ ತಡೆಯಾಜ್ಞೆ")
    assert contains_kannada("Section 302 IPC ಶಿಕ್ಷೆ ಏನು?")
    assert not contains_kannada("Section 302 IPC punishment")
    assert not contains_kannada("AIR 1973 SC 1461")


def test_translate_query_to_english_zero_overhead_for_english():
    class ExplodingLLM:
        def complete(self, system: str, user: str) -> str:
            raise AssertionError("should not call LLM for English query")

    q = "What was held in AIR 1973 SC 1461?"
    assert translate_query_to_english(q, ExplodingLLM()) == q


def test_translate_query_to_english_translates_kannada():
    llm = _StubBilingualLLM(english_query="What did AIR 1973 SC 1461 hold?")
    out = translate_query_to_english("AIR 1973 SC 1461 ತೀರ್ಪು ಏನು?", llm)
    assert out == "What did AIR 1973 SC 1461 hold?"
    assert len(llm.complete_calls) == 1


def test_translate_answer_to_kannada_preserves_refusal_sentinel():
    class ExplodingLLM:
        def complete(self, system: str, user: str) -> str:
            raise AssertionError("should not translate refusal sentinel")

    assert translate_answer_to_kannada(REFUSAL, ExplodingLLM()) == REFUSAL
    assert translate_answer_to_kannada(f"  {REFUSAL}\n", ExplodingLLM()) == REFUSAL


def test_translate_answer_to_kannada_normalizes_kannada_digits_inside_brackets():
    llm = _StubBilingualLLM(
        kannada_answer="Section 302 IPC ಅಡಿಯಲ್ಲಿ ಶಿಕ್ಷೆ [೧, ೩] ಮತ್ತು [೨]."
    )
    out = translate_answer_to_kannada("Punishment under Section 302 IPC [1, 3] and [2].", llm)
    assert "[1, 3]" in out
    assert "[2]" in out


def test_answer_bilingual_translates_query_and_preserves_citations():
    retriever = _DummyRetriever([_chunk("doc#1", "We hold that Order 39 Rule 1 CPC applies.")])
    llm = _StubBilingualLLM()
    res = answer(
        "Order 39 Rule 1 CPC ತಾತ್ಕಾಲಿಕ ತಡೆಯಾಜ್ಞೆ ನಿಯಮಗಳು ಏನು?",
        retriever,
        llm,
        effective_lang="kn",
    )
    assert retriever.seen_queries == [llm.english_query]
    assert not res.refused
    assert res.cited == [1]
    assert res.invalid_citations == []
    assert contains_kannada(res.text)
    assert "[1]" in res.text


def test_answer_structured_bilingual_translates_claims_before_appending_brackets():
    retriever = _DummyRetriever([_chunk("doc#1", "We hold that Order 39 Rule 1 CPC applies.")])
    llm = _StubBilingualLLM(
        kannada_answer="Order 39 Rule 1 CPC ತಾತ್ಕಾಲಿಕ ತಡೆಯಾಜ್ಞೆಗಳನ್ನು ನಿಯಂತ್ರಿಸುತ್ತದೆ."
    )
    res = answer_structured(
        "Order 39 Rule 1 CPC ತಾತ್ಕಾಲಿಕ ತಡೆಯಾಜ್ಞೆ?",
        retriever,
        llm,
        effective_lang="kn",
    )
    assert retriever.seen_queries == [llm.english_query]
    assert not res.refused
    assert res.cited == [1]
    assert res.text.endswith(" [1]")
    assert contains_kannada(res.text)


def test_corrective_answer_forwards_effective_lang():
    retriever = _DummyRetriever([_chunk("doc#1", "We hold temporary injunction prevents loss.")])
    llm = _StubBilingualLLM()
    first = Answer(
        text=REFUSAL,
        refused=True,
        sources=[],
        cited=[],
        invalid_citations=[],
        score_gap=0.0,
    )
    res = corrective_answer(
        "ತಾತ್ಕಾಲಿಕ ತಡೆಯಾಜ್ಞೆ?",
        retriever,
        llm,
        first,
        k=3,
        effective_lang="kn",
    )
    assert res is not None
    assert not res.refused
    assert contains_kannada(res.text)
    assert "[1]" in res.text


def test_agent_stream_normalizes_kannada_query_and_translates_final_answer():
    retriever = _DummyRetriever([_chunk("doc#1", "We hold temporary injunction prevents loss.")])
    llm = _StubBilingualLLM(
        chat_turns=[
            {
                "role": "assistant",
                "tool_calls": [
                    {
                        "id": "c1",
                        "function": {
                            "name": "search_index",
                            "arguments": json.dumps({
                                "scratchpad": "",
                                "query": "Order 39 Rule 1 CPC temporary injunction",
                            }),
                        },
                    }
                ],
            },
            {
                "role": "assistant",
                "tool_calls": [
                    {
                        "id": "c2",
                        "function": {
                            "name": "submit_final_answer",
                            "arguments": json.dumps({
                                "scratchpad": "found holding",
                                "final_answer": "Under Order 39 Rule 1 CPC, temporary injunctions prevent loss [1].",
                            }),
                        },
                    }
                ],
            },
        ]
    )
    agent = LegalAgent(llm, retriever, k=3, effective_lang="kn")
    events = list(agent.stream("Order 39 Rule 1 CPC ತಾತ್ಕಾಲಿಕ ತಡೆಯಾಜ್ಞೆ?", effective_lang="kn"))
    finals = [e["content"] for e in events if e["type"] == "final_answer"]
    assert len(finals) == 1
    assert contains_kannada(finals[0])
    assert "[1]" in finals[0]
    assert agent.messages[1]["content"] == llm.english_query


def test_semantic_cache_isolates_en_and_kn_namespaces():
    v = np.array([1.0, 0.0])

    class _FakeEmbedder:
        def embed_query(self, query: str) -> np.ndarray:
            return v

    cache = SemanticCache(_FakeEmbedder(), similarity_threshold=0.9)
    # Conceptual entries
    cache.put("grounds for injunction", "english answer", lang="en")
    cache.put("grounds for injunction", "kannada answer", lang="kn")
    assert cache.get("grounds for injunction", lang="en") == "english answer"
    assert cache.get("grounds for injunction", lang="kn") == "kannada answer"

    # Exact identifier entries
    cache.put("AIR 1974 Patna 164", "en air", lang="en")
    assert cache.get("AIR 1974 Patna 164", lang="kn") is None
    cache.put("AIR 1974 Patna 164", "kn air", lang="kn")
    assert cache.get("AIR 1974 Patna 164", lang="en") == "en air"
    assert cache.get("AIR 1974 Patna 164", lang="kn") == "kn air"


def test_audit_init_db_migrates_legacy_request_log_and_records_lang(tmp_path, monkeypatch):
    legacy_db = tmp_path / "audit.db"
    # Create an old-schema request_log table without the `lang` column.
    with sqlite3.connect(legacy_db) as conn:
        conn.execute("""
            CREATE TABLE request_log (
                id INTEGER PRIMARY KEY,
                ts TEXT NOT NULL,
                query TEXT NOT NULL,
                route TEXT,
                refused INTEGER,
                n_sources INTEGER,
                n_cited INTEGER,
                invalid_cites TEXT,
                score_gap REAL,
                truncated INTEGER,
                retriever_ms INTEGER,
                generation_ms INTEGER,
                llm_model TEXT
            )
        """)
    monkeypatch.setattr(audit, "DB_PATH", legacy_db)

    audit.init_db()
    audit.log_request(
        query="ತಾತ್ಕಾಲಿಕ ತಡೆಯಾಜ್ಞೆ",
        route="conceptual",
        refused=False,
        n_sources=1,
        n_cited=1,
        invalid_cites=[],
        score_gap=0.1,
        truncated=False,
        retriever_ms=10,
        generation_ms=20,
        llm_model="stub",
        lang="kn",
    )
    with sqlite3.connect(legacy_db) as conn:
        cols = [r[1] for r in conn.execute("PRAGMA table_info(request_log)").fetchall()]
        assert "lang" in cols
        row = conn.execute("SELECT query, lang FROM request_log").fetchone()
        assert row == ("ತಾತ್ಕಾಲಿಕ ತಡೆಯಾಜ್ಞೆ", "kn")


def test_api_auto_lang_detection_and_query_param(tmp_path, monkeypatch):
    monkeypatch.setattr(audit, "DB_PATH", tmp_path / "audit.db")
    api._query_rate_limiter._hits.clear()
    retriever = _DummyRetriever([_chunk("doc#1", "We hold temporary injunction prevents loss.")])
    llm = _StubBilingualLLM(
        chat_turns=[
            {
                "role": "assistant",
                "tool_calls": [
                    {
                        "id": "c1",
                        "function": {
                            "name": "search_index",
                            "arguments": json.dumps({"scratchpad": "", "query": "temporary injunction"}),
                        },
                    }
                ],
            },
            {
                "role": "assistant",
                "tool_calls": [
                    {
                        "id": "c2",
                        "function": {
                            "name": "submit_final_answer",
                            "arguments": json.dumps({
                                "scratchpad": "ok",
                                "final_answer": "Temporary injunctions prevent loss [1].",
                            }),
                        },
                    }
                ],
            },
        ]
    )
    api.state.retriever = retriever
    api.state.llm = llm
    vecs = {
        "ತಾತ್ಕಾಲಿಕ ತಡೆಯಾಜ್ಞೆ": np.array([1.0, 0.0]),
        "temporary injunction": np.array([0.0, 1.0]),
    }
    api.state.cache = SemanticCache(
        type("E", (), {"embed_query": lambda self, q: vecs.get(q, np.array([0.0, 1.0]))})()
    )

    client = TestClient(api.app, raise_server_exceptions=False)

    # POST /query with lang="auto" + Kannada script -> effective_lang="kn"
    r = client.post("/query", json={"query": "ತಾತ್ಕಾಲಿಕ ತಡೆಯಾಜ್ಞೆ", "lang": "auto"})
    assert r.status_code == 200
    body = r.json()
    assert contains_kannada(body["text"])
    assert body["cited_source_indices"] == [1]

    # GET /agent_stream with explicit lang="kn" on English query -> Kannada output
    r2 = client.get("/agent_stream", params={"query": "temporary injunction", "lang": "kn"})
    assert r2.status_code == 200
    assert "event: delta" in r2.text
    assert "event: sources" in r2.text
    # Check logged lang in audit DB
    with sqlite3.connect(tmp_path / "audit.db") as conn:
        langs = [row[0] for row in conn.execute("SELECT lang FROM request_log ORDER BY id").fetchall()]
        assert langs == ["kn", "kn"]
