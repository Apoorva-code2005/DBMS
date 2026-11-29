"""Audit logging & 3NF relational metadata store backed by SQLite (./data/audit.db)."""

from __future__ import annotations

import json
import re
import sqlite3
import time
from collections.abc import Iterable
from pathlib import Path
from typing import Any

DB_PATH = Path("data/audit.db")

DEFAULT_COURTS: tuple[tuple[str, str, int, float], ...] = (
    ("SC", "Supreme Court of India", 1, 1.00),
    ("HC_DB", "High Court - Division Bench", 2, 0.85),
    ("HC_SB", "High Court - Single Bench", 3, 0.75),
    ("TRIB", "Appellate Tribunal", 4, 0.60),
    ("OTHER", "Other Court", 5, 0.70),
)


def map_court_code(
    court_name: str = "",
    court_type: str = "",
    bench_strength: int = 1,
) -> str:
    """Map free-text court metadata onto a `courts_master.court_code` key."""
    combined = f"{court_name} {court_type}".lower()
    if "supreme" in combined:
        return "SC"
    if "high court" in combined or "high_court" in combined:
        return "HC_DB" if bench_strength >= 2 else "HC_SB"
    if any(tok in combined for tok in ("tribunal", "district", "magistrate", "nclt", "itat", "cestat")):
        return "TRIB"
    return "OTHER"


COURT_WEIGHT_BY_CODE: dict[str, float] = {
    code: weight for code, _, _, weight in DEFAULT_COURTS
}

_CORAM_BENCH_RE = re.compile(
    r"\b(?:CORAM|BENCH)\s*[:\-]\s*(.{4,260}?)(?=\b(?:CAV|C\.A\.V\.|ORAL|ORDER|JUDGMENT|DATED|DT\.?|PER:|FOR\s+THE|APPEARANCE)\b|\n\n|$)",
    re.IGNORECASE | re.DOTALL,
)
_JUSTICE_RE = re.compile(
    r"\b(?:HON(?:'|’)?BLE\s+|HONOURABLE\s+)?(?:MR\.?\s+|MRS\.?\s+|MS\.?\s+|SMT\.?\s+|SHRI\.?\s+|SRI\.?\s+|DR\.?\s+)?"
    r"(CHIEF\s+)?JUSTICE\s+([A-Z][A-Za-z.\s]{2,55}?)(?=\s*(?:\b(?:AND|CAV|C\.A\.V\.|ORAL|ORDER|JUDGMENT|DATED|DT\.?|PER|IN|THE|HIGH|SUPREME|COURT|FOR|WITH|ON|BY|AT)\b|[,;\n():/]|$))",
    re.IGNORECASE,
)
_NAME_J_RE = re.compile(
    r"(?:^|[\n\s;(])((?:[A-Z]\.\s*){0,3}[A-Z][a-zA-Z.]{1,20}(?:\s+[A-Z][a-zA-Z.]{1,20}){0,3}),\s*(C\.?\s*J\.?|J\.?)(?=[\s.;:)\n]|$)"
)
# Longer honorifics MUST precede shorter ones (SHRI before SH, MRS before MR, SMT before MS)
# and use a word boundary / dot so "SH" can never clip the first two letters of "SHRI".
_DISTRICT_JUDGE_RE = re.compile(
    r"IN\s+THE\s+COURT\s+OF\s+(?:(SHRI|SMT|MRS|SRI|SH|MS|MR|DR)\.?\s+)?"
    r"([A-Z][A-Za-z.\s]{2,42}?)(?=\s*(?:[,:\n]|METROPOLITAN|ADDITIONAL|CIVIL|SENIOR|CHIEF|MM\b|ADJ\b|DJ\b|ACMM\b|ASJ\b|SAKET|TIS|DWARKA|ROHINI|PATIALA|KARKARDOOMA|NEW\s+DELHI|DELHI|BANGALORE))",
    re.IGNORECASE,
)
_LEADING_NOISE_RE = re.compile(
    r"^(?:(?:JUDGMENT|ORDER|ORAL|CAV|C\.A\.V\.|PER|BEFORE|CORAM|BENCH|"
    r"HON(?:'|’)?BLE|HONOURABLE|THE|SHRI\.?|SMT\.?|MRS\.?|SRI\.?|SH\.?|MS\.?|MR\.?|DR\.?|"
    r"CHIEF|JUSTICE|AND|LATE|PRESENT|DATED)\b[\s:.\-]*)+",
    re.IGNORECASE,
)
_TRAILING_NOISE_RE = re.compile(
    r"(?:\s+(?:CAV|C\.A\.V\.|ORAL|ORDER|JUDGMENT|AND|WITH|DT|DATED|PER|ESQ|JR|SR))+$",
    re.IGNORECASE,
)
_INVALID_JUDGE_WORDS = {
    "the", "court", "high", "supreme", "district", "sessions", "magistrate",
    "munsif", "judge", "justice", "bench", "division", "single", "full",
    "learned", "counsel", "advocate", "petitioner", "respondent", "appellant",
    "applicant", "defendant", "plaintiff", "state", "union", "india", "act",
    "section", "order", "rule", "appeal", "writ", "petition", "civil",
    "criminal", "case", "matter", "judgment", "tribunal", "commissioner",
    "income", "tax", "company", "limited", "ltd", "private", "corporation",
    "bank", "board", "authority", "government", "principal", "additional",
    "metropolitan", "special", "senior", "junior", "assistant", "subordinate",
    "chief", "honourable", "honble", "present", "before", "their", "lordships",
    "mr", "mrs", "ms", "shri", "smt", "sri", "sh", "dr", "versus", "vs",
    "anr", "ors", "others", "another", "brief", "facts", "page", "pages",
    "no", "cc", "dated", "dt", "january", "february", "march", "april", "may",
    "june", "july", "august", "september", "october", "november", "december",
}
_BAD_JUDGE_TOKENS = {
    "court", "tribunal", "magistrate", "munsif", "judge", "petitioner",
    "respondent", "appellant", "defendant", "plaintiff", "commissioner",
    "corporation", "limited", "ltd", "section", "appeal", "writ", "petition",
    "counsel", "advocate", "versus", "state", "union", "government",
    "brief", "facts", "order", "judgment", "civil", "criminal", "suit",
    "police", "station", "village", "district", "mohalla", "road", "marg",
}
_HONORIFIC_MAP = {
    "shri": "Shri",
    "sh": "Shri",
    "sri": "Sri",
    "smt": "Smt.",
    "mrs": "Smt.",
    "ms": "Ms.",
    "mr": "Mr.",
    "dr": "Dr.",
}


