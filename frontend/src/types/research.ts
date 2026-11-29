export interface SourceMeta {
  index: number;
  doc_id?: string;
  court: string;
  authority_weight?: number;
  title: string;
  url?: string;
  cited_by?: number;
  stance?: "holding" | "argument" | "both" | "neither" | string;
  cited?: boolean;
  judges?: string[];
  score?: number;
  score_type?: string;
  text?: string;
}

export interface CourtSummaryItem {
  court_name: string;
  authority_weight: number;
  source_ids: number[];
  case_count: number;
}

export interface JudgeSummaryItem {
  judge_name: string;
  court_name: string;
  source_ids: number[];
  case_count: number;
}

export interface AuditTotals {
  total_queries: number;
  en_queries: number;
  kn_queries: number;
  refusal_count: number;
  avg_retriever_ms: number;
  avg_generation_ms: number;
  dpo_feedback_count?: number;
  judgments_indexed?: number;
}

export interface AuditRecentRequest {
  id: number;
  ts: string;
  lang: "en" | "kn" | string;
  route: string;
  query: string;
  refused: boolean;
  n_cited: number;
  retriever_ms: number;
  generation_ms: number;
}

export interface AuditTopJudge {
  judge_id: string;
  judge_name: string;
  designation: string;
  court_code: string;
  judgment_count: number;
}

export interface AuditStatsResponse {
  totals: AuditTotals;
  recent_requests: AuditRecentRequest[];
  top_judges: AuditTopJudge[];
}

export type CourtTierKey = "SC" | "HC_DB" | "HC_SB" | "TRIB";
export type StanceFilterKey = "all" | "holding" | "argument" | "procedural";
export type LangMode = "auto" | "en" | "kn";

export const API_BASE =
  process.env.NEXT_PUBLIC_API_URL || "http://127.0.0.1:8000";

export function classifyCourtTier(
  court: string,
  authorityWeight?: number,
  benchSize?: number
): CourtTierKey {
  const c = (court || "").toLowerCase();
  if (c.includes("supreme")) return "SC";
  if (c.includes("high court")) {
    if (
      (typeof authorityWeight === "number" && authorityWeight >= 0.84) ||
      (typeof benchSize === "number" && benchSize >= 2)
    ) {
      return "HC_DB";
    }
    return "HC_SB";
  }
  return "TRIB";
}

export function normalizeStanceBucket(
  stance?: string
): "holding" | "argument" | "procedural" {
  const s = (stance || "").toLowerCase();
  if (s === "holding" || s === "both") return "holding";
  if (s === "argument") return "argument";
  return "procedural";
}

