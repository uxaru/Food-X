"use client";

import { useEffect, useState } from "react";
import { ChevronRight, Download, Share, X } from "lucide-react";

/**
 * The install control, in whichever chrome it is dropped into.
 *
 * The browser only sometimes offers to install a PWA by itself, and on iOS it
 * never does — which is why staff kept finding no way to add the app. So this
 * always shows something: a real one-tap install where the browser gave us a
 * prompt to fire, and the manual steps for that browser where it did not.
 *
 * It renders nothing at all when the app is already running installed, since
 * there is nothing left to offer.
 */

type InstallPromptEvent = Event & {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
};

declare global {
  interface Window {
    __dlInstallPrompt: InstallPromptEvent | null;
  }
}

type Platform = "ios" | "android" | "desktop";

function detectPlatform(): Platform {
  const ua = navigator.userAgent;
  // iPadOS 13+ reports itself as a Mac, so the touch-point check is what
  // separates an iPad from a desktop Safari.
  if (/iPad|iPhone|iPod/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1)) {
    return "ios";
  }
  if (/Android/.test(ua)) return "android";
  return "desktop";
}

function isInstalled(): boolean {
  return (
    window.matchMedia("(display-mode: standalone)").matches ||
    // iOS Safari's own flag — it does not report the display-mode media query.
    (window.navigator as Navigator & { standalone?: boolean }).standalone === true
  );
}

export function InstallApp({ variant }: { variant: "row" | "drawer" }) {
  const [canPrompt, setCanPrompt] = useState(false);
  /**
   * Starts false so the server markup and the first client paint agree — the
   * control is rendered by default and only withdrawn once the browser tells
   * us the app is already installed. The other way round (render nothing until
   * an effect proves otherwise) makes the entry pop in a beat late, which on a
   * menu reads as a glitch.
   */
  const [installed, setInstalled] = useState(false);
  const [platform, setPlatform] = useState<Platform>("desktop");
  const [showHelp, setShowHelp] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    setPlatform(detectPlatform());
    setInstalled(isInstalled());
    setCanPrompt(Boolean(window.__dlInstallPrompt));

    const onAvailable = () => setCanPrompt(true);
    const onDone = () => {
      setCanPrompt(false);
      setInstalled(true);
      setShowHelp(false);
    };
    window.addEventListener("dl-install-available", onAvailable);
    window.addEventListener("dl-install-done", onDone);

    // Installing from the browser's own menu fires no event in some browsers;
    // the display-mode change does.
    const mq = window.matchMedia("(display-mode: standalone)");
    const onMode = () => setInstalled(isInstalled());
    mq.addEventListener?.("change", onMode);

    return () => {
      window.removeEventListener("dl-install-available", onAvailable);
      window.removeEventListener("dl-install-done", onDone);
      mq.removeEventListener?.("change", onMode);
    };
  }, []);

  async function handleClick() {
    const deferred = window.__dlInstallPrompt;
    if (!deferred) {
      setShowHelp(true);
      return;
    }
    setBusy(true);
    try {
      await deferred.prompt();
      const { outcome } = await deferred.userChoice;
      // The event is single-use: once fired it cannot be fired again, so drop it
      // and fall back to the manual steps if they declined and tap again.
      window.__dlInstallPrompt = null;
      setCanPrompt(false);
      if (outcome !== "accepted") setShowHelp(true);
    } catch {
      setShowHelp(true);
    } finally {
      setBusy(false);
    }
  }

  if (installed) return null;

  const sub = canPrompt
    ? "Add it to your home screen"
    : platform === "ios"
      ? "How to add it to your home screen"
      : "Add it to your home screen";

  return (
    <>
      {variant === "row" ? (
        <li>
          <button
            type="button"
            onClick={handleClick}
            disabled={busy}
            className="flex w-full items-center gap-3 px-4 py-4 text-left transition hover:bg-muted/40 disabled:opacity-60"
          >
            <span className="grid h-9 w-9 place-items-center rounded-full bg-emerald-50 text-brand-gold">
              <Download className="h-4 w-4" />
            </span>
            <span className="min-w-0 flex-1">
              <span className="block text-sm font-semibold text-foreground">Install app</span>
              <span className="block truncate text-xs text-muted-foreground">{sub}</span>
            </span>
            <ChevronRight className="h-4 w-4 text-muted-foreground" />
          </button>
        </li>
      ) : (
        <button
          type="button"
          onClick={handleClick}
          disabled={busy}
          className="flex w-full items-center gap-3 rounded-md px-3 py-3 text-left text-sm font-medium text-foreground transition hover:bg-brand-green/5 hover:text-brand-green disabled:opacity-60"
        >
          <Download className="h-4 w-4 shrink-0 text-muted-foreground" />
          Install app
        </button>
      )}

      {showHelp && (
        <HelpSheet platform={platform} onClose={() => setShowHelp(false)} />
      )}
    </>
  );
}