def clean_judge_person_name(raw: str) -> str | None:
    """Clean and title-case a bare judge name without honorifics; return None if noisy."""
    name = re.sub(r"[\r\n\t]+", " ", raw or "")
    name = re.sub(r"\s+", " ", name).strip(" ,.;:-()[]\"'")
    name = _LEADING_NOISE_RE.sub("", name).strip(" ,.;:-()[]\"'")
    name = _TRAILING_NOISE_RE.sub("", name).strip(" ,.;:-()[]\"'")
    # Normalize compact initials like "H.R.KHANNA" -> "H.R. KHANNA"
    name = re.sub(r"([A-Z]\.)([A-Z][a-z])", r"\1 \2", name)
    name = re.sub(r"([A-Z])\.([A-Z]{2,})", r"\1. \2", name)
    name = re.sub(r"\s+", " ", name).strip()

    if len(name) < 4 or len(name) > 45:
        return None
    if any(ch.isdigit() for ch in name):
        return None
    if not re.fullmatch(r"[A-Za-z.\s'-]+", name):
        return None

    words = [w.strip(".") for w in name.split() if w.strip(".")]
    if not words or len(words) > 5:
        return None
    if not any(len(w) >= 3 for w in words):
        return None
    content_words = [w.lower() for w in words if len(w) >= 2]
    if not content_words or all(w in _INVALID_JUDGE_WORDS for w in content_words):
        return None
    if any(w in _BAD_JUDGE_TOKENS for w in content_words):
        return None

    formatted: list[str] = []
    for tok in name.split():
        bare = tok.rstrip(".")
        if len(bare) == 1:
            formatted.append(f"{bare.upper()}.")
        elif "." in tok and all(len(part) <= 1 for part in tok.split(".") if part):
            formatted.append(tok.upper())
        elif tok.isupper() or tok.islower():
            formatted.append(tok.capitalize())
        else:
            formatted.append(tok)
    # Compact consecutive single-letter initials: "H. R. Khanna" -> "H.R. Khanna"
    result = " ".join(formatted)
    result = re.sub(r"\b([A-Z])\.\s+(?=[A-Z]\.)", r"\1.", result)
    return result


