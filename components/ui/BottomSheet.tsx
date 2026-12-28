"use client";

import { useEffect } from "react";

/**
 * Bottom sheet shared by the Delivery board and the Payment tab.
 *
 * The spec allows sheets to become right-hand drawers on desktop; they stay
 * sheets here and simply cap their width, so one component covers both and the
 * manager sees the same thing on the phone they actually work from.
 */
export function Sheet({
  open,
  onClose,
  children,
}: {
  open: boolean;
  onClose: () => void;
  children: React.ReactNode;
}) {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    document.addEventListener("keydown", onKey);
    document.body.style.overflow = "hidden";
    return () => {
      document.removeEventListener("keydown", onKey);
      document.body.style.overflow = "";
    };
  }, [open, onClose]);

  return (
    <>
      <div
        onClick={onClose}
        aria-hidden="true"
        className={`fixed inset-0 z-40 bg-[rgba(10,20,15,0.45)] transition-opacity duration-300 ${
          open ? "opacity-100" : "pointer-events-none opacity-0"
        }`}
      />
      {/* No drop shadow on the sheet: the dimmed backdrop already lifts it off
          the page, and a 40px cast read as a dark smudge along its edge. */}
      <div
        role="dialog"
        aria-modal="true"
        aria-hidden={!open}
        className="fixed inset-x-0 bottom-0 z-50 mx-auto max-h-[92%] w-full max-w-[440px] overflow-y-auto rounded-t-[26px] bg-white px-5 pb-[26px] pt-3.5 transition-transform duration-[320ms] [transition-timing-function:cubic-bezier(.2,.9,.3,1)]"
        style={{ transform: open ? "translateY(0)" : "translateY(104%)" }}
      >
        <div className="mx-auto mb-[18px] h-1 w-10 rounded-full bg-[#DDE4E0]" />
        {open && children}
      </div>
    </>
  );
}
