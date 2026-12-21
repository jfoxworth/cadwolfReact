"use client";

import { useState, useCallback, useRef } from "react";
import type { Block } from "@/types/document";
import type { SolveResult } from "@/solver/types";
import { planSolveBlock, type SolveBlockDef } from "@/solver/solve-block";
import KatexSpan from "@/components/ui/KatexSpan";

// The Solve block: Given a list of equations, Find the unknowns. Each unknown has a starting guess; the unit of the
// guess is the unit of the unknown. Every unknown becomes a variable that blocks below can use.

interface SolveBlockProps {
  block: Block;
  canEdit?: boolean;
  isSelected?: boolean;
  isSolving?: boolean;
  result?: SolveResult;
  onSelect?: (id: string | null) => void;
  onDefinitionChange?: (blockId: string, newDef: Record<string, unknown>) => void;
}

interface Draft { equations: string[]; unknowns: { name: string; guess: string }[] }

const fromDef = (def: SolveBlockDef): Draft => ({
  equations: def.equations?.length ? [...def.equations] : [""],
  unknowns: def.unknowns?.length ? def.unknowns.map((u) => ({ ...u })) : [{ name: "", guess: "" }],
});

function fmt(n: number): string {
  if (n === 0) return "0";
  const a = Math.abs(n);
  if (a >= 1e6 || a < 1e-3) return n.toExponential(5).replace(/\.?0+e/, "e").replace("e+", "e");
  return String(Number(n.toPrecision(7)));
}

function valueTex(sol: NonNullable<SolveResult["solution"]>): string {
  if (sol.size !== "1x1") return `\\text{${sol.size} matrix}`;
  const m = sol.multiplier || 1;
  const re = (sol.real["0-0"] ?? 0) * m, im = (sol.imag?.["0-0"] ?? 0) * m;
  const num = im === 0 ? fmt(re) : `${fmt(re)} ${im < 0 ? "-" : "+"} ${fmt(Math.abs(im))}i`;
  const unit = sol.units ? `\\,\\mathrm{${sol.units}}` : "";
  return `${num}${unit}`;
}

