"""Extract judgment metadata and judge/bench rosters from data/index into ./data/audit.db.

Scans chunk index 0 (judgment preamble; falls back to chunk 1 when a long party
caption pushes the CORAM/Bench header past chunk 0) in `data/index/payloads.jsonl`
after validating `data/index/meta.json`, preserving clean judicial honorifics
(`Justice H.R. Khanna`, `Shri Vinod Kumar Meena`, `Ms. Riya Guha`, etc.) and
upserting into:
  - `judgments_metadata`
  - `judges_master`
  - `judgment_judges`

Usage:
    python scripts/populate_judges.py
    python scripts/populate_judges.py --index data/index
"""

from __future__ import annotations

import argparse
import datetime
import json
import re
from pathlib import Path

from rag.audit import _connect, extract_judge_records, init_db, map_court_code

DEFAULT_INDEX_DIR = Path("data/index")

_TITLE_DATE_RE = re.compile(
    r"\bon\s+(\d{1,2})\s+([A-Za-z]+),?\s+(\d{4})\b", re.IGNORECASE
)
_NUM_DATE_RE = re.compile(r"\b(\d{2})[./-](\d{2})[./-](\d{4})\b")
_AIR_CITE_RE = re.compile(r"\bAIR\s+\d{4}\s+[A-Z][A-Za-z]{1,12}\s+\d+\b")
_STATUTE_RE = re.compile(
    r"\b(?:"
    r"Section\s+\d+[A-Z]?(?:\s+of\s+the\s+[A-Z][A-Za-z.\s]{2,40}?(?:Act|Code|IPC|CPC|Cr\.?P\.?C\.?))?"
    r"|Order\s+\d+\s+Rule\s+\d+(?:\s+CPC)?"
    r"|Article\s+\d+[A-Z]?"
    r")\b"
)


def parse_judgment_date(title: str, text: str) -> str:
    """Parse judgment date from title ('on 24 June, 2014') or preamble text."""
    m = _TITLE_DATE_RE.search(title or "")
    if m:
        day, month, year = m.groups()
        for fmt in ("%d %B %Y", "%d %b %Y"):
            try:
                return datetime.datetime.strptime(
                    f"{day} {month} {year}", fmt
                ).strftime("%Y-%m-%d")
            except ValueError:
                continue
    m2 = _NUM_DATE_RE.search(text[:1200])
    if m2:
        d, mo, y = m2.groups()
        try:
            return datetime.date(int(y), int(mo), int(d)).isoformat()
        except ValueError:
            pass
    return "Unknown"


def make_judge_id(judge_name: str) -> str:
    slug = re.sub(r"[^a-z0-9]+", "_", judge_name.lower()).strip("_")
    return f"judge_{slug}"


