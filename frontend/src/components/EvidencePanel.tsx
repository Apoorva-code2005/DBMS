"use client";

import { motion, AnimatePresence } from "framer-motion";
import {
  ExternalLink,
  Search,
  X,
  Gavel,
  ChevronDown,
  ChevronUp,
  Filter,
} from "lucide-react";
import { useState, useMemo, useEffect, useRef } from "react";
import {
  SourceMeta,
  CourtTierKey,
  StanceFilterKey,
  classifyCourtTier,
  normalizeStanceBucket,
} from "@/types/research";

interface Props {
  sources: SourceMeta[];
  isLoading: boolean;
  sourceCount: number;
  activeCourtFilter?: string | null;
  activeJudgeFilter?: string | null;
  onClearActiveFilter?: () => void;
  onSelectJudge?: (judgeName: string) => void;
  selectedCourtTiers?: CourtTierKey[];
  stanceFilter?: StanceFilterKey;
  highlightedSourceId?: number | null;
}

function getAuthorityTier(court: string): "supreme" | "high" | "tribunal" {
  const c = (court || "").toLowerCase();
  if (c.includes("supreme")) return "supreme";
  if (c.includes("high court")) return "high";
  return "tribunal";
}

const AUTHORITY_CONFIG = {
  supreme: {
    label: "Supreme Court",
    colorValue: "#EAB308",
    barColorValue: "#EAB308",
    bars: 3,
  },
  high: {
    label: "High Court",
    colorValue: "#429B6C",
    barColorValue: "#429B6C",
    bars: 2,
  },
  tribunal: {
    label: "Tribunal / District",
    colorValue: "#A09F95",
    barColorValue: "#71717A",
    bars: 1,
  },
};

const STANCE_BADGE: Record<
  string,
  { label: string; color: string; bg: string; border: string }
> = {
  holding: {
    label: "Holding",
    color: "#34D399",
    bg: "rgba(16, 185, 129, 0.14)",
    border: "rgba(16, 185, 129, 0.35)",
  },
  both: {
    label: "Holding + Arg",
    color: "#34D399",
    bg: "rgba(16, 185, 129, 0.14)",
    border: "rgba(16, 185, 129, 0.35)",
  },
  argument: {
    label: "Argument",
    color: "#FBBF24",
    bg: "rgba(245, 158, 11, 0.14)",
    border: "rgba(245, 158, 11, 0.35)",
  },
  neither: {
    label: "Procedural",
    color: "#94A3B8",
    bg: "rgba(148, 163, 184, 0.12)",
    border: "rgba(148, 163, 184, 0.28)",
  },
};

