"use client";

import { motion } from "framer-motion";

interface Props {
  size?: "sm" | "md" | "xl";
}

export function RatioWordmark({ size = "md" }: Props) {
  const sizes = {
    sm: { text: "text-sm sm:text-base", dot: "w-1.5 h-1.5" },
    md: { text: "text-lg sm:text-xl", dot: "w-2 h-2" },
    xl: { text: "text-2xl sm:text-3xl md:text-4xl text-center", dot: "w-2.5 h-2.5" },
  };
  const s = sizes[size];

  return (
    <div className="flex items-center justify-center gap-2 max-w-full">
      <span
        className={`wordmark ${s.text} text-[var(--color-ivory)] leading-tight`}
        style={{ letterSpacing: size === "xl" ? "0.04em" : "0.02em" }}
      >
        Multilingual Legal Judgment Analysis &amp; Precedent Recommender
      </span>
      {/* Gold accent dot — subtle marker of authority */}
      <motion.span
        animate={{ opacity: [0.4, 1, 0.4] }}
        transition={{ duration: 3, repeat: Infinity, ease: "easeInOut" }}
        className={`${s.dot} rounded-full bg-[var(--color-gold)] shrink-0`}
      />
    </div>
  );
}
