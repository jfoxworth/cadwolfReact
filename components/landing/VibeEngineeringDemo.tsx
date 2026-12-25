"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { Bot, Pause, Play, RotateCcw, Send, SkipForward, Trash2, X } from "lucide-react";
import KatexSpan from "@/components/ui/KatexSpan";
import { rawToLatex } from "@/utils/rawToLatex";

// A self-playing demo built to look like the real app: a document page on the left (headers, serif text and
// centered, typeset equations with their solved values) and the April chat panel in Build mode on the right.
// The example is the timber beam from BuildTour.tsx, so the numbers match the rest of the page.
//
// Everything on screen is worked out from one clock, `t` in milliseconds. The server renders it at the end
// (t = TOTAL), so visitors without JavaScript, and people who ask for reduced motion, see the finished result.
// In a browser that allows motion it goes back to the start and plays when the demo scrolls into view.

const PROMPT =
  "Size a timber beam: 200 mm wide, simply supported over 6 m. It carries 12 kN/m over the whole span and a 20 kN point load 2 m from the left support. Keep bending stress under 12 MPa and shear stress under 1 MPa. Pick the depth in 25 mm steps.";

const UNDERSTOOD =
  "Design the depth of a 200 mm wide timber beam, simply supported over 6 m. Find the support reactions, the maximum bending moment and the smallest depth that passes bending, rounded up to a 25 mm step. Then check bending and shear.";

// The same red as Build mode in the chat panel.
const BUILD = { active: "#dc2626", border: "#fca5a5", text: "#7f1d1d" };

// An equation as the document shows it: the formula, then the solved value, typeset in one line.
const eq = (raw: string, value: string) => `${rawToLatex(raw)} = ${value}`;

type Block =
  | { kind: "h2" | "h3"; text: string }
  | { kind: "text"; text: string }
  | { kind: "eq"; tex: string };

// In the order they are written: headers, text and equations mixed, as in a real document.
const BLOCKS: Block[] = [
  {
    kind: "text",
    text: "A rectangular timber beam, 200 mm wide, spans 6 m between simple supports. It carries 12 kN/m over the whole span and a 20 kN point load 2 m from the left support. Bending stress must stay under 12 MPa and shear stress under 1 MPa.",
  },
  { kind: "h2", text: "Support reactions" },
  { kind: "text", text: "Taking moments about support A gives the reaction at B. The reaction at A follows from the total load." },
  { kind: "eq", tex: eq("R_B = (w*L*L/2 + P*a)/L", "42.67\\ \\mathrm{kN}") },
  { kind: "eq", tex: eq("R_A = w*L + P - R_B", "49.33\\ \\mathrm{kN}") },
  { kind: "h2", text: "Maximum bending moment" },
  { kind: "text", text: "The moment is largest where the shear force passes through zero." },
  { kind: "eq", tex: eq("x = a + (R_A - w*a - P)/w", "2.444\\ \\mathrm{m}") },
  { kind: "eq", tex: eq("M_max = R_A*x - w*x^2/2 - P*(x-a)", "75.85\\ \\mathrm{kN \\cdot m}") },
  { kind: "h2", text: "Depth of the beam" },
  { kind: "text", text: "Dividing the moment by the allowable stress gives the section modulus the beam needs, and from it the smallest depth, rounded up to a 25 mm step." },
  { kind: "eq", tex: "\\sigma = \\frac{M}{S}" },
  { kind: "eq", tex: eq("S_req = M_max/sigma_allow", "6.32 \\times 10^{6}\\ \\mathrm{mm^{3}}") },
  { kind: "eq", tex: eq("h_min = sqrt(6*S_req/b)", "435.5\\ \\mathrm{mm}") },
  { kind: "eq", tex: "h = \\left\\lceil \\frac{h_{min}}{25\\ \\mathrm{mm}} \\right\\rceil \\cdot 25\\ \\mathrm{mm} = 450\\ \\mathrm{mm}" },
  { kind: "h2", text: "Checks" },
  { kind: "eq", tex: eq("sigma_b = M_max/(b*h^2/6)", "11.24\\ \\mathrm{MPa}") },
  { kind: "eq", tex: eq("tau = 1.5*R_A/(b*h)", "0.822\\ \\mathrm{MPa}") },
  { kind: "text", text: "A 450 mm depth passes both checks: 11.24 MPa in bending against 12 MPa allowed, and 0.82 MPa in shear against 1 MPa." },
];

// The timeline, in milliseconds.
const TYPE_END = 3600;        // the prompt finishes typing into the chat box
const SEND_AT = 3900;         // it is sent: the box empties and the message moves up into the chat
const UNDERSTOOD_AT = 4700;   // the assistant restates the problem
const DOC_START = 6200;       // the first block of the document appears

