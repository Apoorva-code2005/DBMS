"use client";

import React, { useMemo, useState } from "react";
import { ArrowUpDown, ExternalLink, Gavel } from "lucide-react";
import { SourceMeta, normalizeStanceBucket } from "@/types/research";

type SortKey = "index" | "authority_weight" | "cited_by" | "score" | "stance";

interface PrecedentMatrixProps {
  sources: SourceMeta[];
  onSelectSource?: (sourceIndex: number) => void;
  onFilterByJudge?: (judgeName: string) => void;
  onFilterByCourt?: (courtName: string) => void;
}

const STANCE_PILL: Record<
  "holding" | "argument" | "procedural",
  { label: string; color: string; bg: string }
> = {
  holding: {
    label: "Holding",
    color: "#34D399",
    bg: "rgba(16, 185, 129, 0.14)",
  },
  argument: {
    label: "Argument",
    color: "#FBBF24",
    bg: "rgba(245, 158, 11, 0.14)",
  },
  procedural: {
    label: "Procedural",
    color: "#94A3B8",
    bg: "rgba(148, 163, 184, 0.12)",
  },
};

export function PrecedentMatrix({
  sources,
  onSelectSource,
  onFilterByJudge,
  onFilterByCourt,
}: PrecedentMatrixProps) {
  const [sortKey, setSortKey] = useState<SortKey>("index");
  const [sortAsc, setSortAsc] = useState(true);

  const toggleSort = (key: SortKey) => {
    if (sortKey === key) {
      setSortAsc((prev) => !prev);
    } else {
      setSortKey(key);
      setSortAsc(key === "index");
    }
  };

  const sorted = useMemo(() => {
    const copy = [...sources];
    copy.sort((a, b) => {
      let cmp = 0;
      if (sortKey === "index") {
        cmp = a.index - b.index;
      } else if (sortKey === "authority_weight") {
        cmp = (a.authority_weight ?? 0.7) - (b.authority_weight ?? 0.7);
      } else if (sortKey === "cited_by") {
        cmp = (a.cited_by ?? 0) - (b.cited_by ?? 0);
      } else if (sortKey === "score") {
        cmp = (a.score ?? 0) - (b.score ?? 0);
      } else if (sortKey === "stance") {
        cmp = normalizeStanceBucket(a.stance).localeCompare(
          normalizeStanceBucket(b.stance)
        );
      }
      return sortAsc ? cmp : -cmp;
    });
    return copy;
  }, [sources, sortKey, sortAsc]);

  if (sources.length === 0) {
    return (
      <div
        className="rounded-xl border border-white/10 text-center text-xs font-mono text-zinc-500"
        style={{ padding: "2.5rem 1rem", backgroundColor: "#121317" }}
      >
        Submit a legal query to populate the Precedent &amp; Bench Matrix.
      </div>
    );
  }

  const headerBtnStyle: React.CSSProperties = {
    display: "inline-flex",
    alignItems: "center",
    gap: "0.3rem",
    background: "transparent",
    border: "none",
    color: "inherit",
    fontFamily: "var(--font-mono)",
    fontSize: "10px",
    textTransform: "uppercase",
    letterSpacing: "0.12em",
    cursor: "pointer",
    whiteSpace: "nowrap",
  };

  return (
    <div
      className="rounded-xl border border-white/10 overflow-hidden"
      style={{ backgroundColor: "#121317" }}
    >
      <div className="overflow-x-auto">
        <table className="w-full border-collapse text-left">
          <thead>
            <tr
              className="border-b border-white/10 text-zinc-400"
              style={{ backgroundColor: "#0B0C0E" }}
            >
              <th style={{ padding: "0.75rem 0.85rem" }}>
                <button
                  type="button"
                  onClick={() => toggleSort("index")}
                  style={headerBtnStyle}
                >
                  Rank <ArrowUpDown size={11} />
                </button>
              </th>
              <th
                style={{
                  padding: "0.75rem 0.85rem",
                  fontFamily: "var(--font-mono)",
                  fontSize: "10px",
                  textTransform: "uppercase",
                  letterSpacing: "0.12em",
                }}
              >
                Case / Citation
              </th>
              <th style={{ padding: "0.75rem 0.85rem" }}>
                <button
                  type="button"
                  onClick={() => toggleSort("authority_weight")}
                  style={headerBtnStyle}
                >
                  Court &amp; Weight <ArrowUpDown size={11} />
                </button>
              </th>
              <th
                style={{
                  padding: "0.75rem 0.85rem",
                  fontFamily: "var(--font-mono)",
                  fontSize: "10px",
                  textTransform: "uppercase",
                  letterSpacing: "0.12em",
                }}
              >
                Bench Judges
              </th>
              <th style={{ padding: "0.75rem 0.85rem" }}>
                <button
                  type="button"
                  onClick={() => toggleSort("stance")}
                  style={headerBtnStyle}
                >
                  Stance <ArrowUpDown size={11} />
                </button>
              </th>
              <th style={{ padding: "0.75rem 0.85rem" }}>
                <button
                  type="button"
                  onClick={() => toggleSort("cited_by")}
                  style={headerBtnStyle}
                >
                  cited_by <ArrowUpDown size={11} />
                </button>
              </th>
              <th style={{ padding: "0.75rem 0.85rem" }}>
                <button
                  type="button"
                  onClick={() => toggleSort("score")}
                  style={headerBtnStyle}
                >
                  Score <ArrowUpDown size={11} />
                </button>
              </th>
            </tr>
          </thead>

          <tbody className="divide-y divide-white/[0.06] text-xs">
            {sorted.map((src) => {
              const bucket = normalizeStanceBucket(src.stance);
              const pill = STANCE_PILL[bucket];
              return (
                <tr
                  key={src.index}
                  onClick={() => onSelectSource?.(src.index)}
                  className="hover:bg-white/[0.03] transition-colors cursor-pointer"
                >
                  <td style={{ padding: "0.75rem 0.85rem", verticalAlign: "top" }}>
                    <span
                      className="font-mono text-[11px] font-semibold rounded"
                      style={{
                        padding: "0.15rem 0.45rem",
                        backgroundColor: "rgba(50, 86, 150, 0.28)",
                        color: "#A3C2F0",
                      }}
                    >
                      [{src.index}]
                    </span>
                  </td>

                  <td
                    style={{
                      padding: "0.75rem 0.85rem",
                      verticalAlign: "top",
                      minWidth: "220px",
                      maxWidth: "300px",
                    }}
                  >
                    <div className="flex items-start" style={{ gap: "0.4rem" }}>
                      <span
                        className="font-serif text-[13px] leading-snug"
                        style={{ color: "#F4F2EB" }}
                      >
                        {src.title || "Untitled Document"}
                      </span>
                      {src.url && (
                        <a
                          href={src.url}
                          target="_blank"
                          rel="noopener noreferrer"
                          onClick={(e) => e.stopPropagation()}
                          className="text-zinc-500 hover:text-amber-400 shrink-0"
                        >
                          <ExternalLink size={12} />
                        </a>
                      )}
                    </div>
                    {src.cited === true && (
                      <span className="inline-block text-[9px] font-mono uppercase tracking-wider text-emerald-400">
                        ● Cited in synthesis
                      </span>
                    )}
                  </td>

                  <td
                    style={{
                      padding: "0.75rem 0.85rem",
                      verticalAlign: "top",
                      minWidth: "155px",
                    }}
                  >
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onFilterByCourt?.(src.court || "Unspecified Court");
                      }}
                      className="text-left hover:text-amber-300 transition-colors cursor-pointer bg-transparent border-none block"
                      style={{ color: "#D4D3C7", fontSize: "12px" }}
                    >
                      {src.court || "Unspecified Court"}
                    </button>
                    {typeof src.authority_weight === "number" && (
                      <span
                        className="inline-block font-mono text-[10px] rounded border border-amber-500/35 text-amber-400"
                        style={{
                          marginTop: "0.25rem",
                          padding: "0.08rem 0.35rem",
                          backgroundColor: "rgba(234, 179, 8, 0.1)",
                        }}
                      >
                        weight {src.authority_weight.toFixed(2)}
                      </span>
                    )}
                  </td>

                  <td
                    style={{
                      padding: "0.75rem 0.85rem",
                      verticalAlign: "top",
                      minWidth: "165px",
                    }}
                  >
                    {src.judges && src.judges.length > 0 ? (
                      <div className="flex flex-wrap" style={{ gap: "0.3rem" }}>
                        {src.judges.map((j) => (
                          <button
                            key={j}
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              onFilterByJudge?.(j);
                            }}
                            className="inline-flex items-center rounded border border-amber-500/25 text-[10px] font-mono hover:border-amber-400 transition-colors cursor-pointer"
                            style={{
                              gap: "0.25rem",
                              padding: "0.12rem 0.4rem",
                              backgroundColor: "rgba(234, 179, 8, 0.08)",
                              color: "#F3E8C8",
                            }}
                          >
                            <Gavel size={9} className="text-amber-400" />
                            {j}
                          </button>
                        ))}
                      </div>
                    ) : (
                      <span className="text-[11px] font-mono text-zinc-500">
                        —
                      </span>
                    )}
                  </td>

                  <td style={{ padding: "0.75rem 0.85rem", verticalAlign: "top" }}>
                    <span
                      className="inline-block rounded text-[10px] font-mono uppercase font-semibold"
                      style={{
                        padding: "0.15rem 0.45rem",
                        color: pill.color,
                        backgroundColor: pill.bg,
                      }}
                    >
                      {pill.label}
                    </span>
                  </td>

                  <td
                    className="font-mono text-zinc-300"
                    style={{ padding: "0.75rem 0.85rem", verticalAlign: "top" }}
                  >
                    {typeof src.cited_by === "number" ? src.cited_by : 0}
                  </td>

                  <td
                    className="font-mono"
                    style={{ padding: "0.75rem 0.85rem", verticalAlign: "top" }}
                  >
                    <div className="text-amber-300">
                      {typeof src.score === "number" ? src.score.toFixed(3) : "—"}
                    </div>
                    {src.score_type && (
                      <div className="text-[9px] uppercase text-zinc-500">
                        {src.score_type}
                      </div>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}

