"use client";

import { motion, AnimatePresence } from "framer-motion";
import {
  AlertTriangle,
  Edit3,
  Send,
  CheckCircle2,
  Columns2,
  FileText,
  Gavel,
} from "lucide-react";
import { useState, useEffect } from "react";
import { API_BASE, SourceMeta } from "@/types/research";

interface Props {
  answer: string;
  englishAnswer?: string | null;
  query: string;
  sources?: SourceMeta[];
  status: string;
  refused: boolean;
  isLoading: boolean;
  effectiveLang?: "en" | "kn";
  onCitationClick?: (sourceIndex: number) => void;
}

function CitationBadge({
  num,
  sources,
  onCitationClick,
}: {
  num: string;
  sources?: SourceMeta[];
  onCitationClick?: (sourceIndex: number) => void;
}) {
  const [isHovered, setIsHovered] = useState(false);
  const idxNum = parseInt(num, 10);
  const source =
    sources?.find((s) => s.index === idxNum) ?? sources?.[idxNum - 1];

  return (
    <span
      className="relative inline-block"
      onMouseEnter={() => setIsHovered(true)}
      onMouseLeave={() => setIsHovered(false)}
    >
      <button
        type="button"
        onClick={() => onCitationClick?.(idxNum)}
        className="citation-badge"
        title={source ? `${source.court}: ${source.title}` : `Source [${num}]`}
      >
        {num}
      </button>
      <AnimatePresence>
        {isHovered && source && (
          <motion.div
            initial={{ opacity: 0, y: 8, scale: 0.96 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 4, scale: 0.96 }}
            transition={{ type: "spring", stiffness: 520, damping: 28 }}
            className="absolute bottom-full left-1/2 -translate-x-1/2 mb-2 w-80 z-50 pointer-events-none"
          >
            <div
              className="bg-[#121317] border border-amber-500/40 shadow-2xl z-50 rounded-xl flex flex-col"
              style={{
                backgroundColor: "#121317",
                opacity: 1,
                padding: "0.9rem 1rem",
                gap: "0.5rem",
                boxShadow:
                  "0 20px 50px rgba(0, 0, 0, 0.92), 0 0 0 1px rgba(234, 179, 8, 0.18)",
              }}
            >
              <div
                className="flex items-center justify-between text-[0.65rem] uppercase tracking-widest font-bold font-mono"
                style={{ color: "#EAB308", gap: "0.5rem" }}
              >
                <span className="truncate">
                  [{num}] · {source.court || "Unknown Court"}
                </span>
                {typeof source.authority_weight === "number" && (
                  <span
                    className="rounded border border-amber-500/40 shrink-0"
                    style={{
                      padding: "0.08rem 0.35rem",
                      backgroundColor: "rgba(234, 179, 8, 0.14)",
                      color: "#FACC15",
                    }}
                  >
                    {source.authority_weight.toFixed(2)}×
                  </span>
                )}
              </div>

              <p
                className="text-[0.84rem] leading-snug font-sans line-clamp-3"
                style={{ color: "#F4F2EB" }}
              >
                {source.title || "Untitled Document"}
              </p>

              {source.judges && source.judges.length > 0 && (
                <div
                  className="flex items-center text-[11px] font-mono truncate"
                  style={{ gap: "0.35rem", color: "#D4D3C7" }}
                >
                  <Gavel size={11} className="text-amber-400 shrink-0" />
                  <span className="truncate">{source.judges.join(", ")}</span>
                </div>
              )}

              <div
                className="text-[11px] font-mono border-t border-white/10 flex items-center justify-between"
                style={{
                  color: "#A09F95",
                  paddingTop: "0.45rem",
                  marginTop: "0.15rem",
                }}
              >
                <span className="uppercase tracking-wider">
                  {source.stance ? `stance: ${source.stance}` : "grounded source"}
                </span>
                {typeof source.cited_by === "number" && (
                  <span>cited by {source.cited_by}</span>
                )}
              </div>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </span>
  );
}

// Render answer text with interactive citation badges (supports [1] and [1, 3])
function renderAnswer(
  text: string,
  sources?: SourceMeta[],
  onCitationClick?: (sourceIndex: number) => void
) {
  const parts = text.split(/(\[\d+(?:\s*,\s*\d+)*\])/g);
  return parts.map((part, i) => {
    const match = part.match(/^\[(\d+(?:\s*,\s*\d+)*)\]$/);
    if (match) {
      const nums = match[1]
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean);
      return (
        <span key={i} className="inline-flex items-center gap-0.5">
          {nums.map((num, idx) => (
            <CitationBadge
              key={`${i}-${idx}`}
              num={num}
              sources={sources}
              onCitationClick={onCitationClick}
            />
          ))}
        </span>
      );
    }
    const boldParts = part.split(/(\*\*[^*]+\*\*)/g);
    return (
      <span key={i}>
        {boldParts.map((bp, j) => {
          if (bp.startsWith("**") && bp.endsWith("**")) {
            return (
              <strong
                key={j}
                className="font-semibold text-[var(--color-ivory)]"
              >
                {bp.slice(2, -2)}
              </strong>
            );
          }
          return bp;
        })}
      </span>
    );
  });
}

function renderAnswerWithThinking(
  text: string,
  sources?: SourceMeta[],
  onCitationClick?: (sourceIndex: number) => void
) {
  if (!text.includes("<think>")) {
    return (
      <span className="whitespace-pre-wrap break-words">
        {renderAnswer(text, sources, onCitationClick)}
      </span>
    );
  }

  const parts: { type: "text" | "think"; content: string; isStreaming?: boolean }[] = [];
  let currentText = text;

  while (currentText.includes("<think>")) {
    const startIdx = currentText.indexOf("<think>");
    if (startIdx > 0) {
      parts.push({ type: "text", content: currentText.slice(0, startIdx) });
    }

    const endIdx = currentText.indexOf("</think>", startIdx);
    if (endIdx !== -1) {
      parts.push({
        type: "think",
        content: currentText.slice(startIdx + 7, endIdx),
      });
      currentText = currentText.slice(endIdx + 8);
    } else {
      parts.push({
        type: "think",
        content: currentText.slice(startIdx + 7),
        isStreaming: true,
      });
      currentText = "";
      break;
    }
  }

  if (currentText.length > 0) {
    parts.push({ type: "text", content: currentText });
  }

  return parts.map((part, i) => {
    if (part.type === "think") {
      return (
        <details
          key={i}
          className="group rounded-xl bg-[#0F0F13] border border-[var(--color-graphite-border)] shadow-inner overflow-hidden"
          style={{ margin: "1rem 0" }}
        >
          <summary
            className="flex items-center cursor-pointer outline-none hover:bg-white/5 transition-colors list-none [&::-webkit-details-marker]:hidden"
            style={{ padding: "0.75rem", gap: "0.5rem" }}
          >
            <div className="w-1.5 h-1.5 rounded-full bg-[var(--color-ash)] opacity-70 group-open:bg-[var(--color-gold)] transition-colors" />
            <span className="text-[0.625rem] uppercase tracking-[0.2em] text-[var(--color-ash)] font-bold opacity-70 group-open:text-[var(--color-gold)] transition-colors select-none">
              Engine Reasoning
            </span>
            {part.isStreaming && (
              <motion.span
                className="inline-block w-1 h-4 bg-[var(--color-gold)] opacity-50"
                style={{ marginLeft: "0.25rem" }}
                animate={{ opacity: [0.2, 0.7, 0.2] }}
                transition={{ duration: 1.2, repeat: Infinity }}
              />
            )}
          </summary>
          <div
            className="border-t border-white/5"
            style={{ padding: "0.75rem 1rem 1rem" }}
          >
            <p className="text-[0.875rem] text-[var(--color-fog)] leading-relaxed italic opacity-80 whitespace-pre-wrap break-words">
              {part.content.trim()}
            </p>
          </div>
        </details>
      );
    }
    return (
      <span key={i} className="whitespace-pre-wrap break-words">
        {renderAnswer(part.content, sources, onCitationClick)}
      </span>
    );
  });
}

function ReasoningIndicator({ status }: { status: string }) {
  return (
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      className="flex flex-col"
      style={{ gap: "1.25rem", padding: "1rem 0" }}
    >
      <div className="flex flex-col" style={{ gap: "0.625rem" }}>
        {[1, 0.72, 0.88, 0.54].map((w, i) => (
          <motion.div
            key={i}
            className="h-[3px] rounded-full bg-[var(--color-graphite-mid)]"
            style={{ width: `${w * 100}%` }}
            animate={{ opacity: [0.3, 0.7, 0.3] }}
            transition={{
              duration: 1.8,
              repeat: Infinity,
              delay: i * 0.18,
              ease: "easeInOut",
            }}
          />
        ))}
      </div>

      {status && (
        <motion.p
          key={status}
          initial={{ opacity: 0, y: 4 }}
          animate={{ opacity: 1, y: 0 }}
          className="text-xs text-amber-400/90 font-mono tracking-wider uppercase"
        >
          {status}
        </motion.p>
      )}

      <div className="flex flex-col" style={{ gap: "0.75rem", marginTop: "0.25rem" }}>
        {[0.95, 0.88, 0.72, 0.9, 0.65].map((w, i) => (
          <motion.div
            key={i}
            className="h-3.5 rounded-md bg-[var(--color-graphite-mid)]"
            style={{ width: `${w * 100}%` }}
            animate={{ opacity: [0.2, 0.4, 0.2] }}
            transition={{ duration: 2.2, repeat: Infinity, delay: i * 0.12 }}
          />
        ))}
      </div>
    </motion.div>
  );
}

export function AnswerCanvas({
  answer,
  englishAnswer,
  query,
  sources,
  status,
  refused,
  isLoading,
  effectiveLang = "en",
  onCitationClick,
}: Props) {
  const [isEditing, setIsEditing] = useState(false);
  const [editedAnswer, setEditedAnswer] = useState("");
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [submitSuccess, setSubmitSuccess] = useState(false);
  const [splitView, setSplitView] = useState(false);

  const canSplitView =
    effectiveLang === "kn" &&
    Boolean(englishAnswer && englishAnswer.trim()) &&
    !refused &&
    !isLoading;

  useEffect(() => {
    if (answer) {
      setEditedAnswer(answer);
      setSubmitSuccess(false);
      setIsEditing(false);
    }
  }, [answer]);

  useEffect(() => {
    if (!canSplitView) {
      setSplitView(false);
    }
  }, [canSplitView]);

  const handleSubmitCorrection = async () => {
    if (!editedAnswer.trim() || editedAnswer === answer) {
      setIsEditing(false);
      return;
    }

    setIsSubmitting(true);
    try {
      const response = await fetch(`${API_BASE}/submit_correction`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          query,
          original_answer: answer,
          corrected_answer: editedAnswer,
        }),
      });
      if (response.ok) {
        setSubmitSuccess(true);
        setTimeout(() => setSubmitSuccess(false), 3000);
      }
    } catch (e) {
      console.error("Failed to submit correction", e);
    } finally {
      setIsSubmitting(false);
      setIsEditing(false);
    }
  };

  return (
    <div className="relative">
      <AnimatePresence mode="wait">
        {isLoading && !answer && (
          <ReasoningIndicator key="loading" status={status} />
        )}
      </AnimatePresence>

      {/* Refused state */}
      {refused && (
        <motion.div
          initial={{ opacity: 0, y: 8 }}
          animate={{ opacity: 1, y: 0 }}
          className="flex items-start rounded-xl border border-amber-500/35"
          style={{
            gap: "1rem",
            padding: "1.125rem 1.25rem",
            marginBottom: "1.5rem",
            backgroundColor: "rgba(217, 119, 6, 0.09)",
          }}
        >
          <AlertTriangle
            className="text-amber-500 shrink-0"
            size={18}
            strokeWidth={1.6}
            style={{ marginTop: "0.15rem" }}
          />
          <div>
            <p
              className="text-amber-400 text-sm font-semibold"
              style={{ marginBottom: "0.3rem" }}
            >
              Insufficient source material
            </p>
            {effectiveLang === "kn" && (
              <p
                className="text-amber-300/90 text-xs leading-relaxed"
                style={{ marginBottom: "0.35rem" }}
              >
                ಲಭ್ಯವಿರುವ ತೀರ್ಪುಗಳಲ್ಲಿ ಈ ಪ್ರಶ್ನೆಗೆ ಸಾಕಷ್ಟು ಮಾಹಿತಿ ಕಂಡುಬಂದಿಲ್ಲ.
              </p>
            )}
            <p className="text-amber-200/70 text-xs leading-relaxed">
              The retrieved passages do not contain enough grounded information to
              form a reliable answer. Try rephrasing or narrowing your query.
            </p>
          </div>
        </motion.div>
      )}

      {/* Error / Generation Failed state */}
      {!isLoading && !answer && !refused && (
        <motion.div
          initial={{ opacity: 0, y: 8 }}
          animate={{ opacity: 1, y: 0 }}
          className="flex items-start rounded-xl border border-red-900/40 bg-red-950/15"
          style={{ gap: "1rem", padding: "1.125rem 1.25rem", marginBottom: "1.5rem" }}
        >
          <AlertTriangle
            className="text-red-500 shrink-0"
            size={16}
            strokeWidth={1.5}
            style={{ marginTop: "0.15rem" }}
          />
          <div>
            <p
              className="text-red-400 text-sm font-medium"
              style={{ marginBottom: "0.25rem" }}
            >
              Generation Failed
            </p>
            <p className="text-red-300/70 text-xs leading-relaxed">
              {status.includes("Error")
                ? status
                : "The agent stopped unexpectedly without returning a final answer. Please try again or simplify your query."}
            </p>
          </div>
        </motion.div>
      )}

      {/* User Query Header Card */}
      {query && (
        <motion.div
          initial={{ opacity: 0, y: 8 }}
          animate={{ opacity: 1, y: 0 }}
          className="flex items-start justify-between flex-wrap"
          style={{ marginBottom: "1.5rem", gap: "0.75rem" }}
        >
          <div
            className="rounded-xl border border-white/10 text-[var(--color-ivory)] text-[0.95rem] leading-relaxed flex-1 min-w-0"
            style={{
              padding: "0.85rem 1.15rem",
              backgroundColor: "#121317",
            }}
          >
            <div
              className="text-[10px] font-mono uppercase tracking-[0.18em] text-amber-400/80"
              style={{ marginBottom: "0.3rem" }}
            >
              Research Query
            </div>
            <div className="font-normal">{query}</div>
          </div>

          {canSplitView && (
            <button
              type="button"
              onClick={() => setSplitView((v) => !v)}
              className="flex items-center rounded-lg border text-xs font-mono transition-all cursor-pointer shrink-0 self-start"
              style={{
                padding: "0.55rem 0.85rem",
                gap: "0.45rem",
                backgroundColor: splitView
                  ? "rgba(234, 179, 8, 0.16)"
                  : "#121317",
                borderColor: splitView
                  ? "rgba(234, 179, 8, 0.55)"
                  : "rgba(255, 255, 255, 0.12)",
                color: splitView ? "#FACC15" : "#D4D3C7",
              }}
            >
              {splitView ? <FileText size={13} /> : <Columns2 size={13} />}
              {splitView ? "Single View (ಕನ್ನಡ)" : "Bilingual Split View"}
            </button>
          )}
        </motion.div>
      )}

      {/* Assistant Answer Area */}
      {answer && !isEditing && !refused && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          transition={{ type: "spring", stiffness: 400, damping: 30 }}
          className="flex flex-col"
          style={{ gap: "1.25rem" }}
        >
          {splitView && englishAnswer ? (
            <div
              className="grid grid-cols-1 lg:grid-cols-2"
              style={{ gap: "1.25rem" }}
            >
              <div
                className="rounded-xl border border-white/10"
                style={{ padding: "1.25rem 1.4rem", backgroundColor: "#121317" }}
              >
                <div
                  className="text-[10px] font-mono uppercase tracking-[0.18em] text-amber-400 border-b border-white/10"
                  style={{ paddingBottom: "0.6rem", marginBottom: "0.9rem" }}
                >
                  Grounded English Synthesis
                </div>
                <div className="answer-prose text-[var(--color-parchment)] text-[0.94rem] leading-[1.85]">
                  {renderAnswerWithThinking(
                    englishAnswer,
                    sources,
                    onCitationClick
                  )}
                </div>
              </div>

              <div
                className="rounded-xl border border-amber-500/30"
                style={{ padding: "1.25rem 1.4rem", backgroundColor: "#121317" }}
              >
                <div
                  className="text-[10px] font-mono uppercase tracking-[0.18em] text-amber-400 border-b border-amber-500/20"
                  style={{ paddingBottom: "0.6rem", marginBottom: "0.9rem" }}
                >
                  ಕನ್ನಡ ಅನುವಾದ · Citation-Safe Kannada
                </div>
                <div className="answer-prose text-[var(--color-parchment)] text-[0.95rem] leading-[1.95]">
                  {renderAnswerWithThinking(answer, sources, onCitationClick)}
                </div>
              </div>
            </div>
          ) : (
            <div className="flex" style={{ gap: "1rem" }}>
              <div
                className="w-8 h-8 rounded-full flex items-center justify-center shrink-0"
                style={{
                  marginTop: "0.2rem",
                  backgroundColor: "rgba(234, 179, 8, 0.14)",
                  border: "1px solid rgba(234, 179, 8, 0.38)",
                }}
              >
                <span className="text-amber-400 font-bold font-serif text-xs">
                  ML
                </span>
              </div>
              <div className="answer-prose text-[var(--color-parchment)] text-[0.975rem] leading-[1.92] flex-1 min-w-0">
                <div>
                  {renderAnswerWithThinking(answer, sources, onCitationClick)}
                </div>

                {isLoading && (
                  <motion.span
                    className="inline-block w-[2px] h-4 bg-amber-400 align-middle"
                    style={{ marginLeft: "0.2rem" }}
                    animate={{ opacity: [1, 0] }}
                    transition={{ duration: 0.7, repeat: Infinity }}
                  />
                )}
              </div>
            </div>
          )}

          {/* HITL DPO Correction Bar */}
          {!isLoading && !refused && (
            <div
              className="border-t border-white/10 flex items-center justify-between flex-wrap"
              style={{ marginTop: "0.75rem", paddingTop: "1rem", gap: "0.75rem" }}
            >
              <span className="text-[0.75rem] text-zinc-400 font-medium">
                Spot an inaccurate legal interpretation or missing citation?
              </span>
              <motion.button
                type="button"
                whileHover={{ scale: 1.02 }}
                whileTap={{ scale: 0.98 }}
                onClick={() => setIsEditing(true)}
                className="flex items-center rounded-full text-[0.78rem] font-semibold tracking-wide shadow-sm transition-all cursor-pointer"
                style={{
                  gap: "0.45rem",
                  padding: "0.42rem 0.95rem",
                  backgroundColor: "#E5E4DC",
                  color: "#0B0C0E",
                  border: "1px solid rgba(255,255,255,0.12)",
                }}
              >
                <Edit3 size={13} /> Correct Answer (DPO)
              </motion.button>
            </div>
          )}

          {submitSuccess && (
            <motion.div
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              className="flex items-center text-emerald-400 text-xs rounded-lg border border-emerald-500/40"
              style={{
                gap: "0.5rem",
                padding: "0.7rem 0.9rem",
                backgroundColor: "rgba(16, 185, 129, 0.12)",
              }}
            >
              <CheckCircle2 size={15} /> Saved correction to SQLite DPO feedback table
            </motion.div>
          )}
        </motion.div>
      )}

      {/* Editing State */}
      {isEditing && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          className="flex flex-col"
          style={{ gap: "1rem" }}
        >
          <div className="flex items-center justify-between">
            <h3 className="text-[var(--color-ivory)] font-medium text-sm">
              Human-in-the-Loop DPO Feedback
            </h3>
            <button
              type="button"
              onClick={() => setIsEditing(false)}
              className="text-zinc-400 hover:text-white text-xs cursor-pointer bg-transparent border-none"
            >
              Cancel
            </button>
          </div>
          <textarea
            value={editedAnswer}
            onChange={(e) => setEditedAnswer(e.target.value)}
            className="w-full rounded-xl border border-amber-500/40 text-[var(--color-parchment)] text-[0.95rem] leading-[1.85] min-h-[340px] outline-none focus:border-amber-400 transition-colors resize-y"
            style={{ backgroundColor: "#121317", padding: "1rem" }}
          />
          <div className="flex justify-end">
            <button
              type="button"
              onClick={handleSubmitCorrection}
              disabled={isSubmitting}
              className="flex items-center rounded-lg font-bold text-xs uppercase tracking-wider hover:opacity-90 transition-opacity disabled:opacity-50 cursor-pointer border-none"
              style={{
                gap: "0.45rem",
                padding: "0.6rem 1.25rem",
                backgroundColor: "#EAB308",
                color: "#0B0C0E",
              }}
            >
              {isSubmitting ? (
                "Saving..."
              ) : (
                <>
                  <Send size={13} /> Submit to DPO Dataset
                </>
              )}
            </button>
          </div>
        </motion.div>
      )}
    </div>
  );
}