// How long each kind of block takes to appear after the one before it.
const GAP: Record<Block["kind"], number> = { h2: 700, h3: 700, text: 1400, eq: 1000 };

/** When each block appears. */
const BLOCK_AT: number[] = [];
{
  let at = DOC_START;
  for (const b of BLOCKS) {
    BLOCK_AT.push(at);
    at += GAP[b.kind];
  }
  BLOCK_AT.push(at);
}
const FIRST_EQ_AT = BLOCK_AT[BLOCKS.findIndex((b) => b.kind === "eq")];
const DONE_AT = BLOCK_AT[BLOCKS.length] + 800;
const TOTAL = DONE_AT;
const TICK = 50;

const CAPTIONS: { from: number; text: string }[] = [
  { from: 0, text: "You describe the problem in plain words." },
  { from: UNDERSTOOD_AT, text: "The assistant works out what is being asked." },
  { from: DOC_START - 400, text: "It writes the document: headers, text and equations, in order, as you would." },
  { from: FIRST_EQ_AT, text: "The solver calculates every equation, with units. The numbers come from the solver, not from the AI." },
  { from: DONE_AT, text: "The AI drafts. The solver checks. You decide." },
];

function captionAt(t: number) {
  let current = CAPTIONS[0].text;
  for (const c of CAPTIONS) if (t >= c.from) current = c.text;
  return current;
}

/** Fades an item in once the clock passes `at`. The item always takes up its space, so nothing jumps. */
function Reveal({ t, at, className = "", children }: { t: number; at: number; className?: string; children: ReactNode }) {
  const on = t >= at;
  return (
    <div className={`transition-all duration-500 ${on ? "opacity-100 translate-y-0" : "opacity-0 translate-y-1"} ${className}`}>
      {children}
    </div>
  );
}

const HEX_CLIP = "polygon(50% 0%, 100% 25%, 100% 75%, 50% 100%, 0% 75%, 0% 25%)";

/** The assistant's small hexagon badge, as in the chat panel. */
function HexBadge({ size, iconSize }: { size: number; iconSize: number }) {
  return (
    <div style={{ position: "relative", width: size, height: (size * 2) / Math.sqrt(3), flexShrink: 0 }}>
      <div
        style={{
          position: "absolute", inset: 0, clipPath: HEX_CLIP,
          background: "linear-gradient(145deg, #d1fae5 0%, #6ee7b7 100%)",
          display: "flex", alignItems: "center", justifyContent: "center",
        }}
      >
        <Bot size={iconSize} style={{ color: "#065f46", position: "relative" }} />
      </div>
    </div>
  );
}

