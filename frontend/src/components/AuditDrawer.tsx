"use client";

import React, { useEffect } from "react";
import { AnimatePresence, motion } from "framer-motion";
import {
  Database,
  X,
  RefreshCw,
  Clock,
  Gavel,
  AlertTriangle,
  CheckCircle2,
  Languages,
  ArrowUpRight,
} from "lucide-react";
import { AuditStatsResponse } from "@/types/research";

interface AuditDrawerProps {
  open: boolean;
  onClose: () => void;
  stats: AuditStatsResponse | null;
  loading: boolean;
  error: string | null;
  onRefresh: () => void;
  onSelectQuery?: (query: string) => void;
}

function formatTs(ts: string): string {
  if (!ts) return "";
  try {
    const d = new Date(ts);
    if (Number.isNaN(d.getTime())) return ts.slice(0, 16);
    return d.toLocaleString(undefined, {
      month: "short",
      day: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    });
  } catch {
    return ts.slice(0, 16);
  }
}

export function AuditDrawer({
  open,
  onClose,
  stats,
  loading,
  error,
  onRefresh,
  onSelectQuery,
}: AuditDrawerProps) {
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, onClose]);

  const totals = stats?.totals;
  const maxJudgeCount = Math.max(
    1,
    ...(stats?.top_judges?.map((j) => j.judgment_count) || [1])
  );

  return (
    <AnimatePresence>
      {open && (
        <>
          {/* Backdrop */}
          <motion.div
            key="audit-backdrop"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={onClose}
            className="fixed inset-0 z-50"
            style={{ backgroundColor: "rgba(5, 6, 8, 0.72)", backdropFilter: "blur(4px)" }}
          />

          {/* Slide-over drawer */}
          <motion.aside
            key="audit-drawer"
            initial={{ x: "100%" }}
            animate={{ x: 0 }}
            exit={{ x: "100%" }}
            transition={{ type: "spring", stiffness: 360, damping: 34 }}
            role="dialog"
            aria-label="SQLite Audit DB Telemetry"
            className="fixed top-0 right-0 bottom-0 z-50 w-full max-w-[540px] flex flex-col border-l border-amber-500/30 shadow-2xl"
            style={{ backgroundColor: "#0B0C0E" }}
          >
            {/* Header */}
            <div
              className="flex items-center justify-between border-b border-white/10"
              style={{ padding: "1rem 1.25rem", backgroundColor: "#121317" }}
            >
              <div className="flex items-center" style={{ gap: "0.625rem" }}>
                <div
                  className="flex items-center justify-center rounded-lg border border-amber-500/40"
                  style={{
                    width: "2rem",
                    height: "2rem",
                    backgroundColor: "rgba(234, 179, 8, 0.12)",
                  }}
                >
                  <Database size={15} className="text-amber-400" />
                </div>
                <div>
                  <h2
                    className="text-sm font-semibold tracking-wide"
                    style={{ color: "#F4F2EB" }}
                  >
                    SQLite Audit DB
                  </h2>
                  <p
                    className="text-[11px] font-mono"
                    style={{ color: "#8B8A80" }}
                  >
                    ./data/audit.db · 3NF Live Telemetry
                  </p>
                </div>
              </div>

              <div className="flex items-center" style={{ gap: "0.5rem" }}>
                <button
                  type="button"
                  onClick={onRefresh}
                  disabled={loading}
                  className="flex items-center rounded-lg border border-white/10 text-xs font-mono hover:border-amber-500/40 transition-colors cursor-pointer"
                  style={{
                    padding: "0.375rem 0.65rem",
                    gap: "0.35rem",
                    backgroundColor: "#181920",
                    color: "#D4D3C7",
                  }}
                >
                  <RefreshCw
                    size={12}
                    className={loading ? "animate-spin text-amber-400" : "text-amber-400"}
                  />
                  Refresh
                </button>
                <button
                  type="button"
                  onClick={onClose}
                  aria-label="Close Audit Drawer"
                  className="flex items-center justify-center rounded-lg border border-white/10 hover:border-white/25 transition-colors cursor-pointer"
                  style={{
                    width: "2rem",
                    height: "2rem",
                    backgroundColor: "#181920",
                    color: "#A09F95",
                  }}
                >
                  <X size={15} />
                </button>
              </div>
            </div>

            {/* Body */}
            <div
              className="flex-1 overflow-y-auto flex flex-col"
              style={{ padding: "1.25rem", gap: "1.25rem" }}
            >
              {error && (
                <div
                  className="rounded-xl border border-red-500/30 text-xs flex items-center"
                  style={{
                    padding: "0.75rem 1rem",
                    gap: "0.5rem",
                    backgroundColor: "rgba(185, 28, 28, 0.14)",
                    color: "#FCA5A5",
                  }}
                >
                  <AlertTriangle size={14} />
                  <span>{error}</span>
                </div>
              )}

              {/* Totals KPI cards */}
              <section>
                <div
                  className="text-[10px] font-mono uppercase tracking-[0.18em] text-amber-400/90"
                  style={{ marginBottom: "0.625rem" }}
                >
                  Aggregate Metrics
                </div>
                <div
                  className="grid grid-cols-2"
                  style={{ gap: "0.625rem" }}
                >
                  <div
                    className="rounded-xl border border-white/10"
                    style={{ padding: "0.85rem 1rem", backgroundColor: "#121317" }}
                  >
                    <div className="text-[10px] font-mono uppercase tracking-wider text-zinc-400">
                      Total Queries
                    </div>
                    <div
                      className="text-2xl font-semibold font-mono"
                      style={{ color: "#F4F2EB", marginTop: "0.2rem" }}
                    >
                      {totals ? totals.total_queries : "—"}
                    </div>
                    <div
                      className="flex items-center text-[11px] font-mono text-zinc-400"
                      style={{ gap: "0.5rem", marginTop: "0.3rem" }}
                    >
                      <Languages size={11} className="text-amber-400" />
                      <span>
                        EN {totals?.en_queries ?? 0} · KN {totals?.kn_queries ?? 0}
                      </span>
                    </div>
                  </div>

                  <div
                    className="rounded-xl border border-white/10"
                    style={{ padding: "0.85rem 1rem", backgroundColor: "#121317" }}
                  >
                    <div className="text-[10px] font-mono uppercase tracking-wider text-zinc-400">
                      Avg Latency
                    </div>
                    <div
                      className="text-2xl font-semibold font-mono text-amber-400"
                      style={{ marginTop: "0.2rem" }}
                    >
                      {totals
                        ? `${Math.round(totals.avg_retriever_ms + totals.avg_generation_ms)}ms`
                        : "—"}
                    </div>
                    <div
                      className="flex items-center text-[11px] font-mono text-zinc-400"
                      style={{ gap: "0.4rem", marginTop: "0.3rem" }}
                    >
                      <Clock size={11} className="text-zinc-500" />
                      <span>
                        Ret {Math.round(totals?.avg_retriever_ms ?? 0)}ms · Gen{" "}
                        {Math.round(totals?.avg_generation_ms ?? 0)}ms
                      </span>
                    </div>
                  </div>

                  <div
                    className="rounded-xl border border-white/10"
                    style={{ padding: "0.75rem 1rem", backgroundColor: "#121317" }}
                  >
                    <div className="text-[10px] font-mono uppercase tracking-wider text-zinc-400">
                      Grounded Refusals
                    </div>
                    <div
                      className="text-lg font-semibold font-mono"
                      style={{ color: "#F4F2EB", marginTop: "0.15rem" }}
                    >
                      {totals ? totals.refusal_count : "—"}
                    </div>
                    <div className="text-[10px] font-mono text-zinc-500">
                      Anti-hallucination abstentions
                    </div>
                  </div>

                  <div
                    className="rounded-xl border border-white/10"
                    style={{ padding: "0.75rem 1rem", backgroundColor: "#121317" }}
                  >
                    <div className="text-[10px] font-mono uppercase tracking-wider text-zinc-400">
                      Indexed Judgments
                    </div>
                    <div
                      className="text-lg font-semibold font-mono text-emerald-400"
                      style={{ marginTop: "0.15rem" }}
                    >
                      {totals?.judgments_indexed ?? "—"}
                    </div>
                    <div className="text-[10px] font-mono text-zinc-500">
                      DPO edits saved: {totals?.dpo_feedback_count ?? 0}
                    </div>
                  </div>
                </div>
              </section>

              {/* Top Judges */}
              <section>
                <div
                  className="flex items-center justify-between"
                  style={{ marginBottom: "0.625rem" }}
                >
                  <span className="text-[10px] font-mono uppercase tracking-[0.18em] text-amber-400/90 flex items-center" style={{ gap: "0.4rem" }}>
                    <Gavel size={12} /> Top 10 Judges (3NF Bench Registry)
                  </span>
                  <span className="text-[10px] font-mono text-zinc-500">
                    judges_master ⋈ judgment_judges
                  </span>
                </div>

                <div
                  className="rounded-xl border border-white/10 overflow-hidden"
                  style={{ backgroundColor: "#121317" }}
                >
                  {stats?.top_judges && stats.top_judges.length > 0 ? (
                    <div className="divide-y divide-white/5">
                      {stats.top_judges.map((j, idx) => {
                        const pct = Math.max(
                          6,
                          Math.round((j.judgment_count / maxJudgeCount) * 100)
                        );
                        return (
                          <div
                            key={j.judge_id}
                            style={{ padding: "0.625rem 0.875rem" }}
                          >
                            <div
                              className="flex items-center justify-between text-xs"
                              style={{ gap: "0.5rem" }}
                            >
                              <div className="flex items-center min-w-0" style={{ gap: "0.5rem" }}>
                                <span className="font-mono text-[10px] text-amber-400/80 w-4 shrink-0">
                                  #{idx + 1}
                                </span>
                                <span
                                  className="font-medium truncate"
                                  style={{ color: "#F4F2EB" }}
                                >
                                  {j.judge_name}
                                </span>
                              </div>
                              <div className="flex items-center shrink-0" style={{ gap: "0.5rem" }}>
                                <span
                                  className="text-[10px] font-mono rounded border border-white/10 text-zinc-400"
                                  style={{ padding: "0.1rem 0.35rem", backgroundColor: "#181920" }}
                                >
                                  {j.court_code}
                                </span>
                                <span className="font-mono text-xs text-amber-400 font-semibold">
                                  {j.judgment_count}
                                </span>
                              </div>
                            </div>
                            <div
                              className="w-full rounded-full overflow-hidden"
                              style={{
                                height: "3px",
                                marginTop: "0.4rem",
                                backgroundColor: "rgba(255,255,255,0.06)",
                              }}
                            >
                              <div
                                style={{
                                  width: `${pct}%`,
                                  height: "100%",
                                  background:
                                    "linear-gradient(90deg, #D97706 0%, #EAB308 100%)",
                                }}
                              />
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  ) : (
                    <div
                      className="text-xs text-zinc-500 font-mono text-center"
                      style={{ padding: "1.25rem" }}
                    >
                      {loading ? "Loading bench records..." : "No judge records found."}
                    </div>
                  )}
                </div>
              </section>

              {/* Recent request_log */}
              <section>
                <div
                  className="flex items-center justify-between"
                  style={{ marginBottom: "0.625rem" }}
                >
                  <span className="text-[10px] font-mono uppercase tracking-[0.18em] text-amber-400/90">
                    Recent Request Log (Last 12)
                  </span>
                  <span className="text-[10px] font-mono text-zinc-500">
                    Click row to re-run
                  </span>
                </div>

                <div
                  className="rounded-xl border border-white/10 overflow-hidden divide-y divide-white/5"
                  style={{ backgroundColor: "#121317" }}
                >
                  {stats?.recent_requests && stats.recent_requests.length > 0 ? (
                    stats.recent_requests.map((req) => (
                      <button
                        key={req.id}
                        type="button"
                        onClick={() => {
                          if (onSelectQuery) {
                            onSelectQuery(req.query);
                            onClose();
                          }
                        }}
                        className="w-full text-left hover:bg-white/[0.04] transition-colors cursor-pointer block"
                        style={{ padding: "0.75rem 0.875rem", background: "transparent", border: "none" }}
                      >
                        <div
                          className="flex items-start justify-between"
                          style={{ gap: "0.5rem" }}
                        >
                          <p
                            className="text-xs leading-relaxed line-clamp-2 flex-1"
                            style={{ color: "#E5E4DC" }}
                          >
                            {req.query}
                          </p>
                          <ArrowUpRight
                            size={13}
                            className="text-zinc-500 shrink-0"
                            style={{ marginTop: "0.15rem" }}
                          />
                        </div>
                        <div
                          className="flex items-center flex-wrap text-[10px] font-mono"
                          style={{ gap: "0.45rem", marginTop: "0.45rem" }}
                        >
                          <span
                            className="rounded uppercase font-semibold"
                            style={{
                              padding: "0.1rem 0.35rem",
                              backgroundColor:
                                req.lang === "kn"
                                  ? "rgba(234, 179, 8, 0.18)"
                                  : "rgba(59, 130, 246, 0.16)",
                              color: req.lang === "kn" ? "#FACC15" : "#93C5FD",
                            }}
                          >
                            {req.lang === "kn" ? "KN" : "EN"}
                          </span>
                          <span
                            className="rounded border border-white/10 text-zinc-300"
                            style={{ padding: "0.1rem 0.35rem", backgroundColor: "#181920" }}
                          >
                            {req.route === "exact_citation"
                              ? "EXACT_INDEX"
                              : "HYBRID+RERANK"}
                          </span>
                          {req.refused ? (
                            <span className="text-amber-400 flex items-center" style={{ gap: "0.2rem" }}>
                              <AlertTriangle size={10} /> Refused
                            </span>
                          ) : (
                            <span className="text-emerald-400 flex items-center" style={{ gap: "0.2rem" }}>
                              <CheckCircle2 size={10} /> {req.n_cited} cited
                            </span>
                          )}
                          <span className="text-zinc-500 ml-auto">
                            {req.retriever_ms + req.generation_ms}ms · {formatTs(req.ts)}
                          </span>
                        </div>
                      </button>
                    ))
                  ) : (
                    <div
                      className="text-xs text-zinc-500 font-mono text-center"
                      style={{ padding: "1.25rem" }}
                    >
                      {loading ? "Loading audit logs..." : "No logged requests yet."}
                    </div>
                  )}
                </div>
              </section>
            </div>
          </motion.aside>
        </>
      )}
    </AnimatePresence>
  );
}