def extract_judge_records(
    preamble: str,
    court_name: str = "",
) -> list[tuple[str, str, str]]:
    """Extract clean `(formatted_judge_name, designation, opinion_role)` tuples
    preserving judicial honorifics (`Justice ...`, `Shri ...`, `Ms. ...`, `Smt. ...`).
    """
    found: dict[str, tuple[str, str, str]] = {}
    is_district = any(
        tok in court_name.lower() for tok in ("district", "magistrate", "tribunal")
    )

    def add(raw_name: str, prefix: str, designation: str, role: str) -> None:
        bare = clean_judge_person_name(raw_name)
        if not bare:
            return
        dedup_key = re.sub(r"[^a-z]+", "", bare.lower())
        if dedup_key in found:
            return
        display_name = f"{prefix} {bare}".strip() if prefix else bare
        found[dedup_key] = (display_name, designation, role)

    for m in _CORAM_BENCH_RE.finditer(preamble):
        segment = m.group(1)
        for jm in _JUSTICE_RE.finditer(segment):
            is_cj = bool(jm.group(1))
            add(
                jm.group(2),
                "Justice",
                "Chief Justice" if is_cj else "Justice",
                "Presiding CJI" if is_cj else ("Author" if not found else "Majority"),
            )

    for jm in _JUSTICE_RE.finditer(preamble):
        is_cj = bool(jm.group(1))
        add(
            jm.group(2),
            "Justice",
            "Chief Justice" if is_cj else "Justice",
            "Presiding CJI" if is_cj else ("Author" if not found else "Majority"),
        )

    for nm in _NAME_J_RE.finditer(preamble):
        suffix = nm.group(2).replace(" ", "").upper()
        is_cj = "C" in suffix
        add(
            nm.group(1),
            "Justice",
            "Chief Justice" if is_cj else "Justice",
            "Presiding CJI" if is_cj else ("Author" if not found else "Majority"),
        )

    if is_district and not found:
        for dm in _DISTRICT_JUDGE_RE.finditer(preamble[:900]):
            raw_prefix = (dm.group(1) or "").strip(".").lower()
            prefix = _HONORIFIC_MAP.get(raw_prefix, "Shri")
            add(dm.group(2), prefix, "Metropolitan Magistrate / Judge", "Author")

    return list(found.values())


def extract_judges_from_text(text: str, court_name: str = "") -> list[str]:
    """Runtime fallback returning clean judge display names from chunk text."""
    return [name for name, _, _ in extract_judge_records(text, court_name=court_name)]


