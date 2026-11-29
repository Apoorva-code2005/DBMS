"""Tests for 3NF relational schema, indexes, triggers, views, and judge enrichment in rag.audit / rag.api."""

from __future__ import annotations

import json
import sqlite3

import numpy as np
from fastapi.testclient import TestClient

import rag.api as api
import rag.audit as audit
from rag.cache import SemanticCache
from rag.retrieve import Result


def test_init_db_creates_all_tables_indexes_triggers_and_views(tmp_path, monkeypatch):
    db = tmp_path / "audit.db"
    monkeypatch.setattr(audit, "DB_PATH", db)
    audit.init_db()

    with sqlite3.connect(db) as conn:
        tables = {
            r[0]
            for r in conn.execute(
                "SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'"
            ).fetchall()
        }
        indexes = {
            r[0]
            for r in conn.execute(
                "SELECT name FROM sqlite_master WHERE type='index' AND name LIKE 'idx_%'"
            ).fetchall()
        }
        triggers = {
            r[0]
            for r in conn.execute(
                "SELECT name FROM sqlite_master WHERE type='trigger'"
            ).fetchall()
        }
        views = {
            r[0]
            for r in conn.execute(
                "SELECT name FROM sqlite_master WHERE type='view'"
            ).fetchall()
        }
        courts = dict(
            conn.execute("SELECT court_code, authority_weight FROM courts_master").fetchall()
        )

    assert tables == {
        "request_log",
        "agent_sessions",
        "dpo_feedback",
        "courts_master",
        "judgments_metadata",
        "judges_master",
        "judgment_judges",
        "query_retrieval_hits",
        "dpo_audit_history",
        "eval_benchmark_runs",
    }
    assert indexes == {
        "idx_request_log_lang_ts",
        "idx_judgments_court_cited",
        "idx_retrieval_hits_req_rank",
        "idx_retrieval_hits_stance",
        "idx_judgment_judges_judge",
    }
    assert triggers == {
        "trg_after_dpo_insert",
        "trg_increment_citation_on_hit",
    }
    assert views == {
        "v_query_precedent_trace",
        "v_court_citation_analytics",
        "v_judgment_bench_details",
    }
    assert courts == {"SC": 1.0, "HC_DB": 0.85, "HC_SB": 0.75, "TRIB": 0.6, "OTHER": 0.7}


def test_triggers_and_analytical_views_fire_correctly(tmp_path, monkeypatch):
    db = tmp_path / "audit.db"
    monkeypatch.setattr(audit, "DB_PATH", db)
    audit.init_db()

    # 1. Test trg_after_dpo_insert
    audit.log_correction(
        query="ತಾತ್ಕಾಲಿಕ ತಡೆಯಾಜ್ಞೆ",
        original_answer="Old [1].",
        corrected_answer="Corrected [1].",
    )
    with sqlite3.connect(db) as conn:
        hist = conn.execute(
            "SELECT feedback_id, event_type, query_snapshot, language_detected FROM dpo_audit_history"
        ).fetchall()
        assert len(hist) == 1
        assert hist[0][2] == "ತಾತ್ಕಾಲಿಕ ತಡೆಯಾಜ್ಞೆ"
        assert hist[0][3] == "kn"

    # 2. Test log_request + trg_increment_citation_on_hit + views
    req_id = audit.log_request(
        query="temporary injunction",
        route="conceptual",
        refused=False,
        n_sources=1,
        n_cited=1,
        invalid_cites=[],
        score_gap=0.2,
        truncated=False,
        retriever_ms=15,
        generation_ms=100,
        llm_model="stub",
        lang="en",
        hits=[
            {
                "doc_id": "https://indiankanoon.org/doc/44290554/",
                "title": "Sri Ashok Goenka vs Chandra Bhushan Singh",
                "court": "Patna High Court",
                "cited_by": 6,
                "rank_position": 1,
                "score_type": "reranked",
                "retrieval_score": 0.91,
                "stance_label": "holding",
                "was_cited": True,
            }
        ],
    )
    assert req_id >= 1

    with sqlite3.connect(db) as conn:
        # Trigger incremented cited_by_count from 6 -> 7
        cited_count = conn.execute(
            "SELECT cited_by_count FROM judgments_metadata WHERE doc_id = ?",
            ("https://indiankanoon.org/doc/44290554/",),
        ).fetchone()[0]
        assert cited_count == 7

        trace_rows = conn.execute("SELECT request_id, doc_id, was_cited FROM v_query_precedent_trace").fetchall()
        assert trace_rows == [(req_id, "https://indiankanoon.org/doc/44290554/", 1)]

        analytics = conn.execute(
            "SELECT court_code, total_retrievals, total_citations FROM v_court_citation_analytics WHERE court_code = 'HC_SB'"
        ).fetchone()
        assert analytics == ("HC_SB", 1, 1)


