"use client";

import { useState } from "react";
import { ImageIcon, X } from "lucide-react";

/**
 * Admin control to view a customer's uploaded UPI payment screenshot.
 * Fetches a short-lived signed URL on demand and shows it in a lightbox.
 * Render only when the order actually has a screenshot.
 */
export function ScreenshotViewer({
  orderId,
  label = "View screenshot",
  className,
  onOpen,
}: {
  orderId: string;
  label?: string;
  /** Override the trigger button styling (e.g. to match a dropdown menu item). */
  className?: string;
  /** Called when the viewer opens — handy to close a parent menu. */
  onOpen?: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [url, setUrl] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleOpen() {
    onOpen?.();
    setOpen(true);
    if (url) return; // already fetched this session
    setLoading(true);
    setError(null);
    const res = await fetch(`/api/admin/orders/${orderId}/screenshot`);
    setLoading(false);
    const body = await res.json().catch(() => ({}));
    if (!res.ok || !body.url) {
      setError(body.error ?? "Could not load screenshot.");
      return;
    }
    setUrl(body.url as string);
  }

  return (
    <>
      <button
        type="button"
        onClick={handleOpen}
        className={
          className ??
          "inline-flex items-center gap-2 rounded-md border border-border bg-white px-3 py-2 text-sm font-medium text-foreground hover:bg-muted"
        }
      >
        <ImageIcon className="h-3.5 w-3.5" /> {label}
      </button>

      {open && (
        <div
          className="fixed inset-0 z-[60] flex items-center justify-center bg-black/70 p-4"
          onClick={() => setOpen(false)}
          role="dialog"
          aria-modal="true"
          aria-label="Payment screenshot"
        >
          <div
            className="relative max-h-[90vh] w-auto max-w-lg overflow-hidden rounded-xl bg-white p-2 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <button
              type="button"
              onClick={() => setOpen(false)}
              aria-label="Close"
              className="absolute right-2 top-2 z-10 grid h-8 w-8 place-items-center rounded-full bg-black/60 text-white hover:bg-black/80"
            >
              <X className="h-4 w-4" />
            </button>
            {loading && (
              <div className="grid h-48 w-72 place-items-center text-sm text-muted-foreground">
                Loading…
              </div>
            )}
            {error && (
              <div className="grid h-48 w-72 place-items-center px-4 text-center text-sm text-danger">
                {error}
              </div>
            )}
            {url && !loading && !error && (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={url}
                alt="Customer payment screenshot"
                className="max-h-[86vh] w-auto rounded-lg object-contain"
                onError={() =>
                  setError(
                    "This screenshot came through empty or corrupted — ask the customer to re-upload it.",
                  )
                }
              />
            )}
          </div>
        </div>
      )}
    </>
  );
}
