"use client";

import React, {
  useState,
  useRef,
  useCallback,
  useEffect,
  useMemo,
} from "react";
import Link from "next/link";
import { AnimatePresence, motion } from "framer-motion";
import {
  SearchIcon,
  Landmark,
  Scale,
  ScrollText,
  Shield,
  Database,
  Gavel,
  ChevronDown,
  RotateCcw,
  PanelLeft,
  X,
  Clock,
  Layers,
  Table2,
  FileText,
  Sparkles,
  History,
  Send,
} from "lucide-react";

import { EvidencePanel } from "@/components/EvidencePanel";
import { AnswerCanvas } from "@/components/AnswerCanvas";
import { RatioWordmark } from "@/components/RatioWordmark";
import { AgentThought } from "@/components/AgentTerminal";
import { AuditDrawer } from "@/components/AuditDrawer";
import { PipelineTraceView } from "@/components/PipelineTraceView";
import { PrecedentMatrix } from "@/components/PrecedentMatrix";
import {
  API_BASE,
  AuditStatsResponse,
  CourtSummaryItem,
  CourtTierKey,
  JudgeSummaryItem,
  LangMode,
  SourceMeta,
  StanceFilterKey,
} from "@/types/research";

type AppState = "idle" | "searching" | "complete";
type CenterTab = "synthesis" | "trace" | "matrix";

const LANG_OPTIONS: { value: LangMode; label: string }[] = [
  { value: "auto", label: "Auto" },
  { value: "en", label: "English" },
  { value: "kn", label: "ಕನ್ನಡ" },
];

const KANNADA_SCRIPT_RE = /[\u0C80-\u0CFF]/;

const COURT_TIERS: { key: CourtTierKey; label: string; weight: string }[] = [
  { key: "SC", label: "Supreme Court", weight: "1.00" },
  { key: "HC_DB", label: "High Court DB", weight: "0.85" },
  { key: "HC_SB", label: "High Court SB", weight: "0.75" },
  { key: "TRIB", label: "Tribunal / Dist.", weight: "0.60" },
];

const STANCE_OPTIONS: { key: StanceFilterKey; label: string }[] = [
  { key: "all", label: "All" },
  { key: "holding", label: "Holding" },
  { key: "argument", label: "Argument" },
  { key: "procedural", label: "Procedural" },
];

const BILINGUAL_QUICK_QUERIES: {
  label: string;
  query: string;
  langBadge: "EN" | "KN";
}[] = [
  {
    label: "Section 139 NI Act Presumption",
    query:
      "How can an accused rebut the statutory presumption under Section 139 of the NI Act?",
    langBadge: "EN",
  },
  {
    label: "Promissory Estoppel vs State",
    query: "Does promissory estoppel apply against the State?",
    langBadge: "EN",
  },
  {
    label: "Exact Citation Lookup (AIR)",
    query: "What did the Supreme Court hold in AIR 1974 SC 224?",
    langBadge: "EN",
  },
  {
    label: "ಸೆಕ್ಷನ್ 139 NI Act ಊಹೆ (ಕನ್ನಡ)",
    query:
      "Negotiable Instruments Act ಸೆಕ್ಷನ್ 139 ಅಡಿಯಲ್ಲಿನ ಕಾನೂನು ಊಹೆಯನ್ನು ಆರೋಪಿಯು ಹೇಗೆ ನಿರಾಕರಿಸಬಹುದು?",
    langBadge: "KN",
  },
  {
    label: "ಮಧ್ಯಂತರ ತಡೆಯಾಜ್ಞೆ (Order 39 CPC)",
    query:
      "Order 39 Rule 1 CPC ಅಡಿಯಲ್ಲಿ ತಾತ್ಕಾಲಿಕ ತಡೆಯಾಜ್ಞೆ (temporary injunction) ನೀಡಲು ಯಾವ ಮಾನದಂಡಗಳಿವೆ?",
    langBadge: "KN",
  },
];

function LanguageToggle({
  lang,
  onChange,
}: {
  lang: LangMode;
  onChange: (mode: LangMode) => void;
}) {
  return (
    <div
      role="radiogroup"
      aria-label="Response language"
      style={{
        display: "inline-flex",
        alignItems: "center",
        padding: "0.18rem",
        borderRadius: "0.55rem",
        background: "#121317",
        border: "1px solid rgba(255, 255, 255, 0.1)",
        gap: "0.15rem",
        flexShrink: 0,
      }}
    >
      {LANG_OPTIONS.map((opt) => {
        const active = lang === opt.value;
        return (
          <button
            key={opt.value}
            type="button"
            role="radio"
            aria-checked={active}
            onClick={() => onChange(opt.value)}
            style={{
              padding: "0.28rem 0.62rem",
              borderRadius: "0.4rem",
              border: "none",
              cursor: "pointer",
              fontSize: "0.72rem",
              fontWeight: active ? 600 : 400,
              fontFamily: "var(--font-sans)",
              color: active ? "#0B0C0E" : "#A09F95",
              background: active ? "#EAB308" : "transparent",
              transition: "all 0.15s ease",
              whiteSpace: "nowrap",
            }}
          >
            {opt.label}
          </button>
        );
      })}
    </div>
  );
}