def _connect() -> sqlite3.Connection:
    """Open SQLite connection with foreign keys enabled and guarantee the full
    3NF schema (10 tables, 5 B-Tree indexes, 2 triggers, and 3 analytical views)
    exists idempotently regardless of call order.
    """
    DB_PATH.parent.mkdir(parents=True, exist_ok=True)
    conn = sqlite3.connect(DB_PATH)
    conn.execute("PRAGMA foreign_keys = ON;")

    # --- Existing core tables (preserved intact) ---
    conn.execute("""
        CREATE TABLE IF NOT EXISTS request_log (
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
            llm_model TEXT,
            lang TEXT DEFAULT 'en'
        )
    """)
    columns = {
        row[1]
        for row in conn.execute("PRAGMA table_info(request_log)").fetchall()
    }
    if "lang" not in columns:
        conn.execute("ALTER TABLE request_log ADD COLUMN lang TEXT DEFAULT 'en'")

    conn.execute("""
        CREATE TABLE IF NOT EXISTS agent_sessions (
            session_id TEXT PRIMARY KEY,
            messages TEXT NOT NULL,
            updated_at TEXT NOT NULL
        )
    """)
    conn.execute("""
        CREATE TABLE IF NOT EXISTS dpo_feedback (
            id INTEGER PRIMARY KEY,
            query TEXT NOT NULL,
            original_answer TEXT NOT NULL,
            corrected_answer TEXT NOT NULL,
            ts TEXT NOT NULL
        )
    """)

    # --- 3NF normalized legal metadata, retrieval trace & audit tables ---
    conn.execute("""
        CREATE TABLE IF NOT EXISTS courts_master (
            court_code TEXT PRIMARY KEY,
            court_name TEXT NOT NULL UNIQUE,
            jurisdiction_level INTEGER NOT NULL,
            authority_weight REAL NOT NULL
        )
    """)
    conn.executemany(
        "INSERT OR IGNORE INTO courts_master "
        "(court_code, court_name, jurisdiction_level, authority_weight) "
        "VALUES (?, ?, ?, ?)",
        DEFAULT_COURTS,
    )

    conn.execute("""
        CREATE TABLE IF NOT EXISTS judgments_metadata (
            doc_id TEXT PRIMARY KEY,
            citation_air TEXT UNIQUE,
            case_title TEXT NOT NULL,
            court_code TEXT NOT NULL REFERENCES courts_master(court_code),
            judgment_date TEXT,
            bench_strength INTEGER DEFAULT 1,
            cited_by_count INTEGER DEFAULT 0,
            primary_statute TEXT
        )
    """)

    conn.execute("""
        CREATE TABLE IF NOT EXISTS judges_master (
            judge_id TEXT PRIMARY KEY,
            judge_name TEXT NOT NULL UNIQUE,
            designation TEXT NOT NULL,
            court_code TEXT NOT NULL REFERENCES courts_master(court_code)
        )
    """)

    conn.execute("""
        CREATE TABLE IF NOT EXISTS judgment_judges (
            doc_id TEXT NOT NULL REFERENCES judgments_metadata(doc_id) ON DELETE CASCADE,
            judge_id TEXT NOT NULL REFERENCES judges_master(judge_id) ON DELETE CASCADE,
            opinion_role TEXT NOT NULL DEFAULT 'Bench Member',
            PRIMARY KEY (doc_id, judge_id)
        )
    """)

    conn.execute("""
        CREATE TABLE IF NOT EXISTS query_retrieval_hits (
            hit_id INTEGER PRIMARY KEY AUTOINCREMENT,
            request_id INTEGER NOT NULL REFERENCES request_log(id) ON DELETE CASCADE,
            doc_id TEXT NOT NULL REFERENCES judgments_metadata(doc_id) ON DELETE CASCADE,
            rank_position INTEGER NOT NULL,
            score_type TEXT NOT NULL,
            retrieval_score REAL NOT NULL,
            stance_label TEXT NOT NULL,
            was_cited INTEGER NOT NULL DEFAULT 0,
            UNIQUE(request_id, doc_id)
        )
    """)

    conn.execute("""
        CREATE TABLE IF NOT EXISTS dpo_audit_history (
            audit_id INTEGER PRIMARY KEY AUTOINCREMENT,
            feedback_id INTEGER NOT NULL,
            event_type TEXT NOT NULL,
            query_snapshot TEXT NOT NULL,
            language_detected TEXT DEFAULT 'en',
            audited_at TEXT NOT NULL DEFAULT (datetime('now'))
        )
    """)

    conn.execute("""
        CREATE TABLE IF NOT EXISTS eval_benchmark_runs (
            run_id INTEGER PRIMARY KEY AUTOINCREMENT,
            run_ts TEXT NOT NULL DEFAULT (datetime('now')),
            retriever_config TEXT NOT NULL,
            exact_mrr REAL,
            conceptual_recall_k20 REAL,
            claim_support_rate REAL,
            notes TEXT
        )
    """)

    # --- B-Tree Indexes (5) ---
    conn.execute(
        "CREATE INDEX IF NOT EXISTS idx_request_log_lang_ts "
        "ON request_log(lang, ts)"
    )
    conn.execute(
        "CREATE INDEX IF NOT EXISTS idx_judgments_court_cited "
        "ON judgments_metadata(court_code, cited_by_count DESC)"
    )
    conn.execute(
        "CREATE INDEX IF NOT EXISTS idx_retrieval_hits_req_rank "
        "ON query_retrieval_hits(request_id, rank_position)"
    )
    conn.execute(
        "CREATE INDEX IF NOT EXISTS idx_retrieval_hits_stance "
        "ON query_retrieval_hits(stance_label)"
    )
    conn.execute(
        "CREATE INDEX IF NOT EXISTS idx_judgment_judges_judge "
        "ON judgment_judges(judge_id)"
    )

    # --- Automated Triggers (2) ---
    conn.execute("""
        CREATE TRIGGER IF NOT EXISTS trg_after_dpo_insert
        AFTER INSERT ON dpo_feedback
        BEGIN
            INSERT INTO dpo_audit_history (
                feedback_id, event_type, query_snapshot, language_detected
            ) VALUES (
                NEW.id,
                'DPO_CORRECTION_SUBMITTED',
                NEW.query,
                CASE
                    WHEN NEW.query GLOB '*[ಅ-೿]*' THEN 'kn'
                    ELSE 'en'
                END
            );
        END
    """)

    conn.execute("""
        CREATE TRIGGER IF NOT EXISTS trg_increment_citation_on_hit
        AFTER INSERT ON query_retrieval_hits
        WHEN NEW.was_cited = 1
        BEGIN
            UPDATE judgments_metadata
            SET cited_by_count = COALESCE(cited_by_count, 0) + 1
            WHERE doc_id = NEW.doc_id;
        END
    """)

    # --- Analytical Multi-Table JOIN Views (3) ---
    conn.execute("""
        CREATE VIEW IF NOT EXISTS v_query_precedent_trace AS
        SELECT
            r.id AS request_id,
            r.ts,
            r.lang,
            r.query,
            r.route,
            r.refused,
            h.rank_position,
            h.score_type,
            h.retrieval_score,
            h.stance_label,
            h.was_cited,
            j.doc_id,
            j.case_title,
            j.citation_air,
            j.judgment_date,
            j.cited_by_count,
            c.court_code,
            c.court_name,
            c.authority_weight
        FROM request_log r
        JOIN query_retrieval_hits h ON h.request_id = r.id
        JOIN judgments_metadata j ON j.doc_id = h.doc_id
        JOIN courts_master c ON c.court_code = j.court_code
    """)

    conn.execute("""
        CREATE VIEW IF NOT EXISTS v_court_citation_analytics AS
        SELECT
            c.court_code,
            c.court_name,
            c.jurisdiction_level,
            c.authority_weight,
            COUNT(DISTINCT j.doc_id) AS judgments_indexed,
            COUNT(h.hit_id) AS total_retrievals,
            COALESCE(SUM(h.was_cited), 0) AS total_citations,
            ROUND(AVG(h.retrieval_score), 4) AS avg_retrieval_score
        FROM courts_master c
        LEFT JOIN judgments_metadata j ON j.court_code = c.court_code
        LEFT JOIN query_retrieval_hits h ON h.doc_id = j.doc_id
        GROUP BY c.court_code, c.court_name, c.jurisdiction_level, c.authority_weight
    """)

    conn.execute("""
        CREATE VIEW IF NOT EXISTS v_judgment_bench_details AS
        SELECT
            j.doc_id,
            j.case_title,
            j.citation_air,
            j.judgment_date,
            j.bench_strength,
            j.cited_by_count,
            j.primary_statute,
            c.court_code,
            c.court_name,
            c.authority_weight,
            COUNT(jj.judge_id) AS linked_judges,
            GROUP_CONCAT(jm.judge_name || ' (' || jj.opinion_role || ')', '; ') AS bench_judges
        FROM judgments_metadata j
        JOIN courts_master c ON c.court_code = j.court_code
        LEFT JOIN judgment_judges jj ON jj.doc_id = j.doc_id
        LEFT JOIN judges_master jm ON jm.judge_id = jj.judge_id
        GROUP BY j.doc_id
    """)

    conn.commit()
    return conn