/**
 * The manual route. Shown when the browser gave us no prompt to fire — always
 * on iOS, and on any browser that already offered and was declined.
 */
function HelpSheet({ platform, onClose }: { platform: Platform; onClose: () => void }) {
  const steps =
    platform === "ios"
      ? [
          "Open this page in Safari (Chrome on iPhone cannot install apps).",
          "Tap the Share button at the bottom of the screen.",
          "Scroll down and tap “Add to Home Screen”.",
          "Tap “Add”. Food X will appear with your other apps.",
        ]
      : platform === "android"
        ? [
            "Open this page in Chrome.",
            "Tap the ⋮ menu at the top right.",
            "Tap “Add to Home screen” or “Install app”.",
            "Confirm. Food X will appear in your app drawer.",
          ]
        : [
            "Open this page in Chrome or Edge.",
            "Look for the install icon at the right-hand end of the address bar.",
            "If it isn’t there, open the ⋮ menu and choose “Install Food X”.",
            "Confirm, and it opens in its own window.",
          ];

  return (
    <div className="fixed inset-0 z-[60] flex items-end justify-center sm:items-center">
      <div className="absolute inset-0 bg-black/50" onClick={onClose} />
      <div
        role="dialog"
        aria-modal="true"
        aria-label="How to install the app"
        className="relative w-full max-w-md rounded-t-2xl bg-white p-5 shadow-2xl sm:rounded-2xl"
      >
        <div className="flex items-start justify-between gap-3">
          <div>
            <div className="text-lg font-bold tracking-tight text-foreground">Install Food X</div>
            <p className="mt-1 text-sm text-muted-foreground">
              {platform === "ios"
                ? "iPhone and iPad don’t offer a one-tap install, so it takes a few steps."
                : "Your browser didn’t offer the one-tap install, so here are the steps."}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="-mr-2 -mt-1 inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-md text-muted-foreground hover:bg-muted"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <ol className="mt-4 space-y-3">
          {steps.map((s, i) => (
            <li key={i} className="flex gap-3">
              <span className="grid h-6 w-6 shrink-0 place-items-center rounded-full bg-emerald-50 text-xs font-bold text-emerald-700">
                {i + 1}
              </span>
              <span className="text-sm text-foreground">{s}</span>
            </li>
          ))}
        </ol>

        {platform === "ios" && (
          <div className="mt-4 flex items-center gap-2 rounded-lg bg-muted/50 p-3 text-xs text-muted-foreground">
            <Share className="h-4 w-4 shrink-0" />
            The Share button is the square with an arrow pointing up.
          </div>
        )}

        <button
          type="button"
          onClick={onClose}
          className="mt-5 w-full rounded-lg bg-brand-green px-4 py-3 text-sm font-semibold text-white"
        >
          Got it
        </button>
      </div>
    </div>
  );
}