function CitationCard({
  source,
  isHighlighted,
  onSelectJudge,
}: {
  source: SourceMeta;
  isHighlighted: boolean;
  onSelectJudge?: (judgeName: string) => void;
}) {
  const [expanded, setExpanded] = useState(false);
  const cardRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (isHighlighted && cardRef.current) {
      cardRef.current.scrollIntoView({ behavior: "smooth", block: "nearest" });
    }
  }, [isHighlighted]);

  const tier = getAuthorityTier(source.court);
  const cfg = AUTHORITY_CONFIG[tier];
  const stanceKey = (source.stance || "neither").toLowerCase();
  const stance = STANCE_BADGE[stanceKey] || STANCE_BADGE.neither;
  const notCited = source.cited === false;

  return (
    <motion.div
      ref={cardRef}
      initial={{ opacity: 0, y: 10 }}
      animate={{ opacity: notCited && !isHighlighted ? 0.62 : 1, y: 0 }}
      transition={{ duration: 0.25 }}
      className="rounded-xl transition-all"
      style={{
        flexShrink: 0,
        backgroundColor: "#121317",
        border: isHighlighted
          ? "1px solid rgba(234, 179, 8, 0.85)"
          : tier === "supreme"
          ? "1px solid rgba(234, 179, 8, 0.25)"
          : "1px solid rgba(255, 255, 255, 0.08)",
        boxShadow: isHighlighted
          ? "0 0 0 2px rgba(234, 179, 8, 0.22), 0 12px 28px rgba(0,0,0,0.6)"
          : "0 4px 16px rgba(0, 0, 0, 0.3)",
        padding: "0.95rem 1rem",
      }}
      title={notCited ? "Retrieved, but not cited in the answer" : undefined}
    >
      {/* Separated Uppercase Court Header */}
      <div
        className="flex items-start justify-between border-b border-white/[0.06]"
        style={{ gap: "0.5rem", paddingBottom: "0.6rem", marginBottom: "0.65rem" }}
      >
        <div className="flex items-center min-w-0" style={{ gap: "0.5rem" }}>
          <div className="flex items-end shrink-0" style={{ gap: "2px" }}>
            {[1, 2, 3].map((bar) => (
              <div
                key={bar}
                style={{
                  width: "3px",
                  borderRadius: "9999px",
                  height: `${bar * 4 + 3}px`,
                  backgroundColor:
                    bar <= cfg.bars
                      ? cfg.barColorValue
                      : "rgba(255, 255, 255, 0.12)",
                }}
              />
            ))}
          </div>
          <span
            className="text-[10px] font-mono font-semibold uppercase tracking-[0.14em] truncate"
            style={{ color: cfg.colorValue }}
          >
            {source.court || cfg.label}
          </span>
        </div>

        <div className="flex items-center shrink-0" style={{ gap: "0.35rem" }}>
          {typeof source.authority_weight === "number" && (
            <span
              className="font-mono text-[10px] rounded border"
              style={{
                padding: "0.1rem 0.35rem",
                backgroundColor: "rgba(234, 179, 8, 0.1)",
                borderColor: "rgba(234, 179, 8, 0.28)",
                color: "#FACC15",
              }}
            >
              {source.authority_weight.toFixed(2)}×
            </span>
          )}
          <span
            className="font-mono text-[10px] font-semibold rounded"
            style={{
              padding: "0.12rem 0.42rem",
              backgroundColor: "rgba(50, 86, 150, 0.28)",
              border: "1px solid rgba(88, 130, 199, 0.38)",
              color: "#A3C2F0",
            }}
          >
            [{source.index}]
          </span>
        </div>
      </div>

      {/* Case Title */}
      <div
        className="flex items-start justify-between"
        style={{ gap: "0.5rem", marginBottom: "0.6rem" }}
      >
        {source.url ? (
          <a
            href={source.url}
            target="_blank"
            rel="noopener noreferrer"
            className="font-serif text-[0.9rem] leading-snug hover:text-amber-300 transition-colors flex-1 min-w-0"
            style={{ color: "#F4F2EB", textDecoration: "none" }}
          >
            {source.title || "Untitled Document"}
          </a>
        ) : (
          <h3
            className="font-serif text-[0.9rem] leading-snug flex-1 min-w-0 font-normal"
            style={{ color: "#F4F2EB" }}
          >
            {source.title || "Untitled Document"}
          </h3>
        )}
        {source.url && (
          <a
            href={source.url}
            target="_blank"
            rel="noopener noreferrer"
            aria-label="Open primary judgment"
            className="text-zinc-500 hover:text-amber-400 shrink-0 transition-colors"
            style={{ marginTop: "0.15rem" }}
          >
            <ExternalLink size={12} />
          </a>
        )}
      </div>

      {/* Distinct JUDGE pills */}
      {source.judges && source.judges.length > 0 && (
        <div
          className="flex flex-wrap items-center"
          style={{ gap: "0.35rem", marginBottom: "0.65rem" }}
        >
          {source.judges.map((judge) => (
            <button
              key={judge}
              type="button"
              onClick={() => onSelectJudge?.(judge)}
              className="inline-flex items-center rounded-md border text-[11px] font-mono transition-colors cursor-pointer hover:border-amber-400/70"
              style={{
                gap: "0.3rem",
                padding: "0.18rem 0.48rem",
                backgroundColor: "rgba(234, 179, 8, 0.08)",
                borderColor: "rgba(234, 179, 8, 0.25)",
                color: "#F3E8C8",
              }}
              title={`Filter evidence by ${judge}`}
            >
              <Gavel size={10} className="text-amber-400 shrink-0" />
              <span className="text-[9px] uppercase tracking-wider text-amber-400/90 font-semibold">
                JUDGE:
              </span>
              <span className="truncate max-w-[180px]">{judge}</span>
            </button>
          ))}
        </div>
      )}

      {/* Stance + Authority signals */}
      <div
        className="flex items-center flex-wrap"
        style={{ gap: "0.45rem", marginBottom: source.text ? "0.6rem" : "0" }}
      >
        <span
          className="text-[10px] font-mono font-semibold uppercase tracking-wider rounded border"
          style={{
            padding: "0.14rem 0.45rem",
            color: stance.color,
            backgroundColor: stance.bg,
            borderColor: stance.border,
          }}
        >
          {stance.label}
        </span>

        {typeof source.cited_by === "number" && (
          <span className="text-[11px] font-mono text-zinc-400">
            cited by {source.cited_by}
          </span>
        )}

        {source.cited === true && (
          <span className="text-[10px] font-mono uppercase tracking-wider text-emerald-400 font-semibold ml-auto">
            ● Cited
          </span>
        )}
      </div>

      {/* Expandable chunk excerpt */}
      {source.text && (
        <div
          className="border-t border-white/[0.06]"
          style={{ paddingTop: "0.5rem" }}
        >
          <button
            type="button"
            onClick={() => setExpanded((v) => !v)}
            className="flex items-center text-[11px] font-mono text-zinc-400 hover:text-amber-400 transition-colors cursor-pointer bg-transparent border-none"
            style={{ gap: "0.3rem" }}
          >
            {expanded ? <ChevronUp size={12} /> : <ChevronDown size={12} />}
            {expanded ? "Hide chunk excerpt" : "Inspect chunk excerpt"}
          </button>

          <AnimatePresence>
            {expanded && (
              <motion.div
                initial={{ opacity: 0, height: 0 }}
                animate={{ opacity: 1, height: "auto" }}
                exit={{ opacity: 0, height: 0 }}
                className="overflow-hidden"
              >
                <p
                  className="text-[11.5px] leading-relaxed text-zinc-300 rounded-lg border border-white/10 font-sans whitespace-pre-wrap break-words"
                  style={{
                    marginTop: "0.5rem",
                    padding: "0.65rem 0.75rem",
                    backgroundColor: "#0B0C0E",
                    maxHeight: "220px",
                    overflowY: "auto",
                  }}
                >
                  {source.text}
                </p>
              </motion.div>
            )}
          </AnimatePresence>
        </div>
      )}
    </motion.div>
  );
}

