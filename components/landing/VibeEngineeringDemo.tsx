"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { Check, Pause, Play, RotateCcw, SkipForward } from "lucide-react";

// A self-playing demo: a prompt is typed, the assistant restates the problem, the solver fills the document
// with solved equations, and the text around them is written. The example is the timber beam from
// BuildTour.tsx, so the numbers match the rest of the page.
//
// Everything on screen is worked out from one clock, `t` in milliseconds. The server renders it at the end
// (t = TOTAL), so visitors without JavaScript, and people who ask for reduced motion, see the finished result.
// In a browser that allows motion it goes back to the start and plays when the demo scrolls into view.

const PROMPT =
  "Size a timber beam: 200 mm wide, simply supported over 6 m. It carries 12 kN/m over the whole span and a 20 kN point load 2 m from the left support. Keep bending stress under 12 MPa and shear under 1 MPa. Pick the depth in 25 mm steps.";

const UNDERSTOOD =
  "Design the depth of a 200 mm wide timber beam, simply supported over 6 m. Find the support reactions, the maximum bending moment and the smallest depth that passes bending, rounded up to a 25 mm step. Then check bending and shear.";

// The document, in the order it is written: headers, text and equations mixed, as in a real document.
type Block =
  | { kind: "h1" | "h2"; text: string }
  | { kind: "text"; text: string }
  | { kind: "formula"; expr: ReactNode }
  | { kind: "eq"; label: string; expr: ReactNode; result: string; check?: boolean };

const BLOCKS: Block[] = [
  { kind: "h1", text: "Timber beam design" },
  {
    kind: "text",
    text: "A rectangular timber beam, 200 mm wide, spans 6 m between simple supports. It carries 12 kN/m over the whole span and a 20 kN point load 2 m from the left support. Bending stress must stay under 12 MPa and shear stress under 1 MPa.",
  },
  { kind: "h2", text: "Support reactions" },
  { kind: "text", text: "Taking moments about support A gives the reaction at B. The reaction at A follows from the total load." },
  { kind: "eq", label: "Reaction at B", expr: <>R<sub>B</sub> = (w·L·L/2 + P·a) / L</>, result: "42.67 kN" },
  { kind: "eq", label: "Reaction at A", expr: <>R<sub>A</sub> = w·L + P − R<sub>B</sub></>, result: "49.33 kN" },
  { kind: "h2", text: "Maximum bending moment" },
  { kind: "text", text: "The moment is largest where the shear force passes through zero." },
  { kind: "eq", label: "Where the shear is zero", expr: <>x = a + (R<sub>A</sub> − w·a − P) / w</>, result: "2.444 m" },
  { kind: "eq", label: "Maximum moment", expr: <>M<sub>max</sub> = R<sub>A</sub>·x − w·x²/2 − P·(x − a)</>, result: "75.85 kN·m" },
  { kind: "h2", text: "Depth of the beam" },
  { kind: "text", text: "Dividing the moment by the allowable stress gives the section modulus the beam needs, and from it the smallest depth, rounded up to a 25 mm step." },
  { kind: "formula", expr: <>σ = M / S</> },
  { kind: "eq", label: "Section modulus needed", expr: <>S<sub>req</sub> = M<sub>max</sub> / σ<sub>allow</sub></>, result: "6.32 × 10⁶ mm³" },
  { kind: "eq", label: "Smallest depth", expr: <>h<sub>min</sub> = √(6·S<sub>req</sub> / b)</>, result: "435.5 mm" },
  { kind: "eq", label: "Depth chosen", expr: <>h = h<sub>min</sub> rounded up to 25 mm</>, result: "450 mm" },
  { kind: "h2", text: "Checks" },
  { kind: "eq", label: "Bending check", expr: <>σ = M<sub>max</sub> / (b·h²/6) ≤ σ<sub>allow</sub></>, result: "11.24 MPa", check: true },
  { kind: "eq", label: "Shear check", expr: <>τ = 1.5·R<sub>A</sub> / (b·h) ≤ τ<sub>allow</sub></>, result: "0.822 MPa", check: true },
  { kind: "text", text: "A 450 mm depth passes both checks: 11.24 MPa in bending against 12 MPa allowed, and 0.82 MPa in shear against 1 MPa." },
];

// The timeline, in milliseconds.
const TYPE_END = 3600;        // the prompt finishes typing
const UNDERSTOOD_AT = 4200;   // the assistant restates the problem
const DOC_START = 6000;       // the first block of the document appears

// How long each kind of block takes to appear after the one before it.
const GAP: Record<Block["kind"], number> = { h1: 900, h2: 700, text: 1400, formula: 800, eq: 900 };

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

