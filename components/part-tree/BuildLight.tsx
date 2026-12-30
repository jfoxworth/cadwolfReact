"use client";

import { useState } from "react";
import type { ItemStatus } from "@/utils/buildState";

// One light per system or part. The shapes differ as well as the colours, so it reads without
// colour: empty ring = not built, dashed ring = waiting, pulsing blue = working, green tick =
// built and current, amber triangle = built but something it was built from changed, half circle =
// stopped before it finished, red cross = failed.
const LABEL: Record<ItemStatus["light"], string> = {
  none: "Not built yet",
  queued: "Waiting",
  running: "Being built now",
  done: "Built, up to date",
  stale: "Out of date",
  failed: "Failed",
  interrupted: "Stopped before it finished",
};

export function lightTitle(status: ItemStatus): string {
  const cost = status.lastCost > 0 ? ` Last build cost about $${status.lastCost.toFixed(status.lastCost < 0.1 ? 4 : 2)}.` : "";
  const built = status.builtAt ? ` Built ${new Date(status.builtAt).toLocaleString()}.` : "";
  const detail = status.detail ? `: ${status.detail}` : ".";
  return `${LABEL[status.light]}${detail}${built}${cost}`;
}

export default function BuildLight({ status, designSlug, onRebuild }: { status: ItemStatus; designSlug?: string | null; onRebuild?: () => void }) {
  const [open, setOpen] = useState(false);
  let glyph;
  switch (status.light) {
    case "none":
      glyph = <circle cx="7" cy="7" r="5" fill="none" stroke="#9ca3af" strokeWidth="1.6" />;
      break;
    case "queued":
      glyph = <circle cx="7" cy="7" r="5" fill="none" stroke="#9ca3af" strokeWidth="1.6" strokeDasharray="2.5 2" />;
      break;
    case "running":
      glyph = <circle cx="7" cy="7" r="5" fill="#2563eb" className="animate-pulse" />;
      break;
    case "done":
      glyph = (
        <>
          <circle cx="7" cy="7" r="6" fill="#16a34a" />
          <path d="M4 7.2 6.2 9.4 10 5" stroke="#fff" strokeWidth="1.6" fill="none" strokeLinecap="round" strokeLinejoin="round" />
        </>
      );
      break;
    case "stale":
      glyph = (
        <>
          <path d="M7 1.2 13 12H1z" fill="#f59e0b" />
          <path d="M7 5.2v3.3" stroke="#fff" strokeWidth="1.5" strokeLinecap="round" />
          <circle cx="7" cy="10.2" r="0.9" fill="#fff" />
        </>
      );
      break;
    case "failed":
      glyph = (
        <>
          <circle cx="7" cy="7" r="6" fill="#dc2626" />
          <path d="M4.6 4.6 9.4 9.4M9.4 4.6 4.6 9.4" stroke="#fff" strokeWidth="1.6" strokeLinecap="round" />
        </>
      );
      break;
    case "interrupted":
      glyph = (
        <>
          <circle cx="7" cy="7" r="5.2" fill="none" stroke="#d97706" strokeWidth="1.6" />
          <path d="M7 1.8a5.2 5.2 0 0 1 0 10.4z" fill="#d97706" />
        </>
      );
      break;
  }
  const title = lightTitle(status);
  return (
    <span className="relative flex shrink-0" onClick={(e) => e.stopPropagation()} onMouseLeave={() => setOpen(false)}>
      <button
        type="button"
        className="flex items-center justify-center w-5 h-5 rounded hover:bg-gray-200"
        title={title}
        aria-label={title}
        onClick={() => setOpen((v) => !v)}
      >
        <svg width={14} height={14} viewBox="0 0 14 14" aria-hidden>{glyph}</svg>
      </button>
      {open && (
        <div className="absolute left-0 top-full mt-0.5 z-50 w-64 bg-white border border-gray-200 rounded shadow-md p-3 text-xs text-gray-700 flex flex-col gap-1">
          <div className="font-medium text-gray-900">{LABEL[status.light]}</div>
          {status.detail && <div>{status.detail}</div>}
          {status.builtAt && <div>Built {new Date(status.builtAt).toLocaleString()}</div>}
          {status.lastCost > 0 && <div>Last build cost about ${status.lastCost.toFixed(status.lastCost < 0.1 ? 4 : 2)}</div>}
          {designSlug && <a href={`/document/${designSlug}`} className="text-blue-600 hover:underline">Open design document</a>}
          {onRebuild && status.light !== "running" && (
            <button type="button" className="text-left text-blue-600 hover:underline" onClick={() => { setOpen(false); onRebuild(); }}>
              {status.light === "failed" ? "Retry…" : "Rebuild…"}
            </button>
          )}
        </div>
      )}
    </span>
  );
}