export default function SolveBlock({ block, canEdit = false, isSelected = false, isSolving = false, result, onSelect, onDefinitionChange }: SolveBlockProps) {
  const def = block.definition as SolveBlockDef;
  const [draft, setDraft] = useState<Draft>(() => fromDef(def));
  const rootRef = useRef<HTMLDivElement>(null);
  const editing = canEdit && isSelected;

  // Follow the block when it changes from outside (undo, April's edits, a reload).
  const defKey = JSON.stringify([def.equations ?? [], def.unknowns ?? []]);
  const [syncedKey, setSyncedKey] = useState(defKey);
  if (syncedKey !== defKey) { setSyncedKey(defKey); setDraft(fromDef(def)); }

  const commit = useCallback(() => {
    const next: SolveBlockDef = { equations: draft.equations, unknowns: draft.unknowns };
    if (JSON.stringify([next.equations, next.unknowns]) === JSON.stringify([def.equations ?? [], def.unknowns ?? []])) return;
    onDefinitionChange?.(block.id, { ...block.definition, mode: "find", ...next });
  }, [draft, def.equations, def.unknowns, block.id, block.definition, onDefinitionChange]);

  const onBlur = (e: React.FocusEvent) => {
    if (!rootRef.current?.contains(e.relatedTarget as Node | null)) commit();
  };
  const onKey = (e: React.KeyboardEvent) => { if (e.key === "Enter") { e.preventDefault(); commit(); } };

  const setEq = (i: number, v: string) => setDraft((d) => ({ ...d, equations: d.equations.map((e, k) => (k === i ? v : e)) }));
  const setUnk = (i: number, key: "name" | "guess", v: string) =>
    setDraft((d) => ({ ...d, unknowns: d.unknowns.map((u, k) => (k === i ? { ...u, [key]: v } : u)) }));
  const removeEq = (i: number) => setDraft((d) => ({ ...d, equations: d.equations.length > 1 ? d.equations.filter((_, k) => k !== i) : [""] }));
  const removeUnk = (i: number) => setDraft((d) => ({ ...d, unknowns: d.unknowns.length > 1 ? d.unknowns.filter((_, k) => k !== i) : [{ name: "", guess: "" }] }));

  const plan = planSolveBlock(def);
  const outputs = result?.outputs ?? [];
  const solved: { name: string; sol: SolveResult["solution"] }[] = plan.raw && result && result.errors.length === 0 && result.solution
    ? [{ name: plan.names[0] ?? "", sol: result.solution }, ...outputs.map((o) => ({ name: o.variableName, sol: o.solution as SolveResult["solution"] }))]
    : [];
  const error = plan.problem ?? (plan.raw ? result?.errors[0] : undefined);

  const label = "text-[11px] font-semibold uppercase tracking-wide text-gray-500";
  const input = "w-full rounded border border-gray-300 bg-white px-2 py-1 font-mono text-sm text-gray-900 focus:border-blue-400 focus:outline-none";
  const small = "rounded px-1.5 text-gray-400 hover:bg-gray-100 hover:text-gray-700";

  return (
    <div
      ref={rootRef}
      onClick={() => onSelect?.(block.id)}
      onBlur={onBlur}
      className={["rounded-md border px-3 py-2", isSelected ? "border-blue-300 bg-blue-50/40 ring-1 ring-blue-200" : "border-gray-200 hover:bg-gray-50", canEdit ? "cursor-pointer" : ""].join(" ")}
    >
      <div className="mb-1 flex items-center justify-between">
        <span className={label}>Solve · Find</span>
        {isSolving && <span className="text-xs text-gray-400">solving…</span>}
      </div>

      <div className={label}>Given</div>
      {editing ? (
        <div className="mb-2 mt-1 space-y-1">
          {draft.equations.map((eq, i) => (
            <div key={i} className="flex items-center gap-1">
              <input value={eq} onChange={(e) => setEq(i, e.target.value)} onKeyDown={onKey} placeholder="left side == right side" className={input} aria-label={`Equation ${i + 1}`} />
              <button type="button" className={small} onClick={() => removeEq(i)} aria-label={`Remove equation ${i + 1}`}>×</button>
            </div>
          ))}
          <button type="button" className="text-xs text-blue-600 hover:underline" onClick={() => setDraft((d) => ({ ...d, equations: [...d.equations, ""] }))}>+ Add equation</button>
        </div>
      ) : (
        <div className="mb-2 mt-1 space-y-0.5">
          {(def.equations ?? []).filter((e) => e.trim()).map((eq, i) => (
            <div key={i} className="font-mono text-sm text-gray-800">{eq}</div>
          ))}
          {!(def.equations ?? []).some((e) => e.trim()) && <div className="text-sm italic text-gray-300">{canEdit ? "Select the block to add equations" : ""}</div>}
        </div>
      )}

      <div className={label}>Find (unknown and starting guess)</div>
      {editing ? (
        <div className="mt-1 space-y-1">
          {draft.unknowns.map((u, i) => (
            <div key={i} className="flex items-center gap-1">
              <input value={u.name} onChange={(e) => setUnk(i, "name", e.target.value)} onKeyDown={onKey} placeholder="name" className={`${input} max-w-[8rem]`} aria-label={`Unknown ${i + 1} name`} />
              <span className="text-gray-400">≈</span>
              <input value={u.guess} onChange={(e) => setUnk(i, "guess", e.target.value)} onKeyDown={onKey} placeholder="guess, e.g. 0.1 m" className={`${input} max-w-[12rem]`} aria-label={`Unknown ${i + 1} starting guess`} />
              <button type="button" className={small} onClick={() => removeUnk(i)} aria-label={`Remove unknown ${i + 1}`}>×</button>
            </div>
          ))}
          <div className="flex items-center gap-3">
            <button type="button" className="text-xs text-blue-600 hover:underline" onClick={() => setDraft((d) => ({ ...d, unknowns: [...d.unknowns, { name: "", guess: "" }] }))}>+ Add unknown</button>
            <button type="button" className="rounded bg-blue-600 px-3 py-0.5 text-xs text-white hover:bg-blue-700" onClick={commit}>Solve</button>
          </div>
        </div>
      ) : solved.length === 0 ? (
        <div className="mt-1 space-y-0.5">
          {(def.unknowns ?? []).filter((u) => u.name.trim()).map((u, i) => (
            <div key={i} className="font-mono text-sm text-gray-500">{u.name} ≈ {u.guess}</div>
          ))}
        </div>
      ) : null}

      {solved.length > 0 && (
        <div className="mt-2 grid grid-cols-[auto_1fr] items-center gap-x-3 gap-y-1">
          {solved.map(({ name, sol }) => (
            <div key={name} className="contents">
              <span className="text-right text-sm"><KatexSpan tex={`${name} =`} /></span>
              <span className="text-sm">{sol ? <KatexSpan tex={valueTex(sol)} /> : null}</span>
            </div>
          ))}
        </div>
      )}

      {error && <div className="mt-2 text-sm text-red-500" title={error}>{error}</div>}
    </div>
  );
}