def init_db() -> None:
    """Explicit startup initializer called by api.py's lifespan."""
    _connect().close()


def log_request(
    query: str,
    route: str,
    refused: bool,
    n_sources: int,
    n_cited: int,
    invalid_cites: list[int],
    score_gap: float,
    truncated: bool,
    retriever_ms: int,
    generation_ms: int,
    llm_model: str,
    lang: str = "en",
    hits: list[dict[str, Any]] | None = None,
) -> int:
    """Append a request log row and, when `hits` are supplied, upsert referenced
    documents into `judgments_metadata` and record per-document hits in
    `query_retrieval_hits`.
    """
    with _connect() as conn:
        cursor = conn.execute("""
            INSERT INTO request_log (
                ts, query, route, refused, n_sources, n_cited,
                invalid_cites, score_gap, truncated, retriever_ms,
                generation_ms, llm_model, lang
            ) VALUES (
                ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?
            )
        """, (
            time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
            query,
            route,
            int(refused),
            n_sources,
            n_cited,
            str(invalid_cites) if invalid_cites else None,
            score_gap,
            int(truncated),
            retriever_ms,
            generation_ms,
            llm_model,
            lang,
        ))
        request_id = int(cursor.lastrowid)

        if hits:
            # Collapse multiple chunks from the same doc_id within one request
            # so UNIQUE(request_id, doc_id) is preserved: keep earliest rank
            # and mark was_cited=1 if any chunk from that document was cited.
            deduped: dict[str, dict[str, Any]] = {}
            for hit in hits:
                doc_id = str(hit.get("doc_id") or "").strip()
                if not doc_id:
                    continue
                existing = deduped.get(doc_id)
                if existing is None:
                    deduped[doc_id] = dict(hit)
                else:
                    existing["was_cited"] = int(
                        bool(existing.get("was_cited")) or bool(hit.get("was_cited"))
                    )
                    if float(hit.get("retrieval_score", 0.0)) > float(existing.get("retrieval_score", 0.0)):
                        existing["retrieval_score"] = float(hit.get("retrieval_score", 0.0))

            for doc_id, hit in deduped.items():
                court_name = str(hit.get("court") or "")
                court_type = str(hit.get("court_type") or "")
                court_code = str(hit.get("court_code") or map_court_code(court_name, court_type))
                case_title = str(hit.get("title") or doc_id)
                judgment_date = str(hit.get("judgment_date") or "Unknown")
                cited_by = max(0, int(hit.get("cited_by") or 0))
                raw_score_type = str(hit.get("score_type") or "hybrid").lower()
                score_type = raw_score_type if raw_score_type in ("exact", "reranked", "hybrid") else "hybrid"
                raw_stance = str(hit.get("stance_label") or "neither").lower()
                stance_label = raw_stance if raw_stance in ("holding", "argument", "both", "neither") else "neither"
                conn.execute(
                    "INSERT OR IGNORE INTO judgments_metadata "
                    "(doc_id, case_title, court_code, judgment_date, cited_by_count) "
                    "VALUES (?, ?, ?, ?, ?)",
                    (doc_id, case_title, court_code, judgment_date, cited_by),
                )
                conn.execute(
                    "INSERT OR IGNORE INTO query_retrieval_hits "
                    "(request_id, doc_id, rank_position, score_type, "
                    "retrieval_score, stance_label, was_cited) "
                    "VALUES (?, ?, ?, ?, ?, ?, ?)",
                    (
                        request_id,
                        doc_id,
                        max(1, int(hit.get("rank_position", 1))),
                        score_type,
                        float(hit.get("retrieval_score", 0.0)),
                        stance_label,
                        int(bool(hit.get("was_cited"))),
                    ),
                )

        return request_id


