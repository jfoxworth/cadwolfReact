"use client";

import React, { useState, useMemo, useCallback, useEffect, useRef } from "react";
import {
  AlignLeft, Heading, FunctionSquare, Sigma, SlidersHorizontal, Calculator,
  ToggleLeft, ChevronDown, Repeat, GitBranch, RefreshCw,
  LineChart, Image as ImageIcon, Video, Minus, CreditCard,
  Settings, Eye, List, Link as LinkIcon, BookMarked, Code, LogIn, Database, Package, Network,
  Lock, LockOpen, History, AlertTriangle,
} from "lucide-react";
import { useEditor } from "@tiptap/react";
import StarterKit from "@tiptap/starter-kit";
import TextAlign from "@tiptap/extension-text-align";
import Underline from "@tiptap/extension-underline";
import Link from "@tiptap/extension-link";
import type { DocumentPageData, BlockType, VirtualBlock } from "@/types/document";
import BlockSettingsModal from "@/components/document/BlockSettingsModal";
import { EnergyUnitContext } from "@/components/document/EnergyUnitContext";
import type { EnergyUnit } from "@/solver/units/energy-form";
import type { ModelView } from "@/components/document/blocks/equation";
import { useSideMenuAdd, type AddItem } from "@/context/SideMenuAddContext";
import { BLOCK_TYPE_TO_COMPONENT_ID } from "@/utils/transformers";
import { blockToContextLine, buildDocumentPageContext, buildSelectedBlockWindowContext } from "@/utils/blockToText";
import { rawToLatex } from "@/utils/rawToLatex";
import type { SolverLocation, TocSettings, FunctionSettings, ImportedFunction } from "@/types/item";
import type { ImportedFunction as SolverImportedFunction, ResolvedEquation, SolveResult } from "@/solver/types";
import DocumentPropertiesModal from "./DocumentPropertiesModal";
import { readSolverChoice, writeSolverChoice, type SolverChoice } from "@/solver/python/choice";
import DocumentHideShowModal from "./DocumentHideShowModal";
import DocumentTocModal from "./DocumentTocModal";
import DocumentTableOfContents from "./DocumentTableOfContents";
import DocumentFunctionModal from "./DocumentFunctionModal";
import DocumentBibliographyModal, { type BibEntry } from "./DocumentBibliographyModal";
import DocumentFileInputsModal, { type FileImportEntry, type SolvedImportResult } from "./DocumentFileInputsModal";
import DocumentDatasetInputsModal, { type DatasetImportEntry } from "./DocumentDatasetInputsModal";
import DocumentDependentFilesModal from "./DocumentDependentFilesModal";
import DocumentImportedFunctionsModal from "./DocumentImportedFunctionsModal";
import DocumentCadModal from "./DocumentCadModal";
import VersionHistoryPanel from "./VersionHistoryPanel";
import { CommentsProvider, useComments } from "./comments/CommentsContext";
import CommentsPanel from "./comments/CommentsPanel";
import BlockCommentButton from "./comments/BlockCommentButton";
import type { CommentDto } from "@/utils/documentComments";
import type { Editor } from "@tiptap/react";
import TextBlock from "./blocks/text";
import HeaderBlock from "./blocks/header";
import EquationBlock from "./blocks/equation";
import SymbolicEquationBlock from "./blocks/symbolicEquation";
import SliderBlock from "./blocks/slider";
import SelectBlock from "./blocks/selectBlock";
import DropdownBlock from "./blocks/dropdown";
import ForLoopBlock, { type ForLoopDef } from "./blocks/forLoop";
import IfElseBlock, { type BranchDef, type ConditionDef } from "./blocks/ifElse";
import WhileLoopBlock, { type WhileLoopDef } from "./blocks/whileLoop";
import SolveBlock from "./blocks/solveBlock";
import { planSolveBlock, type SolveBlockDef } from "@/solver/solve-block";
import CardBlock, { type EquationOption } from "./blocks/card";
import PlotBlock from "./blocks/plot";
import ImageBlock from "./blocks/image";
import VideoBlock from "./blocks/video";
import LineBreakBlock from "./blocks/lineBreak";
import { useSolver } from "./hooks/useSolver";
import { useChat, type BlockProposal } from "@/context/ChatContext";

export type SelectBlockFn = (id: string | null) => void;
export type StartEditingFn = (id: string, html: string) => void;
export type SaveFn = () => void;

// ── Default definitions for each block type ────────────────────────────────
import { trimLargeResults } from "@/utils/blockLimits";

// The plain reason the server gave for refusing a save (a 400 with { error }), or null for any other failure.
async function refusalText(res: Response): Promise<string | null> {
  if (res.status !== 400) return null;
  const data = await res.json().catch(() => null) as { error?: unknown } | null;
  return typeof data?.error === "string" ? data.error : null;
}

function defaultDefinition(type: BlockType): Record<string, unknown> {
  switch (type) {
    case "TEXT":     return { text: "", width: "full" };
    case "HEADER":   return { text: "New Header", level: 2, width: "full" };
    case "EQUATION": return { raw: "newEq=1 m", displayEq: rawToLatex("newEq=1 m"), width: "full" };
    case "SLIDER":   return { variableName: "x", min: 0, max: 10, step: 1, value: 5, unit: "", orientation: "horizontal", width: "full" };
    case "DROPDOWN": return { variableName: "x", options: ["1", "2", "3"], selectedIndex: 0, width: "full" };
    case "SELECT_BLOCK": return { variableName: "x", options: ["1", "2", "3"], selectedIndex: 0, width: "full" };
    case "FOR_LOOP":    return { variable: "x", start: "0", end: "10", step: "1", children: [], width: "full" };
    case "WHILE_LOOP":  return { lhs: "err", operator: ">", rhs: "0.001", maxIterations: 1000, children: [], width: "full" };
    case "CARD":        return { equationBlockId: null, width: "full" };
    case "SOLVE_BLOCK": return { mode: "find", equations: [""], unknowns: [{ name: "", guess: "" }], width: "full" };
    default:            return { width: "full" };
  }
}

// Build the synthetic "raw equation" string for input blocks (SLIDER, DROPDOWN, SELECT_BLOCK)
// so the solver treats them like normal equations.
function inputBlockRaw(type: string, def: Record<string, unknown>): string {
  const name = (def.variableName as string) || "_";
  if (type === "SLIDER") {
    const value = def.value ?? 0;
    const unit  = def.unit ? ` ${def.unit}` : "";
    return `${name} = ${value}${unit}`;
  }
  if (type === "DROPDOWN" || type === "SELECT_BLOCK") {
    const options = (def.options as string[]) ?? [];
    const idx     = (def.selectedIndex as number) ?? 0;
    const selected = options[idx] ?? "0";
    return `${name} = ${selected}`;
  }
  return (def.raw as string) ?? "";
}

const INPUT_BLOCK_TYPES = new Set(["SLIDER", "DROPDOWN", "SELECT_BLOCK"]);

// ── Build a flat list of solver blocks, including synthetic blocks for ─────────
// FOR_LOOP start / end / step expressions (so the main solver resolves them).
/** What a list of solver blocks says, so a new list with the same equations can be told from a changed one. */
function blocksKey(blocks: VirtualBlock[]): string {
  return JSON.stringify(blocks.map((b) => [b.id, b.order, b.definition.raw]));
}

function buildSolverBlocks(vblocks: VirtualBlock[]): {
  id: string;
  order: number;
  type: string;
  definition: { raw?: string; variableName?: string; unit?: string };
}[] {
  const out: ReturnType<typeof buildSolverBlocks> = [];
  for (const b of vblocks) {
    if (b._status === "deleted") continue;
    if (b.type === "EQUATION") {
      out.push({ id: b.id, order: b.order, type: b.type, definition: b.definition as { raw?: string } });
    } else if (INPUT_BLOCK_TYPES.has(b.type)) {
      // `unit` is cleared here: inputBlockRaw() already embeds it inline into `raw`
      // (e.g. "P = 10000 lbf"), so the solver derives units correctly from that text
      // alone. Leaving the original separate `unit` field in place as well caused
      // makeContext() to seed ctx.solution.units from it on top of the inline unit
      // already being parsed, double-applying the conversion factor downstream.
      out.push({ id: b.id, order: b.order, type: b.type, definition: { ...b.definition, raw: inputBlockRaw(b.type, b.definition), unit: undefined } });
    } else if (b.type === "SOLVE_BLOCK") {
      // A solve block is one equation for the solver: [D, V] = nsolve(...). An incomplete block sends nothing.
      const raw = planSolveBlock(b.definition as SolveBlockDef).raw;
      if (raw) out.push({ id: b.id, order: b.order, type: "EQUATION", definition: { raw } });
    } else if (b.type === "FOR_LOOP") {
      const def = b.definition as Partial<ForLoopDef>;
      // Use a short deterministic prefix so synthetic var names don't clash with user vars
      const pfx = `_fl${b.id.replace(/[^a-z0-9]/gi, "").slice(0, 6)}_`;
      if (def.start?.trim()) out.push({ id: `${b.id}:start`, order: b.order, type: "EQUATION", definition: { raw: `${pfx}s = ${def.start}` } });
      if (def.end?.trim())   out.push({ id: `${b.id}:end`,   order: b.order, type: "EQUATION", definition: { raw: `${pfx}e = ${def.end}` } });
      if (def.step?.trim())  out.push({ id: `${b.id}:step`,  order: b.order, type: "EQUATION", definition: { raw: `${pfx}t = ${def.step}` } });
      // Emit final-value synthetics from the last Run so downstream equations can reference them.
      const finalValues = (def as { finalValues?: Record<string, number> }).finalValues;
      if (finalValues) {
        for (const [varName, val] of Object.entries(finalValues)) {
          if (varName.startsWith("_")) continue;
          out.push({
            id: `${b.id}:final:${varName}`,
            order: b.order + 0.001,
            type: "EQUATION",
            definition: { raw: `${varName} = ${val}` },
          });
        }
      }
    } else if (b.type === "WHILE_LOOP") {
      const def = b.definition as Partial<WhileLoopDef>;
      // Emit one synthetic equation per final value so blocks below can reference them.
      // Order is fractionally above the while loop block so they're visible downstream.
      if (def.finalValues) {
        for (const [varName, val] of Object.entries(def.finalValues)) {
          if (varName.startsWith("_")) continue;
          out.push({
            id: `${b.id}:final:${varName}`,
            order: b.order + 0.001,
            type: "EQUATION",
            definition: { raw: `${varName} = ${val}` },
          });
        }
      }
    } else if (b.type === "IF_ELSE") {
      const def = b.definition as { finalValues?: Record<string, number> };
      if (def.finalValues) {
        for (const [varName, val] of Object.entries(def.finalValues)) {
          if (varName.startsWith("_")) continue;
          out.push({
            id: `${b.id}:final:${varName}`,
            order: b.order + 0.001,
            type: "EQUATION",
            definition: { raw: `${varName} = ${val}` },
          });
        }
      }
    }
  }
  return out;
}

interface RenderBlockOptions {
  block: VirtualBlock;
  canEdit: boolean;
  isSelected: boolean;
  isEditing: boolean;
  sharedEditor: Editor | null;
  onSelect?: SelectBlockFn;
  onStartEditing: StartEditingFn;
  onSave: SaveFn;
  displayHtml?: string;
  solverResults?: ReturnType<typeof useSolver>["results"];
  onRawChange?: (blockId: string, newRaw: string, newDisplayEq: string) => void;
  onViewerRawChange?: (blockId: string, newRaw: string, newDisplayEq: string) => void;
  onSliderChange?: (blockId: string, newValue: number) => void;
  onDefinitionChange?: (blockId: string, newDef: Record<string, unknown>) => void;
  onDeleteBlock?: (blockId: string) => void;
  onResolve?: (blockId: string) => void;
  equationOptions?: EquationOption[];
  onMoveBlock?: (blockId: string, newIndex: number) => void;
  moveInfo?: { currentIndex: number; total: number; options: { index: number; label: string }[] };
  settingsOpenId?: string | null;
  onToggleSettings?: (blockId: string) => void;
  modelView?: ModelView;
  onModelViewChange?: (blockId: string, view: ModelView) => void;
  canUpload?: boolean;
  staleVarNames?: Set<string>;
  /** True while April has an applied, not-yet-Saved add/edit on this block (undo available). */
  aiApplied?: boolean;
}

function getBlockLabel(block: VirtualBlock): string {
  switch (block.type) {
    case "EQUATION":    return ((block.definition.raw as string) ?? "").split("=")[0].trim() || "Equation";
    case "HEADER":      return ((block.definition.text as string) ?? "").slice(0, 30) || "Header";
    case "TEXT":        return "Text";
    case "SLIDER":      return (block.definition.variableName as string) ?? "Slider";
    case "DROPDOWN":    return (block.definition.variableName as string) ?? "Dropdown";
    case "SELECT_BLOCK":return (block.definition.variableName as string) ?? "Select";
    case "FOR_LOOP":    return "For loop";
    case "WHILE_LOOP":  return "While loop";
    case "IF_ELSE":     return "If / Else";
    case "CARD":        return "Card";
    case "SOLVE_BLOCK": return "Solve";
    case "PLOT":        return "Plot";
    case "IMAGE":       return "Image";
    case "VIDEO":       return "Video";
    case "LINE_BREAK":  return "Line break";
    default:            return block.type;
  }
}

const BLOCK_WIDTHS: { label: string; value: string; colSpan: string }[] = [
  { label: "Full", value: "full", colSpan: "col-span-12" },
  { label: "3/4",  value: "3/4",  colSpan: "col-span-9"  },
  { label: "1/2",  value: "1/2",  colSpan: "col-span-6"  },
  { label: "1/3",  value: "1/3",  colSpan: "col-span-4"  },
  { label: "1/4",  value: "1/4",  colSpan: "col-span-3"  },
];