function SkeletonCard({ delay }: { delay: number }) {
  return (
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      transition={{ delay }}
      className="rounded-xl border border-white/10"
      style={{
        padding: "1rem",
        backgroundColor: "#121317",
        flexShrink: 0,
      }}
    >
      <div
        className="h-2.5 w-32 rounded bg-zinc-800 animate-pulse"
        style={{ marginBottom: "0.75rem" }}
      />
      <div
        className="h-3.5 w-full rounded bg-zinc-800 animate-pulse"
        style={{ marginBottom: "0.45rem" }}
      />
      <div className="h-3.5 w-4/5 rounded bg-zinc-800 animate-pulse" />
    </motion.div>
  );
}

export function EvidencePanel({
  sources,
  isLoading,
  sourceCount,
  activeCourtFilter,
  activeJudgeFilter,
  onClearActiveFilter,
  onSelectJudge,
  selectedCourtTiers,
  stanceFilter = "all",
  highlightedSourceId,
}: Props) {
  const [searchTerm, setSearchTerm] = useState("");

  // Stance composition across all retrieved sources
  const stanceStats = useMemo(() => {
    const counts = { holding: 0, argument: 0, procedural: 0 };
    for (const s of sources) {
      const bucket = normalizeStanceBucket(s.stance);
      counts[bucket] += 1;
    }
    const total = Math.max(1, sources.length);
    return {
      ...counts,
      total: sources.length,
      holdingPct: Math.round((counts.holding / total) * 100),
      argumentPct: Math.round((counts.argument / total) * 100),
      proceduralPct: Math.round((counts.procedural / total) * 100),
    };
  }, [sources]);

  const filteredSources = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    return sources.filter((src) => {
      if (
        activeCourtFilter &&
        (src.court || "Unspecified Court").toLowerCase() !==
          activeCourtFilter.toLowerCase()
      ) {
        return false;
      }
      if (activeJudgeFilter) {
        const hasJudge = (src.judges || []).some(
          (j) => j.toLowerCase() === activeJudgeFilter.toLowerCase()
        );
        if (!hasJudge) return false;
      }
      if (selectedCourtTiers && selectedCourtTiers.length > 0 && selectedCourtTiers.length < 4) {
        const tier = classifyCourtTier(
          src.court,
          src.authority_weight,
          src.judges?.length
        );
        if (!selectedCourtTiers.includes(tier)) return false;
      }
      if (stanceFilter && stanceFilter !== "all") {
        if (normalizeStanceBucket(src.stance) !== stanceFilter) return false;
      }
      if (q) {
        const haystack = [
          src.title,
          src.court,
          ...(src.judges || []),
          src.text || "",
          src.stance || "",
        ]
          .join(" ")
          .toLowerCase();
        if (!haystack.includes(q)) return false;
      }
      return true;
    });
  }, [
    sources,
    activeCourtFilter,
    activeJudgeFilter,
    selectedCourtTiers,
    stanceFilter,
    searchTerm,
  ]);

  const hasActiveBanner = Boolean(activeJudgeFilter || activeCourtFilter);

  return (
    <div
      className="flex flex-col h-full"
      style={{ backgroundColor: "#0E0F12" }}
    >
      {/* Header */}
      <div
        className="border-b border-white/10 flex flex-col"
        style={{ padding: "0.9rem 1rem", gap: "0.75rem", backgroundColor: "#0B0C0E" }}
      >
        <div className="flex items-center justify-between">
          <div className="flex items-center" style={{ gap: "0.5rem" }}>
            <h2 className="text-[11px] font-mono uppercase tracking-[0.18em] font-semibold text-zinc-300">
              Evidence &amp; Stance Inspector
            </h2>
          </div>
          {sourceCount > 0 && (
            <span className="text-[10px] font-mono text-amber-400">
              {filteredSources.length === sourceCount
                ? `${sourceCount} sources`
                : `${filteredSources.length} / ${sourceCount}`}
            </span>
          )}
        </div>

        {/* Dismissible Gold Filter Banner */}
        <AnimatePresence>
          {hasActiveBanner && (
            <motion.div
              initial={{ opacity: 0, y: -6 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -6 }}
              className="flex items-center justify-between rounded-lg border border-amber-500/45 text-xs"
              style={{
                padding: "0.45rem 0.65rem",
                gap: "0.5rem",
                backgroundColor: "rgba(234, 179, 8, 0.14)",
                color: "#FDE68A",
              }}
            >
              <div className="flex items-center min-w-0" style={{ gap: "0.4rem" }}>
                <Filter size={12} className="text-amber-400 shrink-0" />
                <span className="truncate font-mono text-[11px]">
                  {activeJudgeFilter
                    ? `Filtered by Judge: ${activeJudgeFilter}`
                    : `Filtered by Court: ${activeCourtFilter}`}
                </span>
              </div>
              <button
                type="button"
                onClick={onClearActiveFilter}
                aria-label="Clear filter"
                className="flex items-center justify-center rounded hover:bg-amber-500/20 text-amber-300 cursor-pointer bg-transparent border-none shrink-0"
                style={{ width: "20px", height: "20px" }}
              >
                <X size={13} />
              </button>
            </motion.div>
          )}
        </AnimatePresence>

        {/* Stance Composition Bar */}
        {stanceStats.total > 0 && (
          <div className="flex flex-col" style={{ gap: "0.35rem" }}>
            <div
              className="w-full rounded-full overflow-hidden flex"
              style={{
                height: "6px",
                backgroundColor: "rgba(255,255,255,0.06)",
                gap: "1px",
              }}
            >
              {stanceStats.holding > 0 && (
                <div
                  style={{
                    width: `${stanceStats.holdingPct}%`,
                    backgroundColor: "#34D399",
                  }}
                  title={`Holding: ${stanceStats.holding}`}
                />
              )}
              {stanceStats.argument > 0 && (
                <div
                  style={{
                    width: `${stanceStats.argumentPct}%`,
                    backgroundColor: "#FBBF24",
                  }}
                  title={`Argument: ${stanceStats.argument}`}
                />
              )}
              {stanceStats.procedural > 0 && (
                <div
                  style={{
                    width: `${stanceStats.proceduralPct}%`,
                    backgroundColor: "#64748B",
                  }}
                  title={`Procedural: ${stanceStats.procedural}`}
                />
              )}
            </div>
            <div className="flex items-center justify-between text-[10px] font-mono">
              <span style={{ color: "#34D399" }}>
                Holding {stanceStats.holdingPct}% ({stanceStats.holding})
              </span>
              <span style={{ color: "#FBBF24" }}>
                Arg {stanceStats.argumentPct}% ({stanceStats.argument})
              </span>
              <span style={{ color: "#94A3B8" }}>
                Proc {stanceStats.proceduralPct}% ({stanceStats.procedural})
              </span>
            </div>
          </div>
        )}

        {/* Built-in Keyword / Judge Search */}
        <div
          className="flex items-center rounded-lg border border-white/10 focus-within:border-amber-500/45 transition-colors"
          style={{
            padding: "0.42rem 0.65rem",
            gap: "0.45rem",
            backgroundColor: "#121317",
          }}
        >
          <Search size={13} className="text-zinc-500 shrink-0" />
          <input
            type="text"
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            placeholder="Search cases, judges, or excerpts..."
            className="flex-1 bg-transparent border-none outline-none text-xs text-zinc-200 placeholder:text-zinc-500"
          />
          {searchTerm && (
            <button
              type="button"
              onClick={() => setSearchTerm("")}
              className="text-zinc-500 hover:text-zinc-200 cursor-pointer bg-transparent border-none"
            >
              <X size={12} />
            </button>
          )}
        </div>
      </div>

      {/* Scrollable Precedent Cards */}
      <div
        className="flex-1 overflow-y-auto flex flex-col"
        style={{ padding: "0.9rem 1rem", gap: "0.75rem" }}
      >
        {isLoading && sources.length === 0 ? (
          [0, 0.08, 0.16].map((d, i) => <SkeletonCard key={`sk-${i}`} delay={d} />)
        ) : filteredSources.length > 0 ? (
          filteredSources.map((src) => (
            <CitationCard
              key={`src-${src.index}`}
              source={src}
              isHighlighted={highlightedSourceId === src.index}
              onSelectJudge={onSelectJudge}
            />
          ))
        ) : sources.length > 0 ? (
          <div
            className="rounded-xl border border-white/10 text-center text-xs text-zinc-400"
            style={{ padding: "1.5rem 1rem", backgroundColor: "#121317" }}
          >
            <p style={{ marginBottom: "0.5rem" }}>
              No retrieved precedents match the active filters.
            </p>
            {(hasActiveBanner || searchTerm) && (
              <button
                type="button"
                onClick={() => {
                  setSearchTerm("");
                  onClearActiveFilter?.();
                }}
                className="text-amber-400 hover:underline font-mono text-[11px] cursor-pointer bg-transparent border-none"
              >
                Reset evidence filters
              </button>
            )}
          </div>
        ) : (
          <div
            className="text-center text-xs text-zinc-500 font-mono"
            style={{ padding: "2rem 1rem" }}
          >
            Retrieved precedents will appear here with court hierarchy weights,
            bench judges, and stance labels.
          </div>
        )}
      </div>

      {/* Footer legend */}
      <div
        className="border-t border-white/10 flex items-center justify-between text-[10px] font-mono text-zinc-500"
        style={{ padding: "0.6rem 1rem", backgroundColor: "#0B0C0E" }}
      >
        <span style={{ color: "#EAB308" }}>■ SC 1.00</span>
        <span style={{ color: "#429B6C" }}>■ HC 0.85/0.75</span>
        <span style={{ color: "#94A3B8" }}>■ TRIB 0.60</span>
      </div>
    </div>
  );
}