def get_judges_for_docs(doc_ids: Iterable[str]) -> dict[str, list[str]]:
    """Return `{doc_id: [judge_name, ...]}` for all provided `doc_ids`."""
    unique_ids = [d for d in dict.fromkeys(doc_ids) if d]
    if not unique_ids:
        return {}
    placeholders = ",".join("?" for _ in unique_ids)
    with _connect() as conn:
        rows = conn.execute(
            f"""
            SELECT jj.doc_id, jm.judge_name
            FROM judgment_judges jj
            JOIN judges_master jm ON jm.judge_id = jj.judge_id
            WHERE jj.doc_id IN ({placeholders})
            ORDER BY
                CASE jj.opinion_role
                    WHEN 'Presiding CJI' THEN 0
                    WHEN 'Chief Justice' THEN 0
                    WHEN 'Author' THEN 1
                    WHEN 'Majority' THEN 2
                    WHEN 'Concurring' THEN 3
                    WHEN 'Dissenting' THEN 4
                    ELSE 5
                END,
                jm.judge_name ASC
            """,
            unique_ids,
        ).fetchall()
    mapping: dict[str, list[str]] = {doc_id: [] for doc_id in unique_ids}
    for doc_id, judge_name in rows:
        if judge_name not in mapping[doc_id]:
            mapping[doc_id].append(judge_name)
    return mapping


