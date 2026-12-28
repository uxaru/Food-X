"use client";

import { useState } from "react";
import { Check, Copy, Link2 } from "lucide-react";

/**
 * Small "Copy share link" pill rendered inside the Today live-campaign card.
 * Lets the manager grab `/l/<slug>` any time without leaving the dashboard.
 * Falls back to a manual URL display if the clipboard API isn't available.
 */
export function CampaignShareButton({ slug }: { slug: string | null }) {
  const [copied, setCopied] = useState(false);

  if (!slug) return null;

  function url() {
    if (typeof window === "undefined") return `/l/${slug}`;
    return `${window.location.origin}/l/${slug}`;
  }

  async function copy() {
    try {
      await navigator.clipboard.writeText(url());
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1500);
    } catch {
      window.open(url(), "_blank");
    }
  }

  return (
    <button
      type="button"
      onClick={copy}
      title="Copy share link"
      aria-label="Copy share link"
      className="inline-flex shrink-0 items-center gap-1 rounded-full border border-white/20 bg-white/5 px-3 py-1.5 text-xs font-medium text-white transition hover:bg-white/10"
    >
      {copied ? (
        <Check className="h-3.5 w-3.5 text-accent-lime" />
      ) : (
        <Link2 className="h-3.5 w-3.5" />
      )}
      {copied ? "Copied" : "Copy link"}
      <span className="hidden font-mono text-[10px] text-white/50 sm:inline">/l/{slug}</span>
      <Copy className="hidden h-3 w-3 text-white/30 sm:inline" />
    </button>
  );
}