export default function VibeEngineeringDemo({ cta }: { cta: { href: string; label: string } }) {
  const [t, setT] = useState(TOTAL);          // starts finished, which is what the server renders
  const [inView, setInView] = useState(false);
  const [paused, setPaused] = useState(false);
  const [hidden, setHidden] = useState(false); // the browser tab is in the background
  const [motionOk, setMotionOk] = useState(false);
  const frame = useRef<HTMLDivElement>(null);
  const docPane = useRef<HTMLDivElement>(null);
  const blockEls = useRef<(HTMLDivElement | null)[]>([]);

  // In a browser that allows motion, go back to the start so it can play. The section is below the hero, so
  // this happens out of sight.
  useEffect(() => {
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (reduce) return;
    const id = window.requestAnimationFrame(() => {
      setMotionOk(true);
      setT(0);
    });
    return () => window.cancelAnimationFrame(id);
  }, []);

  useEffect(() => {
    const el = frame.current;
    if (!el) return;
    const io = new IntersectionObserver(([entry]) => setInView(entry.isIntersecting), { threshold: 0.35 });
    io.observe(el);
    return () => io.disconnect();
  }, []);

  useEffect(() => {
    const onVisibility = () => setHidden(document.hidden);
    document.addEventListener("visibilitychange", onVisibility);
    return () => document.removeEventListener("visibilitychange", onVisibility);
  }, []);

  const playing = motionOk && inView && !paused && !hidden && t < TOTAL;
  useEffect(() => {
    if (!playing) return;
    const id = window.setInterval(() => setT((x) => Math.min(TOTAL, x + TICK)), TICK);
    return () => window.clearInterval(id);
  }, [playing]);

  // Keep the newest block in view while the document is being written.
  const shown = BLOCK_AT.slice(0, BLOCKS.length).filter((at) => t >= at).length;
  useEffect(() => {
    const pane = docPane.current;
    const el = blockEls.current[shown - 1];
    if (!playing || !pane || !el) return;
    // Position of the block's bottom edge inside the scrolled content. Measured against the pane itself,
    // because offsetTop is measured from the nearest positioned ancestor, which is not the pane.
    const bottom = el.getBoundingClientRect().bottom - pane.getBoundingClientRect().top + pane.scrollTop;
    pane.scrollTo({ top: Math.max(0, bottom + 24 - pane.clientHeight), behavior: "smooth" });
  }, [shown, playing]);

  const sent = t >= SEND_AT;
  const typed = sent ? 0 : Math.min(PROMPT.length, Math.floor((Math.min(t, TYPE_END) / TYPE_END) * PROMPT.length));
  const done = t >= DONE_AT;
  const finished = t >= TOTAL;

  const replay = () => { docPane.current?.scrollTo({ top: 0 }); setT(0); setPaused(false); setMotionOk(true); };

  return (
    <section id="vibe-engineering" className="py-24 bg-gray-50">
      <div className="container mx-auto px-6 max-w-6xl">
        <div className="mb-10">
          <h2 className="flex items-center gap-3 font-mono text-base font-semibold uppercase tracking-wider text-blue-600 before:h-[14px] before:w-[13px] before:shrink-0 before:bg-current before:content-[''] before:[clip-path:polygon(50%_0%,100%_25%,100%_75%,50%_100%,0%_75%,0%_25%)] after:h-px after:flex-1 after:bg-gradient-to-r after:from-gray-300 after:to-transparent after:content-['']">
            Vibe engineering
          </h2>
          <p className="mt-6 text-3xl md:text-4xl font-bold leading-tight text-gray-900">
            Describe the problem. Get the engineering.
          </p>
          <p className="mt-4 text-lg leading-relaxed text-gray-700">
            The AI drafts it. A unit-aware solver checks every number. Vibe engineering, checked by a solver.
          </p>
        </div>

        {/* What is happening now */}
        <div
          aria-live="polite"
          className="mb-4 flex min-h-[3.5rem] items-center rounded-xl bg-gray-900 px-5 py-3 text-sm md:text-base text-white"
        >
          <span className="mr-3 shrink-0 font-mono text-xs uppercase tracking-wider text-blue-400">Now</span>
          {captionAt(t)}
        </div>

        {/* The app: the document on the left, the assistant docked on the right, as in the real page */}
        <div ref={frame} className="overflow-hidden rounded-xl border border-gray-300 bg-white shadow-lg">
          <div className="flex items-center gap-1.5 border-b border-gray-200 bg-gray-100 px-4 py-2.5">
            <span className="h-2.5 w-2.5 rounded-full bg-red-400" />
            <span className="h-2.5 w-2.5 rounded-full bg-yellow-400" />
            <span className="h-2.5 w-2.5 rounded-full bg-green-400" />
            <span className="ml-3 font-mono text-xs text-gray-500">Engentic document - Timber Beam</span>
          </div>

          <div className="grid md:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
            {/* Document page: a white column on a grey background */}
            <div className="order-2 bg-gray-100 px-4 pt-5 md:order-1 md:px-8">
              <div ref={docPane} className="h-[34rem] overflow-y-auto rounded-t-2xl bg-white px-5 pb-10 pt-6 md:h-[42rem]">
                <div className="mb-6 border-b border-gray-200 pb-4">
                  <h3 className="text-3xl font-semibold tracking-tight text-gray-800">Timber Beam</h3>
                  <span className="mt-1 inline-block rounded bg-gray-100 px-2 py-0.5 text-xs font-medium text-gray-600">
                    Version 1 (current)
                  </span>
                </div>
                <div className="space-y-1">
                  {BLOCKS.map((b, i) => (
                    <div key={i} ref={(el) => { blockEls.current[i] = el; }}>
                      <Reveal t={t} at={BLOCK_AT[i]}>
                        {b.kind === "h2" && <h4 className="mt-6 mb-3 text-2xl font-bold text-gray-900">{b.text}</h4>}
                        {b.kind === "h3" && <h5 className="mt-5 mb-2 text-xl font-semibold text-gray-800">{b.text}</h5>}
                        {b.kind === "text" && (
                          <div className="rounded-md p-3">
                            <p className="prose prose-gray max-w-none font-[family-name:var(--font-source-serif)]">{b.text}</p>
                          </div>
                        )}
                        {b.kind === "eq" && (
                          <div className="flex flex-col items-center rounded px-2 py-2">
                            <KatexSpan tex={b.tex} />
                          </div>
                        )}
                      </Reveal>
                    </div>
                  ))}
                </div>
              </div>
            </div>

            {/* April, in Build mode */}
            <div className="order-1 flex h-[30rem] flex-col border-gray-200 bg-white md:order-2 md:h-auto md:border-l">
              <div className="flex shrink-0 items-center justify-between border-b border-gray-200 px-4 py-2">
                <span
                  className="rounded-md border bg-white px-2.5 py-1.5 text-sm font-medium"
                  style={{ borderColor: BUILD.border, color: BUILD.text }}
                >
                  Build mode
                </span>
                <div className="flex items-center gap-1 text-gray-400">
                  <Trash2 size={15} />
                  <X size={15} />
                </div>
              </div>

              {/* Conversation */}
              <div className="flex-1 overflow-y-auto px-5 py-5">
                <div className="flex flex-col gap-6">
                  {sent && (
                    <div className="max-w-[90%] self-end border-r-2 border-emerald-400 pr-3 text-right">
                      <p className="text-sm text-gray-900">{PROMPT}</p>
                    </div>
                  )}
                  {t >= UNDERSTOOD_AT && (
                    <div className="flex gap-3">
                      <HexBadge size={22} iconSize={11} />
                      <div className="min-w-0 flex-1 pt-0.5 text-sm text-gray-800">
                        <details open className="mb-3 rounded-lg border border-gray-200 bg-gray-50 px-3 py-2 text-xs text-gray-700">
                          <summary className="cursor-pointer font-semibold text-gray-800">What I understood</summary>
                          <div className="mt-2 font-semibold text-gray-800">Problem statement</div>
                          <p className="mt-1">{UNDERSTOOD}</p>
                        </details>
                        {shown > 0 && (
                          <div className="flex items-center justify-between gap-2 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs">
                            <p className="font-semibold text-emerald-800">
                              Added {shown} block{shown === 1 ? "" : "s"}
                            </p>
                            <span className="shrink-0 rounded border border-gray-300 px-2 py-0.5 text-gray-600">Undo all</span>
                          </div>
                        )}
                        {done && (
                          <p className="mt-3">
                            I added the beam design to your document: the reactions, the maximum moment, the depth
                            and both checks. A 450 mm depth passes bending and shear.
                          </p>
                        )}
                      </div>
                    </div>
                  )}
                </div>
              </div>

              {/* Input */}
              <div className="flex shrink-0 items-end gap-2 border-t border-gray-200 px-4 py-4">
                <div
                  className="h-32 flex-1 overflow-hidden rounded-lg px-3 py-2.5 text-sm text-gray-900"
                  style={{ border: `1.5px solid ${BUILD.border}` }}
                >
                  {typed === 0 ? (
                    <span className="text-gray-400">{finished || sent ? "Ask a question or describe a structure..." : ""}</span>
                  ) : (
                    <>
                      {PROMPT.slice(0, typed)}
                      <span className="ml-0.5 inline-block h-4 w-px translate-y-0.5 animate-pulse bg-gray-700 align-middle" />
                    </>
                  )}
                </div>
                <div
                  className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg text-white"
                  style={{ background: BUILD.active, opacity: typed === 0 ? 0.4 : 1 }}
                >
                  <Send size={16} />
                </div>
              </div>
            </div>
          </div>
        </div>

        {/* Controls */}
        <div className="mt-3 flex items-center gap-2 text-sm">
          {motionOk && !finished && (
            <button
              type="button"
              onClick={() => setPaused((p) => !p)}
              className="flex items-center gap-1.5 rounded border border-gray-300 bg-white px-3 py-1.5 text-gray-700 hover:bg-gray-100"
            >
              {paused ? <Play size={14} /> : <Pause size={14} />}
              {paused ? "Play" : "Pause"}
            </button>
          )}
          {!finished && (
            <button
              type="button"
              onClick={() => setT(TOTAL)}
              className="flex items-center gap-1.5 rounded border border-gray-300 bg-white px-3 py-1.5 text-gray-700 hover:bg-gray-100"
            >
              <SkipForward size={14} />
              Skip to result
            </button>
          )}
          <button
            type="button"
            onClick={replay}
            className="flex items-center gap-1.5 rounded border border-gray-300 bg-white px-3 py-1.5 text-gray-700 hover:bg-gray-100"
          >
            <RotateCcw size={14} />
            Replay
          </button>
        </div>

        {/* The message at the end. It always takes up its space, so the page does not jump when it appears. */}
        <div
          className={`mt-12 text-center transition-opacity duration-700 ${done ? "opacity-100" : "opacity-0"}`}
          aria-hidden={!done}
        >
          <p className="text-3xl md:text-5xl font-bold leading-tight text-gray-900">
            Everyone can be an engineer.
            <br />
            Engineers become <span className="text-blue-600">super engineers</span>.
          </p>
          <a
            href={cta.href}
            tabIndex={done ? 0 : -1}
            className="mt-8 inline-block rounded-full bg-blue-600 px-10 py-4 text-lg font-semibold text-white transition-colors hover:bg-blue-500"
          >
            {cta.label}
          </a>
        </div>

        <p className="mt-10 text-center text-xs text-gray-400">
          Not a substitute for professional engineering review where safety or law requires it.
        </p>
      </div>
    </section>
  );
}