def get_audit_stats(limit: int = 12) -> dict[str, Any]:
    """Read-only analytical summary of `./data/audit.db` for `GET /audit/stats`."""
    with _connect() as conn:
        totals_row = conn.execute(
            """
            SELECT
                COUNT(*) AS total_queries,
                COALESCE(SUM(CASE WHEN COALESCE(lang, 'en') = 'en' THEN 1 ELSE 0 END), 0) AS en_queries,
                COALESCE(SUM(CASE WHEN lang = 'kn' THEN 1 ELSE 0 END), 0) AS kn_queries,
                COALESCE(SUM(CASE WHEN refused = 1 THEN 1 ELSE 0 END), 0) AS refusal_count,
                ROUND(COALESCE(AVG(retriever_ms), 0), 1) AS avg_retriever_ms,
                ROUND(COALESCE(AVG(generation_ms), 0), 1) AS avg_generation_ms
            FROM request_log
            """
        ).fetchone()

        recent_rows = conn.execute(
            """
            SELECT id, ts, COALESCE(lang, 'en') AS lang, route, query,
                   refused, n_cited, retriever_ms, generation_ms
            FROM request_log
            ORDER BY id DESC
            LIMIT ?
            """,
            (limit,),
        ).fetchall()

        top_judges_rows = conn.execute(
            """
            SELECT jm.judge_id, jm.judge_name, jm.designation, jm.court_code,
                   COUNT(jj.doc_id) AS judgment_count
            FROM judges_master jm
            JOIN judgment_judges jj ON jj.judge_id = jm.judge_id
            GROUP BY jm.judge_id, jm.judge_name, jm.designation, jm.court_code
            ORDER BY judgment_count DESC, jm.judge_name ASC
            LIMIT 10
            """
        ).fetchall()

        dpo_count = conn.execute("SELECT COUNT(*) FROM dpo_feedback").fetchone()[0]
        judgments_count = conn.execute("SELECT COUNT(*) FROM judgments_metadata").fetchone()[0]

    return {
        "totals": {
            "total_queries": int(totals_row[0] or 0),
            "en_queries": int(totals_row[1] or 0),
            "kn_queries": int(totals_row[2] or 0),
            "refusal_count": int(totals_row[3] or 0),
            "avg_retriever_ms": float(totals_row[4] or 0.0),
            "avg_generation_ms": float(totals_row[5] or 0.0),
            "dpo_feedback_count": int(dpo_count or 0),
            "judgments_indexed": int(judgments_count or 0),
        },
        "recent_requests": [
            {
                "id": r[0],
                "ts": r[1],
                "lang": r[2],
                "route": r[3] or "conceptual",
                "query": r[4],
                "refused": bool(r[5]),
                "n_cited": int(r[6] or 0),
                "retriever_ms": int(r[7] or 0),
                "generation_ms": int(r[8] or 0),
            }
            for r in recent_rows
        ],
        "top_judges": [
            {
                "judge_id": r[0],
                "judge_name": r[1],
                "designation": r[2],
                "court_code": r[3],
                "judgment_count": int(r[4] or 0),
            }
            for r in top_judges_rows
        ],
    }


def save_session(session_id: str, messages: list[dict]) -> None:
    """Save an agent conversation session to the database."""
    with _connect() as conn:
        conn.execute("""
            INSERT INTO agent_sessions (session_id, messages, updated_at)
            VALUES (?, ?, ?)
            ON CONFLICT(session_id) DO UPDATE SET
                messages=excluded.messages,
                updated_at=excluded.updated_at
        """, (
            session_id,
            json.dumps(messages),
            time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())
        ))


def load_session(session_id: str) -> list[dict] | None:
    """Load an agent conversation session from the database."""
    with _connect() as conn:
        cursor = conn.execute(
            "SELECT messages FROM agent_sessions WHERE session_id = ?",
            (session_id,)
        )
        row = cursor.fetchone()
        if row:
            return json.loads(row[0])
        return None


def log_correction(query: str, original_answer: str, corrected_answer: str) -> None:
    """Save human-in-the-loop feedback for Direct Preference Optimization (DPO)."""
    with _connect() as conn:
        conn.execute("""
            INSERT INTO dpo_feedback (query, original_answer, corrected_answer, ts)
            VALUES (?, ?, ?, ?)
        """, (
            query,
            original_answer,
            corrected_answer,
            time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())
        ))
