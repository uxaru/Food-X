import type { Metadata, Viewport } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Food X · Positive Vibes",
  description: "Daily lunch, dinner & festival specials from Food X cafe.",
  manifest: "/manifest.webmanifest",
  appleWebApp: { capable: true, title: "Food X", statusBarStyle: "default" },
};

export const viewport: Viewport = {
  themeColor: "#059669",
  width: "device-width",
  initialScale: 1,
  maximumScale: 1,
};

/**
 * Runs before React hydrates, which is the point.
 *
 * `beforeinstallprompt` fires once, early, and is the browser's only offer to
 * show a real install dialog — miss it and the Install button has nothing to
 * call. A React effect is a race against that; this is not. The event is
 * stashed on `window` and an "Install app" control picks it up whenever it
 * mounts, however late.
 *
 * Registering the worker here too, on load, so it never competes with the
 * first paint.
 */
const PWA_BOOTSTRAP = `
(function () {
  window.__dlInstallPrompt = null;
  window.addEventListener('beforeinstallprompt', function (e) {
    e.preventDefault();
    window.__dlInstallPrompt = e;
    window.dispatchEvent(new Event('dl-install-available'));
  });
  window.addEventListener('appinstalled', function () {
    window.__dlInstallPrompt = null;
    window.dispatchEvent(new Event('dl-install-done'));
  });
  if ('serviceWorker' in navigator) {
    window.addEventListener('load', function () {
      navigator.serviceWorker.register('/sw.js').catch(function () {});
    });
  }
})();
`;

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <head>
        <script dangerouslySetInnerHTML={{ __html: PWA_BOOTSTRAP }} />
      </head>
      <body>{children}</body>
    </html>
  );
}