def test_api_enriches_sources_with_judges_and_logs_retrieval_hits(tmp_path, monkeypatch):
    db = tmp_path / "audit.db"
    monkeypatch.setattr(audit, "DB_PATH", db)
    audit.init_db()

    doc_id = "https://indiankanoon.org/doc/173691638/"
    with sqlite3.connect(db) as conn:
        conn.execute(
            "INSERT INTO judgments_metadata (doc_id, case_title, court_code, judgment_date, bench_strength, cited_by_count) "
            "VALUES (?, ?, 'HC_DB', '2014-05-15', 2, 3)",
            (doc_id, "Md. Nizamuddin vs State of Bihar"),
        )
        conn.execute(
            "INSERT INTO judges_master (judge_id, judge_name, designation, court_code) "
            "VALUES ('j1', 'I. A. Ansari', 'Justice', 'HC_DB'), ('j2', 'Samarendra Pratap Singh', 'Justice', 'HC_DB')"
        )
        conn.execute(
            "INSERT INTO judgment_judges (doc_id, judge_id, opinion_role) "
            "VALUES (?, 'j1', 'Author'), (?, 'j2', 'Majority')",
            (doc_id, doc_id),
        )
        conn.commit()

    chunk = Result(
        rank=1,
        score=0.88,
        chunk_id=f"{doc_id}#0",
        doc_id=doc_id,
        text="We hold that the Letters Patent Appeal is maintainable.",
        metadata={"court": "Patna High Court", "title": "Md. Nizamuddin vs State of Bihar", "cited_by": 3, "url": doc_id},
        score_type="reranked",
    )

    class _Retriever:
        payloads = [{"id": chunk.chunk_id}]

        def search(self, query: str, k: int = 6):
            return [chunk]

    class _LLM:
        model = "stub"

        def complete(self, system: str, user: str) -> str:
            return "The appeal is maintainable [1]."

        def chat(self, messages: list[dict], tools=None) -> dict:
            if len(messages) == 2:
                return {
                    "role": "assistant",
                    "tool_calls": [
                        {
                            "id": "c1",
                            "function": {
                                "name": "search_index",
                                "arguments": json.dumps({"scratchpad": "", "query": "LPA maintainable"}),
                            },
                        }
                    ],
                }
            return {
                "role": "assistant",
                "tool_calls": [
                    {
                        "id": "c2",
                        "function": {
                            "name": "submit_final_answer",
                            "arguments": json.dumps({
                                "scratchpad": "ok",
                                "final_answer": "The appeal is maintainable [1].",
                            }),
                        },
                    }
                ],
            }

    api._query_rate_limiter._hits.clear()
    api.state.retriever = _Retriever()
    api.state.llm = _LLM()
    api.state.cache = SemanticCache(
        type("E", (), {"embed_query": lambda self, q: np.array([1.0, 0.0])})()
    )
    client = TestClient(api.app, raise_server_exceptions=False)

    # POST /query returns judges and logs hit
    r = client.post("/query", json={"query": "is LPA maintainable?"})
    assert r.status_code == 200
    sources = r.json()["sources"]
    assert sources[0]["judges"] == ["I. A. Ansari", "Samarendra Pratap Singh"]

    # GET /agent_stream returns judges in sources SSE event
    api.state.cache = SemanticCache(
        type("E", (), {"embed_query": lambda self, q: np.array([0.0, 1.0])})()
    )
    r2 = client.get("/agent_stream", params={"query": "LPA maintainability"})
    assert r2.status_code == 200
    assert "I. A. Ansari" in r2.text
    assert "Samarendra Pratap Singh" in r2.text

    with sqlite3.connect(db) as conn:
        hit_count = conn.execute("SELECT COUNT(*) FROM query_retrieval_hits").fetchone()[0]
        assert hit_count == 2
        bench = conn.execute(
            "SELECT bench_judges FROM v_judgment_bench_details WHERE doc_id = ?",
            (doc_id,),
        ).fetchone()[0]
        assert "I. A. Ansari" in bench and "Samarendra Pratap Singh" in bench