def populate_from_index(index_dir: Path = DEFAULT_INDEX_DIR) -> dict[str, int]:
    """Scan `index_dir/payloads.jsonl` and upsert clean metadata & bench links."""
    meta_path = index_dir / "meta.json"
    payloads_path = index_dir / "payloads.jsonl"
    if not meta_path.exists() or not payloads_path.exists():
        raise FileNotFoundError(
            f"Index files missing in {index_dir}. Expected meta.json and payloads.jsonl."
        )

    index_meta = json.loads(meta_path.read_text())
    init_db()

    doc_chunks: dict[str, dict[int, dict]] = {}
    with payloads_path.open() as f:
        for line in f:
            row = json.loads(line)
            idx = row.get("index", 0)
            if idx <= 1:
                doc_chunks.setdefault(row["doc_id"], {})[idx] = row

    used_air_citations: set[str] = set()
    with _connect() as conn:
        # Remove previously extracted `judge_%` rows so honorific fixes
        # cleanly replace older clipped names (preserves seeded `J_*` rows).
        conn.execute("DELETE FROM judges_master WHERE judge_id LIKE 'judge_%'")

        for (existing_air,) in conn.execute(
            "SELECT citation_air FROM judgments_metadata WHERE citation_air IS NOT NULL"
        ).fetchall():
            used_air_citations.add(existing_air)

        for doc_id, chunks_by_idx in doc_chunks.items():
            primary = chunks_by_idx.get(0) or next(iter(chunks_by_idx.values()))
            meta = primary.get("metadata", {})
            chunk0_text = chunks_by_idx.get(0, {}).get("text", "")
            chunk1_text = chunks_by_idx.get(1, {}).get("text", "")

            case_title = str(meta.get("title") or doc_id).strip()
            court_name = str(meta.get("court") or "").strip()
            court_type = str(meta.get("court_type") or "").strip()
            cited_by = max(0, int(meta.get("cited_by") or 0))

            judges = extract_judge_records(chunk0_text, court_name)
            if not judges and chunk1_text:
                judges = extract_judge_records(chunk1_text, court_name)

            bench_strength = max(1, len(judges))
            court_code = map_court_code(court_name, court_type, bench_strength)
            judgment_date = parse_judgment_date(case_title, chunk0_text)

            air_match = _AIR_CITE_RE.search(chunk0_text)
            citation_air: str | None = None
            if air_match:
                candidate = re.sub(r"\s+", " ", air_match.group(0)).strip()
                if candidate not in used_air_citations:
                    citation_air = candidate
                    used_air_citations.add(candidate)

            statute_match = _STATUTE_RE.search(chunk0_text)
            primary_statute = (
                re.sub(r"\s+", " ", statute_match.group(0)).strip()
                if statute_match
                else None
            )

            conn.execute(
                """
                INSERT INTO judgments_metadata (
                    doc_id, citation_air, case_title, court_code,
                    judgment_date, bench_strength, cited_by_count, primary_statute
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
                ON CONFLICT(doc_id) DO UPDATE SET
                    citation_air = COALESCE(judgments_metadata.citation_air, excluded.citation_air),
                    case_title = excluded.case_title,
                    court_code = excluded.court_code,
                    judgment_date = COALESCE(excluded.judgment_date, judgments_metadata.judgment_date),
                    bench_strength = excluded.bench_strength,
                    cited_by_count = MAX(judgments_metadata.cited_by_count, excluded.cited_by_count),
                    primary_statute = COALESCE(excluded.primary_statute, judgments_metadata.primary_statute)
                """,
                (
                    doc_id,
                    citation_air,
                    case_title,
                    court_code,
                    judgment_date,
                    bench_strength,
                    cited_by,
                    primary_statute,
                ),
            )

            for judge_name, designation, role in judges:
                judge_id = make_judge_id(judge_name)
                conn.execute(
                    """
                    INSERT OR IGNORE INTO judges_master (
                        judge_id, judge_name, designation, court_code
                    ) VALUES (?, ?, ?, ?)
                    """,
                    (judge_id, judge_name, designation, court_code),
                )
                row_j = conn.execute(
                    "SELECT judge_id FROM judges_master WHERE judge_name = ?",
                    (judge_name,),
                ).fetchone()
                actual_judge_id = row_j[0] if row_j else judge_id
                conn.execute(
                    """
                    INSERT INTO judgment_judges (doc_id, judge_id, opinion_role)
                    VALUES (?, ?, ?)
                    ON CONFLICT(doc_id, judge_id) DO UPDATE SET
                        opinion_role = excluded.opinion_role
                    """,
                    (doc_id, actual_judge_id, role),
                )

        judgments_count = conn.execute("SELECT COUNT(*) FROM judgments_metadata").fetchone()[0]
        judges_count = conn.execute("SELECT COUNT(*) FROM judges_master").fetchone()[0]
        links_count = conn.execute("SELECT COUNT(*) FROM judgment_judges").fetchone()[0]
        conn.commit()

    return {
        "index_chunks": int(index_meta.get("count", 0)),
        "judgments": judgments_count,
        "judges": judges_count,
        "bench_links": links_count,
    }


def main() -> None:
    parser = argparse.ArgumentParser(
        description="Populate 3NF judgment metadata and judge benches in ./data/audit.db"
    )
    parser.add_argument("--index", type=Path, default=DEFAULT_INDEX_DIR)
    args = parser.parse_args()

    stats = populate_from_index(args.index)
    print(
        f"Populated ./data/audit.db from {args.index} ({stats['index_chunks']} chunks):\n"
        f"  judgments_metadata : {stats['judgments']}\n"
        f"  judges_master      : {stats['judges']}\n"
        f"  judgment_judges    : {stats['bench_links']}"
    )


if __name__ == "__main__":
    main()
