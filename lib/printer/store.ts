"use client";

import type { PairedPrinter } from "./bluetooth";

const KEY = "foodx.printer";

export function loadPrinter(): PairedPrinter | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.localStorage.getItem(KEY);
    if (!raw) return null;
    return JSON.parse(raw) as PairedPrinter;
  } catch {
    return null;
  }
}

export function savePrinter(p: PairedPrinter): void {
  window.localStorage.setItem(KEY, JSON.stringify(p));
}

export function clearPrinter(): void {
  window.localStorage.removeItem(KEY);
}
