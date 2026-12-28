"use client";

import { useEffect, useRef, useState } from "react";

export type StageMediaName = "cooking" | "out" | "delivered" | "accepted" | "placed";

type Source = { kind: "video" | "image"; src: string; overlay?: string };

// File names in /public/Video_Status keep their original spaces + casing
// (including the "deleievery" typo), so we URL-encode them rather than rename.
const VIDEO = {
  notStarted: "/Video_Status/Cooking%20Not%20Yet%20STarted.mp4",
  cooking: "/Video_Status/Cooking%20started.mp4",
  out: "/Video_Status/Out%20for%20deleievery.mp4",
} as const;

function pickSource(stage: StageMediaName, overlay?: string): Source {
  switch (stage) {
    case "out":
      return { kind: "video", src: VIDEO.out };
    case "delivered":
      return { kind: "image", src: "/order-stages/delivered.png" };
    case "cooking":
      return { kind: "video", src: VIDEO.cooking };
    case "accepted":
    case "placed":
    default:
      // Pre-cutoff: order accepted but kitchen hasn't started yet.
      return { kind: "video", src: VIDEO.notStarted, overlay };
  }
}

export function StageMedia({
  stage,
  overlay,
}: {
  stage: StageMediaName;
  /** Optional text shown over the media, e.g. "Cooking starts at 7:30 PM". */
  overlay?: string;
}) {
  const src = pickSource(stage, overlay);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  // Fallback to a soft gradient placeholder if the asset is missing — keeps
  // the layout intact while the user drops in the real files.
  const [failed, setFailed] = useState(false);

  // When the stage changes, re-mount the video by changing key — but we can
  // just rely on src change. Also nudge autoplay on iOS where it sometimes
  // refuses on first paint.
  useEffect(() => {
    if (src.kind !== "video") return;
    const v = videoRef.current;
    if (!v) return;
    v.play().catch(() => {});
  }, [src.kind, src.src]);

  return (
    <div className="relative aspect-video w-full overflow-hidden bg-emerald-100">
      {!failed && src.kind === "video" && (
        <video
          ref={videoRef}
          key={src.src}
          src={src.src}
          autoPlay
          loop
          muted
          playsInline
          preload="auto"
          onError={() => setFailed(true)}
          className="h-full w-full object-cover"
        />
      )}
      {!failed && src.kind === "image" && (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={src.src}
          alt=""
          onError={() => setFailed(true)}
          className="h-full w-full object-cover"
        />
      )}
      {failed && <FallbackArt stage={stage} />}
      {src.overlay && (
        <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/55 to-transparent px-4 pb-3 pt-10">
          <div className="text-sm font-semibold text-white drop-shadow">{src.overlay}</div>
        </div>
      )}
    </div>
  );
}

function FallbackArt({ stage }: { stage: StageMediaName }) {
  const emoji =
    stage === "out"
      ? "🛵"
      : stage === "delivered"
        ? "🍽️"
        : "👨‍🍳";
  return (
    <div className="grid h-full w-full place-items-center bg-gradient-to-br from-emerald-50 via-emerald-100 to-emerald-200">
      <span className="text-7xl">{emoji}</span>
    </div>
  );
}