export default function VibeEngineeringDemo() {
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
    pane.scrollTo({ top: Math.max(0, el.offsetTop - pane.clientHeight + el.offsetHeight + 24), behavior: "smooth" });
  }, [shown, playing]);

  const typed = Math.min(PROMPT.length, Math.floor((Math.min(t, TYPE_END) / TYPE_END) * PROMPT.length));
  const done = t >= DONE_AT;
  const finished = t >= TOTAL;

  const replay = () => { docPane.current?.scrollTo({ top: 0 }); setT(0); setPaused(false); setMotionOk(true); };

  return (
    <section id="vibe-engineering" className="py-24 bg-gray-50">
      <div className="container mx-auto px-6 max-w-5xl">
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

        {/* The app window */}
        <div ref={frame} className="overflow-hidden rounded-xl border border-gray-300 bg-white shadow-lg">
          <div className="flex items-center gap-1.5 border-b border-gray-200 bg-gray-100 px-4 py-2.5">
            <span className="h-2.5 w-2.5 rounded-full bg-red-400" />
            <span className="h-2.5 w-2.5 rounded-full bg-yellow-400" />
            <span className="h-2.5 w-2.5 rounded-full bg-green-400" />
            <span className="ml-3 font-mono text-xs text-gray-500">Timber beam</span>
          </div>

          <div className="grid md:grid-cols-[minmax(0,2fr)_minmax(0,3fr)] md:divide-x divide-gray-200">
            {/* Chat */}
            <div className="flex flex-col gap-4 bg-gray-50 p-5">
              <div className="font-mono text-xs font-semibold uppercase tracking-wider text-blue-600">You write</div>
              <p className="rounded-lg border border-blue-200 bg-blue-50 p-3 text-sm leading-relaxed text-gray-800">
                {PROMPT.slice(0, typed)}
                <span className="invisible">{PROMPT.slice(typed)}</span>
                {typed < PROMPT.length && motionOk && (
                  <span className="ml-0.5 inline-block h-4 w-px translate-y-0.5 animate-pulse bg-gray-700 align-middle" />
                )}
              </p>
              <Reveal t={t} at={UNDERSTOOD_AT}>
                <div className="mb-2 font-mono text-xs font-semibold uppercase tracking-wider text-blue-600">What it understood</div>
                <p className="rounded-lg border border-gray-200 bg-white p-3 text-sm leading-relaxed text-gray-700">{UNDERSTOOD}</p>
              </Reveal>
            </div>

            {/* Document: scrolls along as it is written, like a page being filled in */}
            <div ref={docPane} className="relative h-[34rem] overflow-y-auto p-5 md:h-[40rem]">
              <div className="mb-3 font-mono text-xs font-semibold uppercase tracking-wider text-blue-600">Your document</div>
              <div className="space-y-3">
                {BLOCKS.map((b, i) => (
                  <div key={i} ref={(el) => { blockEls.current[i] = el; }}>
                    <Reveal t={t} at={BLOCK_AT[i]}>
                      {b.kind === "h1" && <h3 className="font-serif text-2xl font-bold text-gray-900">{b.text}</h3>}
                      {b.kind === "h2" && <h4 className="pt-2 font-serif text-lg font-bold text-gray-900">{b.text}</h4>}
                      {b.kind === "text" && <p className="font-serif text-[15px] leading-relaxed text-gray-800">{b.text}</p>}
                      {b.kind === "formula" && <p className="py-1 text-center font-serif text-lg italic text-gray-900">{b.expr}</p>}
                      {b.kind === "eq" && (
                        <div className="rounded-md border-l-4 border-blue-500 bg-blue-50/50 px-3 py-2">
                          <div className="mb-0.5 text-xs text-gray-400">{b.label}</div>
                          <div className="flex flex-wrap items-baseline justify-between gap-x-6 gap-y-1">
                            <span className="font-serif text-[15px] text-gray-900">{b.expr}</span>
                            <span className="flex items-center gap-1.5 font-mono text-sm font-semibold text-blue-600">
                              {b.result}
                              {b.check && <Check className="h-4 w-4 text-green-600" aria-label="passes" />}
                            </span>
                          </div>
                        </div>
                      )}
                    </Reveal>
                  </div>
                ))}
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
            href="/register"
            tabIndex={done ? 0 : -1}
            className="mt-8 inline-block rounded-full bg-blue-600 px-10 py-4 text-lg font-semibold text-white transition-colors hover:bg-blue-500"
          >
            Create an Account
          </a>
        </div>

        <p className="mt-10 text-center text-xs text-gray-400">
          Not a substitute for professional engineering review where safety or law requires it.
        </p>
      </div>
    </section>
  );
}