export default function ResearchWorkbenchPage() {
  const [query, setQuery] = useState("");
  const [submittedQuery, setSubmittedQuery] = useState("");
  const [appState, setAppState] = useState<AppState>("idle");
  const [statusText, setStatusText] = useState("");
  const [answer, setAnswer] = useState("");
  const [englishAnswer, setEnglishAnswer] = useState<string | null>(null);
  const [sources, setSources] = useState<SourceMeta[]>([]);
  const [courtsSummary, setCourtsSummary] = useState<CourtSummaryItem[]>([]);
  const [judgesSummary, setJudgesSummary] = useState<JudgeSummaryItem[]>([]);
  const [thoughts, setThoughts] = useState<AgentThought[]>([]);
  const [refused, setRefused] = useState(false);
  const [lang, setLang] = useState<LangMode>("auto");
  const [resolvedLang, setResolvedLang] = useState<"en" | "kn">("en");
  const [routeUsed, setRouteUsed] = useState<string>("conceptual");
  const [retrieverMs, setRetrieverMs] = useState<number>(0);
  const [generationMs, setGenerationMs] = useState<number>(0);

  // Workbench UI state
  const [centerTab, setCenterTab] = useState<CenterTab>("synthesis");
  const [activeTopDropdown, setActiveTopDropdown] = useState<
    "courts" | "judges" | null
  >(null);
  const [activeCourtFilter, setActiveCourtFilter] = useState<string | null>(
    null
  );
  const [activeJudgeFilter, setActiveJudgeFilter] = useState<string | null>(
    null
  );
  const [selectedCourtTiers, setSelectedCourtTiers] = useState<CourtTierKey[]>([
    "SC",
    "HC_DB",
    "HC_SB",
    "TRIB",
  ]);
  const [stanceFilter, setStanceFilter] = useState<StanceFilterKey>("all");
  const [highlightedSourceId, setHighlightedSourceId] = useState<number | null>(
    null
  );
  const [mobileSidebarOpen, setMobileSidebarOpen] = useState(false);

  // Audit DB Drawer & Session History state
  const [auditDrawerOpen, setAuditDrawerOpen] = useState(false);
  const [auditStats, setAuditStats] = useState<AuditStatsResponse | null>(null);
  const [auditLoading, setAuditLoading] = useState(false);
  const [auditError, setAuditError] = useState<string | null>(null);

  const inputRef = useRef<HTMLTextAreaElement>(null);
  const abortControllerRef = useRef<AbortController | null>(null);
  const dropdownBarRef = useRef<HTMLDivElement>(null);

  const fetchAuditStats = useCallback(async () => {
    setAuditLoading(true);
    setAuditError(null);
    try {
      const res = await fetch(`${API_BASE}/audit/stats`);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data: AuditStatsResponse = await res.json();
      setAuditStats(data);
    } catch (err) {
      setAuditError(
        "Unable to reach GET /audit/stats. Ensure the FastAPI backend is running."
      );
    } finally {
      setAuditLoading(false);
    }
  }, []);

  // Load initial audit stats for session history
  useEffect(() => {
    fetchAuditStats();
  }, [fetchAuditStats]);

  // Refresh when drawer opens
  useEffect(() => {
    if (auditDrawerOpen) {
      fetchAuditStats();
    }
  }, [auditDrawerOpen, fetchAuditStats]);

  // Close top dropdowns on Escape or outside click
  useEffect(() => {
    if (!activeTopDropdown) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setActiveTopDropdown(null);
    };
    const handleClickOutside = (e: MouseEvent) => {
      if (
        dropdownBarRef.current &&
        !dropdownBarRef.current.contains(e.target as Node)
      ) {
        setActiveTopDropdown(null);
      }
    };
    window.addEventListener("keydown", handleKey);
    document.addEventListener("mousedown", handleClickOutside);
    return () => {
      window.removeEventListener("keydown", handleKey);
      document.removeEventListener("mousedown", handleClickOutside);
    };
  }, [activeTopDropdown]);

  const effectiveOutputLang: "en" | "kn" = useMemo(() => {
    if (appState === "complete") return resolvedLang;
    if (lang === "kn") return "kn";
    if (lang === "en") return "en";
    return KANNADA_SCRIPT_RE.test(submittedQuery || query) ? "kn" : "en";
  }, [appState, resolvedLang, lang, submittedQuery, query]);

  // Client-side fallback derivation if backend summary lists aren't populated yet
  const derivedCourtsSummary: CourtSummaryItem[] = useMemo(() => {
    if (courtsSummary.length > 0) return courtsSummary;
    const map = new Map<string, CourtSummaryItem>();
    for (const s of sources) {
      const name = s.court || "Unspecified Court";
      const existing = map.get(name);
      if (existing) {
        existing.source_ids.push(s.index);
        existing.case_count = existing.source_ids.length;
        existing.authority_weight = Math.max(
          existing.authority_weight,
          s.authority_weight ?? 0.7
        );
      } else {
        map.set(name, {
          court_name: name,
          authority_weight: s.authority_weight ?? 0.7,
          source_ids: [s.index],
          case_count: 1,
        });
      }
    }
    return Array.from(map.values()).sort(
      (a, b) =>
        b.authority_weight - a.authority_weight ||
        b.case_count - a.case_count ||
        a.court_name.localeCompare(b.court_name)
    );
  }, [courtsSummary, sources]);

  const derivedJudgesSummary: JudgeSummaryItem[] = useMemo(() => {
    if (judgesSummary.length > 0) return judgesSummary;
    const map = new Map<string, JudgeSummaryItem>();
    for (const s of sources) {
      for (const j of s.judges || []) {
        const key = j.toLowerCase();
        const existing = map.get(key);
        if (existing) {
          if (!existing.source_ids.includes(s.index)) {
            existing.source_ids.push(s.index);
            existing.case_count = existing.source_ids.length;
          }
        } else {
          map.set(key, {
            judge_name: j,
            court_name: s.court || "Unspecified Court",
            source_ids: [s.index],
            case_count: 1,
          });
        }
      }
    }
    return Array.from(map.values()).sort(
      (a, b) =>
        b.case_count - a.case_count ||
        a.judge_name.localeCompare(b.judge_name)
    );
  }, [judgesSummary, sources]);

  const runQuery = useCallback(
    async (rawQuery: string, overrideLang?: LangMode) => {
      const q = rawQuery.trim();
      if (!q) return;

      const activeLang = overrideLang ?? lang;
      const expectedLang: "en" | "kn" =
        activeLang === "kn" ||
        (activeLang === "auto" && KANNADA_SCRIPT_RE.test(q))
          ? "kn"
          : "en";

      setQuery(q);
      setSubmittedQuery(q);
      setResolvedLang(expectedLang);
      setAppState("searching");
      setCenterTab("synthesis");
      setAnswer("");
      setEnglishAnswer(null);
      setSources([]);
      setCourtsSummary([]);
      setJudgesSummary([]);
      setThoughts([]);
      setRefused(false);
      setActiveCourtFilter(null);
      setActiveJudgeFilter(null);
      setActiveTopDropdown(null);
      setHighlightedSourceId(null);
      setRouteUsed("conceptual");
      setRetrieverMs(0);
      setGenerationMs(0);
      setStatusText("Engaging Autonomous LegalAgent...");

      // Client-side quick guardrail for basic math queries
      const lowerQ = q.toLowerCase();
      const isMath =
        /^[0-9+\-*/=\s?]+$/.test(q) ||
        /(what is|calculate|compute).*[0-9]/.test(lowerQ);
      if (isMath) {
        const fallback =
          'I am an autonomous legal research workbench designed to analyze Indian court judgments and precedents, not to perform mathematical calculations or general chat.\n\nPlease ask a legal question, such as "Does promissory estoppel apply against the State?"';
        let i = 0;
        const interval = setInterval(() => {
          setAnswer((prev) => prev + fallback[i]);
          i++;
          if (i >= fallback.length) {
            clearInterval(interval);
            setAppState("complete");
            setStatusText("");
          }
        }, 12);
        return;
      }

      if (abortControllerRef.current) {
        abortControllerRef.current.abort();
      }
      abortControllerRef.current = new AbortController();

      try {
        const res = await fetch(
          `${API_BASE}/agent_stream?query=${encodeURIComponent(
            q
          )}&k=6&lang=${activeLang}`,
          { signal: abortControllerRef.current.signal }
        );

        if (!res.body) throw new Error("No stream body");

        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        let buffer = "";

        while (true) {
          const { value, done } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });

          const delimiterRegex = /\r?\n\r?\n/;
          let match;
          while ((match = delimiterRegex.exec(buffer)) !== null) {
            const chunk = buffer.slice(0, match.index);
            buffer = buffer.slice(match.index + match[0].length);

            let currentEvent = "";
            for (const line of chunk.split("\n")) {
              if (line.startsWith("event: ")) {
                currentEvent = line.slice(7).trim();
              } else if (line.startsWith("data: ")) {
                const payload = line.slice(6).trim();
                if (!payload) continue;
                try {
                  const data = JSON.parse(payload);
                  if (currentEvent === "status") {
                    setStatusText(data.message);
                    setThoughts((prev) => [
                      ...prev,
                      {
                        id: crypto.randomUUID(),
                        type: "status",
                        content: data.message,
                      },
                    ]);
                  } else if (currentEvent === "scratchpad") {
                    setThoughts((prev) => [
                      ...prev,
                      {
                        id: crypto.randomUUID(),
                        type: "scratchpad",
                        content: data.content,
                      },
                    ]);
                  } else if (currentEvent === "search") {
                    setThoughts((prev) => [
                      ...prev,
                      {
                        id: crypto.randomUUID(),
                        type: "search",
                        content: data.query,
                      },
                    ]);
                  } else if (currentEvent === "delta") {
                    setAnswer((prev) => prev + data.token);
                  } else if (currentEvent === "sources") {
                    setSources(data.sources || []);
                    setRefused(Boolean(data.refused));
                    setRouteUsed(data.route || "conceptual");
                    setRetrieverMs(Number(data.retriever_ms || 0));
                    setGenerationMs(Number(data.generation_ms || 0));
                    setCourtsSummary(data.courts_summary || []);
                    setJudgesSummary(data.judges_summary || []);
                    setEnglishAnswer(data.english_answer || null);
                    if (data.effective_lang === "kn" || data.effective_lang === "en") {
                      setResolvedLang(data.effective_lang);
                    }
                    setAppState("complete");
                    setStatusText("");
                    // Refresh audit history after completion
                    fetchAuditStats();
                  }
                } catch {
                  // ignore malformed SSE JSON frame
                }
              }
            }
          }
        }
      } catch (err: unknown) {
        if (err instanceof Error && err.name === "AbortError") {
          return;
        }
        console.error(err);
        setStatusText(
          "Connection error — ensure the Multilingual Legal Judgment Analysis & Precedent Recommender backend is running."
        );
        setAppState("idle");
      }
    },
    [lang, fetchAuditStats]
  );

  const handleSubmit = useCallback(
    (e?: React.FormEvent) => {
      e?.preventDefault();
      runQuery(query);
    },
    [query, runQuery]
  );

  const handleToggleCourtTier = (tier: CourtTierKey) => {
    setSelectedCourtTiers((prev) => {
      if (prev.includes(tier)) {
        const next = prev.filter((t) => t !== tier);
        return next.length === 0 ? ["SC", "HC_DB", "HC_SB", "TRIB"] : next;
      }
      return [...prev, tier];
    });
  };

  const handleJumpToCitation = (sourceIndex: number) => {
    setActiveCourtFilter(null);
    setActiveJudgeFilter(null);
    setHighlightedSourceId(sourceIndex);
    setActiveTopDropdown(null);
    setTimeout(() => {
      setHighlightedSourceId((curr) => (curr === sourceIndex ? null : curr));
    }, 3500);
  };

  const handleResetSession = () => {
    if (abortControllerRef.current) {
      abortControllerRef.current.abort();
    }
    setAppState("idle");
    setQuery("");
    setSubmittedQuery("");
    setAnswer("");
    setEnglishAnswer(null);
    setSources([]);
    setCourtsSummary([]);
    setJudgesSummary([]);
    setThoughts([]);
    setRefused(false);
    setActiveCourtFilter(null);
    setActiveJudgeFilter(null);
    setActiveTopDropdown(null);
    setHighlightedSourceId(null);
    setStatusText("");
  };

  const isActive = appState !== "idle";
  const langTelemetryLabel =
    lang === "auto"
      ? `AUTO → ${effectiveOutputLang.toUpperCase()}`
      : effectiveOutputLang.toUpperCase();
  const routeBadgeLabel =
    routeUsed === "exact_citation" ? "EXACT_INDEX" : "HYBRID + RERANK";
  const totalLatencyMs = retrieverMs + generationMs;

  const courtsLabel =
    effectiveOutputLang === "kn"
      ? `ನ್ಯಾಯಾಲಯಗಳು (${derivedCourtsSummary.length})`
      : `Courts (${derivedCourtsSummary.length})`;
  const judgesLabel =
    effectiveOutputLang === "kn"
      ? `ನ್ಯಾಯಾಧೀಶರು (${derivedJudgesSummary.length})`
      : `Judges (${derivedJudgesSummary.length})`;

  // Shared Left Sidebar Content (used in desktop rail & mobile drawer)
  const sidebarContent = (
    <div
      className="flex flex-col h-full overflow-y-auto"
      style={{
        padding: "1rem 0.85rem",
        gap: "1.25rem",
        backgroundColor: "#0B0C0E",
      }}
    >
      {/* Court Hierarchy Filter Toggles */}
      <section>
        <div
          className="flex items-center justify-between"
          style={{ marginBottom: "0.55rem" }}
        >
          <span className="text-[10px] font-mono uppercase tracking-[0.16em] text-amber-400/90 font-semibold">
            Court Hierarchy
          </span>
          {selectedCourtTiers.length < 4 && (
            <button
              type="button"
              onClick={() =>
                setSelectedCourtTiers(["SC", "HC_DB", "HC_SB", "TRIB"])
              }
              className="text-[10px] font-mono text-zinc-400 hover:text-amber-300 cursor-pointer bg-transparent border-none"
            >
              Reset
            </button>
          )}
        </div>
        <div className="flex flex-col" style={{ gap: "0.35rem" }}>
          {COURT_TIERS.map((tier) => {
            const active = selectedCourtTiers.includes(tier.key);
            return (
              <button
                key={tier.key}
                type="button"
                onClick={() => handleToggleCourtTier(tier.key)}
                className="flex items-center justify-between rounded-lg border text-xs transition-all cursor-pointer"
                style={{
                  padding: "0.45rem 0.65rem",
                  backgroundColor: active
                    ? "rgba(234, 179, 8, 0.1)"
                    : "#121317",
                  borderColor: active
                    ? "rgba(234, 179, 8, 0.35)"
                    : "rgba(255, 255, 255, 0.08)",
                  color: active ? "#F4F2EB" : "#71717A",
                }}
              >
                <span className="truncate">{tier.label}</span>
                <span
                  className="font-mono text-[10px] rounded"
                  style={{
                    padding: "0.05rem 0.32rem",
                    backgroundColor: active
                      ? "rgba(234, 179, 8, 0.18)"
                      : "rgba(255, 255, 255, 0.05)",
                    color: active ? "#FACC15" : "#71717A",
                  }}
                >
                  [{tier.weight}]
                </span>
              </button>
            );
          })}
        </div>
      </section>

      {/* Stance Filter Pills */}
      <section>
        <div
          className="text-[10px] font-mono uppercase tracking-[0.16em] text-amber-400/90 font-semibold"
          style={{ marginBottom: "0.55rem" }}
        >
          Stance Filter
        </div>
        <div className="grid grid-cols-2" style={{ gap: "0.35rem" }}>
          {STANCE_OPTIONS.map((opt) => {
            const active = stanceFilter === opt.key;
            return (
              <button
                key={opt.key}
                type="button"
                onClick={() => setStanceFilter(opt.key)}
                className="rounded-lg border text-[11px] font-mono transition-all cursor-pointer"
                style={{
                  padding: "0.4rem 0.5rem",
                  backgroundColor: active
                    ? "rgba(234, 179, 8, 0.16)"
                    : "#121317",
                  borderColor: active
                    ? "rgba(234, 179, 8, 0.5)"
                    : "rgba(255, 255, 255, 0.08)",
                  color: active ? "#FACC15" : "#A09F95",
                }}
              >
                {opt.label}
              </button>
            );
          })}
        </div>
      </section>

      {/* Bilingual Quick Queries */}
      <section>
        <div
          className="flex items-center text-[10px] font-mono uppercase tracking-[0.16em] text-amber-400/90 font-semibold"
          style={{ gap: "0.35rem", marginBottom: "0.55rem" }}
        >
          <Sparkles size={11} /> Bilingual Quick Queries
        </div>
        <div className="flex flex-col" style={{ gap: "0.4rem" }}>
          {BILINGUAL_QUICK_QUERIES.map((item) => (
            <button
              key={item.label}
              type="button"
              onClick={() => {
                setMobileSidebarOpen(false);
                runQuery(item.query, item.langBadge === "KN" ? "kn" : "auto");
              }}
              className="text-left rounded-lg border border-white/[0.07] hover:border-amber-500/40 transition-all cursor-pointer"
              style={{
                padding: "0.5rem 0.65rem",
                backgroundColor: "#121317",
              }}
            >
              <div
                className="flex items-center justify-between"
                style={{ gap: "0.35rem", marginBottom: "0.18rem" }}
              >
                <span className="text-[11px] font-medium text-zinc-200 truncate">
                  {item.label}
                </span>
                <span
                  className="text-[9px] font-mono rounded shrink-0"
                  style={{
                    padding: "0.05rem 0.3rem",
                    backgroundColor:
                      item.langBadge === "KN"
                        ? "rgba(234, 179, 8, 0.16)"
                        : "rgba(59, 130, 246, 0.16)",
                    color: item.langBadge === "KN" ? "#FACC15" : "#93C5FD",
                  }}
                >
                  {item.langBadge}
                </span>
              </div>
              <p className="text-[10.5px] text-zinc-500 line-clamp-2 leading-snug">
                {item.query}
              </p>
            </button>
          ))}
        </div>
      </section>

      {/* Session History from GET /audit/stats */}
      <section className="flex-1 min-h-0">
        <div
          className="flex items-center justify-between"
          style={{ marginBottom: "0.55rem" }}
        >
          <span
            className="flex items-center text-[10px] font-mono uppercase tracking-[0.16em] text-amber-400/90 font-semibold"
            style={{ gap: "0.35rem" }}
          >
            <History size={11} /> Session History
          </span>
          <button
            type="button"
            onClick={() => setAuditDrawerOpen(true)}
            className="text-[10px] font-mono text-zinc-500 hover:text-amber-400 cursor-pointer bg-transparent border-none"
          >
            View all
          </button>
        </div>

        <div className="flex flex-col" style={{ gap: "0.35rem" }}>
          {auditStats?.recent_requests &&
          auditStats.recent_requests.length > 0 ? (
            auditStats.recent_requests.slice(0, 6).map((req) => (
              <button
                key={req.id}
                type="button"
                onClick={() => {
                  setMobileSidebarOpen(false);
                  runQuery(req.query);
                }}
                className="text-left rounded-lg border border-white/[0.06] hover:border-amber-500/35 transition-colors cursor-pointer"
                style={{
                  padding: "0.45rem 0.6rem",
                  backgroundColor: "#111216",
                }}
              >
                <p className="text-[11px] text-zinc-300 line-clamp-2 leading-snug">
                  {req.query}
                </p>
                <div
                  className="flex items-center text-[9.5px] font-mono text-zinc-500"
                  style={{ gap: "0.4rem", marginTop: "0.25rem" }}
                >
                  <span
                    style={{
                      color: req.lang === "kn" ? "#FACC15" : "#93C5FD",
                    }}
                  >
                    {req.lang === "kn" ? "KN" : "EN"}
                  </span>
                  <span>·</span>
                  <span>{req.n_cited} cited</span>
                </div>
              </button>
            ))
          ) : (
            <div className="text-[11px] font-mono text-zinc-500">
              No logged history yet.
            </div>
          )}
        </div>
      </section>
    </div>
  );

  return (
    <div
      className="relative flex flex-col h-screen w-screen overflow-hidden"
      style={{ backgroundColor: "#0B0C0E", color: "#F4F2EB" }}
    >
      {/* ── IDLE STATE: Sleek Centered Landing ── */}
      <AnimatePresence>
        {!isActive && (
          <motion.div
            key="landing"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0, scale: 0.98, transition: { duration: 0.25 } }}
            className="absolute inset-0 flex flex-col z-10 overflow-y-auto"
            style={{ backgroundColor: "#0B0C0E" }}
          >
            {/* Minimal Idle Top Bar */}
            <header
              className="flex items-center justify-between border-b border-white/[0.07] shrink-0"
              style={{ padding: "0.85rem 1.5rem" }}
            >
              <Link
                href="/"
                className="flex items-center text-sm font-serif italic tracking-wide"
                style={{ color: "#F4F2EB", textDecoration: "none", gap: "0.5rem" }}
              >
                <span className="w-2 h-2 rounded-full bg-amber-400" />
                <span>MLJAPR · Judicial Intelligence Workbench</span>
              </Link>

              <button
                type="button"
                onClick={() => setAuditDrawerOpen(true)}
                className="flex items-center rounded-lg border border-amber-500/35 text-xs font-mono hover:border-amber-400 transition-colors cursor-pointer"
                style={{
                  gap: "0.45rem",
                  padding: "0.42rem 0.78rem",
                  backgroundColor: "#121317",
                  color: "#FACC15",
                }}
              >
                <Database size={13} />
                SQLite Audit DB
              </button>
            </header>

            <div
              className="flex-1 flex flex-col items-center justify-center"
              style={{ padding: "2rem 1.5rem 3rem" }}
            >
              <motion.div
                initial={{ opacity: 0, y: 18 }}
                animate={{ opacity: 1, y: 0 }}
                className="text-center"
                style={{ marginBottom: "0.75rem" }}
              >
                <RatioWordmark size="xl" />
              </motion.div>

              <p
                className="text-xs font-mono uppercase tracking-[0.22em] text-amber-400/80 text-center"
                style={{ marginBottom: "2.25rem" }}
              >
                Indian Jurisprudence · English &amp; ಕನ್ನಡ Grounded Workbench
              </p>

              {/* Omni-Search Bar */}
              <div style={{ width: "100%", maxWidth: "46rem" }}>
                <form
                  onSubmit={handleSubmit}
                  className="relative flex items-start rounded-2xl border border-white/10 focus-within:border-amber-500/50 transition-all"
                  style={{
                    minHeight: "6rem",
                    backgroundColor: "#121317",
                    padding: "1rem 1.25rem",
                    boxShadow: "0 24px 48px -12px rgba(0,0,0,0.85)",
                  }}
                >
                  <SearchIcon
                    className="text-amber-400 shrink-0"
                    style={{ marginRight: "0.85rem", marginTop: "0.25rem" }}
                    size={20}
                    strokeWidth={1.6}
                  />
                  <textarea
                    ref={inputRef}
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" && !e.shiftKey) {
                        e.preventDefault();
                        handleSubmit();
                      }
                    }}
                    placeholder={
                      lang === "kn"
                        ? "ಕನ್ನಡ ಅಥವಾ ಇಂಗ್ಲಿಷ್‌ನಲ್ಲಿ ಕಾನೂನು ಪ್ರಶ್ನೆ ಅಥವಾ citation ನಮೂದಿಸಿ..."
                        : "Enter a legal question (English or ಕನ್ನಡ), statutory section, or AIR citation..."
                    }
                    style={{
                      flex: 1,
                      minHeight: "4rem",
                      maxHeight: "12rem",
                      background: "transparent",
                      border: "none",
                      outline: "none",
                      color: "#F4F2EB",
                      fontSize: "0.95rem",
                      lineHeight: 1.6,
                      fontFamily: "var(--font-sans)",
                      resize: "none",
                    }}
                    rows={2}
                    autoFocus
                  />
                  {query.trim().length > 0 && (
                    <button
                      type="submit"
                      className="flex items-center justify-center rounded-xl font-semibold cursor-pointer border-none"
                      style={{
                        width: "2.4rem",
                        height: "2.4rem",
                        backgroundColor: "#EAB308",
                        color: "#0B0C0E",
                        position: "absolute",
                        bottom: "0.9rem",
                        right: "1rem",
                      }}
                    >
                      ↵
                    </button>
                  )}
                </form>

                <div
                  className="flex items-center justify-between flex-wrap"
                  style={{ marginTop: "0.75rem", gap: "0.5rem" }}
                >
                  <span className="text-[11px] font-mono text-zinc-500">
                    4-Layer Hybrid Retrieval · Holding vs. Argument Stance · 3NF
                    Audit DB
                  </span>
                  <div className="flex items-center" style={{ gap: "0.55rem" }}>
                    <span className="text-[10px] font-mono uppercase tracking-[0.14em] text-zinc-500">
                      Language
                    </span>
                    <LanguageToggle lang={lang} onChange={setLang} />
                  </div>
                </div>

                {statusText && (
                  <div
                    className="rounded-xl border border-red-500/30 text-xs text-red-300 text-center"
                    style={{
                      marginTop: "1rem",
                      padding: "0.75rem 1rem",
                      backgroundColor: "rgba(185, 28, 28, 0.12)",
                    }}
                  >
                    {statusText}
                  </div>
                )}

                {/* Bilingual Suggestion Cards */}
                <div
                  className="grid grid-cols-1 sm:grid-cols-2"
                  style={{ gap: "0.75rem", marginTop: "1.5rem" }}
                >
                  {[
                    {
                      title: "Section 139 NI Act Presumption",
                      sub: "Statutory rebuttal · English",
                      q: "How can an accused rebut the statutory presumption under Section 139 of the NI Act?",
                      mode: "en" as LangMode,
                      icon: <Scale size={18} className="text-amber-400" />,
                    },
                    {
                      title: "Promissory Estoppel vs State",
                      sub: "Constitutional doctrine · English",
                      q: "Does promissory estoppel apply against the State?",
                      mode: "en" as LangMode,
                      icon: <ScrollText size={18} className="text-amber-400" />,
                    },
                    {
                      title: "ಸೆಕ್ಷನ್ 139 NI Act ಊಹೆ",
                      sub: "Kannada Bilingual Query · ಕನ್ನಡ",
                      q: "Negotiable Instruments Act ಸೆಕ್ಷನ್ 139 ಅಡಿಯಲ್ಲಿನ ಕಾನೂನು ಊಹೆಯನ್ನು ಆರೋಪಿಯು ಹೇಗೆ ನಿರಾಕರಿಸಬಹುದು?",
                      mode: "kn" as LangMode,
                      icon: <Landmark size={18} className="text-amber-400" />,
                    },
                    {
                      title: "Preventive Detention Safeguards",
                      sub: "Article 22 · Binding Precedents",
                      q: "What are the constitutional safeguards for preventive detention under Article 22?",
                      mode: "auto" as LangMode,
                      icon: <Shield size={18} className="text-amber-400" />,
                    },
                  ].map((card) => (
                    <button
                      key={card.title}
                      type="button"
                      onClick={() => runQuery(card.q, card.mode)}
                      className="flex items-center rounded-xl border border-white/10 hover:border-amber-500/45 transition-all text-left cursor-pointer"
                      style={{
                        gap: "0.85rem",
                        padding: "0.9rem 1rem",
                        backgroundColor: "#121317",
                      }}
                    >
                      <div
                        className="flex items-center justify-center rounded-lg border border-white/10 shrink-0"
                        style={{
                          width: "2.35rem",
                          height: "2.35rem",
                          backgroundColor: "rgba(234, 179, 8, 0.08)",
                        }}
                      >
                        {card.icon}
                      </div>
                      <div className="min-w-0">
                        <div className="text-sm font-medium text-zinc-100 truncate">
                          {card.title}
                        </div>
                        <div className="text-[10.5px] font-mono text-zinc-500 uppercase tracking-wider truncate">
                          {card.sub}
                        </div>
                      </div>
                    </button>
                  ))}
                </div>

                <p
                  className="text-[11px] text-zinc-500 text-center leading-relaxed"
                  style={{ marginTop: "1.5rem" }}
                >
                  Grounded strictly in the OpenNyAI InJudgements corpus. Not
                  legal advice — verify all citations against primary judgments.
                </p>
              </div>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* ── ACTIVE STATE: 3-Pane Judicial Intelligence Workbench ── */}
      {isActive && (
        <div className="flex flex-col h-full w-full overflow-hidden">
          {/* TOP TELEMETRY & ACTION BAR */}
          <header
            ref={dropdownBarRef}
            className="relative z-40 flex items-center justify-between border-b border-white/10 shrink-0"
            style={{
              minHeight: "56px",
              padding: "0.5rem 1rem",
              gap: "0.75rem",
              backgroundColor: "#0B0C0E",
            }}
          >
            {/* Left: Mobile Sidebar Toggle + Brand */}
            <div className="flex items-center min-w-0" style={{ gap: "0.65rem" }}>
              <button
                type="button"
                onClick={() => setMobileSidebarOpen((v) => !v)}
                aria-label="Toggle filters sidebar"
                className="lg:hidden flex items-center justify-center rounded-lg border border-white/10 text-zinc-300 hover:border-amber-500/40 cursor-pointer"
                style={{
                  width: "2rem",
                  height: "2rem",
                  backgroundColor: "#121317",
                }}
              >
                <PanelLeft size={15} />
              </button>

              <Link
                href="/"
                className="flex items-center shrink-0"
                style={{ gap: "0.45rem", textDecoration: "none" }}
                title="Multilingual Legal Judgment Analysis & Precedent Recommender"
              >
                <span className="w-2 h-2 rounded-full bg-amber-400 shrink-0" />
                <span
                  className="font-serif italic text-sm tracking-wide truncate max-w-[200px] xl:max-w-[300px]"
                  style={{ color: "#F4F2EB" }}
                >
                  Multilingual Legal Judgment Analysis &amp; Precedent Recommender
                </span>
              </Link>

              <div
                className="hidden sm:block"
                style={{
                  width: "1px",
                  height: "20px",
                  backgroundColor: "rgba(255,255,255,0.1)",
                }}
              />

              {/* Interactive Courts (N) & Judges (N) Dropdown Pills */}
              <div className="flex items-center relative" style={{ gap: "0.45rem" }}>
                {/* Courts Dropdown Trigger */}
                <div className="relative">
                  <button
                    type="button"
                    onClick={() =>
                      setActiveTopDropdown((prev) =>
                        prev === "courts" ? null : "courts"
                      )
                    }
                    className="flex items-center rounded-full border text-xs font-mono transition-all cursor-pointer whitespace-nowrap"
                    style={{
                      gap: "0.4rem",
                      padding: "0.32rem 0.72rem",
                      backgroundColor:
                        activeTopDropdown === "courts" || activeCourtFilter
                          ? "rgba(234, 179, 8, 0.16)"
                          : "#121317",
                      borderColor:
                        activeTopDropdown === "courts" || activeCourtFilter
                          ? "rgba(234, 179, 8, 0.55)"
                          : "rgba(255, 255, 255, 0.12)",
                      color:
                        activeTopDropdown === "courts" || activeCourtFilter
                          ? "#FACC15"
                          : "#E5E4DC",
                    }}
                  >
                    <Landmark size={12} className="text-amber-400" />
                    <span>{courtsLabel}</span>
                    <ChevronDown
                      size={12}
                      className={`transition-transform ${
                        activeTopDropdown === "courts" ? "rotate-180" : ""
                      }`}
                    />
                  </button>

                  {/* Opaque Courts Floating Dropdown */}
                  <AnimatePresence>
                    {activeTopDropdown === "courts" && (
                      <motion.div
                        initial={{ opacity: 0, y: 6, scale: 0.98 }}
                        animate={{ opacity: 1, y: 0, scale: 1 }}
                        exit={{ opacity: 0, y: 4, scale: 0.98 }}
                        transition={{ duration: 0.15 }}
                        className="absolute left-0 top-full mt-2 w-80 sm:w-96 rounded-xl bg-[#121317] border border-amber-500/40 shadow-2xl z-50 overflow-hidden"
                        style={{
                          backgroundColor: "#121317",
                          boxShadow: "0 24px 60px rgba(0,0,0,0.92)",
                        }}
                      >
                        <div
                          className="flex items-center justify-between border-b border-white/10"
                          style={{
                            padding: "0.65rem 0.9rem",
                            backgroundColor: "#0B0C0E",
                          }}
                        >
                          <span className="text-[10px] font-mono uppercase tracking-[0.18em] text-amber-400 font-semibold">
                            Retrieved Courts &amp; Hierarchy Weights
                          </span>
                          {activeCourtFilter && (
                            <button
                              type="button"
                              onClick={() => {
                                setActiveCourtFilter(null);
                                setActiveTopDropdown(null);
                              }}
                              className="text-[10px] font-mono text-zinc-400 hover:text-amber-300 cursor-pointer bg-transparent border-none"
                            >
                              Clear
                            </button>
                          )}
                        </div>

                        <div
                          className="max-h-80 overflow-y-auto divide-y divide-white/[0.06]"
                          style={{ backgroundColor: "#121317" }}
                        >
                          {derivedCourtsSummary.length > 0 ? (
                            derivedCourtsSummary.map((c) => {
                              const isSelected =
                                activeCourtFilter?.toLowerCase() ===
                                c.court_name.toLowerCase();
                              return (
                                <div
                                  key={c.court_name}
                                  onClick={() => {
                                    setActiveJudgeFilter(null);
                                    setActiveCourtFilter(
                                      isSelected ? null : c.court_name
                                    );
                                    setActiveTopDropdown(null);
                                  }}
                                  className="hover:bg-white/[0.04] transition-colors cursor-pointer"
                                  style={{
                                    padding: "0.7rem 0.9rem",
                                    backgroundColor: isSelected
                                      ? "rgba(234, 179, 8, 0.1)"
                                      : "transparent",
                                  }}
                                >
                                  <div
                                    className="flex items-center justify-between"
                                    style={{ gap: "0.5rem" }}
                                  >
                                    <span className="text-xs font-medium text-zinc-100 truncate">
                                      {c.court_name}
                                    </span>
                                    <span
                                      className="font-mono text-[10px] font-semibold rounded border border-amber-500/40 shrink-0"
                                      style={{
                                        padding: "0.08rem 0.38rem",
                                        backgroundColor:
                                          "rgba(234, 179, 8, 0.15)",
                                        color: "#FACC15",
                                      }}
                                    >
                                      {c.authority_weight.toFixed(2)}×
                                    </span>
                                  </div>
                                  <div
                                    className="flex items-center flex-wrap"
                                    style={{
                                      gap: "0.35rem",
                                      marginTop: "0.45rem",
                                    }}
                                  >
                                    <span className="text-[10px] font-mono text-zinc-500">
                                      {c.case_count} precedent
                                      {c.case_count === 1 ? "" : "s"}:
                                    </span>
                                    {c.source_ids.map((sid) => (
                                      <button
                                        key={sid}
                                        type="button"
                                        onClick={(e) => {
                                          e.stopPropagation();
                                          handleJumpToCitation(sid);
                                        }}
                                        className="font-mono text-[10px] rounded border border-blue-400/35 hover:border-amber-400 transition-colors cursor-pointer"
                                        style={{
                                          padding: "0.08rem 0.35rem",
                                          backgroundColor:
                                            "rgba(50, 86, 150, 0.28)",
                                          color: "#A3C2F0",
                                        }}
                                      >
                                        [{sid}]
                                      </button>
                                    ))}
                                  </div>
                                </div>
                              );
                            })
                          ) : (
                            <div
                              className="text-xs font-mono text-zinc-500 text-center"
                              style={{ padding: "1.25rem" }}
                            >
                              No courts retrieved yet.
                            </div>
                          )}
                        </div>
                      </motion.div>
                    )}
                  </AnimatePresence>
                </div>

                {/* Judges Dropdown Trigger */}
                <div className="relative">
                  <button
                    type="button"
                    onClick={() =>
                      setActiveTopDropdown((prev) =>
                        prev === "judges" ? null : "judges"
                      )
                    }
                    className="flex items-center rounded-full border text-xs font-mono transition-all cursor-pointer whitespace-nowrap"
                    style={{
                      gap: "0.4rem",
                      padding: "0.32rem 0.72rem",
                      backgroundColor:
                        activeTopDropdown === "judges" || activeJudgeFilter
                          ? "rgba(234, 179, 8, 0.16)"
                          : "#121317",
                      borderColor:
                        activeTopDropdown === "judges" || activeJudgeFilter
                          ? "rgba(234, 179, 8, 0.55)"
                          : "rgba(255, 255, 255, 0.12)",
                      color:
                        activeTopDropdown === "judges" || activeJudgeFilter
                          ? "#FACC15"
                          : "#E5E4DC",
                    }}
                  >
                    <Gavel size={12} className="text-amber-400" />
                    <span>{judgesLabel}</span>
                    <ChevronDown
                      size={12}
                      className={`transition-transform ${
                        activeTopDropdown === "judges" ? "rotate-180" : ""
                      }`}
                    />
                  </button>

                  {/* Opaque Judges Floating Dropdown */}
                  <AnimatePresence>
                    {activeTopDropdown === "judges" && (
                      <motion.div
                        initial={{ opacity: 0, y: 6, scale: 0.98 }}
                        animate={{ opacity: 1, y: 0, scale: 1 }}
                        exit={{ opacity: 0, y: 4, scale: 0.98 }}
                        transition={{ duration: 0.15 }}
                        className="absolute left-0 top-full mt-2 w-80 sm:w-96 rounded-xl bg-[#121317] border border-amber-500/40 shadow-2xl z-50 overflow-hidden"
                        style={{
                          backgroundColor: "#121317",
                          boxShadow: "0 24px 60px rgba(0,0,0,0.92)",
                        }}
                      >
                        <div
                          className="flex items-center justify-between border-b border-white/10"
                          style={{
                            padding: "0.65rem 0.9rem",
                            backgroundColor: "#0B0C0E",
                          }}
                        >
                          <span className="text-[10px] font-mono uppercase tracking-[0.18em] text-amber-400 font-semibold">
                            Presiding Bench Judges
                          </span>
                          {activeJudgeFilter && (
                            <button
                              type="button"
                              onClick={() => {
                                setActiveJudgeFilter(null);
                                setActiveTopDropdown(null);
                              }}
                              className="text-[10px] font-mono text-zinc-400 hover:text-amber-300 cursor-pointer bg-transparent border-none"
                            >
                              Clear
                            </button>
                          )}
                        </div>

                        <div
                          className="max-h-80 overflow-y-auto divide-y divide-white/[0.06]"
                          style={{ backgroundColor: "#121317" }}
                        >
                          {derivedJudgesSummary.length > 0 ? (
                            derivedJudgesSummary.map((j) => {
                              const isSelected =
                                activeJudgeFilter?.toLowerCase() ===
                                j.judge_name.toLowerCase();
                              return (
                                <div
                                  key={j.judge_name}
                                  onClick={() => {
                                    setActiveCourtFilter(null);
                                    setActiveJudgeFilter(
                                      isSelected ? null : j.judge_name
                                    );
                                    setActiveTopDropdown(null);
                                  }}
                                  className="hover:bg-white/[0.04] transition-colors cursor-pointer"
                                  style={{
                                    padding: "0.7rem 0.9rem",
                                    backgroundColor: isSelected
                                      ? "rgba(234, 179, 8, 0.1)"
                                      : "transparent",
                                  }}
                                >
                                  <div
                                    className="flex items-start"
                                    style={{ gap: "0.55rem" }}
                                  >
                                    <Gavel
                                      size={13}
                                      className="text-amber-400 shrink-0"
                                      style={{ marginTop: "0.15rem" }}
                                    />
                                    <div className="min-w-0 flex-1">
                                      <div className="text-xs font-medium text-zinc-100 truncate">
                                        {j.judge_name}
                                      </div>
                                      <div className="text-[10.5px] font-mono text-zinc-500 truncate">
                                        {j.court_name}
                                      </div>
                                    </div>
                                  </div>

                                  <div
                                    className="flex items-center flex-wrap"
                                    style={{
                                      gap: "0.35rem",
                                      marginTop: "0.45rem",
                                      paddingLeft: "1.35rem",
                                    }}
                                  >
                                    {j.source_ids.map((sid) => (
                                      <button
                                        key={sid}
                                        type="button"
                                        onClick={(e) => {
                                          e.stopPropagation();
                                          handleJumpToCitation(sid);
                                        }}
                                        className="font-mono text-[10px] rounded border border-blue-400/35 hover:border-amber-400 transition-colors cursor-pointer"
                                        style={{
                                          padding: "0.08rem 0.35rem",
                                          backgroundColor:
                                            "rgba(50, 86, 150, 0.28)",
                                          color: "#A3C2F0",
                                        }}
                                      >
                                        [{sid}]
                                      </button>
                                    ))}
                                  </div>
                                </div>
                              );
                            })
                          ) : (
                            <div
                              className="text-xs text-zinc-400 text-center leading-relaxed"
                              style={{ padding: "1.35rem 1rem" }}
                            >
                              No judge names found in retrieved judgment
                              preambles
                            </div>
                          )}
                        </div>
                      </motion.div>
                    )}
                  </AnimatePresence>
                </div>
              </div>
            </div>

            {/* Right: Telemetry Pills + Actions */}
            <div className="flex items-center shrink-0" style={{ gap: "0.45rem" }}>
              {/* Live Telemetry Pills */}
              <div
                className="hidden xl:flex items-center"
                style={{ gap: "0.4rem" }}
              >
                <span
                  className="text-[10px] font-mono rounded-md border border-white/10 text-amber-300"
                  style={{
                    padding: "0.24rem 0.5rem",
                    backgroundColor: "#121317",
                  }}
                >
                  {langTelemetryLabel}
                </span>
                <span
                  className="text-[10px] font-mono rounded-md border border-white/10 text-zinc-300"
                  style={{
                    padding: "0.24rem 0.5rem",
                    backgroundColor: "#121317",
                  }}
                >
                  {routeBadgeLabel}
                </span>
                {totalLatencyMs > 0 && (
                  <span
                    className="inline-flex items-center text-[10px] font-mono rounded-md border border-white/10 text-zinc-400"
                    style={{
                      gap: "0.25rem",
                      padding: "0.24rem 0.5rem",
                      backgroundColor: "#121317",
                    }}
                    title={`Retrieval: ${retrieverMs}ms · Generation: ${generationMs}ms`}
                  >
                    <Clock size={10} className="text-amber-400" />
                    {totalLatencyMs}ms
                  </span>
                )}
              </div>

              <button
                type="button"
                onClick={handleResetSession}
                className="flex items-center rounded-lg border border-white/10 text-xs font-mono text-zinc-300 hover:border-white/25 hover:text-white transition-colors cursor-pointer whitespace-nowrap"
                style={{
                  gap: "0.35rem",
                  padding: "0.34rem 0.65rem",
                  backgroundColor: "#121317",
                }}
              >
                <RotateCcw size={12} />
                <span className="hidden sm:inline">New query</span>
              </button>

              <button
                type="button"
                onClick={() => setAuditDrawerOpen(true)}
                className="flex items-center rounded-lg border border-amber-500/40 text-xs font-mono hover:border-amber-400 transition-colors cursor-pointer whitespace-nowrap"
                style={{
                  gap: "0.38rem",
                  padding: "0.34rem 0.7rem",
                  backgroundColor: "rgba(234, 179, 8, 0.12)",
                  color: "#FACC15",
                }}
              >
                <Database size={12} />
                <span>SQLite Audit DB</span>
              </button>
            </div>
          </header>

          {/* 3-PANE WORKBENCH BODY */}
          <div className="flex-1 min-h-0 flex flex-col lg:flex-row overflow-hidden relative">
            {/* LEFT SIDEBAR (250px on lg+, collapsible drawer on mobile) */}
            <aside
              className="hidden lg:block shrink-0 border-r border-white/10 h-full overflow-hidden"
              style={{ width: "250px" }}
            >
              {sidebarContent}
            </aside>

            {/* Mobile Collapsible Sidebar Drawer */}
            <AnimatePresence>
              {mobileSidebarOpen && (
                <>
                  <motion.div
                    initial={{ opacity: 0 }}
                    animate={{ opacity: 1 }}
                    exit={{ opacity: 0 }}
                    onClick={() => setMobileSidebarOpen(false)}
                    className="fixed inset-0 z-40 lg:hidden"
                    style={{ backgroundColor: "rgba(0,0,0,0.65)" }}
                  />
                  <motion.aside
                    initial={{ x: "-100%" }}
                    animate={{ x: 0 }}
                    exit={{ x: "-100%" }}
                    transition={{ type: "spring", stiffness: 360, damping: 34 }}
                    className="fixed top-0 left-0 bottom-0 z-50 lg:hidden border-r border-amber-500/30 flex flex-col"
                    style={{ width: "270px", backgroundColor: "#0B0C0E" }}
                  >
                    <div
                      className="flex items-center justify-between border-b border-white/10"
                      style={{ padding: "0.85rem 1rem" }}
                    >
                      <span className="text-xs font-mono uppercase tracking-widest text-amber-400">
                        Workbench Filters
                      </span>
                      <button
                        type="button"
                        onClick={() => setMobileSidebarOpen(false)}
                        className="text-zinc-400 hover:text-white cursor-pointer bg-transparent border-none"
                      >
                        <X size={16} />
                      </button>
                    </div>
                    <div className="flex-1 min-h-0">{sidebarContent}</div>
                  </motion.aside>
                </>
              )}
            </AnimatePresence>

            {/* CENTER ANALYTICAL CANVAS */}
            <main className="flex-1 min-w-0 min-h-0 flex flex-col border-b lg:border-b-0 lg:border-r border-white/10">
              {/* Sub-Tabs Bar */}
              <div
                className="flex items-center border-b border-white/10 shrink-0 overflow-x-auto"
                style={{
                  padding: "0 1.25rem",
                  gap: "0.25rem",
                  backgroundColor: "#0E0F12",
                }}
              >
                {[
                  {
                    id: "synthesis" as CenterTab,
                    label: "Grounded Synthesis",
                    icon: <FileText size={13} />,
                  },
                  {
                    id: "trace" as CenterTab,
                    label: `Pipeline & Agent Trace (${thoughts.length})`,
                    icon: <Layers size={13} />,
                  },
                  {
                    id: "matrix" as CenterTab,
                    label: `Precedent & Bench Matrix (${sources.length})`,
                    icon: <Table2 size={13} />,
                  },
                ].map((tab) => {
                  const active = centerTab === tab.id;
                  return (
                    <button
                      key={tab.id}
                      type="button"
                      onClick={() => setCenterTab(tab.id)}
                      className="flex items-center text-xs font-mono transition-colors cursor-pointer whitespace-nowrap relative"
                      style={{
                        gap: "0.45rem",
                        padding: "0.72rem 0.9rem",
                        background: "transparent",
                        border: "none",
                        borderBottom: active
                          ? "2px solid #EAB308"
                          : "2px solid transparent",
                        color: active ? "#FACC15" : "#8B8A80",
                        fontWeight: active ? 600 : 400,
                      }}
                    >
                      {tab.icon}
                      {tab.label}
                    </button>
                  );
                })}
              </div>

              {/* Tab Content Area */}
              <div
                className="flex-1 min-h-0 overflow-y-auto"
                style={{ padding: "1.5rem 1.75rem" }}
              >
                {centerTab === "synthesis" && (
                  <>
                    <AnswerCanvas
                      answer={answer}
                      englishAnswer={englishAnswer}
                      query={submittedQuery}
                      sources={sources}
                      status={statusText}
                      refused={refused}
                      isLoading={appState === "searching"}
                      effectiveLang={effectiveOutputLang}
                      onCitationClick={handleJumpToCitation}
                    />
                    {appState === "complete" && answer && !refused && (
                      <p
                        className="text-[11px] text-zinc-500 leading-relaxed border-t border-white/10"
                        style={{ marginTop: "1.5rem", paddingTop: "0.9rem" }}
                      >
                        Not legal advice. Generated from a fixed corpus and can
                        be incomplete; verify every proposition against the
                        primary cited judgments.
                      </p>
                    )}
                  </>
                )}

                {centerTab === "trace" && (
                  <PipelineTraceView
                    route={routeUsed}
                    retrieverMs={retrieverMs}
                    generationMs={generationMs}
                    sourceCount={sources.length}
                    effectiveLang={effectiveOutputLang}
                    isLoading={appState === "searching"}
                    thoughts={thoughts}
                  />
                )}

                {centerTab === "matrix" && (
                  <PrecedentMatrix
                    sources={sources}
                    onSelectSource={handleJumpToCitation}
                    onFilterByJudge={(j) => {
                      setActiveCourtFilter(null);
                      setActiveJudgeFilter(j);
                    }}
                    onFilterByCourt={(c) => {
                      setActiveJudgeFilter(null);
                      setActiveCourtFilter(c);
                    }}
                  />
                )}
              </div>

              {/* Persistent Bottom Search Bar with Auto | English | ಕನ್ನಡ Toggle */}
              <div
                className="border-t border-white/10 shrink-0"
                style={{
                  padding: "0.85rem 1.25rem",
                  backgroundColor: "#0B0C0E",
                }}
              >
                <div
                  className="flex items-center flex-wrap sm:flex-nowrap"
                  style={{ gap: "0.65rem" }}
                >
                  <form
                    onSubmit={handleSubmit}
                    className="flex items-center flex-1 min-w-0 rounded-xl border border-white/10 focus-within:border-amber-500/50 transition-colors"
                    style={{
                      padding: "0.52rem 0.85rem",
                      gap: "0.6rem",
                      backgroundColor: "#121317",
                    }}
                  >
                    <SearchIcon
                      className="text-zinc-500 shrink-0"
                      size={15}
                      strokeWidth={1.6}
                    />
                    <input
                      type="text"
                      value={query}
                      onChange={(e) => setQuery(e.target.value)}
                      placeholder={
                        lang === "kn"
                          ? "ಕನ್ನಡ ಅಥವಾ ಇಂಗ್ಲಿಷ್‌ನಲ್ಲಿ ಮುಂದಿನ ಪ್ರಶ್ನೆ ಕೇಳಿ..."
                          : "Ask a follow-up legal question or enter an AIR citation..."
                      }
                      className="flex-1 bg-transparent border-none outline-none text-sm text-zinc-100 placeholder:text-zinc-500 min-w-0"
                    />
                    <button
                      type="submit"
                      disabled={!query.trim() || appState === "searching"}
                      aria-label="Submit query"
                      className="flex items-center justify-center rounded-lg border-none cursor-pointer disabled:opacity-40 transition-opacity shrink-0"
                      style={{
                        width: "1.9rem",
                        height: "1.9rem",
                        backgroundColor: "#EAB308",
                        color: "#0B0C0E",
                      }}
                    >
                      <Send size={13} />
                    </button>
                  </form>
                  <LanguageToggle lang={lang} onChange={setLang} />
                </div>
              </div>
            </main>

            {/* RIGHT EVIDENCE & STANCE INSPECTOR (380px on desktop) */}
            <aside
              className="w-full lg:w-[380px] shrink-0 h-[44vh] lg:h-full overflow-hidden"
              style={{ backgroundColor: "#0E0F12" }}
            >
              <EvidencePanel
                sources={sources}
                isLoading={appState === "searching"}
                sourceCount={sources.length}
                activeCourtFilter={activeCourtFilter}
                activeJudgeFilter={activeJudgeFilter}
                onClearActiveFilter={() => {
                  setActiveCourtFilter(null);
                  setActiveJudgeFilter(null);
                }}
                onSelectJudge={(judgeName) => {
                  setActiveCourtFilter(null);
                  setActiveJudgeFilter(judgeName);
                }}
                selectedCourtTiers={selectedCourtTiers}
                stanceFilter={stanceFilter}
                highlightedSourceId={highlightedSourceId}
              />
            </aside>
          </div>
        </div>
      )}

      {/* LIVE SQLITE AUDIT DB SLIDE-OVER DRAWER */}
      <AuditDrawer
        open={auditDrawerOpen}
        onClose={() => setAuditDrawerOpen(false)}
        stats={auditStats}
        loading={auditLoading}
        error={auditError}
        onRefresh={fetchAuditStats}
        onSelectQuery={(q) => runQuery(q)}
      />
    </div>
  );
}