function renderBlock({
  block,
  canEdit,
  isSelected,
  isEditing,
  sharedEditor,
  onSelect,
  onStartEditing,
  onSave,
  displayHtml,
  solverResults,
  onRawChange,
  onViewerRawChange,
  onSliderChange,
  onDefinitionChange,
  onDeleteBlock,
  onResolve,
  equationOptions,
  onMoveBlock,
  moveInfo,
  settingsOpenId,
  onToggleSettings,
  modelView,
  onModelViewChange,
  canUpload = false,
  staleVarNames,
  aiApplied = false,
}: RenderBlockOptions) {
  if (block._status === "deleted") return null;

  const blockWidth = (block.definition.width as string) ?? "full";
  const colSpan = BLOCK_WIDTHS.find((w) => w.value === blockWidth)?.colSpan ?? "col-span-12";

  let inner: React.ReactNode;
  switch (block.type) {
    case "TEXT":
      inner = (
        <TextBlock
          block={block}
          edit={canEdit}
          isSelected={isSelected}
          isEditing={isEditing}
          editor={sharedEditor}
          onSelect={onSelect}
          onStartEditing={onStartEditing}
          onSave={onSave}
          displayHtml={displayHtml}
        />
      );
      break;
    case "HEADER":
      inner = (
        <HeaderBlock
          block={block}
          edit={canEdit}
          isSelected={isSelected}
          onSelect={onSelect}
          onDefinitionChange={onDefinitionChange}
        />
      );
      break;
    case "EQUATION":
      inner = (
        <EquationBlock
          block={block}
          result={solverResults?.get(block.id)}
          isSolving={block._solving ?? false}
          canEdit={canEdit}
          isSelected={isSelected}
          onSelect={onSelect}
          onRawChange={onRawChange}
          onViewerRawChange={onViewerRawChange}
          onResolve={onResolve}
          modelView={modelView}
          staleVarNames={staleVarNames}
        />
      );
      break;
    case "SOLVE_BLOCK":
      inner = (
        <SolveBlock
          block={block}
          result={solverResults?.get(block.id)}
          isSolving={block._solving ?? false}
          canEdit={canEdit}
          isSelected={isSelected}
          onSelect={onSelect}
          onDefinitionChange={onDefinitionChange}
        />
      );
      break;
    case "SYMBOLIC_EQUATION":
      inner = (
        <SymbolicEquationBlock
          block={block}
          canEdit={canEdit}
          isSelected={isSelected}
          onSelect={onSelect}
          onDefinitionChange={onDefinitionChange}
        />
      );
      break;
    case "SLIDER":
      inner = (
        <SliderBlock
          block={block}
          canEdit={canEdit}
          isSelected={isSelected}
          onSelect={onSelect}
          onSliderChange={onSliderChange ?? (() => {})}
          onDefinitionChange={onDefinitionChange ?? (() => {})}
        />
      );
      break;
    case "SELECT_BLOCK":
      inner = (
        <SelectBlock
          block={block}
          canEdit={canEdit}
          isSelected={isSelected}
          onSelect={onSelect}
          onDefinitionChange={onDefinitionChange ?? (() => {})}
        />
      );
      break;
    case "DROPDOWN":
      inner = (
        <DropdownBlock
          block={block}
          canEdit={canEdit}
          isSelected={isSelected}
          onSelect={onSelect}
          onDefinitionChange={onDefinitionChange ?? (() => {})}
        />
      );
      break;
    case "FOR_LOOP":
      inner = (
        <ForLoopBlock
          block={block}
          canEdit={canEdit}
          isSelected={isSelected}
          onSelect={onSelect}
          onDefinitionChange={onDefinitionChange}
          solverResults={solverResults}
        />
      );
      break;
    case "IF_ELSE":
      inner = (
        <IfElseBlock
          block={block}
          canEdit={canEdit}
          isSelected={isSelected}
          onSelect={onSelect}
          onDefinitionChange={onDefinitionChange}
          solverResults={solverResults}
        />
      );
      break;
    case "WHILE_LOOP":
      inner = (
        <WhileLoopBlock
          block={block}
          canEdit={canEdit}
          isSelected={isSelected}
          onSelect={onSelect}
          onDefinitionChange={onDefinitionChange}
          solverResults={solverResults}
        />
      );
      break;
    case "CARD":
      inner = (
        <CardBlock
          block={block}
          canEdit={canEdit}
          isSelected={isSelected}
          onSelect={onSelect}
          onDefinitionChange={onDefinitionChange}
          solverResults={solverResults}
          equationOptions={equationOptions}
        />
      );
      break;
    case "PLOT":
      inner = (
        <PlotBlock
          block={block}
          solverResults={solverResults}
          canEdit={canEdit}
          isSelected={isSelected}
          onSelect={onSelect}
          onDefinitionChange={onDefinitionChange}
        />
      );
      break;
    case "IMAGE":
      inner = (
        <ImageBlock
          block={block}
          edit={canEdit}
          isSelected={isSelected}
          onSelect={onSelect}
          onDefinitionChange={onDefinitionChange}
        />
      );
      break;
    case "VIDEO":
      inner = (
        <VideoBlock
          block={block}
          edit={canEdit}
          isSelected={isSelected}
          onSelect={onSelect}
          onDefinitionChange={onDefinitionChange}
        />
      );
      break;
    case "LINE_BREAK":
      inner = (
        <LineBreakBlock
          blockId={block.id}
          isSelected={isSelected}
          canEdit={canEdit}
          onSelect={onSelect}
          onDelete={onDeleteBlock ? () => onDeleteBlock(block.id) : undefined}
        />
      );
      break;
    default:
      return null;
  }

  const settingsOpen = settingsOpenId === block.id;

  return (
    <div
      key={block.id}
      id={block.id}
      className={[
        colSpan,
        "relative group/block",
        aiApplied ? "outline outline-2 outline-dashed outline-emerald-400 outline-offset-4 rounded-lg bg-emerald-50/40" : "",
        block.definition.isRequirement === true ? "border-l-4 border-indigo-500 pl-3 bg-indigo-50/40 rounded-r" : "",
      ].filter(Boolean).join(" ")}
    >
      {block.definition.isRequirement === true && (
        <span className="absolute -top-2 left-3 z-10 rounded bg-indigo-600 px-1.5 py-px text-[10px] font-semibold uppercase tracking-wide text-white select-none">Requirement</span>
      )}
      {inner}
      {block.type !== "LINE_BREAK" && <BlockCommentButton blockId={block.id} />}
      {canEdit && block.type !== "LINE_BREAK" && (
        <div className="absolute top-1 right-1 z-10">
          <span className="text-xs text-gray-400 mr-1 select-none">{block.order}</span>
          <button
            onClick={(e) => { e.stopPropagation(); onToggleSettings?.(block.id); }}
            title="Block settings"
            className="p-1 rounded text-blue-400 hover:text-blue-600 hover:bg-blue-100 opacity-0 group-hover/block:opacity-100 transition-opacity"
          >
            <Settings size={16} />
          </button>
          {settingsOpen && onDefinitionChange && onMoveBlock && onDeleteBlock && (
            <BlockSettingsModal
              block={block}
              moveInfo={moveInfo ? { currentIndex: moveInfo.currentIndex, total: moveInfo.total, options: moveInfo.options } : undefined}
              modelView={modelView}
              onModelViewChange={onModelViewChange}
              onDefinitionChange={onDefinitionChange}
              onMoveBlock={onMoveBlock}
              onDeleteBlock={onDeleteBlock}
              onClose={() => onToggleSettings?.(block.id)}
            />
          )}
        </div>
      )}
    </div>
  );
}

/** Format an EQUATION block as "raw = value units" (or with an error/size note) — shared by the
 *  EQUATION case below and by CARD, which displays another equation block's value by reference. */
interface ProposedBranch {
  type: "if" | "elseif" | "else";
  conditions?: ConditionDef[];
  equations: string[];
}

/** One entry in aiAppliedBlocks — see that state's own doc comment. */
interface AiAppliedEntry {
  proposal: BlockProposal;
  blockId: string;
  /** Set only for edits — the block's definition before this proposal changed it, so Undo
   *  can restore it. Absent for adds, whose Undo is just removing the block. */
  previousDefinition?: Record<string, unknown>;
}

/** Converts if_else_block's proposed branches into real BranchDef[] — generating branch/child
 *  ids the same way defaultBranch()/addChild() (components/document/blocks/ifElse/index.tsx)
 *  already do, since the model never supplies one. Validates the same structural constraints
 *  that component's own UI already enforces (addElseIf/addElse/removeBranch): first branch is
 *  "if", at most one "else" and it must be last. Throws rather than silently coercing a
 *  malformed proposal — this surfaces as a failure, not a broken block. */
function mapProposedBranches(branches: ProposedBranch[]): BranchDef[] {
  if (branches.length === 0 || branches[0].type !== "if") {
    throw new Error("An if/else block must start with an \"if\" branch.");
  }
  const elseIdx = branches.findIndex((b) => b.type === "else");
  if (elseIdx !== -1 && elseIdx !== branches.length - 1) {
    throw new Error("The \"else\" branch must be last, and there can only be one.");
  }
  if (branches.filter((b) => b.type === "else").length > 1) {
    throw new Error("Only one \"else\" branch is allowed.");
  }
  return branches.map((b) => ({
    id: crypto.randomUUID(),
    type: b.type,
    conditions: b.type === "else" ? [] : (b.conditions ?? []),
    children: b.equations.map((raw, i): VirtualBlock => ({
      id: `child-${crypto.randomUUID()}`,
      refId: "",
      type: "EQUATION",
      order: i,
      definition: { raw },
      _status: "new",
    })),
  }));
}

const VARIABLE_NAME = /^[A-Za-z_][A-Za-z0-9_]*$/;
const PROPOSED_PLOT_TYPES = ["line", "scatter", "area", "bar", "pie", "donut"];

/** Turns plot_block's input into the plot's own definition fields. Only the fields the model gave are
 *  returned, so an edit leaves the rest of the plot as it was. Throws on a proposal that could never draw:
 *  an unknown chart type, a series with no x or y variable, or a name that is not a plain variable name
 *  (a plot reads variables only, never an expression). */
function plotFieldsFromProposal(input: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  const plotType = input.plotType as string | undefined;
  if (plotType !== undefined) {
    if (!PROPOSED_PLOT_TYPES.includes(plotType)) throw new Error(`A plot can be ${PROPOSED_PLOT_TYPES.join(", ")}, not "${plotType}".`);
    out.plotType = plotType;
  }
  for (const key of ["title", "xLabel", "yLabel", "labels"] as const) {
    if (typeof input[key] === "string") out[key] = input[key];
  }
  if (typeof input.showLegend === "boolean") out.showLegend = input.showLegend;
  if (typeof input.valuesVar === "string") {
    if (!VARIABLE_NAME.test(input.valuesVar)) throw new Error(`"${input.valuesVar}" is not a variable name. A plot reads variables, so define the values in an equation block first.`);
    out.valuesVar = input.valuesVar;
  }
  if (Array.isArray(input.series)) {
    const scatter = plotType === "scatter";
    out.series = (input.series as Record<string, unknown>[]).map((s) => {
      const x = typeof s.x === "string" ? s.x.trim() : "";
      const y = typeof s.y === "string" ? s.y.trim() : "";
      if (!x || !y) throw new Error("Every plot series needs an x variable and a y variable.");
      for (const name of [x, y]) {
        if (!VARIABLE_NAME.test(name)) throw new Error(`"${name}" is not a variable name. A plot reads variables, so define it in an equation block first.`);
      }
      return {
        x, y,
        label: typeof s.label === "string" ? s.label : "",
        mode: s.mode === "lines" || s.mode === "markers" || s.mode === "lines+markers" ? s.mode : scatter ? "markers" : "lines",
        lineWidth: 2,
        markerSize: scatter ? 8 : 6,
        ...(typeof s.color === "string" && s.color ? { color: s.color } : {}),
        ...(s.yAxis === "y2" ? { yAxis: "y2" } : {}),
      };
    });
  }
  return out;
}

/** Turns solve_block's input into the block's definition fields, checked with the same rules the block itself
 *  applies (one equation per unknown, valid names, a guess for each), so a malformed proposal fails with a reason
 *  and does not leave an unsolvable block in the document. */
function solveFieldsFromProposal(input: Record<string, unknown>): { equations: string[]; unknowns: { name: string; guess: string }[] } {
  const equations = (Array.isArray(input.equations) ? input.equations : []).map((e) => String(e ?? "").trim()).filter(Boolean);
  const unknowns = (Array.isArray(input.unknowns) ? input.unknowns : []).map((u) => ({
    name: String((u as { name?: unknown })?.name ?? "").trim(),
    guess: String((u as { guess?: unknown })?.guess ?? "").trim(),
  }));
  if (equations.length === 0 || unknowns.length === 0) throw new Error("A solve block needs at least one equation and one unknown.");
  const plan = planSolveBlock({ equations, unknowns });
  if (plan.problem) throw new Error(plan.problem);
  return { equations, unknowns };
}

const BLOCK_TYPE_LABELS: Record<BlockType, string> = {
  TEXT: "Text",
  HEADER: "Header",
  EQUATION: "Equation",
  SYMBOLIC_EQUATION: "Symbolic Equation",
  SOLVE_BLOCK: "Solve Block",
  SLIDER: "Slider",
  SELECT_BLOCK: "Select",
  DROPDOWN: "Dropdown",
  FOR_LOOP: "For Loop",
  IF_ELSE: "If/Else",
  WHILE_LOOP: "While Loop",
  CARD: "Card",
  IMAGE: "Image",
  VIDEO: "Video",
  LINE_BREAK: "Line Break",
  PLOT: "Plot",
};

/** Strip HTML tags for a plain-text preview (used for text-block chip names). */
function stripHtml(html: string): string {
  return html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
}

interface LockInfo {
  lockedBy: number | null;
  lockedAt: string | null;
  lockedByName: string | null;
  isLockedByMe: boolean;
}

interface DocumentWrapperProps {
  data: DocumentPageData;
  canEdit: boolean;
  /** Admin of this document: may release a checkout held by someone else. */
  canAdmin?: boolean;
  lockInfo?: LockInfo;
  canUpload?: boolean;
  versionInfo?: VersionInfo;
  /** Present only when the user may comment. */
  comments?: { initial: CommentDto[]; userId: number };
}

export interface VersionInfo {
  thisVersion: number;
  currentVersion: number;
  isLocked: boolean;
  currentSlug: string;
}

