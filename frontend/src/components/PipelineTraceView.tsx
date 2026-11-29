"use client";

import React from "react";
import {
  GitBranch,
  Search,
  Layers,
  Sparkles,
  CheckCircle2,
  ArrowRight,
  Languages,
  Clock,
} from "lucide-react";
import { AgentTerminal, AgentThought } from "@/components/AgentTerminal";

interface PipelineTraceViewProps {
  route: string;
  retrieverMs: number;
  generationMs: number;
  sourceCount: number;
  effectiveLang: "en" | "kn";
  isLoading: boolean;
  thoughts: AgentThought[];
}

export function PipelineTraceView({
  route,
  retrieverMs,
  generationMs,
  sourceCount,
  effectiveLang,
  isLoading,
  thoughts,
}: PipelineTraceViewProps) {
  const isExact = route === "exact_citation";
  const hasCompleted = !isLoading && sourceCount > 0;

  const nodes = [
    {
      id: "exact",
      layer: "Layer 1",
      title: "ExactIndex Router",
      subtitle: isExact
        ? "Matched citation / section key"
        : "No exact citation — routed to Hybrid",
      icon: <GitBranch size={15} />,
      active: isExact || isLoading,
      status: isExact ? "MATCHED" : "BYPASSED",
    },
    {
      id: "hybrid",
      layer: "Layer 2",
      title: "Hybrid BM25 + Dense",
      subtitle: "bge-small-en-v1.5 + case-sensitive BM25",
      icon: <Search size={15} />,
      active: !isExact || hasCompleted,
      status: hasCompleted ? "EXECUTED" : isLoading ? "ACTIVE" : "READY",
    },
    {
      id: "rerank",
      layer: "Layer 3",
      title: "bge-reranker-base",
      subtitle: "Cross-encoder + Court authority weight",
      icon: <Sparkles size={15} />,
      active: hasCompleted || isLoading,
      status: hasCompleted ? `${sourceCount} RANKED` : isLoading ? "SCORING" : "READY",
    },
    {
      id: "parent",
      layer: "Layer 4",
      title: "Parent Window = 1",
      subtitle: "Neighbor expansion + Stance classifier",
      icon: <Layers size={15} />,
      active: hasCompleted,
      status: hasCompleted ? "EXPANDED" : isLoading ? "PENDING" : "READY",
    },
  ];

  return (
    <div className="flex flex-col" style={{ gap: "1.25rem" }}>
      {/* Pipeline Telemetry Banner */}
      <div
        className="rounded-xl border border-white/10 flex flex-wrap items-center justify-between"
        style={{
          padding: "0.85rem 1rem",
          gap: "0.75rem",
          backgroundColor: "#121317",
        }}
      >
        <div className="flex items-center flex-wrap" style={{ gap: "0.65rem" }}>
          <span className="text-[10px] font-mono uppercase tracking-[0.18em] text-amber-400 font-semibold">
            4-Layer Retrieval Architecture
          </span>
          <span
            className="text-[10px] font-mono rounded border border-amber-500/35 text-amber-300"
            style={{
              padding: "0.15rem 0.45rem",
              backgroundColor: "rgba(234, 179, 8, 0.12)",
            }}
          >
            {isExact ? "EXACT_INDEX" : "HYBRID + RERANK"}
          </span>
          {effectiveLang === "kn" && (
            <span
              className="inline-flex items-center text-[10px] font-mono rounded border border-emerald-500/35 text-emerald-300"
              style={{
                gap: "0.3rem",
                padding: "0.15rem 0.45rem",
                backgroundColor: "rgba(16, 185, 129, 0.12)",
              }}
            >
              <Languages size={11} /> KN → EN Retrieve → Citation-Safe KN
            </span>
          )}
        </div>

        <div
          className="flex items-center text-[11px] font-mono text-zinc-400"
          style={{ gap: "0.75rem" }}
        >
          <span className="inline-flex items-center" style={{ gap: "0.3rem" }}>
            <Clock size={12} className="text-amber-400" />
            Retrieval: <strong className="text-zinc-200">{retrieverMs}ms</strong>
          </span>
          <span>
            Generation: <strong className="text-zinc-200">{generationMs}ms</strong>
          </span>
        </div>
      </div>

      {/* 4-Layer Visual Node Timeline */}
      <div
        className="grid grid-cols-1 md:grid-cols-4 relative"
        style={{ gap: "0.75rem" }}
      >
        {nodes.map((node, idx) => (
          <div key={node.id} className="relative flex items-stretch">
            <div
              className="flex-1 rounded-xl border flex flex-col justify-between transition-all"
              style={{
                padding: "0.9rem",
                backgroundColor: node.active ? "#121317" : "#0D0E11",
                borderColor: node.active
                  ? "rgba(234, 179, 8, 0.35)"
                  : "rgba(255, 255, 255, 0.08)",
              }}
            >
              <div>
                <div
                  className="flex items-center justify-between"
                  style={{ marginBottom: "0.55rem" }}
                >
                  <span className="text-[10px] font-mono uppercase tracking-wider text-zinc-500">
                    {node.layer}
                  </span>
                  <span
                    className="text-[9px] font-mono uppercase tracking-wider rounded"
                    style={{
                      padding: "0.1rem 0.35rem",
                      backgroundColor: node.active
                        ? "rgba(234, 179, 8, 0.14)"
                        : "rgba(255, 255, 255, 0.05)",
                      color: node.active ? "#FACC15" : "#71717A",
                    }}
                  >
                    {node.status}
                  </span>
                </div>

                <div
                  className="flex items-center"
                  style={{ gap: "0.45rem", marginBottom: "0.35rem" }}
                >
                  <span
                    style={{
                      color: node.active ? "#EAB308" : "#71717A",
                    }}
                  >
                    {node.icon}
                  </span>
                  <h4
                    className="text-xs font-semibold"
                    style={{ color: "#F4F2EB" }}
                  >
                    {node.title}
                  </h4>
                </div>

                <p className="text-[11px] leading-relaxed text-zinc-400">
                  {node.subtitle}
                </p>
              </div>

              <div
                className="flex items-center text-[10px] font-mono text-emerald-400/90"
                style={{ marginTop: "0.65rem", gap: "0.3rem" }}
              >
                {hasCompleted && node.active && (
                  <>
                    <CheckCircle2 size={11} /> Complete
                  </>
                )}
              </div>
            </div>

            {idx < nodes.length - 1 && (
              <div
                className="hidden md:flex items-center justify-center shrink-0 text-amber-500/40"
                style={{ width: "16px", marginRight: "-12px", zIndex: 2 }}
              >
                <ArrowRight size={13} />
              </div>
            )}
          </div>
        ))}
      </div>

      {/* Persistent LegalAgent Execution Trace */}
      <div>
        <div
          className="text-[10px] font-mono uppercase tracking-[0.18em] text-zinc-400"
          style={{ marginBottom: "0.6rem" }}
        >
          LegalAgent Tool Calls &amp; Scratchpad Trace ({thoughts.length} events)
        </div>
        {thoughts.length > 0 ? (
          <AgentTerminal thoughts={thoughts} />
        ) : (
          <div
            className="rounded-xl border border-white/10 text-xs font-mono text-zinc-500 text-center"
            style={{ padding: "1.75rem 1rem", backgroundColor: "#121317" }}
          >
            {isLoading
              ? "Waiting for LegalAgent orchestration events..."
              : "No agent tool trace recorded for this response (served from semantic cache or fast guardrail)."}
          </div>
        )}
      </div>
    </div>
  );
}

