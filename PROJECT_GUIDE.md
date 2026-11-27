# Multilingual Legal Judgment Analysis & Precedent Recommender — Project Guide & Operations Manual

**Multilingual Legal Judgment Analysis & Precedent Recommender** is a from-scratch Retrieval-Augmented Generation (RAG) and precedent recommendation engine for Indian court judgments sourced from the [OpenNyAI InJudgements dataset](https://huggingface.co/datasets/opennyaiorg/InJudgements_dataset) (Supreme Court of India, High Courts, and tribunals), built around isolating binding judicial holdings (*ratio decidendi*) from *obiter* and counsel's submissions.

It supports **full English & Kannada bilingual research** (`auto`, `en`, and `kn` modes) over an English 4-layer retrieval pipeline, enforces stance labeling and strict citation rules, exposes both an autonomous multi-turn agent SSE endpoint and a synchronous Corrective-RAG (CRAG) endpoint, and logs request telemetry and human-in-the-loop (DPO) feedback to SQLite (`./data/audit.db`).

---

## 1. System Overview & Architecture Diagram

### End-to-End Request Pipeline

```text
+------------------------------------------------------------------------------+
|  FRONTEND: Next.js 16 Workspace  (frontend/src/app/research/page.tsx)        |
|  - Query input + 3-way Language Toggle:  [ Auto | English | ಕನ್ನಡ ]          |
|  - Fast client-side guardrail (pure math queries -> instant simulated reply) |
|  - fetch() SSE stream -> GET /agent_stream?query=<q>&k=6&lang=<auto|en|kn>   |
|  - Live UI panels:                                                           |
|      * AgentTerminal  (status / search / scratchpad thoughts)                |
|      * AnswerCanvas   (renders [n] & [1, 3] CitationBadge hover tooltips,    |
|                        Kannada refusal banner when effectiveLang === "kn",   |
|                        and HITL edit -> POST /submit_correction)             |
|      * EvidencePanel  (English case titles, court, cited_by, stance, cited)  |
+--------------------------------------+---------------------------------------+
                                       | HTTP / SSE (CORS-enabled)
                                       v
+------------------------------------------------------------------------------+
|  BACKEND API: FastAPI  (src/rag/api.py)                                      |
|  - RateLimiter (src/rag/ratelimit.py): 20 req / 5 min shared across          |
|    /query, /stream, and /agent_stream                                        |
|  - Auto Language Resolution (contains_kannada() -> [\u0C80-\u0CFF]):         |
|      effective_lang = "kn" if (lang=="kn" or (lang=="auto" and Kannada))     |
|                       else "en"                                              |
|  - SemanticCache (src/rag/cache.py) — namespaced by effective_lang (en | kn) |
|      * identifier queries -> exact normalised string match                   |
|      * conceptual queries -> bge-small cosine >= 0.97 (FIFO, max 200)        |
+------------------+----------------------------------------+------------------+
                   |                                        |
                   | GET /agent_stream (Web UI)             | POST /query (Sync)
                   v                                        v
+-------------------------------------+   +------------------------------------+
| LegalAgent (src/rag/agent.py)       |   | Single-Pass + CRAG                 |
| 1. translate_query_to_english()     |   | 1. translate_query_to_english()  |
|    (no-op for English queries)      |   | 2. generate.answer()               |
| 2. Multi-turn tool loop (max 5):    |   |    (or answer_structured() with    |
|    - search_index                   |   |     GROUNDED_ANSWER_SCHEMA)        |
|    - explore_network (GraphDB)      |   | 3. If refused (INSUFFICIENT_CONTEXT|
|    - submit_final_answer            |   |    ): corrective_answer() splits   |
|    * CONTEXT_BUDGET (6000 chars) +  |   |    into 2-3 sub-questions,         |
|      1500-char centered chunk trim  |   |    retrieves, deduplicates &       |
|    * reasoning stripping & tool     |   |    regenerates                     |
|      memory pruning                 |   +-----------------+------------------+
|    * plain-text synthesis fallback  |                     |
|      on final turn or HTTP 400      |                     |
+------------------+------------------+                     |
                   |                                        |
                   +-------------------+--------------------+
                                       | Every search() call enters the
                                       | 4-layer composed retriever chain:
                                       v
+------------------------------------------------------------------------------+
|  4-LAYER COMPOSED ENGLISH RETRIEVER CHAIN  (wired in src/rag/api.py lifespan)|
|                                                                              |
|  Layer 4: ParentExpandingRetriever (src/rag/expand.py, window=1)             |
|           Widens each winning ~450-token chunk with doc_id#(i-1) & (i+1)     |
|             ^                                                                |
|  Layer 3: RoutedRetriever (src/rag/route.py)                                 |
|           - ExactIndex: regex lookup for AIR / No. X of YYYY / Section / Date|
|             (set intersection across identifiers -> score=1.0, type="exact") |
|           - Semantic backfill (if exact hits < k): multiplies semantic score |
|             by authority_boost(court_weight + cited_by log boost)            |
|             ^                                                                |
|  Layer 2: RerankedRetriever (src/rag/rerank.py, RERANK_DEPTH=50)             |
|           Cross-encoder BAAI/bge-reranker-base (max_length=512) scores       |
|           [query, passage] jointly to catch negation & polarity              |
|             ^                                                                |
|  Layer 1: HybridRetriever (src/rag/hybrid.py)                                |
|           Reciprocal Rank Fusion (RRF, k=60) over depth=50 candidates from:  |
|             ├─ Dense Retriever (src/rag/retrieve.py): BAAI/bge-small-en-v1.5 |
|             │   (384-d L2-normalized shards vectors-*.npy, dot product)      |
|             └─ BM25Index (src/rag/keyword.py): K1=1.5, B=0.75, case-sensitive|
|                 legal reporter tokens (AIR, SCC, CrLJ...) + array.array      |
+--------------------------------------+---------------------------------------+
                                       | Retrieved & stance-tagged sources
                                       v
+------------------------------------------------------------------------------+
|  POST-GROUNDING GENERATION & BILINGUAL TRANSLATION  (src/rag/generate.py)    |
|  - Stance tagging (src/rag/stance.py): holding / argument / both / neither   |
|  - Treatment check (src/rag/treatment_db.py): CAUTION for overruled/disting. |
|  - If effective_lang == "kn" and NOT refused:                                |
|      translate_answer_to_kannada() -> formal Kannada while preserving:       |
|        * exact ASCII [1], [2], [1, 3] markers (normalizes any ೦-೯ digits)    |
|        * English case names, statutory sections, and AIR/SCC citations       |
|  - parse_answer() validates [n] citations and refusal sentinel               |
+--------------------------------------+---------------------------------------+
                                       |
                                       v
+------------------------------------------------------------------------------+
|  PERSISTENCE & TELEMETRY: SQLite  (./data/audit.db via src/rag/audit.py)     |
|  - request_log    (query, route, refused, n_sources, n_cited, latencies,     |
|                    llm_model, lang)                                          |
|  - agent_sessions (saved multi-turn agent transcripts)                       |
|  - dpo_feedback   (human-corrected answers from POST /submit_correction)     |
+------------------------------------------------------------------------------+
```

### Repository Map

| Path | Role |
|---|---|
| `pyproject.toml`, `uv.lock` | Python 3.12+ project config and locked dependencies (`uv`) |
| `.env.example`, `.env` | LLM provider keys (`GROQ_API_KEY`, etc.) and API/index settings |
| `Dockerfile` | Production backend container image (port `7860` / `$PORT`) |
| `src/rag/api.py` | FastAPI server (`/health`, `/cache_stats`, `/query`, `/stream`, `/agent_stream`, `/submit_correction`) |
| `src/rag/agent.py` | `LegalAgent` multi-turn tool-calling orchestrator with budgeting, pruning & Kannada output |
| `src/rag/route.py` | `ExactIndex`, `classify()`, `RoutedRetriever`, and `authority_boost()` |
| `src/rag/retrieve.py` | Dense bi-encoder retrieval (`BAAI/bge-small-en-v1.5`) |
| `src/rag/keyword.py` | Case-sensitive legal `BM25Index` with `array.array` postings |
| `src/rag/hybrid.py` | Reciprocal Rank Fusion (`reciprocal_rank_fusion`, `HybridRetriever`) |
| `src/rag/rerank.py` | `CrossEncoderReranker` (`BAAI/bge-reranker-base`) and `RerankedRetriever` |
| `src/rag/expand.py` | `ParentExpandingRetriever` (`window=1` small-to-big context widening) |
| `src/rag/stance.py` | Holding vs. party-submission regex classifier (`classify`, `describe`) |
| `src/rag/generate.py` | Prompt assembly, LLM providers, `GROUNDED_ANSWER_SCHEMA`, `parse_answer`, and bilingual helpers |
| `src/rag/corrective.py` | Corrective RAG (`decompose_query`, `corrective_answer`) |
| `src/rag/cache.py` | Routing- and language-aware `SemanticCache` |
| `src/rag/audit.py` | SQLite schema migration and logging (`./data/audit.db`) |
| `src/rag/treatment.py`, `src/rag/treatment_db.py` | Corpus-wide overruled/distinguished citation checks (`data/treatment.db`) |
| `src/rag/graph.py` | Optional K-NN GraphRAG neighbor reader (`graph.db`) |
| `frontend/src/app/research/page.tsx` | Interactive bilingual research workspace UI |
| `frontend/src/components/AnswerCanvas.tsx` | Answer renderer, `[n]` hover `CitationBadge`, Kannada refusal notice, HITL DPO editor |
| `frontend/src/components/EvidencePanel.tsx` | Source cards showing court, title, `cited_by`, stance, and cited indicator |
| `scripts/` | Index building (`build_index.py`), CLI (`ask.py`), evaluation (`evaluate.py`), HF upload |
| `tests/` | Unit & API tests (236 fast tests + 3 `@pytest.mark.model` tests) |
| `retrieval_notes.md` | Full empirical evaluation log and negative results |

---

## 2. How Each Core Component Works

### 2.1 Bilingual Input/Output Pipeline (`en` / `kn` / `auto`)

Because all 10,588 Indian judgments in the corpus are in English and the embeddings (`BAAI/bge-small-en-v1.5`) and cross-encoder (`BAAI/bge-reranker-base`) are English models, Multilingual Legal Judgment Analysis & Precedent Recommender performs **translate-retrieve-ground-translate** without modifying any retrieval weights or index files:

1. **Script Detection & Language Resolution (`src/rag/generate.py`, `src/rag/api.py`):**
   - `contains_kannada(text)` checks regex `[\u0C80-\u0CFF]` (the Unicode Kannada block).
   - Both `POST /query` (`QueryRequest.lang`) and `GET /agent_stream` (`lang` query param) accept `"auto" | "en" | "kn"` (default `"auto"`).
   - `effective_lang` resolves to `"kn"` when `lang == "kn"` or when `lang == "auto"` and `contains_kannada(query)` is `True`; otherwise `"en"`.
2. **Query Normalization (`translate_query_to_english`):**
   - If `contains_kannada(query)` is `False`, the function returns `query` immediately with **zero extra LLM calls**.
   - If Kannada script is present, the LLM translates the query into clear legal English while preserving English case names, statutory sections (`Section 302 IPC`, `Order 39 Rule 1 CPC`), dates, and law report citations (`AIR 1973 SC 1461`) verbatim before handing it to the retriever or agent loop.
3. **English Retrieval & Grounded Synthesis:**
   - All 4 retriever layers, stance labeling, `GROUNDED_ANSWER_SCHEMA`, and multi-turn `LegalAgent` tool calls operate in English over the English index.
   - `SemanticCache` (`src/rag/cache.py`) namespaces every `CacheEntry` by `lang` (`"en"` vs `"kn"`) for both exact-match identifier entries and `bge-small` conceptual entries, so English and Kannada responses never collide.
4. **Citation-Safe Post-Grounding Translation (`translate_answer_to_kannada`):**
   - If the English answer is the refusal sentinel `INSUFFICIENT_CONTEXT`, it is returned unchanged so downstream refusal detection (`parse_answer()`) still triggers reliably.
   - Otherwise, the grounded English answer is translated into formal, clear Kannada with strict instructions to:
     1. Preserve every `[1]`, `[2]`, `[1, 3]` citation marker in exact ASCII digits and square brackets (a defensive regex pass `_normalize_bracket_digits()` also converts any accidental Kannada numerals `೦-೯` inside `[...]` back to ASCII `0-9`).
     2. Keep English case names, statutory identifiers, and law report citations in English script alongside the Kannada explanation.
   - In `answer_structured()`, each `claim.text` is translated to Kannada **before** appending `" [1, 2]"` source IDs so citation brackets remain structurally intact.
5. **Frontend Bilingual UX (`frontend/src/app/research/page.tsx`, `AnswerCanvas.tsx`, `EvidencePanel.tsx`):**
   - A 3-way accessible segmented toggle (`Auto | English | ಕನ್ನಡ`) appears next to both the landing and workspace search bars and appends `&lang=${lang}` to `/agent_stream`.
   - `AnswerCanvas` continues parsing ASCII `[n]` and grouped `[1, 3]` markers into interactive `CitationBadge` hover tooltips, while `EvidencePanel` displays the original English case titles, court names, `cited_by` counts, and stance labels.
   - When `refused` is `true` and the effective output language is Kannada (`lang === "kn"` or `lang === "auto"` with Kannada in `submittedQuery`), `AnswerCanvas` renders the Kannada refusal notice:
     > `ಲಭ್ಯವಿರುವ ತೀರ್ಪುಗಳಲ್ಲಿ ಈ ಪ್ರಶ್ನೆಗೆ ಸಾಕಷ್ಟು ಮಾಹಿತಿ ಕಂಡುಬಂದಿಲ್ಲ.`

---

### 2.2 Exact-Match Routing vs. Semantic Retrieval

Legal text is unusually dense with exact identifiers (~1 per 570 characters in this corpus). Dense embeddings collapse different citations (`AIR 1974` vs `AIR 1006`) onto nearly identical vectors, while bag-of-words BM25 discards token adjacency (`air` + `1006` separately match tens of thousands of chunks). Multilingual Legal Judgment Analysis & Precedent Recommender solves this with a 4-layer composed retriever stack:

1. **Exact-Match Routing (`src/rag/route.py`):**
   - `PATTERNS` detects four identifier classes:
     - `citation`: `\bAIR \d{4}\b`
     - `case_number`: `\bNo\.\s?\d+ of \d{4}\b`
     - `section`: `\bSection \d+[A-Z]?\b`
     - `date`: `\b\d{2}[./-]\d{2}[./-]\d{4}\b`
   - `ExactIndex` builds compact `array('i')` postings lists at index load time. `lookup(query)` computes the **set intersection** across all identifiers in the query so multi-reference queries only return chunks containing every requested reference.
   - `RoutedRetriever.search(query, k)` places exact hits first (`score=1.0`, `score_type="exact"`). If fewer than `k` exact hits match, it backfills remaining slots from the semantic pipeline (passing `depth=candidate_n` explicitly so the inner pool is not silently truncated) and deduplicates by `chunk_id`.
2. **Dense Retrieval (`src/rag/retrieve.py`):**
   - Uses `BAAI/bge-small-en-v1.5` (384 dimensions, 512-token context, L2-normalised at write time into sharded `vectors-*.npy` files).
   - Prepends BGE's asymmetric query instruction (`"Represent this sentence for searching relevant passages: "`), computes cosine similarity via a single matrix multiply (`vectors @ query_vec`), and selects top-`k` in $O(N)$ using `np.argpartition`.
3. **Case-Sensitive BM25 (`src/rag/keyword.py`):**
   - Standard BM25 (`K1 = 1.5`, `B = 0.75`, `+0.5` IDF smoothing) backed by parallel `array('i')` (chunk indices) and `array('H')` (uint16 frequencies) to keep memory footprint low at scale.
   - `tokenize()` emits both **case-preserved legal identifiers** (`AIR`, `SCC`, `SCR`, `WLR`, `ALR`, `ILR`, `CrLJ`, `SCALE`, `SCW`, `MLJ`, and `No. X of YYYY` with `_`) and **lowercase alphanumeric tokens** (`[a-z0-9]+`), preventing `AIR` (the reporter) from collapsing into `"air"`.
4. **Hybrid RRF Fusion (`src/rag/hybrid.py`):**
   - `HybridRetriever` pulls `depth` candidates (default `CANDIDATE_DEPTH = 20`, overridden to `50` by `RerankedRetriever`) from dense and BM25, then merges rankings via Reciprocal Rank Fusion ($\sum w_i / (60 + \text{rank}_i)$) without mixing incomparable score scales.
5. **Cross-Encoder Reranking (`src/rag/rerank.py`):**
   - `RerankedRetriever` requests `candidate_n = max(50, k)` (`RERANK_DEPTH = 50`) with explicit `depth=candidate_n` from `HybridRetriever` and scores `[query, passage]` pairs jointly through `BAAI/bge-reranker-base` (`max_length = 512`, `batch_size = 16`). Joint cross-attention catches negation and polarity (e.g., `"cannot be established"`) that bi-encoders structurally miss.
6. **Authority Weighting (`src/rag/route.py`):**
   - `RoutedRetriever` multiplies each semantic candidate's score by `authority_boost(result) = base + cite_boost`:
     - `COURT_WEIGHT`: `supreme_court = 1.00`, `high_court_db = 0.85`, `high_court_sb = 0.75`, `tribunal = 0.60` (default `0.70`).
     - `cite_boost = min(log1p(cited_by) / log1p(1000), 0.3)` using Indian Kanoon's precomputed in-degree.
7. **Parent-Child Expansion (`src/rag/expand.py`):**
   - `ParentExpandingRetriever(..., window=1)` wraps `RoutedRetriever` as the outermost layer so retrieval and reranking operate on precise ~450-token chunks, while each winning chunk is widened with its immediate `index - 1` and `index + 1` siblings from the same judgment before reaching generation.

---

### 2.3 Hallucination, Stance & Citation Guardrails

1. **Holding vs. Submission Stance Labeling (`src/rag/stance.py`):**
   - Indian judgments quote losing counsel's submissions alongside the court's actual holding. `stance.classify(text)` uses reporting-verb regexes (`_ARGUMENT` and `_HOLDING`, including `"it was held"`) to tag every chunk as `holding`, `argument`, `both`, or `neither`.
   - `build_prompt()` injects plain-English stance descriptions (`stance.describe(text)`) into each source header (counted within `CONTEXT_BUDGET = 6000` chars), and `SYSTEM_PROMPT` instructs the model never to state a party's submission as settled law.
   - In `LegalAgent`, `format_search_results()` additionally cross-checks cited authorities against `data/treatment.db` (`worst_treatment()`) and adds a `CAUTION:` header if a cited case was overruled or distinguished elsewhere in the corpus.
2. **Refusal Sentinel & Citation Validation (`src/rag/generate.py`):**
   - Because raw cosine similarity cannot separate nonsense from off-topic queries (documented in `retrieval_notes.md`), refusal is delegated to an exact sentinel (`REFUSAL = "INSUFFICIENT_CONTEXT"`).
   - `parse_answer()` detects `REFUSAL` and extracts `[1]`, `[1, 3]`, `[1][2]` citations while capping bracketed numbers at 1–3 digits so law report years like `[1998] 2 SCC 341` are never misread as invalid source IDs.
3. **Strict JSON Citation Schema (`GROUNDED_ANSWER_SCHEMA` in `src/rag/generate.py`):**
   - `answer_structured()` constrains compatible LLMs (e.g., Mercury 2) to emit `{refused: boolean, claims: [{text: string, source_ids: int[] (minItems: 1)}]}` with `strict: True`, making uncited claims structurally impossible (0% uncited on the 15-query benchmark). It reconstructs `"claim [1, 2]"` text for downstream compatibility and collapses `refused=False` + `claims=[]` into `refused=True`.
4. **Corrective RAG Decomposition (`src/rag/corrective.py`):**
   - On `POST /query` (and `scripts/ask.py`), if the first pass returns `refused=True`, `corrective_answer()` prompts the LLM (`decompose_query()`) to split the English query into 2–3 standalone sub-questions, retrieves independently for each, deduplicates by `chunk_id`, re-sorts by score, and re-runs `generate.answer()` over the combined context.
5. **Agent Token Budgeting & Tool-Call Resilience (`src/rag/agent.py`):**
   - `LegalAgent` enforces `CONTEXT_BUDGET = 6000` chars with `MAX_AGENT_CHUNK_CHARS = 1500` centered trimming (preserving the matched middle chunk from `ParentExpandingRetriever`), strips `"reasoning"` traces from message history, prunes consumed tool outputs after each turn, accepts direct plain-text answers once sources exist, and falls back to plain-text synthesis (`tools=None`) on the final turn or HTTP `400` tool-call errors.

---

### 2.4 Database & Audit Telemetry (`./data/audit.db`)

Managed by `src/rag/audit.py`. `_connect()` is idempotent—creating the `data/` directory, tables, and running the `PRAGMA table_info(request_log)` migration for `lang` automatically on `init_db()` or any write:

| Table | Purpose | Key Columns |
|---|---|---|
| `request_log` | Per-query telemetry written by `/query`, `/stream`, and `/agent_stream` | `id`, `ts`, `query`, `route`, `refused`, `n_sources`, `n_cited`, `invalid_cites`, `score_gap`, `truncated`, `retriever_ms`, `generation_ms`, `llm_model`, `lang` (`DEFAULT 'en'`) |
| `agent_sessions` | Persisted multi-turn `LegalAgent` conversation history (`save_session` / `load_session`) | `session_id` (PK), `messages` (JSON), `updated_at` |
| `dpo_feedback` | Human-in-the-loop answer corrections submitted via `POST /submit_correction` from `AnswerCanvas` | `id`, `query`, `original_answer`, `corrected_answer`, `ts` |

*(Separate optional SQLite databases in `data/`: `data/treatment.db` for overruled/distinguished citation treatment flags, and `data/index-sweep-450/graph.db` for GraphRAG `explore_network` neighbors.)*

---

### 2.5 Key Measured Results (`retrieval_notes.md`)

- **Routing vs. rankers (300 full-corpus exact-match queries @ k=5):** Dense `0.007` recall / `0.011` MRR; BM25 `0.508` / `0.516`; Hybrid 1:1 `0.321` / `0.243`; Routed `0.978` / `1.000` (`1.000` recall @ k=20).
- **Conceptual queries (n=25 reverse-generated labels):** Dense `0.440` recall / `0.263` MRR; HyDE `0.360` / `0.198` (closed negative result); BM25 `0.720` / `0.561`; Cross-encoder reranked (`bge-reranker-base`, depth=50) **`0.800` recall / `0.597` MRR**.
- **Model selection:** `bge-small-en-v1.5` beat `voyage-law-2` on a shared 669-chunk pool (`0.227` vs `0.204` recall; `0.246` vs `0.181` MRR), and `bge-reranker-base` beat `ms-marco-MiniLM-L-12-v2` (`0.597` vs `0.417` conceptual MRR).
- **Structured citations (15-query benchmark):** Moving from prompted `gpt-oss-120b` to Mercury 2 + `GROUNDED_ANSWER_SCHEMA` raised citation precision `85.0% -> 91.2%`, claim support `88.7% -> 96.9%`, and cut uncited claims `10.2% -> 0.0%`.

---

## 3. Commands to Run & Operate the Project

All commands below assume your working directory is the repository root (`/Users/apoorvagg/DBMS2/ratio`).

### 3.1 Environment & Dependencies

#### Python Backend (`uv` — Python >= 3.12)
This repository uses `pyproject.toml` and `uv.lock` (there is no `Makefile` or `requirements.txt`).

```bash
# 1. Install uv if not already installed
curl -LsSf https://astral.sh/uv/install.sh | sh
export PATH="$HOME/.local/bin:$PATH"

# 2. Create .venv (Python 3.12) and install locked backend + dev dependencies
#    (Increase UV_HTTP_TIMEOUT if PyTorch downloads slowly)
UV_HTTP_TIMEOUT=300 uv sync

# 3. Optional: activate the virtual environment in your shell
source .venv/bin/activate
```

#### Configure `.env`
Copy `.env.example` to `.env` and fill in at least one LLM provider key (Groq is the default):

```bash
cp .env.example .env
```

Key environment variables read by `src/rag/generate.py` and `src/rag/api.py`:

| Variable | Default | Purpose |
|---|---|---|
| `LLM_PROVIDER` | `groq` | Active LLM adapter: `groq`, `mercury`, `tokenrouter`, or `ifm` |
| `GROQ_API_KEY` | *(required for `groq`)* | Groq API key |
| `GROQ_MODEL` | `openai/gpt-oss-120b` | Groq chat/tool-calling model |
| `INCEPTION_API_KEY` / `MERCURY_MODEL` | `mercury-2` | Optional Inception Mercury 2 provider |
| `TOKEN_ROUTER_API_KEY` / `TOKEN_ROUTER_MODEL` | `z-ai/glm-5.3-free` | Optional TokenRouter provider |
| `IFM_API_KEY` / `IFM_MODEL` | `IFM/K2-Horizon-375B-A23B` | Optional IFM provider |
| `RATIO_INDEX_DIR` | `data/index` | Local vector index directory loaded by `api.py` |
| `RATIO_INDEX_REPO` | *(unset)* | Optional Hugging Face Hub dataset repo to auto-download index at startup |
| `RATIO_ALLOWED_ORIGINS` | `*` | Comma-separated CORS origins for production deploys |
| `HF_TOKEN` | *(optional)* | Optional Hugging Face token for faster/authenticated model downloads |

#### Frontend Dependencies (Next.js 16 / React 19)

```bash
cd frontend && npm install
```

---

### 3.2 Index Building & Verification

#### Verify Existing Index Shards
A usable index directory must contain `ids.json`, `meta.json`, `payloads.jsonl`, and at least one `vectors-*.npy` shard (checked by `rag.index_fetch.index_is_complete`):

```bash
ls -lh data/index/
cat data/index/meta.json
.venv/bin/python -c "from pathlib import Path; from rag.index_fetch import index_is_complete; print('Index complete:', index_is_complete(Path('data/index')))"
```

#### Build (or Rebuild) an Index from `data/raw`
If `data/raw` (Hugging Face `datasets` disk dump of `opennyaiorg/InJudgements_dataset`) is present:

```bash
# Build a smaller sample index (e.g., 200 judgments -> ~6,476 chunks)
uv run python scripts/build_index.py --limit 200 --out data/index

# Build the full corpus index (~10,588 judgments -> 414,122 chunks; resumable via .checkpoint.json)
uv run python scripts/build_index.py --out data/index-full
```

*(Optional citation-treatment & GraphRAG builders: `uv run python scripts/build_treatment_graph.py` and `uv run python scripts/build_graph.py`.)*

---

### 3.3 Starting the Backend Server

Because `pyproject.toml` configures a `src/` package layout (`packages = ["src/rag"]`), the installed ASGI target is `rag.api:app`:

```bash
# Recommended (via uv):
uv run uvicorn rag.api:app --host 0.0.0.0 --port 8000 --reload

# Equivalent with activated .venv (or direct binary):
.venv/bin/uvicorn rag.api:app --host 0.0.0.0 --port 8000 --reload

# Equivalent if invoking with the src.rag path explicitly:
PYTHONPATH=src .venv/bin/uvicorn src.rag.api:app --host 0.0.0.0 --port 8000 --reload
```

Verify the server is healthy and inspect interactive OpenAPI docs:

```bash
curl -s http://127.0.0.1:8000/health
curl -s http://127.0.0.1:8000/cache_stats
# Swagger UI in browser: http://127.0.0.1:8000/docs
```

---

### 3.4 Starting the Frontend Web UI

In a second terminal:

```bash
cd frontend
npm run dev
```

Open:
- Landing page: `http://localhost:3000`
- Bilingual Legal Research Workspace: `http://localhost:3000/research`

*(Optional: point the frontend at a non-default API host by setting `NEXT_PUBLIC_API_URL=http://127.0.0.1:8000` in `frontend/.env.local`.)*

---

### 3.5 Testing Endpoints via `curl`

#### `POST /query` — English Query (`lang: "en"` or `"auto"`)
```bash
curl -s -X POST http://127.0.0.1:8000/query \
  -H "Content-Type: application/json" \
  -d '{"query": "How can an accused rebut the statutory presumption under Section 139 of the NI Act?", "k": 6, "lang": "auto"}'
```

#### `POST /query` — Kannada Query (`lang: "auto"` auto-detects Kannada script -> Kannada answer)
```bash
curl -s -X POST http://127.0.0.1:8000/query \
  -H "Content-Type: application/json" \
  -d '{"query": "Order 39 Rule 1 CPC ಅಡಿಯಲ್ಲಿ ತಾತ್ಕಾಲಿಕ ತಡೆಯಾಜ್ಞೆ ನೀಡಲು ಯಾವ ಆಧಾರಗಳಿವೆ?", "k": 6, "lang": "auto"}'
```

#### `POST /query` — English Query with Forced Kannada Output (`lang: "kn"`)
```bash
curl -s -X POST http://127.0.0.1:8000/query \
  -H "Content-Type: application/json" \
  -d '{"query": "What was held in AIR 2010 SC 1898 regarding Section 139 NI Act?", "k": 6, "lang": "kn"}'
```

#### `GET /agent_stream` — Streaming Autonomous Agent (SSE)
```bash
# English (auto)
curl -sN "http://127.0.0.1:8000/agent_stream?query=Temporary%20Injunction%20-%20Order%2039%20Rule%201%20CPC&k=6&lang=auto"

# Force Kannada output on an English query
curl -sN "http://127.0.0.1:8000/agent_stream?query=Temporary%20Injunction%20-%20Order%2039%20Rule%201%20CPC&k=6&lang=kn"

# Kannada query with auto script detection (URL-encoded via --data-urlencode)
curl -sN -G "http://127.0.0.1:8000/agent_stream" \
  --data-urlencode "query=Order 39 Rule 1 CPC ತಾತ್ಕಾಲಿಕ ತಡೆಯಾಜ್ಞೆ ನಿಯಮಗಳು ಏನು?" \
  --data-urlencode "k=6" \
  --data-urlencode "lang=auto"
```

#### `POST /submit_correction` — Save DPO Feedback
```bash
curl -s -X POST http://127.0.0.1:8000/submit_correction \
  -H "Content-Type: application/json" \
  -d '{"query": "Temporary Injunction - Order 39 Rule 1 CPC", "original_answer": "Draft [1].", "corrected_answer": "Verified holding [1]."}'
```

#### CLI Query Mode (`scripts/ask.py`)
```bash
uv run python scripts/ask.py --index data/index "grounds for granting a temporary injunction"
uv run python scripts/ask.py --index data/index          # interactive REPL
```

---

### 3.6 Running Unit, Bilingual & Evaluation Tests

```bash
# Full fast unit test suite (236 tests; excludes slow @pytest.mark.model tests per pyproject.toml)
uv run python -m pytest tests/

# Run only the bilingual & citation-preservation test suite
uv run python -m pytest tests/test_bilingual.py -v

# Run agent, API, cache, and citation-parsing suites
uv run python -m pytest tests/test_agent.py tests/test_api.py tests/test_cache.py tests/test_generate.py -v

# Run slow tests that load real embedding/reranker models
uv run python -m pytest -m model tests/

# Run retrieval evaluation benchmark sweep (requires labels file)
uv run python scripts/evaluate.py --index data/index --k 5

# Verify Python syntax across core modules
.venv/bin/python -m py_compile src/rag/*.py

# Verify Frontend TypeScript types & ESLint
cd frontend && ./node_modules/.bin/tsc --noEmit && npm run lint
```

---

### 3.7 Inspecting SQLite Audit Logs (`./data/audit.db`)

```bash
# View schema & verify the `lang` column on request_log
sqlite3 data/audit.db ".tables"
sqlite3 data/audit.db "PRAGMA table_info(request_log);"

# View the 15 most recent requests with language, route, citation counts & latency
sqlite3 -header -column data/audit.db "
SELECT id, ts, lang, route, refused, n_sources, n_cited, generation_ms, llm_model, substr(query, 1, 50) AS query
FROM request_log
ORDER BY id DESC
LIMIT 15;
"

# Language breakdown (English vs. Kannada requests and refusal counts)
sqlite3 -header -column data/audit.db "
SELECT lang, COUNT(*) AS total, SUM(refused) AS refusals, ROUND(AVG(n_cited), 2) AS avg_cited
FROM request_log
GROUP BY lang;
"

# View human-in-the-loop DPO corrections
sqlite3 -header -column data/audit.db "
SELECT id, ts, substr(query, 1, 40) AS query, substr(corrected_answer, 1, 60) AS corrected
FROM dpo_feedback
ORDER BY id DESC
LIMIT 10;
"
```


---

## 4. Sample Test & Demo Queries (English & Kannada)

All queries below are verified against the local 6,476-chunk index (`data/index`) so you can copy-paste them directly into `http://localhost:3000/research` during testing or live demos.

> **Rate-limit tip:** On Groq's free tier (8,000 TPM for `openai/gpt-oss-120b`), space uncached live queries ~15–20 seconds apart. Repeated queries in the same language return immediately from `SemanticCache`.

### 4.1 Exact-Citation Routing (`ExactIndex` + Semantic Backfill)
Tests exact identifier preservation (`AIR ...`, `Section ...`) alongside bilingual translation:

- **English (`Auto` or `English`):**
  ```text
  What was held in AIR 2010 SC 1898 regarding the presumption under Section 139 of the NI Act?
  ```
  ```text
  How have courts applied AIR 1999 SC 3762 in cheque dishonour cases under Section 138 NI Act?
  ```
- **Kannada (`Auto` or `ಕನ್ನಡ` — preserves `AIR 2010 SC 1898` and `Section 139 NI Act` verbatim):**
  ```text
  Section 139 NI Act ಅಡಿಯಲ್ಲಿರುವ ಊಹೆಯ ಬಗ್ಗೆ AIR 2010 SC 1898 ತೀರ್ಪಿನಲ್ಲಿ ನ್ಯಾಯಾಲಯ ಏನು ಹೇಳಿದೆ?
  ```
  ```text
  Section 138 NI Act ಚೆಕ್ ಬೌನ್ಸ್ ಪ್ರಕರಣಗಳಲ್ಲಿ AIR 1999 SC 3762 ತೀರ್ಪನ್ನು ನ್ಯಾಯಾಲಯಗಳು ಹೇಗೆ ಅನ್ವಯಿಸಿವೆ?
  ```

### 4.2 Statutory & Doctrinal Queries (Hybrid Retrieval + Reranking + Stance Detection)
Heavily covered in `data/index`—ideal for verifying inline ASCII `[n]` hover tooltips and English `EvidencePanel` cards:

- **English (`Auto` or `English`):**
  ```text
  Temporary Injunction - Order 39 Rule 1 CPC
  ```
  ```text
  How can an accused rebut the statutory presumption under Section 139 of the NI Act?
  ```
  ```text
  When are company directors held vicariously liable under Section 141 of the NI Act?
  ```
  ```text
  When does Section 91 of the Evidence Act bar oral evidence regarding the terms of a written contract or promissory note?
  ```
  ```text
  What are the essential conditions for claiming compensation for a non-gratuitous act under Section 70 of the Contract Act?
  ```
- **Kannada (`Auto` or `ಕನ್ನಡ` — auto-detects Kannada script and responds in formal Kannada with `[1]`, `[2]` tooltips):**
  ```text
  Order 39 Rule 1 CPC ಅಡಿಯಲ್ಲಿ ತಾತ್ಕಾಲಿಕ ತಡೆಯಾಜ್ಞೆ (temporary injunction) ನೀಡಲು ಯಾವ ಆಧಾರಗಳಿವೆ?
  ```
  ```text
  Section 139 NI Act ಅಡಿಯಲ್ಲಿರುವ ಶಾಸನಬದ್ಧ ಊಹೆಯನ್ನು ಆರೋಪಿಯು ಹೇಗೆ ನಿರಾಕರಿಸಬಹುದು?
  ```
  ```text
  Section 141 NI Act ಅಡಿಯಲ್ಲಿ ಕಂಪನಿಯ ನಿರ್ದೇಶಕರನ್ನು ಯಾವಾಗ ಹೊಣೆಗಾರರನ್ನಾಗಿ ಮಾಡಬಹುದು?
  ```
  ```text
  Section 91 Evidence Act ಅಡಿಯಲ್ಲಿ ಲಿಖಿತ ಒಪ್ಪಂದ ಅಥವಾ ಪ್ರಾಮಿಸರಿ ನೋಟ್ ನಿಯಮಗಳ ಬಗ್ಗೆ ಮೌಖಿಕ ಸಾಕ್ಷ್ಯವನ್ನು ಯಾವಾಗ ನಿಷೇಧಿಸಲಾಗಿದೆ?
  ```
  ```text
  Section 70 Contract Act ಅಡಿಯಲ್ಲಿ ಉಚಿತವಲ್ಲದ ಕಾರ್ಯಕ್ಕೆ ಪರಿಹಾರ ಪಡೆಯಲು ಅಗತ್ಯವಾದ ಷರತ್ತುಗಳು ಯಾವುವು?
  ```

### 4.3 High-Authority Precedents (Authority Weighting & `cited_by` Boost)
Targets the highest-cited judgments in `data/index`:

- **English (`Auto` or `English`):**
  ```text
  What did the Andhra High Court hold in Commissioner of Income-Tax vs Visakhapatnam Port Trust regarding double taxation avoidance agreements?
  ```
  ```text
  In Commissioner of Income-Tax vs Sahney Steel and Press Works Ltd., are government subsidies treated as capital or revenue receipts?
  ```
- **Kannada (`Auto` or `ಕನ್ನಡ`):**
  ```text
  Commissioner of Income-Tax vs Visakhapatnam Port Trust ಪ್ರಕರಣದಲ್ಲಿ ಆಂಧ್ರ ಹೈಕೋರ್ಟ್ ದ್ವಿ ತೆರಿಗೆ ತಪ್ಪಿಸುವ ಒಪ್ಪಂದಗಳ ಬಗ್ಗೆ ಏನು ತೀರ್ಪು ನೀಡಿದೆ?
  ```
  ```text
  Commissioner of Income-Tax vs Sahney Steel and Press Works Ltd. ಪ್ರಕರಣದಲ್ಲಿ ಸರ್ಕಾರಿ ಸಬ್ಸಿಡಿಗಳನ್ನು ಬಂಡವಾಳ ಅಥವಾ ಆದಾಯ ಸ್ವೀಕೃತಿ ಎಂದು ಪರಿಗಣಿಸಲಾಗಿದೆಯೇ?
  ```

### 4.4 Cross-Language & Cache Isolation Checks
Verify that switching the toggle between `English` and `ಕನ್ನಡ` for the **same query** returns separate cached answers in each language without colliding:

1. Select **`English`** and submit:
   ```text
   How can an accused rebut the statutory presumption under Section 139 of the NI Act?
   ```
   *(Expected: English answer cached under `lang="en"`.)*
2. Switch the toggle to **`ಕನ್ನಡ`** and submit the **exact same English query**:
   ```text
   How can an accused rebut the statutory presumption under Section 139 of the NI Act?
   ```
   *(Expected: Cache miss in `lang="kn"`, runs pipeline, responds in Kannada with ASCII `[n]` badges, cached under `lang="kn"`.)*
3. Select **`English`** and submit a **Kannada query** to force English output:
   ```text
   Section 70 Contract Act ಅಡಿಯಲ್ಲಿ ಪರಿಹಾರ ಪಡೆಯುವ ನಿಯಮಗಳು ಯಾವುವು?
   ```
   *(Expected: Query translated to English for retrieval; answer returned in English because `lang="en"` overrides auto-detection.)*

### 4.5 Guardrail & Anti-Hallucination Refusal Checks
Verify that Multilingual Legal Judgment Analysis & Precedent Recommender refuses honestly instead of fabricating law (and shows the Kannada refusal banner when `effectiveLang === "kn"`):

- **Client-side math guardrail (instant simulated refusal, zero LLM/API calls):**
  ```text
  What is 25 * 48?
  ```
- **English out-of-corpus refusal (`Auto` or `English` — shows English *Insufficient source material* banner):**
  ```text
  What are the penalties for cryptocurrency insider trading under the Digital Personal Data Protection Act 2023?
  ```
- **Kannada out-of-corpus refusal (`Auto` or `ಕನ್ನಡ` — shows `ಲಭ್ಯವಿರುವ ತೀರ್ಪುಗಳಲ್ಲಿ ಈ ಪ್ರಶ್ನೆಗೆ ಸಾಕಷ್ಟು ಮಾಹಿತಿ ಕಂಡುಬಂದಿಲ್ಲ.`):**
  ```text
  Digital Personal Data Protection Act 2023 ಅಡಿಯಲ್ಲಿ ಕ್ರಿಪ್ಟೋಕರೆನ್ಸಿ ಇನ್‌ಸೈಡರ್ ಟ್ರೇಡಿಂಗ್‌ಗೆ ಯಾವ ದಂಡಗಳಿವೆ?
  ```