function DocumentWrapperInner({
  data,
  canEdit,
  canAdmin = false,
  lockInfo: initialLockInfo,
  canUpload = false,
  versionInfo = { thisVersion: 1, currentVersion: 1, isLocked: false, currentSlug: "" },
  comments,
}: DocumentWrapperProps) {
  const { document } = data;

  // ── Checkout / lock state ────────────────────────────────────────────────
  const [lockInfo, setLockInfo] = useState<LockInfo>(
    initialLockInfo ?? { lockedBy: null, lockedAt: null, lockedByName: null, isLockedByMe: false },
  );
  const [lockLoading, setLockLoading] = useState(false);
  const [showVersionHistory, setShowVersionHistory] = useState(false);

  // Effective edit permission: must have edit permission AND hold the checkout
  const effectiveCanEdit = canEdit && lockInfo.isLockedByMe;

  const handleCheckout = async () => {
    setLockLoading(true);
    try {
      const res = await fetch(`/api/file/${document.id}/checkout`, { method: "POST" });
      if (res.ok) {
        const data = await res.json() as { lockedBy: number; lockedAt: string };
        setLockInfo({ lockedBy: data.lockedBy, lockedAt: data.lockedAt, lockedByName: null, isLockedByMe: true });
        window.location.reload();
      } else {
        const err = await res.json() as { error: string; lockedByName?: string; lockedAt?: string };
        alert(`Cannot check out: ${err.error}${err.lockedByName ? ` (checked out by ${err.lockedByName})` : ""}`);
      }
    } finally {
      setLockLoading(false);
    }
  };

  const handleCheckin = async () => {
    // Save any dirty blocks first, then check in. If the save does not complete, stay checked out: checking in
    // reloads the page, which would throw the unsaved edits away.
    const saved = await handlePersistRef.current();
    if (!saved) {
      alert("Your changes could not be saved, so the document was not checked in. Fix the problem (see the save message) and try again.");
      return;
    }
    setLockLoading(true);
    try {
      const res = await fetch(`/api/file/${document.id}/checkin`, { method: "POST" });
      if (res.ok) {
        setLockInfo({ lockedBy: null, lockedAt: null, lockedByName: null, isLockedByMe: false });
        setSaveStatus("saved");
        window.location.reload();
      }
    } finally {
      setLockLoading(false);
    }
  };

  const handleDiscard = async () => {
    if (!window.confirm("Discard your changes? Everything you changed since your last Save is thrown away and the document is released. Changes you already saved stay.")) return;
    setLockLoading(true);
    try {
      const res = await fetch(`/api/file/${document.id}/discard`, { method: "POST" });
      if (res.ok) {
        setLockInfo({ lockedBy: null, lockedAt: null, lockedByName: null, isLockedByMe: false });
        // Reloading brings the page back to what is saved, which drops the unsaved edits.
        window.location.reload();
      }
    } finally {
      setLockLoading(false);
    }
  };

  // An admin releases a checkout held by someone else (a holder who is away, or has left). Their unsaved edits
  // are lost; what they saved stays.
  const handleReleaseOthers = async () => {
    const who = lockInfo.lockedByName ?? "another user";
    if (!window.confirm(`Release the checkout held by ${who}? Anything ${who} changed but did not save is lost, and they will no longer hold the document.`)) return;
    setLockLoading(true);
    try {
      const res = await fetch(`/api/file/${document.id}/discard`, { method: "POST" });
      if (res.ok) window.location.reload();
      else alert("The checkout could not be released. Please try again.");
    } finally {
      setLockLoading(false);
    }
  };

  // ── Virtual DOM ─────────────────────────────────────────────────────────
  // Local mutable copy of blocks. DB writes are deferred until Save.
  const [virtualBlocks, setVirtualBlocks] = useState<VirtualBlock[]>(
    () => data.blocks.map((b) => ({ ...b, _status: "clean" as const })),
  );
  // The newest block list, kept current between renders. An AI build adds its equations and then its
  // text in two separate applies; the second must start from the list the first produced, not from
  // the render it was created in, or it would drop the equations.
  const virtualBlocksRef = useRef(virtualBlocks);
  virtualBlocksRef.current = virtualBlocks;

  // ── File Imports (declared early so solver can include them) ──────────────
  const [fileImports, setFileImports] = useState<FileImportEntry[]>(data.fileImports as FileImportEntry[]);
  const [showFileInputs, setShowFileInputs] = useState(false);

  // ── checkUpdates — pull fresh values from source files at load time ────────
  // Mirrors checkUpdates() from the original Angular codebase (FlagDocumentDependents → checkUpdates).
  // If this document is stale (file.needsUpdate), fetch current solved values from each source
  // file, compare against stored values, and set per-import needsUpdate accordingly.
  useEffect(() => {
    const uniqueSourceIds = [...new Set(data.fileImports.map((fi) => fi.sourceFileId))];
    if (uniqueSourceIds.length === 0) return;

    let cancelled = false;

    (async () => {
      type Exported = Record<string, { value: string; units: string | null }>;
      const fetchedMaps = await Promise.all(
        uniqueSourceIds.map(async (srcId): Promise<{ srcId: number; values: Exported; problem: string | null }> => {
          try {
            const res = await fetch(`/api/file/${srcId}/exported-values`);
            if (!res.ok) {
              const gone = res.status === 403 || res.status === 404;
              return { srcId, values: {}, problem: gone ? "The source document is no longer available to you (removed, deleted or no longer shared)." : "The source document could not be read." };
            }
            return { srcId, values: await res.json() as Exported, problem: null };
          } catch {
            return { srcId, values: {}, problem: "The source document could not be reached." };
          }
        }),
      );
      if (cancelled) return;

      const bySource = new Map(fetchedMaps.map((m) => [m.srcId, m]));

      setFileImports((prev) => {
        const updated = prev.map((fi) => {
          const source = bySource.get(fi.sourceFileId);
          if (!source) return fi;
          // The source could not be read: keep the stored value, but say so.
          if (source.problem) return { ...fi, sourceProblem: source.problem };
          const sourceValues = source.values;

          // Find the exported value case-insensitively
          const key = Object.keys(sourceValues).find(
            (k) => k.toLowerCase() === fi.sourceVariableName.toLowerCase(),
          );
          if (!key) return { ...fi, sourceProblem: `The source document no longer has a variable named "${fi.sourceVariableName}".` };

          const fetched = sourceValues[key];
          return {
            ...fi,
            value: fetched.value,
            units: fetched.units,
            // Always clear in local state — values are refreshed now and will be re-solved.
            needsUpdate: false,
            sourceProblem: null,
          };
        });

        // Persist updated values to DB. needsUpdate cleared since we've refreshed.
        updated.forEach((fi, idx) => {
          const prev_fi = prev[idx];
          const changed = fi.value !== prev_fi.value || fi.units !== prev_fi.units;
          if (!fi.sourceProblem && (changed || prev_fi.needsUpdate)) {
            fetch(`/api/file-import/${fi.id}`, {
              method: "PUT",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ value: fi.value, units: fi.units, needsUpdate: false }),
            }).catch(() => {});
          }
        });

        return updated;
      });

      // Clear the file-level stale flag
      fetch(`/api/file/${document.id}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ needsUpdate: false }),
      }).catch(() => {});
    })();

    return () => { cancelled = true; };
  // Run once on mount only — document.needsUpdate is the initial server-rendered value
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Synthetic VirtualBlocks for imported variables — injected at negative orders
  // so they resolve before every real block in the document.
  const importSolverBlocks = useMemo<VirtualBlock[]>(
    () =>
      fileImports
        .filter((fi) => fi.value !== null)
        .map((fi, idx) => ({
          id:         `import-${fi.id}`,
          refId:      "",
          type:       "EQUATION" as BlockType,
          order:      -(fileImports.length - idx),
          definition: { raw: `${fi.localAlias} = ${fi.value}${fi.units ? " " + fi.units : ""}`, displayEq: "" },
          _status:    "clean" as const,
        })),
    [fileImports],
  );

  // ── Dataset Imports (declared early so solver can include them) ───────────
  const [datasetImports, setDatasetImports] = useState<DatasetImportEntry[]>(data.datasetImports as DatasetImportEntry[]);
  const [showDatasetInputs, setShowDatasetInputs] = useState(false);

  // ── Dependent Files ───────────────────────────────────────────────────────
  const [showDependentFiles, setShowDependentFiles] = useState(false);

  // ── CAD Connections ───────────────────────────────────────────────────────
  const [showCadModal, setShowCadModal] = useState(false);
  const [cadConnections, setCadConnections] = useState<Array<{ id: number; cadType: string; info: Record<string, unknown> }>>([]);
  const [pushStatus, setPushStatus] = useState<Record<number, { pushed?: number; error?: string }>>({});
  const [localImportedCad, setLocalImportedCad] = useState(document.importedCad);
  const [refreshingCad, setRefreshingCad] = useState(false);

  const handleDeleteLegacyEntry = useCallback(async (eqname: string) => {
    await fetch(`/api/file/${document.id}/refresh-cad-properties?eqname=${encodeURIComponent(eqname)}`, { method: "DELETE" });
    setLocalImportedCad((prev) => prev?.filter((e) => e.eqname !== eqname) ?? []);
  }, [document.id]);

  const handleRefreshCad = useCallback(async () => {
    setRefreshingCad(true);
    try {
      const res = await fetch(`/api/file/${document.id}/refresh-cad-properties`, { method: "POST" });
      if (!res.ok) return;
      const data = await res.json() as { importedCad: typeof document.importedCad };
      setLocalImportedCad(data.importedCad);
    } finally {
      setRefreshingCad(false);
    }
  }, [document.id]);

  // Fetch CAD connections on page load
  useEffect(() => {
    fetch(`/api/cad-connection?fileId=${document.id}`)
      .then((r) => r.json())
      .then((data) => setCadConnections(data as typeof cadConnections))
      .catch(() => {});
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [document.id]);

  // Synthetic VirtualBlocks for imported datasets — injected at negative orders.
  // Datasets with 2D structure are encoded as matrix literals [r0c0,...;r1c0,...;...].
  const datasetSolverBlocks = useMemo<VirtualBlock[]>(
    () =>
      datasetImports
        .filter((di) => di.cachedValues !== null)
        .map((di, idx) => {
          let arrayStr = "[]";
          try {
            const parsed = JSON.parse(di.cachedValues!);
            if (Array.isArray(parsed)) {
              // Legacy flat-array format → row vector
              arrayStr = `[${parsed.join(", ")}]`;
            } else if (parsed.real && parsed.size) {
              // 2D format {real, size} → build semicolon-separated matrix literal
              const [rowsStr, colsStr] = (parsed.size as string).split("x");
              const rows = parseInt(rowsStr, 10) || 0;
              const cols = parseInt(colsStr, 10) || 0;
              const real = parsed.real as Record<string, string>;
              const rowStrs: string[] = [];
              for (let r = 0; r < rows; r++) {
                const cells: string[] = [];
                for (let c = 0; c < cols; c++) cells.push(real[`${r}-${c}`] ?? "0");
                rowStrs.push(cells.join(","));
              }
              arrayStr = `[${rowStrs.join(";")}]`;
            }
          } catch { /* ignore */ }
          return {
            id:         `dataset-${di.id}`,
            refId:      "",
            type:       "EQUATION" as BlockType,
            order:      -(datasetImports.length - idx) - fileImports.length - 1000,
            definition: { raw: `${di.localAlias} = ${arrayStr}`, displayEq: "" },
            _status:    "clean" as const,
          };
        }),
    [datasetImports, fileImports.length],
  );

  // Declared early so it can be passed to useSolver; populated by a fetch
  // effect defined after docMeta (which provides the function list).
  const [solverImportedFunctions, setSolverImportedFunctions] = useState<SolverImportedFunction[]>([]);

  // Seed cadParts from legacy importedCAD data at construction time so the
  // worker has them available on the first user-triggered solve (no solve fired here).
  const initialCadParts = useMemo<Record<string, import("@/solver/types").CadPart>>(() => {
    if (!document.importedCad?.length) return {};
    const parts: Record<string, import("@/solver/types").CadPart> = {};
    for (const entry of document.importedCad) {
      if (!entry.eqname || !entry.properties) continue;
      parts[entry.eqname] = { partId: entry.eqname, properties: entry.properties };
    }
    return parts;
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // ── Equation options for Card blocks ─────────────────────────────────────
  const equationOptions = useMemo<EquationOption[]>(
    () =>
      virtualBlocks
        .filter((b) => b._status !== "deleted" && b.type === "EQUATION")
        .sort((a, b) => a.order - b.order)
        .map((b) => ({
          id: b.id,
          variableName: ((b.definition.raw as string) ?? "").split("=")[0].trim() || b.id,
          order: b.order,
        })),
    [virtualBlocks],
  );

  // ── Solver ───────────────────────────────────────────────────────────────
  const solverBlocks = useMemo(
    () => buildSolverBlocks([...datasetSolverBlocks, ...importSolverBlocks, ...virtualBlocks]),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [], // stable on mount; updated via handleRawChange / handleSliderChange / handleDefinitionChange
  );

  // Which solver this browser session uses: the Python helper when it is running (the default), or the user's choice.
  // It is kept for the session only and is not part of the document.
  const [solverChoice, setSolverChoiceState] = useState<SolverChoice>(readSolverChoice);
  const { results: solverResults, solvingIds, solve, setEnergyUnit, setSolverLocation, pythonActive } = useSolver(solverBlocks, solverImportedFunctions, initialCadParts, undefined, document.energyUnit, solverChoice);

  // Debug: expose blocks on window for console inspection
  if (typeof window !== "undefined") (window as unknown as Record<string, unknown>).cwBlocks = virtualBlocks;

  const { setPageContext, setPageImages, setPageEquations, setSelectedBlock, registerProposalHandlers, setCanBuild, mode } = useChat();

  // Build mode adds new blocks — that requires both edit permission and having this document
  // actually checked out (effectiveCanEdit already is exactly that combination), same as every
  // other mutation path on this page.
  useEffect(() => {
    setCanBuild(effectiveCanEdit);
  }, [effectiveCanEdit, setCanBuild]);


  // Re-solve with updated cadParts when localImportedCad changes (e.g. after a refresh).
  // Nothing is solved on mount — initialCadParts already seeds the solver. Told apart by what the values are, not by
  // counting runs: a development build runs every effect twice on mount.
  const cadKey = (cad: typeof localImportedCad) => JSON.stringify((cad ?? []).map((e) => [e.eqname, e.properties]));
  const solvedCadKey = useRef(cadKey(localImportedCad));
  useEffect(() => {
    const key = cadKey(localImportedCad);
    if (key === solvedCadKey.current) return;
    solvedCadKey.current = key;
    const newCadParts: Record<string, import("@/solver/types").CadPart> = {};
    for (const entry of localImportedCad ?? []) {
      if (!entry.eqname || !entry.properties) continue;
      newCadParts[entry.eqname] = { partId: entry.eqname, properties: entry.properties };
    }
    const allBlocks = buildSolverBlocks([...datasetSolverBlocks, ...importSolverBlocks, ...virtualBlocks]);
    const eqBlocks = allBlocks.filter((b) => b.definition.raw).sort((a, b) => a.order - b.order);
    for (const b of eqBlocks) solve(allBlocks, b.id, newCadParts);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [localImportedCad]);

  // Compute which variable names are stale (imported but out of date) and
  // propagate staleness through equations that depend on them.
  // Variables that have been freshly solved in this session are never stale.
  const staleVarNames = useMemo<Set<string>>(() => {
    const stale = new Set(
      fileImports.filter((fi) => fi.needsUpdate).map((fi) => fi.localAlias),
    );
    for (const block of virtualBlocks) {
      if (block.type !== "EQUATION") continue;
      const raw = (block.definition.raw as string) ?? "";
      const lhs = raw.split("=")[0].trim();
      const rhs = raw.split("=").slice(1).join("=");
      if ([...stale].some((v) => new RegExp(`\\b${v}\\b`, "i").test(rhs))) stale.add(lhs);
    }
    return stale;
  }, [fileImports, virtualBlocks]);

  // Sync solver in-flight state onto virtualBlocks so equation blocks can show a grey background.
  useEffect(() => {
    setVirtualBlocks((prev) => prev.map((b) => ({ ...b, _solving: solvingIds.has(b.id) })));
  }, [solvingIds]);

  // Merge live solver results with stored block solutions so plots (and other
  // consumers) can display data on page load without requiring a manual re-solve.
  const effectiveSolverResults = useMemo(() => {
    const map = new Map(solverResults);
    for (const b of virtualBlocks) {
      if (b._status === "deleted" || map.has(b.id)) continue;
      if (b.type === "SOLVE_BLOCK") {
        const stored = (b.solution as { solved?: { name: string; solution: ResolvedEquation["solution"] }[] } | undefined)?.solved;
        if (stored?.length) {
          map.set(b.id, {
            blockId: b.id,
            order: b.order,
            variableName: stored[0].name,
            solution: stored[0].solution as SolveResult["solution"],
            display: { equation: "", solution: "", numericalModel: "", unitsModel: "", dimensionsModel: "", quantitiesModel: "" },
            errors: [],
            outputs: stored.slice(1).map((o) => ({ blockId: `${b.id}:out`, order: b.order, variableName: o.name, solution: o.solution, error: null })),
          });
        }
        continue;
      }
      const sol = b.solution as { real?: Record<string, number>; size?: string; units?: string } | undefined;
      if (!sol?.real || !sol.size) continue;
      const raw = (b.definition as { raw?: string }).raw ?? "";
      const varName = raw.split(/\s*=\s*/)[0].trim().replace(/[^a-zA-Z0-9_]/g, "");
      if (!varName) continue;
      map.set(b.id, {
        blockId: b.id,
        order: b.order,
        variableName: varName,
        solution: {
          real: sol.real,
          imag: {},
          size: sol.size,
          units: sol.units ?? "",
          baseUnits: [0, 0, 0, 0, 0, 0, 0, 0],
          multiplier: 1,
          quantity: "",
        },
        display: { equation: "", solution: "", numericalModel: "", unitsModel: "", dimensionsModel: "", quantitiesModel: "" },
        errors: [],
      });
    }
    return map;
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [solverResults, virtualBlocks]);

  // Re-solve all equations when file imports change so existing equations
  // immediately pick up newly imported variables.
  // A new list with the same contents is not a change: nothing is solved for it.
  const importsKey = useRef(blocksKey(importSolverBlocks));
  const isFirstImportRender = useRef(true);
  useEffect(() => {
    if (isFirstImportRender.current) { isFirstImportRender.current = false; return; }
    const key = blocksKey(importSolverBlocks);
    if (key === importsKey.current) return;
    importsKey.current = key;
    const allBlocks = buildSolverBlocks([...datasetSolverBlocks, ...importSolverBlocks, ...virtualBlocks]);
    const eqBlocks = allBlocks.filter((b) => b.type === "EQUATION" && b.definition.raw)
      .sort((a, b) => a.order - b.order);
    for (const b of eqBlocks) {
      solve(allBlocks, b.id);
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [importSolverBlocks]);

  // Re-solve all equations when imported function blocks load (or change) so
  // equations using function calls immediately get their results.
  // solverImportedFunctions fires twice during initial page load:
  //   1) on mount (initial [] state)
  //   2) when the async fetch completes (populated state)
  // Both must be skipped to satisfy the "no solve on page load" rule. They are told apart by what the list holds, not
  // by counting runs (a development build runs every effect twice on mount, and a document with no imported
  // functions still sets a new empty list): an unchanged list is skipped, and so is the list arriving from the load.
  const functionsKey = useRef(JSON.stringify(solverImportedFunctions));
  // True until the list that comes from the page load has arrived (a document with no imported functions has none to wait for).
  const isFirstFunctionLoad = useRef((document.importedFunctions ?? []).length > 0);
  useEffect(() => {
    const key = JSON.stringify(solverImportedFunctions);
    if (key === functionsKey.current) return;
    functionsKey.current = key;
    if (isFirstFunctionLoad.current) { isFirstFunctionLoad.current = false; return; }
    const allBlocks = buildSolverBlocks([...datasetSolverBlocks, ...importSolverBlocks, ...virtualBlocks]);
    const eqBlocks = allBlocks.filter((b) => b.type === "EQUATION" && b.definition.raw)
      .sort((a, b) => a.order - b.order);
    for (const b of eqBlocks) {
      solve(allBlocks, b.id);
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [solverImportedFunctions]);

  // Re-solve all equations when dataset imports change so existing equations
  // immediately pick up newly added dataset variables.
  const datasetsKey = useRef(blocksKey(datasetSolverBlocks));
  const isFirstDatasetRender = useRef(true);
  useEffect(() => {
    if (isFirstDatasetRender.current) { isFirstDatasetRender.current = false; return; }
    const key = blocksKey(datasetSolverBlocks);
    if (key === datasetsKey.current) return;
    datasetsKey.current = key;
    const allBlocks = buildSolverBlocks([...datasetSolverBlocks, ...importSolverBlocks, ...virtualBlocks]);
    const eqBlocks = allBlocks.filter((b) => b.type === "EQUATION" && b.definition.raw)
      .sort((a, b) => a.order - b.order);
    for (const b of eqBlocks) {
      solve(allBlocks, b.id);
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [datasetSolverBlocks]);

  // Sync solver results back into virtualBlocks.solution and auto-persist
  useEffect(() => {
    if (solverResults.size === 0) return;
    setVirtualBlocks((prev: VirtualBlock[]) => {
      const next = prev.map((b): VirtualBlock => {
        if (b._status === "deleted") return b;
        const r = solverResults.get(b.id);
        if (!r) return b;
        if (r.errors.length > 0) {
          // Persist the error so it shows on next page load
          return { ...b, solution: { ...(b.solution ?? {}), errors: r.errors, display: undefined }, _status: b._status === "new" ? "new" : "modified" } as VirtualBlock;
        }
        if (!r.solution) return b;
        const lhs = r.display.equation ?? (b.definition as { displayEq?: string }).displayEq ?? "";
        const rhs = r.display.solution ?? "";
        const displayStr = rhs ? `${lhs} = ${rhs}` : lhs;
        // A solve block returns several unknowns; keep every one so the block can show them on the next page load.
        const solved = b.type === "SOLVE_BLOCK"
          ? [
              { name: planSolveBlock(b.definition as SolveBlockDef).names[0] ?? r.variableName, solution: r.solution },
              ...(r.outputs ?? []).map((o) => ({ name: o.variableName, solution: o.solution })),
            ]
          : undefined;
        return {
          ...b,
          solution: {
            // A result the Python solver keeps on the user's computer has no values here to save: only its size,
            // units and text are saved, marked like any result over the saving limit (utils/blockLimits.ts).
            ...(r.solution.large ? { notStored: true, cells: r.solution.large.cells } : { real: r.solution.real }),
            size: r.solution.size,
            units: r.solution.units,
            display: displayStr,
            errors: [],
            ...(solved ? { solved } : {}),
          },
          _status: b._status === "new" ? "new" : "modified",
        } as VirtualBlock;
      });
      return next;
    });
  }, [solverResults]);


  // Legacy importedCAD cadParts are seeded into useSolver via initialCadParts at construction
  // time — no solve needed here.


  const scrollContainerRef = useRef<HTMLDivElement>(null);

  // ── Document metadata (name, width, solver, toc, functionSettings) ──────────
  const [docMeta, setDocMeta] = useState({
    name:              document.name,
    width:             document.width ?? 825,
    solver:            (document.solver ?? "browser") as SolverLocation,
    energyUnit:        (document.energyUnit ?? "auto") as EnergyUnit,
    toc:               document.toc ?? ({ show: false, maxLevel: 3 } as TocSettings),
    functionSettings:  document.functionSettings ?? ({ inputs: [], outputs: [] } as FunctionSettings),
    importedFunctions: (document.importedFunctions ?? []) as ImportedFunction[],
  });
  const [showProperties,       setShowProperties]       = useState(false);
  const [showToc,              setShowToc]              = useState(false);
  const [showFunction,         setShowFunction]         = useState(false);
  const [showImportedFunctions, setShowImportedFunctions] = useState(false);

  // Re-solve from the top when the energy unit setting changes, so results show the new unit.
  const solvedEnergyUnit = useRef(docMeta.energyUnit);
  useEffect(() => {
    if (solvedEnergyUnit.current === docMeta.energyUnit) return;
    solvedEnergyUnit.current = docMeta.energyUnit;
    setEnergyUnit(docMeta.energyUnit);
    const allBlocks = buildSolverBlocks([...datasetSolverBlocks, ...importSolverBlocks, ...virtualBlocks]);
    const first = allBlocks.filter((b) => b.type === "EQUATION" && b.definition.raw)
      .sort((a, b) => a.order - b.order)[0];
    if (first) solve(allBlocks, first.id);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [docMeta.energyUnit]);

  // Re-solve from the top when the user changes the solver (automatic, Python on the user's computer, or the browser),
  // so every result comes from the solver now chosen.
  const solvedLocation = useRef(solverChoice);
  useEffect(() => {
    if (solvedLocation.current === solverChoice) return;
    solvedLocation.current = solverChoice;
    setSolverLocation(solverChoice);
    const allBlocks = buildSolverBlocks([...datasetSolverBlocks, ...importSolverBlocks, ...virtualBlocks]);
    const first = allBlocks.filter((b) => b.type === "EQUATION" && b.definition.raw)
      .sort((a, b) => a.order - b.order)[0];
    if (first) solve(allBlocks, first.id);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [solverChoice]);

  // Fetch equation blocks for each imported function so the solver can execute them.
  useEffect(() => {
    const fns = docMeta.importedFunctions;
    if (!fns || fns.length === 0) { setSolverImportedFunctions([]); return; }
    let cancelled = false;
    Promise.all(
      fns.map(async (fn) => {
        const res = await fetch(`/api/file/${fn.sourceFileId}/function-blocks`);
        if (!res.ok) return null;
        const data = await res.json() as { blocks: SolverImportedFunction["blocks"] };
        return {
          name:        fn.localAlias,
          fileId:      String(fn.sourceFileId),
          inputNames:  fn.inputs.map((p) => p.variableName),
          outputNames: fn.outputs.map((p) => p.variableName),
          blocks:      data.blocks,
        } as SolverImportedFunction;
      }),
    ).then((results) => {
      if (!cancelled) {
        setSolverImportedFunctions(results.filter((r): r is SolverImportedFunction => r !== null));
      }
    });
    return () => { cancelled = true; };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [docMeta.importedFunctions]);

  // Single persist helper — always writes the full itemData blob so fields
  // from different modals don't clobber each other.
  const persistMeta = useCallback(
    async (next: typeof docMeta) => {
      setDocMeta(next);
      await fetch(`/api/file/${document.id}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name:     next.name,
          itemData: JSON.stringify({
            width:             next.width,
            solver:            next.solver,
            energyUnit:        next.energyUnit,
            toc:               next.toc,
            functionSettings:  next.functionSettings,
            importedFunctions: next.importedFunctions,
            ...(document.description !== undefined && { description: document.description }),
          }),
        }),
      });
    },
    [document.id],
  );

  const handleSaveProperties = useCallback(
    async (updates: { name: string; width: number; solver: SolverLocation; energyUnit: EnergyUnit }) => {
      await persistMeta({ ...docMeta, ...updates });
    },
    [docMeta, persistMeta],
  );

  const handleSaveToc = useCallback(
    async (toc: TocSettings) => {
      await persistMeta({ ...docMeta, toc });
    },
    [docMeta, persistMeta],
  );

  const handleSaveFunction = useCallback(
    async (functionSettings: FunctionSettings) => {
      await persistMeta({ ...docMeta, functionSettings });
    },
    [docMeta, persistMeta],
  );

  // Variables defined in this document — offered as suggestions in the function modal
  const availableVars = useMemo(() => {
    const vars: string[] = [];
    for (const b of virtualBlocks) {
      if (b._status === "deleted") continue;
      if (b.type === "EQUATION") {
        const raw = (b.definition.raw as string) ?? "";
        const match = raw.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=/);
        if (match) vars.push(match[1]);
      } else if (["SLIDER", "DROPDOWN", "SELECT_BLOCK"].includes(b.type)) {
        const name = b.definition.variableName as string;
        if (name) vars.push(name);
      }
    }
    return [...new Set(vars)];
  }, [virtualBlocks]);

  // ── Block editing ────────────────────────────────────────────────────────
  const [selectedBlockId, setSelectedBlockId] = useState<string | null>(null);
  const selectedBlockIdRef = useRef<string | null>(null);
  const [editingBlockId, setEditingBlockId] = useState<string | null>(null);
  const [openSettingsId, setOpenSettingsId] = useState<string | null>(null);
  const [blockModelViews, setBlockModelViews] = useState<Record<string, ModelView>>({});
  const [htmlOverrides, setHtmlOverrides] = useState<Record<string, string>>({});
  // Blocks April has auto-applied this session (add or edit), keyed by the *proposal's* id
  // (not the block id — a block id alone can't distinguish "which proposal touched this" and
  // an add's real block id doesn't exist until it's inserted). Drives the canvas flag and the
  // chat's per-proposal Undo button; see applyProposalBatch/undoAiProposal below.
  const [aiAppliedBlocks, setAiAppliedBlocks] = useState<Record<string, AiAppliedEntry>>({});
  const aiAppliedBlockIds = useMemo(
    () => new Set(Object.values(aiAppliedBlocks).map((e) => e.blockId)),
    [aiAppliedBlocks],
  );
  // Manually editing a block yourself supersedes reviewing April's version of it.
  const clearAiFlag = useCallback((blockId: string) => {
    setAiAppliedBlocks((prev) => {
      const next = { ...prev };
      for (const [proposalId, entry] of Object.entries(prev)) {
        if (entry.blockId === blockId) delete next[proposalId];
      }
      return next;
    });
  }, []);

  // Overview is about the whole document, so switching to it clears any block selection.
  useEffect(() => {
    if (mode === "overview") {
      selectedBlockIdRef.current = null;
      setSelectedBlockId(null);
    }
  }, [mode]);

  // Tell the chat which block (if any) is currently selected, so it can show a chip and use it
  // as a hint about what the user means — see prompts/document.md's guidance on this.
  useEffect(() => {
    if (!selectedBlockId) {
      setSelectedBlock(null);
      return;
    }
    const idx = virtualBlocks.findIndex((b) => b.id === selectedBlockId && b._status !== "deleted");
    if (idx === -1) {
      setSelectedBlock(null);
      return;
    }
    const block = virtualBlocks[idx];
    const def = block.definition as Record<string, unknown>;

    // Equation/symbolic-equation names come from the left side of "=" in their own content —
    // block.name (the DB name column) isn't reliably the variable name, same reason
    // getBlockLabel() above derives it from raw/expression instead of trusting it.
    let name: string;
    if (block.type === "EQUATION") {
      const raw = (def.raw as string) ?? "";
      name = raw.split("=")[0].trim() || "Equation";
    } else if (block.type === "SYMBOLIC_EQUATION") {
      const expr = (def.expression as string) ?? "";
      const lhs = expr.split("=")[0]?.trim();
      name = lhs || (expr ? (expr.length > 40 ? `${expr.slice(0, 40)}…` : expr) : "Symbolic equation");
    } else if (block.type === "HEADER") {
      name = (def.text as string) || "Untitled";
    } else if (block.type === "TEXT") {
      const plain = stripHtml((def.text as string) ?? "");
      name = plain ? (plain.length > 40 ? `${plain.slice(0, 40)}…` : plain) : "Empty text block";
    } else {
      name = block.name || BLOCK_TYPE_LABELS[block.type];
    }

    // Location = the nearest preceding header's text. For a selected header itself, "nearest
    // preceding header" must mean an actual ancestor (strictly lower level) — a same-or-deeper
    // level header before it is a sibling/cousin section, not its parent. With no ancestor (i.e.
    // it's top-level), or for non-header blocks before any header at all, fall back to the
    // document's own title.
    let location = document.name;
    const myLevel = block.type === "HEADER" ? ((def.level as number | undefined) ?? 2) : null;
    for (let i = idx - 1; i >= 0; i--) {
      const prior = virtualBlocks[i];
      if (prior._status === "deleted" || prior.type !== "HEADER") continue;
      const priorDef = prior.definition as Record<string, unknown>;
      if (myLevel !== null && ((priorDef.level as number | undefined) ?? 2) >= myLevel) continue;
      location = (priorDef.text as string) || location;
      break;
    }

    // Position/total count only the document's current (non-deleted) blocks — idx above is a
    // raw array index into virtualBlocks, which can also hold deleted entries, so it isn't
    // itself the right number to show as this block's place among what's actually visible.
    const visibleBlocks = virtualBlocks.filter((b) => b._status !== "deleted");
    const position = visibleBlocks.findIndex((b) => b.id === selectedBlockId) + 1;

    const contextLine = blockToContextLine(block, virtualBlocks) ?? "";
    // Every block type gets a real summary line in the chip — contextLine already covers all
    // of them generically (it's the same source used for the page-wide AI context dump), except
    // TEXT, whose contextLine is raw HTML rather than something fit to show directly in the UI.
    let detail: string;
    if (block.type === "TEXT") {
      const wordCount = stripHtml((def.text as string) ?? "")
        .split(/\s+/)
        .filter(Boolean).length;
      detail = `${wordCount} word${wordCount === 1 ? "" : "s"}`;
    } else {
      detail = contextLine;
    }

    setSelectedBlock(
      {
        id: block.id,
        type: BLOCK_TYPE_LABELS[block.type],
        name,
        location,
        contextLine,
        detail,
        position,
        total: visibleBlocks.length,
      },
      () => setSelectedBlockId(null),
    );
  }, [selectedBlockId, virtualBlocks, setSelectedBlock]);

  useEffect(() => {
    const visibleBlocks = virtualBlocks.filter((b) => b._status !== "deleted");
    // Inspect-with-a-selection windows around the selected block once the full dump is too
    // large; every other case (Overview, Build, Inspect-with-nothing-selected) uses the
    // generic strip-down/truncate ladder — see utils/blockToText.ts for both.
    const result =
      mode === "inspect" && selectedBlockId
        ? buildSelectedBlockWindowContext(visibleBlocks, virtualBlocks, selectedBlockId)
        : buildDocumentPageContext(visibleBlocks, virtualBlocks);
    setPageContext(result.text);
    // IMAGE blocks' src is always a public, unauthenticated S3 URL (see
    // components/document/blocks/image/index.tsx) — sent alongside the text dump so the model
    // can actually see the pictures via Claude's image content blocks, not just a text label.
    const imageUrls = visibleBlocks
      .filter((b) => b.type === "IMAGE")
      .map((b) => (b.definition as { src?: string }).src)
      .filter((src): src is string => !!src);
    setPageImages(imageUrls);
    // Build mode solves the model's new equations on the server (app/api/chat/documentBuild.ts),
    // after the equations already here, so it can use their variables.
    setPageEquations(
      visibleBlocks
        .filter((b) => b.type === "EQUATION")
        .map((b) => (b.definition as { raw?: string }).raw)
        .filter((raw): raw is string => typeof raw === "string" && raw.trim() !== ""),
    );
    // Clear on unmount so navigating to a page that doesn't set its own context
    // (or that sets it after a render delay) doesn't inherit this document's stale dump.
    return () => { setPageContext(null); setPageImages([]); setPageEquations([]); };
  }, [virtualBlocks, solverResults, mode, selectedBlockId, setPageContext, setPageImages, setPageEquations]);

  // Single shared TipTap editor for all rich-text blocks
  const editor = useEditor({
    extensions: [
      StarterKit,
      Underline,
      TextAlign.configure({ types: ["heading", "paragraph"] }),
      Link.configure({ openOnClick: false }),
    ],
    content: "",
    editable: false,
    immediatelyRender: false,
    editorProps: {
      attributes: {
        class: "prose prose-gray max-w-none focus:outline-none min-h-[1.5rem]",
      },
    },
  });

  const handleStartEditing = useCallback<StartEditingFn>(
    (id, html) => {
      if (!editor) return;
      editor.commands.setContent(html);
      editor.setEditable(true);
      setEditingBlockId(id);
      setTimeout(() => editor.commands.focus(), 0);
    },
    [editor],
  );

  const closeEditor = useCallback(
    (nextSelectedId: string | null = null) => {
      if (!editor || !editingBlockId) return;
      const html = editor.getHTML();
      setHtmlOverrides((prev) => ({ ...prev, [editingBlockId]: html }));
      // Mark block as modified
      setVirtualBlocks((prev) =>
        prev.map((b) =>
          b.id === editingBlockId
            ? { ...b, definition: { ...b.definition, text: html }, _status: b._status === "new" ? "new" : "modified" }
            : b,
        ),
      );
      editor.setEditable(false);
      setEditingBlockId(null);
      selectedBlockIdRef.current = nextSelectedId;
      setSelectedBlockId(nextSelectedId);
    },
    [editor, editingBlockId],
  );

  const handleSave = useCallback<SaveFn>(() => {
    closeEditor(null);
  }, [closeEditor]);

  const handleSelect = useCallback<SelectBlockFn>(
    (id) => {
      if (editingBlockId) {
        closeEditor(id);
      } else {
        selectedBlockIdRef.current = id;
        setSelectedBlockId(id);
      }
    },
    [editingBlockId, closeEditor],
  );

  // ── Equation raw string changes ──────────────────────────────────────────
  const handleRawChange = useCallback(
    (blockId: string, newRaw: string, newDisplayEq: string) => {
      // A manual edit supersedes reviewing April's version of this block, if it had one.
      clearAiFlag(blockId);
      // Update virtual DOM
      setVirtualBlocks((prev) =>
        prev.map((b) =>
          b.id === blockId
            ? {
                ...b,
                definition: { ...b.definition, raw: newRaw, displayEq: newDisplayEq },
                _status: b._status === "new" ? "new" : "modified",
              }
            : b,
        ),
      );
      // Re-run solver with updated block list (imports always prepended)
      const updatedBlocks = virtualBlocks.map((b) =>
        b.id === blockId
          ? { ...b, definition: { ...b.definition, raw: newRaw, displayEq: newDisplayEq } }
          : b,
      );
      solve(buildSolverBlocks([...datasetSolverBlocks, ...importSolverBlocks, ...updatedBlocks]), blockId);
    },
    [virtualBlocks, datasetSolverBlocks, importSolverBlocks, solve, clearAiFlag],
  );

  // ── Manual re-solve a single block ──────────────────────────────────────
  const handleResolve = useCallback(
    (blockId: string) => {
      solve(buildSolverBlocks([...datasetSolverBlocks, ...importSolverBlocks, ...virtualBlocks]), blockId);
    },
    [virtualBlocks, datasetSolverBlocks, importSolverBlocks, solve],
  );

  // ── Slider value change (all users can slide) ────────────────────────────
  const handleSliderChange = useCallback(
    (blockId: string, newValue: number) => {
      setVirtualBlocks((prev) =>
        prev.map((b) =>
          b.id === blockId
            ? { ...b, definition: { ...b.definition, value: newValue }, _status: b._status === "new" ? "new" : "modified" }
            : b,
        ),
      );
      const updatedBlocks = virtualBlocks.map((b) =>
        b.id === blockId ? { ...b, definition: { ...b.definition, value: newValue } } : b,
      );
      solve(buildSolverBlocks([...datasetSolverBlocks, ...importSolverBlocks, ...updatedBlocks]), blockId);
    },
    [virtualBlocks, datasetSolverBlocks, importSolverBlocks, solve],
  );

  // ── Input block definition change (slider config, dropdown selection, etc.) ──
  const handleDefinitionChange = useCallback(
    (blockId: string, newDef: Record<string, unknown>) => {
      // A manual edit supersedes reviewing April's version of this block, if it had one.
      clearAiFlag(blockId);
      setVirtualBlocks((prev) =>
        prev.map((b) =>
          b.id === blockId
            ? { ...b, definition: newDef, _status: b._status === "new" ? "new" : "modified" }
            : b,
        ),
      );
      const updatedBlocks = virtualBlocks.map((b) =>
        b.id === blockId ? { ...b, definition: newDef } : b,
      );
      const solverInput = buildSolverBlocks([...datasetSolverBlocks, ...importSolverBlocks, ...updatedBlocks]);
      const changedBlock = virtualBlocks.find((b) => b.id === blockId);
      if (changedBlock?.type === "FOR_LOOP") {
        // FOR_LOOP blocks aren't in the solver input directly — only their
        // synthetic start/end/step sub-blocks are. Trigger each one.
        solve(solverInput, `${blockId}:start`);
        solve(solverInput, `${blockId}:end`);
        solve(solverInput, `${blockId}:step`);
        // Also trigger any final-value synthetics from a previous Run.
        const forFinalValues = (newDef as Partial<ForLoopDef>).finalValues ?? {};
        for (const varName of Object.keys(forFinalValues)) {
          if (!varName.startsWith("_")) solve(solverInput, `${blockId}:final:${varName}`);
        }
      } else if (changedBlock?.type === "WHILE_LOOP") {
        // Trigger each synthetic final-value equation so downstream blocks update.
        const finalValues = (newDef as Partial<WhileLoopDef>).finalValues ?? {};
        for (const varName of Object.keys(finalValues)) {
          if (!varName.startsWith("_")) solve(solverInput, `${blockId}:final:${varName}`);
        }
      } else if (changedBlock?.type === "IF_ELSE") {
        // Trigger each synthetic final-value equation so downstream blocks update.
        const finalValues = (newDef as { finalValues?: Record<string, number> }).finalValues ?? {};
        for (const varName of Object.keys(finalValues)) {
          if (!varName.startsWith("_")) solve(solverInput, `${blockId}:final:${varName}`);
        }
      } else if (changedBlock?.type === "SOLVE_BLOCK") {
        // Solves only when the equations or unknowns changed, and only if the block is complete (an incomplete
        // block is not in the solver input, so solving it would do nothing).
        solve(solverInput, blockId);
      } else if (changedBlock && INPUT_BLOCK_TYPES.has(changedBlock.type as BlockType)) {
        solve(solverInput, blockId);
      } else if (changedBlock?.type === "EQUATION") {
        const oldRaw = (changedBlock.definition as { raw?: string }).raw;
        const newRaw = (newDef as { raw?: string }).raw;
        const unitOf = (d: unknown) => (d as { displayOptions?: { displayUnit?: string } }).displayOptions?.displayUnit;
        // A new display unit only changes how this result is shown, so re-solving this block alone is enough.
        if (oldRaw !== newRaw || unitOf(changedBlock.definition) !== unitOf(newDef)) solve(solverInput, blockId);
      }
      // Other types (PLOT, CARD, IMAGE, VIDEO, etc.) don't participate in the solver.
    },
    [virtualBlocks, datasetSolverBlocks, importSolverBlocks, solve, clearAiFlag],
  );

  // ── Auto-apply a whole message's AI proposals at once ──────────────────────
  // Called once per assistant message (see onAutoApplyBatch's doc comment in
  // ChatContext.tsx) rather than per-click — no separate approval step for Document.
  // Directly builds the final block array in one pass instead of calling
  // handleRawChange/handleDefinitionChange in a loop: those read `virtualBlocks` from
  // closure for their solver input, so multiple calls in the same tick would each solve
  // against a stale set missing the others' changes. Edits mutate their target in place
  // (order-independent); adds are positioned relative to each other and the existing
  // document in one pass — this is also the actual ordering fix (the bug wasn't the
  // click-by-click model per se, it was that an add with no *resolvable* anchor fell back to
  // "beginning of document," and even a valid shared anchor only self-corrected for
  // "before", not "after").
  const applyProposalBatch = useCallback(
    async (proposals: BlockProposal[]): Promise<{ appliedIds: string[]; failed: { id: string; error: string }[] }> => {
      if (!effectiveCanEdit) {
        const error = "This document is not checked out, so the change was not applied.";
        return { appliedIds: [], failed: proposals.map((p) => ({ id: p.id, error })) };
      }

      const appliedIds: string[] = [];
      const failed: { id: string; error: string }[] = [];
      const appliedEntries: Record<string, AiAppliedEntry> = {};

      const current = virtualBlocksRef.current;
      const deletedBlocks = current.filter((b) => b._status === "deleted");
      let sequence = current.filter((b) => b._status !== "deleted").sort((a, b) => a.order - b.order);
      let lastBatchAddedId: string | null = null;
      // Anchor+position of the proposal that produced lastBatchAddedId — lets a run of adds
      // sharing the same anchor (the documented pattern for a multi-block add, since a brand-new
      // block has no real id yet to anchor the next one to) chain onto each other in proposal
      // order instead of each one re-resolving the original anchor's current index and landing
      // immediately after/before it, which reverses the run.
      let lastAnchorId: string | undefined;
      let lastPosition: "before" | "after" | undefined;

      for (const proposal of proposals) {
        try {
          const targetBlockId = proposal.input.targetBlockId as string | undefined;
          const blockType: BlockType | null =
            proposal.tool === "equation_block" ? "EQUATION" :
            proposal.tool === "symbolic_equation_block" ? "SYMBOLIC_EQUATION" :
            proposal.tool === "header_block" ? "HEADER" :
            proposal.tool === "if_else_block" ? "IF_ELSE" :
            proposal.tool === "plot_block" ? "PLOT" :
            proposal.tool === "solve_block" ? "SOLVE_BLOCK" :
            proposal.tool === "text_block" ? "TEXT" : null;
          if (!blockType) throw new Error("Unsupported tool for this page.");

          if (targetBlockId) {
            // ── Edit an existing block ──
            const idx = sequence.findIndex((b) => b.id === targetBlockId);
            if (idx === -1) throw new Error("That block no longer exists.");
            const target = sequence[idx];
            // An edit tool only changes a block of its own kind: a text edit cannot overwrite an equation.
            if (target.type !== blockType) {
              const kind = (t: string) => t.toLowerCase().replace(/_/g, " ");
              throw new Error(`That block is a ${kind(target.type)} block, so a ${kind(blockType)} edit can't change it.`);
            }
            const previousDefinition = target.definition;
            let newDefinition: Record<string, unknown>;
            if (blockType === "EQUATION") {
              const raw = (proposal.input.raw as string) ?? "";
              newDefinition = { ...target.definition, raw, displayEq: rawToLatex(raw) };
            } else if (blockType === "SYMBOLIC_EQUATION") {
              newDefinition = { ...target.definition, expression: proposal.input.expression };
            } else if (blockType === "HEADER") {
              newDefinition = {
                ...target.definition,
                text: proposal.input.text,
                level: (proposal.input.level as number | undefined) ?? (target.definition.level as number | undefined) ?? 2,
              };
            } else if (blockType === "IF_ELSE") {
              newDefinition = { ...target.definition, branches: mapProposedBranches(proposal.input.branches as ProposedBranch[]) };
            } else if (blockType === "PLOT") {
              newDefinition = { ...target.definition, ...plotFieldsFromProposal(proposal.input) };
            } else if (blockType === "SOLVE_BLOCK") {
              newDefinition = { ...target.definition, mode: "find", ...solveFieldsFromProposal(proposal.input) };
            } else {
              newDefinition = { ...target.definition, text: proposal.input.text };
            }
            const updatedBlock: VirtualBlock = {
              ...target,
              definition: newDefinition,
              _status: target._status === "new" ? "new" : "modified",
            };
            sequence = [...sequence.slice(0, idx), updatedBlock, ...sequence.slice(idx + 1)];
            appliedEntries[proposal.id] = { proposal, blockId: targetBlockId, previousDefinition };
            appliedIds.push(proposal.id);
          } else {
            // ── Insert a new block ──
            let definition: Record<string, unknown>;
            if (blockType === "EQUATION") {
              const raw = (proposal.input.raw as string) ?? "";
              definition = { raw, displayEq: rawToLatex(raw), width: "full" };
            } else if (blockType === "SYMBOLIC_EQUATION") {
              definition = { expression: proposal.input.expression ?? "", width: "full" };
            } else if (blockType === "HEADER") {
              definition = { text: proposal.input.text ?? "", level: (proposal.input.level as number | undefined) ?? 2, width: "full" };
            } else if (blockType === "IF_ELSE") {
              definition = { branches: mapProposedBranches(proposal.input.branches as ProposedBranch[]) };
            } else if (blockType === "PLOT") {
              const fields = plotFieldsFromProposal(proposal.input);
              if (fields.plotType === undefined) throw new Error("A plot needs a chart type.");
              const isPie = fields.plotType === "pie" || fields.plotType === "donut";
              if (isPie && !fields.valuesVar) throw new Error("A pie or donut chart needs `valuesVar`, the vector of slice sizes.");
              if (!isPie && !(fields.series as unknown[] | undefined)?.length) throw new Error("This chart type needs at least one series.");
              definition = { showLegend: true, height: 400, colorScheme: "default", width: "full", ...(isPie ? { textInfo: "percent" } : {}), ...fields };
            } else if (blockType === "SOLVE_BLOCK") {
              definition = { mode: "find", ...solveFieldsFromProposal(proposal.input), width: "full" };
            } else {
              definition = { text: proposal.input.text ?? "", width: "full" };
            }
            const newBlock: VirtualBlock = {
              // Made from the proposal's id, so a later proposal can anchor to this block by that id.
              id: `new-${proposal.id}`,
              refId: "",
              type: blockType,
              order: 0, // placeholder — every block's order is reassigned below
              definition,
              _status: "new",
            };

            const rawAnchorId = proposal.input.anchorBlockId as string | undefined;
            const position = (proposal.input.position as "before" | "after" | undefined) ?? "after";
            // An anchor is a block's id, or the id of an earlier proposal that became a block.
            const resolvedAnchorId = rawAnchorId
              ? [rawAnchorId, `new-${rawAnchorId}`].find((id) => sequence.some((b) => b.id === id))
              : undefined;

            let insertIdx: number;
            if (resolvedAnchorId && resolvedAnchorId === lastAnchorId && position === lastPosition && lastBatchAddedId) {
              // Same anchor+position as the previous add in this batch — chain onto it instead
              // of re-resolving the original anchor's current index, or every add in this run
              // would land immediately after/before the anchor and end up in reverse order.
              insertIdx = sequence.findIndex((b) => b.id === lastBatchAddedId) + 1;
            } else if (resolvedAnchorId) {
              const anchorIdx = sequence.findIndex((b) => b.id === resolvedAnchorId);
              insertIdx = position === "before" ? anchorIdx : anchorIdx + 1;
            } else if (lastBatchAddedId) {
              // No anchor, or one the model invented/couldn't know (it can't reference a
              // sibling proposal's block — none exist yet) — continue right after the
              // previous add from this same batch, preserving presentation order.
              insertIdx = sequence.findIndex((b) => b.id === lastBatchAddedId) + 1;
            } else {
              // First add in the batch with no usable anchor — append at the end. This is
              // the actual fix: the old fallback landed at the *beginning* instead.
              insertIdx = sequence.length;
            }

            sequence = [...sequence.slice(0, insertIdx), newBlock, ...sequence.slice(insertIdx)];
            lastBatchAddedId = newBlock.id;
            lastAnchorId = resolvedAnchorId;
            lastPosition = position;
            appliedEntries[proposal.id] = { proposal, blockId: newBlock.id };
            appliedIds.push(proposal.id);
          }
        } catch (err) {
          failed.push({ id: proposal.id, error: err instanceof Error ? err.message : "Failed to apply." });
        }
      }

      // Fresh sequential order values for the whole sequence, rather than shift-by-one
      // arithmetic per insert — simpler and unambiguous once building a final list at once.
      // A block whose order changed is marked modified so the new order is saved with it.
      const reordered = sequence.map((b, i) => (
        b.order === i ? b : { ...b, order: i, _status: b._status === "new" ? "new" as const : "modified" as const }
      ));
      const updatedBlocks = [...deletedBlocks, ...reordered];
      virtualBlocksRef.current = updatedBlocks;
      setVirtualBlocks(updatedBlocks);
      setAiAppliedBlocks((prev) => ({ ...prev, ...appliedEntries }));

      // Solve from the earliest-order changed equation onward (covers both new and edited
      // equations); everything downstream re-solves too since solve() marks from that order on.
      const changedEquationIds = Object.values(appliedEntries)
        .map((e) => e.blockId)
        .filter((id) => {
          const t = reordered.find((b) => b.id === id)?.type;
          return t === "EQUATION" || t === "SOLVE_BLOCK";
        });
      if (changedEquationIds.length > 0) {
        const earliest = changedEquationIds
          .map((id) => reordered.find((b) => b.id === id)!)
          .sort((a, b) => a.order - b.order)[0];
        solve(buildSolverBlocks([...datasetSolverBlocks, ...importSolverBlocks, ...updatedBlocks]), earliest.id);
      }

      return { appliedIds, failed };
    },
    [effectiveCanEdit, datasetSolverBlocks, importSolverBlocks, solve],
  );

  // Reverses one already-applied proposal. Restores/removes the block directly (not via
  // handleRawChange/handleDefinitionChange, which always treat a call as a fresh manual edit
  // and would clear *every* AI flag on that block via clearAiFlag, not just this one entry —
  // relevant if the same block was AI-edited more than once before Save).
  const undoAiProposal = useCallback(
    async (proposal: BlockProposal) => {
      const entry = aiAppliedBlocks[proposal.id];
      if (!entry) throw new Error("Nothing to undo — it may already be undone, or superseded by a manual edit.");
      if (entry.previousDefinition) {
        setVirtualBlocks((prev) =>
          prev.map((b) =>
            b.id === entry.blockId
              ? { ...b, definition: entry.previousDefinition!, _status: b._status === "new" ? "new" : "modified" }
              : b,
          ),
        );
        if (entry.proposal.tool === "equation_block" || entry.proposal.tool === "solve_block") {
          const updatedBlocks = virtualBlocks.map((b) =>
            b.id === entry.blockId ? { ...b, definition: entry.previousDefinition! } : b,
          );
          solve(buildSolverBlocks([...datasetSolverBlocks, ...importSolverBlocks, ...updatedBlocks]), entry.blockId);
        }
      } else {
        // Undoing an add removes the block, so every block after it moves up. Each remaining block's
        // order is set to its position in the document and marked modified if that changed it.
        setVirtualBlocks((prev) => {
          const kept = prev.filter((b) => b.id !== entry.blockId);
          const position = new Map(
            kept
              .filter((b) => b._status !== "deleted")
              .sort((a, b) => a.order - b.order)
              .map((b, i) => [b.id, i] as const),
          );
          return kept.map((b) => {
            const order = position.get(b.id);
            if (order === undefined || order === b.order) return b;
            return { ...b, order, _status: b._status === "new" ? "new" as const : "modified" as const };
          });
        });
      }
      setAiAppliedBlocks((prev) => {
        const next = { ...prev };
        delete next[proposal.id];
        return next;
      });
    },
    [aiAppliedBlocks, virtualBlocks, datasetSolverBlocks, importSolverBlocks, solve],
  );

  // Register this document's proposal handlers with the chat. Document uses the
  // auto-apply-batch mode (onAutoApplyBatch/onUndo) — see DocumentProposalHandlers'
  // doc comment in ChatContext.tsx for why this differs from Workspace/Dataset's
  // onPropose/onApprove/onReject click-driven mode.
  useEffect(() => {
    registerProposalHandlers({
      onAutoApplyBatch: applyProposalBatch,
      onUndo: undoAiProposal,
    });
    return () => registerProposalHandlers(null);
  }, [registerProposalHandlers, applyProposalBatch, undoAiProposal]);

  // ── Viewer-mode handlers (update state + re-solve, but no dirty marking) ──
  const handleViewerSliderChange = useCallback(
    (blockId: string, newValue: number) => {
      setVirtualBlocks((prev) =>
        prev.map((b) =>
          b.id === blockId ? { ...b, definition: { ...b.definition, value: newValue } } : b,
        ),
      );
      const updatedBlocks = virtualBlocks.map((b) =>
        b.id === blockId ? { ...b, definition: { ...b.definition, value: newValue } } : b,
      );
      solve(buildSolverBlocks([...datasetSolverBlocks, ...importSolverBlocks, ...updatedBlocks]), blockId);
    },
    [virtualBlocks, datasetSolverBlocks, importSolverBlocks, solve],
  );

  const handleViewerDefinitionChange = useCallback(
    (blockId: string, newDef: Record<string, unknown>) => {
      setVirtualBlocks((prev) =>
        prev.map((b) => (b.id === blockId ? { ...b, definition: newDef } : b)),
      );
      const changedBlock = virtualBlocks.find((b) => b.id === blockId);
      if (changedBlock && (INPUT_BLOCK_TYPES.has(changedBlock.type as BlockType) || changedBlock.type === "EQUATION")) {
        const updatedBlocks = virtualBlocks.map((b) =>
          b.id === blockId ? { ...b, definition: newDef } : b,
        );
        solve(buildSolverBlocks([...datasetSolverBlocks, ...importSolverBlocks, ...updatedBlocks]), blockId);
      }
    },
    [virtualBlocks, datasetSolverBlocks, importSolverBlocks, solve],
  );

  const handleViewerRawChange = useCallback(
    (blockId: string, newRaw: string, newDisplayEq: string) => {
      setVirtualBlocks((prev) =>
        prev.map((b) =>
          b.id === blockId
            ? { ...b, definition: { ...b.definition, raw: newRaw, displayEq: newDisplayEq } }
            : b,
        ),
      );
      const updatedBlocks = virtualBlocks.map((b) =>
        b.id === blockId
          ? { ...b, definition: { ...b.definition, raw: newRaw, displayEq: newDisplayEq } }
          : b,
      );
      solve(buildSolverBlocks([...datasetSolverBlocks, ...importSolverBlocks, ...updatedBlocks]), blockId);
    },
    [virtualBlocks, datasetSolverBlocks, importSolverBlocks, solve],
  );

  // ── Move block ───────────────────────────────────────────────────────────
  const handleMoveBlock = useCallback(
    (blockId: string, newIndex: number) => {
      const all = [...virtualBlocks]
        .filter((b) => b._status !== "deleted")
        .sort((a, b) => a.order - b.order);

      const currentIndex = all.findIndex((b) => b.id === blockId);
      if (currentIndex === -1 || newIndex === currentIndex) return;
      const clamped = Math.max(0, Math.min(all.length - 1, newIndex));

      const reordered = [...all];
      const [moved] = reordered.splice(currentIndex, 1);
      reordered.splice(clamped, 0, moved);

      const updates = new Map<string, number>();
      reordered.forEach((b, i) => {
        const o = i + 1;
        if (b.order !== o) updates.set(b.id, o);
      });
      if (updates.size === 0) return;

      setVirtualBlocks((prev) =>
        prev.map((b) =>
          updates.has(b.id)
            ? { ...b, order: updates.get(b.id)!, _status: b._status === "new" ? "new" : "modified" }
            : b,
        ),
      );
    },
    [virtualBlocks],
  );

  // ── Restore from version snapshot ────────────────────────────────────────
  const handleRestoreVersion = useCallback((restoredBlocks: import("@/types/document").Block[]) => {
    setVirtualBlocks(restoredBlocks.map((b) => ({ ...b, _status: "modified" as const })));
    setShowVersionHistory(false);
  }, []);

  // ── Delete block ─────────────────────────────────────────────────────────
  const handleDeleteBlock = useCallback(
    (blockId: string) => {
      setVirtualBlocks((prev) => {
        const target = prev.find((b) => b.id === blockId);
        if (!target) return prev;
        return prev.map((b) => {
          if (b.id === blockId) return { ...b, _status: "deleted" as const };
          if (b._status !== "deleted" && b.order > target.order) return { ...b, order: b.order - 1, _status: b._status === "new" ? "new" : "modified" as const };
          return b;
        });
      });
      setSelectedBlockId((prev) => (prev === blockId ? null : prev));
    },
    [],
  );

  // ── Persist all dirty blocks to server ──────────────────────────────────
  const [saving, setSaving] = useState(false);
  // The server's plain reason when it refused a save (for example a text block that is too long); null shows the usual message.
  const [saveErrorText, setSaveErrorText] = useState<string | null>(null);
  const [saveStatus, setSaveStatus] = useState<"saved" | "error" | null>(null);
  const saveStatusTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  type CadPushNotif = { connId: number; cadType: string; phase: "pushing" | "pushed" | "error" | "reauth"; detail?: string };
  const [cadPushNotifs, setCadPushNotifs] = useState<CadPushNotif[]>([]);
  const cadPushTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Returns true when every change was saved, false when nothing was saved or a save failed or was already running.
  const handlePersist = useCallback(async (): Promise<boolean> => {
    if (saveInProgressRef.current) return false;
    saveInProgressRef.current = true;
    setSaving(true);
    setSaveStatus(null);
    // Ids the server gave to blocks created during this save. Kept outside the try so that, if a later block
    // fails, the blocks that were created are not created a second time by the next save.
    const refIdUpdates: Record<string, string> = {};
    try {
      const dirty = virtualBlocks.filter((b) => b._status !== "clean");

      await Promise.all(
        dirty.map(async (block) => {
          const content = trimLargeResults(JSON.stringify({ _v2: true, ...block.definition, ...(block.solution ? { solution: block.solution } : {}) }));
          if (block._status === "new") {
            const res = await fetch("/api/component", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({
                fileId: Number(document.id),
                componentTypeId: BLOCK_TYPE_TO_COMPONENT_ID[block.type] ?? 1,
                content,
                order: block.order,
              }),
            });
            if (res.ok) {
              const saved = await res.json();
              refIdUpdates[block.id] = String(saved.id ?? saved.refId ?? "");
            } else {
              throw new Error(await refusalText(res) ?? `Failed to save new block (order ${block.order}): ${res.status}`);
            }
          } else if (block._status === "modified" && block.refId) {
            const putRes = await fetch(`/api/component/${block.refId}`, {
              method: "PUT",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ content, order: block.order }),
            });
            if (!putRes.ok) throw new Error(await refusalText(putRes) ?? `Failed to save block ${block.refId}: ${putRes.status}`);
          } else if (block._status === "deleted" && block.refId) {
            const delRes = await fetch(`/api/component/${block.refId}`, { method: "DELETE" });
            if (!delRes.ok) throw new Error(`Failed to delete block ${block.refId}: ${delRes.status}`);
          }
        }),
      );

      setVirtualBlocks((prev) =>
        prev
          .filter((b) => b._status !== "deleted")
          .map((b) => ({
            ...b,
            _status: "clean" as const,
            refId: refIdUpdates[b.id] ?? b.refId,
          })),
      );
      setSaveErrorText(null);
      setSaveStatus("saved");
      // Saving is the actual point of no return — clear every AI flag now that the user has
      // committed these changes (Undo no longer applies once something's been persisted).
      setAiAppliedBlocks({});

      // Clear this document's own stale flag, then mark its dependents stale.
      await fetch(`/api/file/${document.id}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ needsUpdate: false }),
      }).catch(() => {});

      // Build a lookup of all solved equation blocks (original-case keys).
      const allSolvedResults: Record<string, { value: number | string; units?: string }> = {};
      for (const block of virtualBlocks) {
        if (block._status === "deleted" || block.type !== "EQUATION") continue;
        const varName = ((block.definition.raw as string) ?? "").split("=")[0].trim();
        if (!varName) continue;
        const sol = block.solution as { real?: Record<string, number>; units?: string } | undefined;
        const scalar = sol?.real?.["0-0"];
        if (scalar === undefined) continue;
        allSolvedResults[varName] = { value: scalar, units: sol?.units };
      }

      if (dirty.length > 0) {
        fetch(`/api/file/${document.id}/mark-dependents-stale`, { method: "POST" }).catch(() => {});
      }

      // Build set of variable names from dirty equation blocks — only these changed.
      const dirtyVarNames = new Set<string>();
      for (const block of dirty) {
        if (block.type !== "EQUATION") continue;
        const varName = ((block.definition.raw as string) ?? "").split("=")[0].trim().toLowerCase();
        if (varName) dirtyVarNames.add(varName);
      }

      // Deduplicate connections by id, only keep those with an equations mapping.
      const seenIds = new Set<number>();
      const pushableConns = cadConnections.filter((conn) => {
        if (seenIds.has(conn.id)) return false;
        seenIds.add(conn.id);
        const eqs = conn.info.equations;
        return Array.isArray(eqs) && (eqs as unknown[]).length > 0;
      });

      if (pushableConns.length > 0) {
          if (cadPushTimerRef.current) clearTimeout(cadPushTimerRef.current);
          setCadPushNotifs(pushableConns.map((conn) => ({ connId: conn.id, cadType: conn.cadType, phase: "pushing" as const })));

          let completed = 0;
          pushableConns.forEach((conn) => {
            // Only send variables that are both mapped by this connection and were dirty (changed).
            const connEqs = (conn.info.equations as Array<{ varName: string }>) ?? [];
            const connResults: Record<string, { value: number | string; units?: string }> = {};
            for (const eq of connEqs) {
              if (!dirtyVarNames.has(eq.varName.toLowerCase())) continue;
              const key = Object.keys(allSolvedResults).find(
                (k) => k.toLowerCase() === eq.varName.toLowerCase(),
              );
              if (key) connResults[key] = allSolvedResults[key];
            }
            if (Object.keys(connResults).length === 0) return;
            fetch(`/api/cad-connection/${conn.id}/push`, {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ results: connResults }),
            })
              .then(async (res) => {
                const data = await res.json().catch(() => ({})) as { pushed?: number; error?: string };
                if (res.status === 401 && data.error === "reauth_required") {
                  setPushStatus((prev) => ({ ...prev, [conn.id]: { error: "reauth_required" } }));
                  setCadPushNotifs((prev) => prev.map((n) =>
                    n.connId === conn.id ? { ...n, phase: "reauth" as const } : n,
                  ));
                  return;
                }
                setPushStatus((prev) => ({
                  ...prev,
                  [conn.id]: res.ok ? { pushed: data.pushed ?? 0 } : { error: data.error ?? "Failed" },
                }));
                setCadPushNotifs((prev) => prev.map((n) =>
                  n.connId === conn.id
                    ? { ...n, phase: res.ok ? "pushed" : "error", detail: res.ok ? undefined : (data.error ?? "Failed") }
                    : n,
                ));
              })
              .catch(() => {
                setPushStatus((prev) => ({ ...prev, [conn.id]: { error: "Network error" } }));
                setCadPushNotifs((prev) => prev.map((n) =>
                  n.connId === conn.id ? { ...n, phase: "error", detail: "Network error" } : n,
                ));
              })
              .finally(() => {
                completed += 1;
                if (completed === pushableConns.length) {
                  cadPushTimerRef.current = setTimeout(
                    () => setCadPushNotifs((prev) => prev.filter((n) => n.phase === "reauth")),
                    4000,
                  );
                }
              });
          });
      }
      return true;
    } catch (err) {
      setSaveErrorText(err instanceof Error && err.message.startsWith("This ") ? err.message : null);
      // Blocks the server did create keep their new ids and count as changed, so the next save updates them
      // instead of adding them again. Everything else stays marked as unsaved.
      setVirtualBlocks((prev) =>
        prev.map((b) => (refIdUpdates[b.id] ? { ...b, refId: refIdUpdates[b.id], _status: "modified" as const } : b)),
      );
      setSaveStatus("error");
      return false;
    } finally {
      saveInProgressRef.current = false;
      setSaving(false);
      if (saveStatusTimerRef.current) clearTimeout(saveStatusTimerRef.current);
      saveStatusTimerRef.current = setTimeout(() => setSaveStatus(null), 3000);
    }
  }, [virtualBlocks, document.id, cadConnections]);

  // ── Add block ────────────────────────────────────────────────────────────
  const handleAddBlock = useCallback(
    (type: BlockType) => {
      const sorted = [...virtualBlocks]
        .filter((b) => b._status !== "deleted")
        .sort((a, b) => a.order - b.order);

      const currentSelectedId = selectedBlockIdRef.current;
      const selIdx = currentSelectedId
        ? sorted.findIndex((b) => b.id === currentSelectedId)
        : sorted.length - 1;

      // New block gets the order immediately after the selected block
      const insertAfterOrder = sorted[selIdx]?.order ?? -1;
      const newOrder = insertAfterOrder + 1;

      // Every block at or after the new order moves down by 1. Each is marked modified so its
      // new order is saved with it; the server does not shift anything.
      const shifted = virtualBlocks.map((b) => {
        if (b._status === "deleted" || b.order < newOrder) return b;
        return {
          ...b,
          order: b.order + 1,
          _status: b._status === "new" ? "new" as const : "modified" as const,
        };
      });

      const newBlock: VirtualBlock = {
        id: `new-${crypto.randomUUID()}`,
        refId: "",
        type,
        order: newOrder,
        definition: defaultDefinition(type),
        _status: "new",
      };

      setVirtualBlocks([...shifted, newBlock]);
      selectedBlockIdRef.current = newBlock.id;
      setSelectedBlockId(newBlock.id);
    },
    [virtualBlocks],
  );

  // ── Side-menu Add + Save ──────────────────────────────────────────────────
  const { setAddConfig, setSaveConfig, setDocConfig, setConnectConfig, setPythonActive } = useSideMenuAdd();
  // The Doc hex in the side menu gets a green outline while the Python solver is in use.
  useEffect(() => {
    setPythonActive(pythonActive);
    return () => setPythonActive(false);
  }, [pythonActive, setPythonActive]);
  // A solve in the browser that keeps running for this long gets a pointer to the Python Solver. Shown until dismissed.
  const SLOW_SOLVE_MS = 10_000;
  const [slowSolveHint, setSlowSolveHint] = useState(false);
  const [slowSolveDismissed, setSlowSolveDismissed] = useState(false);
  const solvingNow = solvingIds.size > 0;
  useEffect(() => {
    if (!solvingNow || pythonActive || slowSolveDismissed) return;
    const t = setTimeout(() => setSlowSolveHint(true), SLOW_SOLVE_MS);
    return () => clearTimeout(t);
  }, [solvingNow, pythonActive, slowSolveDismissed]);
  const handleAddBlockRef = useRef(handleAddBlock);
  useEffect(() => { handleAddBlockRef.current = handleAddBlock; }, [handleAddBlock]);

  useEffect(() => {
    if (!effectiveCanEdit) return;
    const DOC_ADD_ITEMS: (AddItem & { type: BlockType })[] = [
      { label: "Text",              icon: AlignLeft,         type: "TEXT" },
      { label: "Header",            icon: Heading,           type: "HEADER" },
      { label: "Equation",          icon: FunctionSquare,    type: "EQUATION" },
      { label: "Symbolic",          icon: Sigma,             type: "SYMBOLIC_EQUATION" },
      { label: "Solve",             icon: Calculator,        type: "SOLVE_BLOCK" },
      { label: "Slider",            icon: SlidersHorizontal, type: "SLIDER" },
      { label: "Select Block",      icon: ToggleLeft,        type: "SELECT_BLOCK" },
      { label: "Dropdown",          icon: ChevronDown,       type: "DROPDOWN" },
      { label: "For Loop",          icon: Repeat,            type: "FOR_LOOP" },
      { label: "If / Else",         icon: GitBranch,         type: "IF_ELSE" },
      { label: "While Loop",        icon: RefreshCw,         type: "WHILE_LOOP" },
      { label: "Plot",              icon: LineChart,         type: "PLOT" },
      { label: "Image",             icon: ImageIcon,         type: "IMAGE" },
      { label: "Video",             icon: Video,             type: "VIDEO" },
      { label: "Line Break",        icon: Minus,             type: "LINE_BREAK" },
      { label: "Card",              icon: CreditCard,        type: "CARD" },
    ];
    setAddConfig({
      items: DOC_ADD_ITEMS,
      onAdd: (label) => {
        const item = DOC_ADD_ITEMS.find((i) => i.label === label);
        if (item) handleAddBlockRef.current(item.type);
      },
    });
    return () => setAddConfig(null);
  }, [canEdit, setAddConfig]);

  // Register doc properties sub-cluster in side menu (no canEdit check)
  useEffect(() => {
    setDocConfig({
      items: [
        { label: "Properties", icon: Settings,   onAction: () => setShowProperties(true) },
        { label: "Hide/Show",  icon: Eye,         onAction: () => setShowHideShow(true) },
        { label: "Contents",   icon: List,        onAction: () => setShowToc(true) },
        { label: "CAD Link",   icon: LinkIcon,    onAction: () => setShowCadModal(true) },
        { label: "Biblio",     icon: BookMarked,  onAction: () => setShowBibliography(true) },
        { label: "Function",   icon: Code,        onAction: () => setShowFunction(true) },
        { label: "File Inputs",icon: LogIn,       onAction: () => setShowFileInputs(true) },
        { label: "Datasets",   icon: Database,    onAction: () => setShowDatasetInputs(true) },
        { label: "Imports",    icon: Package,     onAction: () => setShowImportedFunctions(true) },
        { label: "Dependents", icon: Network,     onAction: () => setShowDependentFiles(true) },
      ],
    });
    return () => setDocConfig(null);
  }, [setDocConfig]);

  // Register Connect hex → open CAD modal
  useEffect(() => {
    setConnectConfig({ onConnect: () => setShowCadModal(true) });
    return () => setConnectConfig(null);
  }, [setConnectConfig]);

  // Register save button in side menu
  const handlePersistRef = useRef(handlePersist);
  useEffect(() => { handlePersistRef.current = handlePersist; }, [handlePersist]);
  const saveInProgressRef = useRef(false);

  useEffect(() => {
    if (!effectiveCanEdit) return;
    setSaveConfig({ onSave: () => handlePersistRef.current(), saving });
    return () => setSaveConfig(null);
  }, [effectiveCanEdit, saving, setSaveConfig]);

  // ── Hide / Show ──────────────────────────────────────────────────────────
  const [hiddenTypes, setHiddenTypes] = useState<Set<BlockType>>(new Set());
  const [showHideShow, setShowHideShow] = useState(false);

  // ── Bibliography ──────────────────────────────────────────────────────────
  const [bibEntries, setBibEntries] = useState<BibEntry[]>(data.bibliographies as BibEntry[]);
  const [showBibliography, setShowBibliography] = useState(false);

  // ── Render ───────────────────────────────────────────────────────────────
  const ordered = useMemo(
    () =>
      [...virtualBlocks]
        .filter((b) => b._status !== "deleted" && !hiddenTypes.has(b.type) && b.name !== "systemCount")
        .sort((a, b) => a.order - b.order),
    [virtualBlocks, hiddenTypes],
  );

  return (
    <div className="flex w-full h-screen overflow-x-auto" style={{ paddingLeft: 400, paddingRight: 150, minWidth: 400 + docMeta.width + 150 }}>
      {/* CAD Connection modal */}
      {showCadModal && (
        <DocumentCadModal
          fileId={Number(document.id)}
          solverVariables={Array.from(
            new Set(
              [...solverResults.values()]
                .map((r) => r?.variableName)
                .filter((v): v is string => !!v),
            ),
          )}
          solverValues={(() => {
            const out: Record<string, { value: number | string; units?: string }> = {};
            solverResults.forEach((r) => {
              if (r?.variableName && r.solution?.real) {
                const scalar = r.solution.real["0-0"];
                if (scalar !== undefined) {
                  out[r.variableName.toLowerCase()] = { value: scalar, units: r.solution.units || undefined };
                }
              }
            });
            return out;
          })()}
          legacyImportedCad={localImportedCad}
          onClose={() => setShowCadModal(false)}
          onConnectionsChanged={(conns) => setCadConnections(conns as typeof cadConnections)}
          onDeleteLegacyEntry={effectiveCanEdit ? handleDeleteLegacyEntry : undefined}
          onRefreshCad={effectiveCanEdit ? handleRefreshCad : undefined}
          refreshingCad={refreshingCad}
          pushStatus={pushStatus}
          readOnly={!effectiveCanEdit}
        />
      )}

      {/* Imported Functions modal */}
      {showImportedFunctions && (
        <DocumentImportedFunctionsModal
          importedFunctions={docMeta.importedFunctions}
          onClose={() => setShowImportedFunctions(false)}
          onChanged={(fns) => persistMeta({ ...docMeta, importedFunctions: fns })}
          readOnly={!effectiveCanEdit}
        />
      )}

      {/* Dependent Files modal */}
      {showDependentFiles && (
        <DocumentDependentFilesModal
          fileId={Number(document.id)}
          onClose={() => setShowDependentFiles(false)}
        />
      )}

      {/* Dataset Inputs modal */}
      {showDatasetInputs && (
        <DocumentDatasetInputsModal
          fileId={Number(document.id)}
          entries={datasetImports}
          onClose={() => setShowDatasetInputs(false)}
          onChanged={setDatasetImports}
          readOnly={!effectiveCanEdit}
        />
      )}

      {/* File Inputs modal */}
      {showFileInputs && (
        <DocumentFileInputsModal
          fileId={Number(document.id)}
          entries={fileImports}
          solverResults={(() => {
            const m = new Map<string, SolvedImportResult | null>();
            fileImports.forEach((fi) => {
              const r = solverResults.get(`import-${fi.id}`);
              m.set(`import-${fi.id}`, r?.solution
                ? { size: r.solution.size, real: r.solution.real as Record<string, number>, units: r.solution.units }
                : null);
            });
            return m;
          })()}
          onClose={() => setShowFileInputs(false)}
          onChanged={setFileImports}
          readOnly={!effectiveCanEdit}
        />
      )}

      {/* Bibliography modal */}
      {showBibliography && (
        <DocumentBibliographyModal
          fileId={Number(document.id)}
          entries={bibEntries}
          onClose={() => setShowBibliography(false)}
          onChanged={setBibEntries}
          readOnly={!effectiveCanEdit}
        />
      )}

      {/* Properties modal */}
      {showProperties && (
        <DocumentPropertiesModal
          document={{ ...document, ...docMeta }}
          onClose={() => setShowProperties(false)}
          onSave={async (updates) => { await handleSaveProperties(updates); }}
          solverChoice={solverChoice}
          onSolverChoice={(choice) => { writeSolverChoice(choice); setSolverChoiceState(choice); }}
          readOnly={!effectiveCanEdit}
          versionInfo={versionInfo}
          canCreateVersion={canEdit && !versionInfo.isLocked}
          onBeforeCreateVersion={async () => { await handlePersistRef.current(); }}
        />
      )}

      {/* Hide / Show modal */}
      {showHideShow && (
        <DocumentHideShowModal
          hiddenTypes={hiddenTypes}
          onChange={setHiddenTypes}
          onClose={() => setShowHideShow(false)}
        />
      )}

      {/* Table of Contents modal */}
      {showToc && (
        <DocumentTocModal
          toc={docMeta.toc}
          onClose={() => setShowToc(false)}
          onSave={async (settings) => { await handleSaveToc(settings); }}
        />
      )}

      {/* File as a Function modal */}
      {showFunction && (
        <DocumentFunctionModal
          settings={docMeta.functionSettings}
          availableVars={availableVars}
          onClose={() => setShowFunction(false)}
          onSave={async (settings) => { await handleSaveFunction(settings); }}
          readOnly={!effectiveCanEdit}
        />
      )}

{/* Centering wrapper — no scroll, just positions the document column */}
      <div className="flex-1 min-w-0 flex justify-center">
        {/* White document column — this is the scroll container so the scrollbar sits on the white area */}
        <div ref={scrollContainerRef} className="overflow-y-auto bg-white px-5 pt-6 pb-10 relative z-[1] rounded-t-2xl mt-16" style={{ width: `${docMeta.width}px`, minWidth: `${docMeta.width}px`, height: "calc(100% - 4rem)" }}>
          {versionInfo.isLocked && (
            <div className="mb-4 rounded border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-800">
              Version {versionInfo.thisVersion} of {versionInfo.currentVersion}. This version is locked and cannot be edited.{" "}
              <a href={`/document/${versionInfo.currentSlug}`} className="font-medium underline">Open the current version.</a>
            </div>
          )}
          {slowSolveHint && !pythonActive && !slowSolveDismissed && (
            <div className="mb-4 flex items-start justify-between gap-3 rounded border border-blue-300 bg-blue-50 px-4 py-3 text-sm text-blue-900">
              <p>
                This is taking a while. The Python Solver runs on your computer and handles large datasets and matrices
                without slowing your browser.{" "}
                <a href="/python-solver" target="_blank" rel="noreferrer" className="font-medium underline">Learn how to get it.</a>
              </p>
              <button onClick={() => setSlowSolveDismissed(true)} className="shrink-0 font-medium underline">Dismiss</button>
            </div>
          )}
          {fileImports.some((fi) => fi.sourceProblem) && (
            <div className="mb-4 rounded border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-800">
              <p className="font-medium">Some imported values could not be refreshed and may be out of date:</p>
              <ul className="mt-1 list-disc pl-5">
                {fileImports.filter((fi) => fi.sourceProblem).map((fi) => (
                  <li key={fi.id}><span className="font-mono">{fi.localAlias}</span> from {fi.sourceFileName || `document ${fi.sourceFileId}`}: {fi.sourceProblem}</li>
                ))}
              </ul>
              <button onClick={() => setShowFileInputs(true)} className="mt-1 font-medium underline">Open File Inputs</button>
            </div>
          )}
          <div className="mb-6 pb-4 border-b border-gray-200">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h1 className="text-3xl font-semibold text-gray-800 tracking-tight">{docMeta.name}</h1>
                <span
                  className={`mt-1 inline-block rounded px-2 py-0.5 text-xs font-medium ${
                    versionInfo.isLocked ? "bg-amber-100 text-amber-800" : "bg-gray-100 text-gray-600"
                  }`}
                >
                  Version {versionInfo.thisVersion} {versionInfo.isLocked ? "(locked)" : "(current)"}
                </span>
                <CommentsHeaderButton blockIds={new Set(virtualBlocks.map((b) => Number(b.id)).filter(Number.isInteger))} />
              </div>
              {/* Checkout / lock controls */}
              <div className="flex items-center gap-2 mt-1 shrink-0">
                {canEdit && !lockInfo.lockedBy && (
                  <button
                    onClick={handleCheckout}
                    disabled={lockLoading}
                    className="flex items-center gap-1.5 rounded border border-gray-300 px-3 py-1 text-xs text-gray-600 hover:bg-gray-50 disabled:opacity-50"
                  >
                    <LockOpen size={12} />
                    Check Out
                  </button>
                )}
                {lockInfo.isLockedByMe && (
                  <>
                    <button
                      onClick={handleCheckin}
                      disabled={lockLoading}
                      className="flex items-center gap-1.5 rounded bg-blue-600 px-3 py-1 text-xs text-white hover:bg-blue-700 disabled:opacity-50"
                    >
                      <Lock size={12} />
                      Check In
                    </button>
                    <button
                      onClick={handleDiscard}
                      disabled={lockLoading}
                      className="flex items-center gap-1.5 rounded border border-gray-300 px-3 py-1 text-xs text-gray-600 hover:bg-gray-50 disabled:opacity-50"
                    >
                      Discard
                    </button>
                  </>
                )}
                {lockInfo.lockedBy && !lockInfo.isLockedByMe && (
                  <span className="flex items-center gap-1.5 rounded border border-amber-300 bg-amber-50 px-3 py-1 text-xs text-amber-700">
                    <Lock size={12} />
                    Checked out by {lockInfo.lockedByName ?? "another user"}
                  </span>
                )}
                {lockInfo.lockedBy && !lockInfo.isLockedByMe && canAdmin && (
                  <button
                    onClick={handleReleaseOthers}
                    disabled={lockLoading}
                    className="flex items-center gap-1.5 rounded border border-amber-300 px-3 py-1 text-xs text-amber-700 hover:bg-amber-50 disabled:opacity-50"
                  >
                    <LockOpen size={12} />
                    Release checkout
                  </button>
                )}
                <button
                  onClick={() => setShowVersionHistory(true)}
                  title="Version history"
                  className="flex items-center gap-1.5 rounded border border-gray-300 px-2 py-1 text-xs text-gray-500 hover:bg-gray-50"
                >
                  <History size={12} />
                </button>
              </div>
            </div>
          </div>
          <DocumentTableOfContents
            blocks={virtualBlocks}
            toc={docMeta.toc}
            scrollContainerRef={scrollContainerRef}
          />
          {staleVarNames.size > 0 && (
            <div className="mx-4 mb-3 flex items-center gap-2 rounded-lg border border-orange-200 bg-orange-50 px-4 py-2.5 text-sm text-orange-700">
              <AlertTriangle size={15} className="shrink-0" />
              Imported Items may have altered. Resolve the highlighted items.
            </div>
          )}
          <EnergyUnitContext.Provider value={docMeta.energyUnit}>
          <div className="grid grid-cols-12 gap-3 items-start">
            {ordered.map((block, blockIdx) =>
              renderBlock({
                block,
                canEdit: effectiveCanEdit,
                isSelected: selectedBlockId === block.id,
                isEditing: editingBlockId === block.id,
                sharedEditor: editingBlockId === block.id ? editor : null,
                onSelect: handleSelect,
                onStartEditing: handleStartEditing,
                onSave: handleSave,
                displayHtml: htmlOverrides[block.id],
                solverResults: effectiveSolverResults,
                onRawChange: effectiveCanEdit ? handleRawChange : undefined,
                onViewerRawChange: !effectiveCanEdit ? handleViewerRawChange : undefined,
                onSliderChange: effectiveCanEdit ? handleSliderChange : handleViewerSliderChange,
                onDefinitionChange: effectiveCanEdit ? handleDefinitionChange : handleViewerDefinitionChange,
                onDeleteBlock: effectiveCanEdit ? handleDeleteBlock : undefined,
                onResolve: handleResolve,
                equationOptions,
                onMoveBlock: handleMoveBlock,
                moveInfo: {
                  currentIndex: blockIdx,
                  total: ordered.length,
                  options: ordered.map((b, i) => ({
                    index: i,
                    label: `${i + 1} — ${getBlockLabel(b)}`,
                  })),
                },
                settingsOpenId: openSettingsId,
                onToggleSettings: (id) => setOpenSettingsId((prev) => (prev === id ? null : id)),
                modelView: blockModelViews[block.id],
                onModelViewChange: (id, view) => setBlockModelViews((prev) => ({ ...prev, [id]: view })),
                canUpload,
                staleVarNames,
                aiApplied: aiAppliedBlockIds.has(block.id),
              }),
            )}
          </div>
          </EnergyUnitContext.Provider>
        </div>
      </div>

      {/* Version history panel */}
      {showVersionHistory && (
        <VersionHistoryPanel
          fileId={document.id}
          currentVersion={document.version ?? 1}
          onClose={() => setShowVersionHistory(false)}
          onRestore={handleRestoreVersion}
        />
      )}

      {/* Save + CAD push toasts */}
      <div className="fixed bottom-6 right-6 z-50 flex flex-col gap-2 items-end">
        {saveStatus && (
          <div className={[
            "flex items-center gap-2 px-6 py-3 rounded-lg shadow-lg text-base font-semibold",
            saveStatus === "saved" ? "bg-green-600 text-white" : "bg-red-600 text-white",
          ].join(" ")}>
            {saveStatus === "saved" ? "Saved" : (saveErrorText ?? "Save failed — check your connection")}
          </div>
        )}
        {cadPushNotifs.map((n) => {
          const platform = n.cadType === "fusion" ? "Fusion 360" : "Onshape";
          let label: string;
          let cls: string;
          if (n.phase === "pushing") {
            label = `Pushing to ${platform}…`;
            cls = "bg-blue-600 text-white";
          } else if (n.phase === "pushed") {
            label = `Pushed to ${platform}`;
            cls = "bg-green-600 text-white";
          } else if (n.phase === "reauth") {
            cls = "bg-yellow-600 text-white";
            return (
              <div key={n.connId} className={`flex items-center gap-3 px-6 py-3 rounded-lg shadow-lg text-base font-semibold ${cls}`}>
                {platform} session expired —{" "}
                <a href="/cadConnect" className="underline">Reconnect</a>
                <button onClick={() => setCadPushNotifs((prev) => prev.filter((x) => x.connId !== n.connId))} className="ml-2 opacity-70 hover:opacity-100">✕</button>
              </div>
            );
          } else {
            label = `${platform} push failed${n.detail ? `: ${n.detail}` : ""}`;
            cls = "bg-red-600 text-white";
          }
          return (
            <div key={n.connId} className={`flex items-center gap-2 px-6 py-3 rounded-lg shadow-lg text-base font-semibold ${cls}`}>
              {label}
            </div>
          );
        })}
      </div>
    </div>
  );
}

/** The wrapper, with comment state around it for people who may comment. */
export default function DocumentWrapper(props: DocumentWrapperProps) {
  const inner = <DocumentWrapperInner {...props} />;
  if (!props.comments) return inner;
  return (
    <CommentsProvider
      fileId={Number(props.data.document.id)}
      initial={props.comments.initial}
      canEdit={props.canEdit}
      userId={props.comments.userId}
    >
      {inner}
    </CommentsProvider>
  );
}

/** Header button that opens the list of comments on the whole document and on deleted blocks. Only editors
 *  see the number of open comments. */
function CommentsHeaderButton({ blockIds }: { blockIds: Set<number> }) {
  const { enabled, canEdit, comments } = useComments();
  const [open, setOpen] = useState(false);
  if (!enabled) return null;
  const openCount = comments.filter((c) => c.parentId === null && !c.resolved).length;
  return (
    <>
      <button
        onClick={() => setOpen(true)}
        className="ml-2 mt-1 inline-block rounded border border-gray-300 px-2 py-0.5 text-xs text-gray-600 hover:bg-gray-50"
      >
        Comments{canEdit ? ` (${openCount})` : ""}
      </button>
      {open && <CommentsPanel onClose={() => setOpen(false)} blockIds={blockIds} />}
    </>
  );
}