def test_judge_honorific_extraction_preserves_titles_without_clipping():
    district_text = "IN THE COURT OF SHRI VINOD KUMAR MEENA, MM-02, DELHI\nJudgment follows."
    hc_text = "BEFORE THE HON'BLE MR. JUSTICE H.R. KHANNA\nAND HON'BLE SMT. ANITA SHARMA\nJudgment."
    ms_text = "IN THE COURT OF MS. RIYA GUHA, CIVIL JUDGE\nOrder."

    d_names = audit.extract_judges_from_text(district_text, "Delhi District Court")
    hc_names = audit.extract_judges_from_text(hc_text, "Supreme Court of India")
    ms_names = audit.extract_judges_from_text(ms_text, "Delhi District Court")

    assert d_names == ["Shri Vinod Kumar Meena"]
    assert all(not n.startswith("Ri ") for n in d_names)
    assert "Justice H.R. Khanna" in hc_names
    assert ms_names == ["Ms. Riya Guha"]


def test_audit_stats_and_query_summaries_endpoints(tmp_path, monkeypatch):
    db = tmp_path / "audit.db"
    monkeypatch.setattr(audit, "DB_PATH", db)
    audit.init_db()

    doc_id = "https://indiankanoon.org/doc/999001/"
    with sqlite3.connect(db) as conn:
        conn.execute(
            "INSERT INTO judgments_metadata (doc_id, case_title, court_code, judgment_date, bench_strength, cited_by_count) "
            "VALUES (?, ?, 'SC', '2020-01-10', 1, 12)",
            (doc_id, "Test Case v. Union of India"),
        )
        conn.execute(
            "INSERT INTO judges_master (judge_id, judge_name, designation, court_code) "
            "VALUES ('j_sc_1', 'Justice H.R. Khanna', 'Justice', 'SC')"
        )
        conn.execute(
            "INSERT INTO judgment_judges (doc_id, judge_id, opinion_role) "
            "VALUES (?, 'j_sc_1', 'Author')",
            (doc_id,),
        )
        conn.commit()

    chunk = Result(
        rank=1,
        score=0.93,
        chunk_id=f"{doc_id}#0",
        doc_id=doc_id,
        text="We hold that fundamental rights cannot be abrogated.",
        metadata={
            "court": "Supreme Court of India",
            "title": "Test Case v. Union of India",
            "cited_by": 12,
            "url": doc_id,
        },
        score_type="reranked",
    )

    class _Retriever:
        payloads = [{"id": chunk.chunk_id}]

        def search(self, query: str, k: int = 6):
            return [chunk]

    class _LLM:
        model = "stub"

        def complete(self, system: str, user: str) -> str:
            return "Fundamental rights are protected [1]."

    api._query_rate_limiter._hits.clear()
    api.state.retriever = _Retriever()
    api.state.llm = _LLM()
    api.state.cache = SemanticCache(
        type("E", (), {"embed_query": lambda self, q: np.array([1.0, 0.0])})()
    )
    client = TestClient(api.app, raise_server_exceptions=False)

    r = client.post("/query", json={"query": "Can fundamental rights be abrogated?"})
    assert r.status_code == 200
    body = r.json()
    assert body["route"] == "conceptual"
    assert isinstance(body["retriever_ms"], int)
    assert isinstance(body["generation_ms"], int)
    assert body["courts_summary"] == [
        {
            "court_name": "Supreme Court of India",
            "authority_weight": 1.0,
            "source_ids": [1],
            "case_count": 1,
        }
    ]
    assert body["judges_summary"] == [
        {
            "judge_name": "Justice H.R. Khanna",
            "court_name": "Supreme Court of India",
            "source_ids": [1],
            "case_count": 1,
        }
    ]

    stats_res = client.get("/audit/stats")
    assert stats_res.status_code == 200
    stats = stats_res.json()
    assert stats["totals"]["total_queries"] == 1
    assert stats["totals"]["en_queries"] == 1
    assert stats["totals"]["kn_queries"] == 0
    assert len(stats["recent_requests"]) == 1
    assert stats["recent_requests"][0]["query"] == "Can fundamental rights be abrogated?"
    assert stats["top_judges"][0]["judge_name"] == "Justice H.R. Khanna"


