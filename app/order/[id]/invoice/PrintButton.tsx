"use client";

import { Download } from "lucide-react";

export function PrintButton({ className = "" }: { className?: string }) {
  return (
    <button
      type="button"
      onClick={() => window.print()}
      className={
        className ||
        "inline-flex items-center gap-2 rounded-xl bg-foreground px-4 py-2.5 text-sm font-bold text-white shadow-md hover:bg-black"
      }
    >
      <Download className="h-4 w-4" />
      Download as PDF
    </button>
  );
}
