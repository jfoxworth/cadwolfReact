"use client";

import { useState, useRef, useEffect, useCallback, useMemo } from "react";
import type { Block } from "@/types/document";
import type { SolveResult } from "@/solver/types";
import KatexSpan from "@/components/ui/KatexSpan";
import { rawToLatex } from "@/utils/rawToLatex";
import { RefreshCw } from "lucide-react";
import { displayUnitOptions } from "@/solver/units/display-units";

/** Returns parsed parts if `raw` is a plain numeric assignment like `a = 5` or `b = -3.14 kg`. */
function parsePlainNumber(raw: string): { lhs: string; value: number; unit: string } | null {
  const m = raw.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?)\s*([A-Za-z°%][A-Za-z0-9/°·*^._-]*)?\s*$/);
  if (!m) return null;
  return { lhs: m[1], value: parseFloat(m[2]), unit: m[3] };
}

export type ModelView = "equation" | "numerical" | "units" | "dimensions" | "quantity";

interface EquationBlockProps {
  block: Block;
  result?: SolveResult;
  canEdit?: boolean;
  isSelected?: boolean;
  onSelect?: (id: string | null) => void;
  /** Called when the user saves a new raw equation. Receives blockId, new raw string, and new LaTeX. */
  onRawChange?: (blockId: string, newRaw: string, newDisplayEq: string) => void;
  /** Called in viewer mode when the user changes a plain-number RHS — does NOT mark block dirty. */
  onViewerRawChange?: (blockId: string, newRaw: string, newDisplayEq: string) => void;
  /** Called to persist definition changes (e.g. displayOptions). */
  onDefinitionChange?: (blockId: string, newDef: Record<string, unknown>) => void;
  /** Called to manually re-run the solver for this block. */
  onResolve?: (blockId: string) => void;
  /** True while the worker is actively solving this block. */
  isSolving?: boolean;
  /** Which model to display instead of the default equation (resets on page load). */
  modelView?: ModelView;
  /** Variable names whose cached import values are stale; used to highlight affected equations. */
  staleVarNames?: Set<string>;
}

type ShowMatrix = boolean | undefined; // true = always show, false = always hide, undefined = auto

/** A number for the one-line summary of a large result: six significant figures. */
function formatLarge(n: number): string {
  return Number.isFinite(n) ? String(parseFloat(n.toPrecision(6))) : String(n);
}

/** Given a matrixSize string, determine the auto-default for showMatrix — total elements
 *  ≤ 10 shows full values regardless of shape, matching solver/steps/33-show-solution.ts's
 *  own copy of this function (kept in sync manually, not shared code). */
function autoShowMatrix(size: string): boolean {
  const [rows, cols] = size.split("x").map(Number);
  const total = rows * cols;
  return total <= 10;
}

export default function EquationBlock({
  block,
  result,
  canEdit = false,
  isSelected = false,
  onSelect,
  onRawChange,
  onViewerRawChange,
  onDefinitionChange,
  onResolve,
  isSolving = false,
  modelView,
  staleVarNames,
}: EquationBlockProps) {
  const def = block.definition as {
    raw?: string;
    displayEq?: string;
    displayOptions?: { showMatrix?: boolean };
    fontSize?: string;
  };

  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(def.raw ?? "");

  useEffect(() => { if (!isSelected) setEditing(false); }, [isSelected]); // eslint-disable-line react-hooks/exhaustive-deps

  // Full LaTeX string saved to DB — shown as-is until the solver overwrites it
  const storedDisplay = (block.solution as { display?: string } | undefined)?.display ?? "";

  // A result over 10,000 cells is not saved (utils/blockLimits.ts): only the equation, size and units are. It comes back
  // when the block is solved, and then `result` is set.
  const notStoredCells = (block.solution as { notStored?: boolean; cells?: number } | undefined)?.notStored
    ? ((block.solution as { cells?: number }).cells ?? 0)
    : 0;

  // Local displayEq — starts from stored value, updated when solver returns
  const [displayEq, setDisplayEq] = useState<string>(
    def.displayEq ?? rawToLatex(def.raw ?? ""),
  );
  // Solution portion of the display (RHS); empty until solver runs
  const [solutionTex, setSolutionTex] = useState<string>("");
  const [showMatrix, setShowMatrix] = useState<boolean | undefined>(
    (block.definition as { displayOptions?: { showMatrix?: boolean } }).displayOptions?.showMatrix,
  );
  const storedErrors = (block.solution as { errors?: string[] } | undefined)?.errors ?? [];
  const [errors, setErrors] = useState<string[]>(storedErrors);

  // Viewer-mode: local numeric value for plain-number equations
  const plainNum = useMemo(() => parsePlainNumber(def.raw ?? ""), [def.raw]);
  const [viewerValue, setViewerValue] = useState<string>(
    plainNum ? String(plainNum.value) : "",
  );

  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const showMatrixPrefRef = useRef<boolean | undefined>(showMatrix);
  useEffect(() => { showMatrixPrefRef.current = showMatrix; }, [showMatrix]);

  // Sync solver results into local state
  useEffect(() => {
    if (!result) return;
    if (result.display.equation) setDisplayEq(result.display.equation);
    setErrors(result.errors);

    const matrixSize = result.display.matrixSize;

    if (!matrixSize) {
      // Scalar result
      setSolutionTex(result.display.solution ?? "");
      return;
    }

    // Non-scalar: determine showMatrix preference (use ref to avoid stale closure)
    const storedPref = showMatrixPrefRef.current;
    const show = storedPref === undefined ? autoShowMatrix(matrixSize) : storedPref;
    setSolutionTex(show ? result.display.solution : `\\text{[${matrixSize}]}${result.display.matrixUnits ?? ""}`);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [result]);

  // Focus textarea when edit mode starts
  useEffect(() => {
    if (editing) {
      textareaRef.current?.focus();
      textareaRef.current?.select();
    }
  }, [editing]);

  const handleClick = useCallback(() => {
    if (onSelect) onSelect(block.id);
  }, [onSelect, block.id]);

  const handleDoubleClick = useCallback(() => {
    if (!canEdit) return;
    setDraft(def.raw ?? "");
    setEditing(true);
  }, [canEdit, def.raw]);

  const handleSave = useCallback(() => {
    setEditing(false);
    const trimmed = draft.trim();
    if (!trimmed || trimmed === def.raw) return;

    const newDisplayEq = rawToLatex(trimmed);
    setDisplayEq(newDisplayEq);
    setSolutionTex("");
    setErrors([]);

    if (onRawChange) onRawChange(block.id, trimmed, newDisplayEq);
  }, [draft, def.raw, block.id, onRawChange]);

  const handleCancel = useCallback(() => {
    setEditing(false);
    setDraft(def.raw ?? "");
  }, [def.raw]);

  const handleKeyDown = useCallback(
    (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
      if (e.key === "Enter" && !e.shiftKey) {
        e.preventDefault();
        handleSave();
      }
      if (e.key === "Escape") handleCancel();
    },
    [handleSave, handleCancel],
  );

  function handleShowMatrixChange(val: string) {
    const newPref: ShowMatrix =
      val === "true" ? true : val === "false" ? false : undefined;
    setShowMatrix(newPref);
    onDefinitionChange?.(block.id, {
      ...block.definition,
      displayOptions: { ...(def.displayOptions ?? {}), showMatrix: newPref },
    });

    // Apply immediately to local state
    if (result?.display.matrixSize) {
      const effective =
        newPref === undefined
          ? autoShowMatrix(result.display.matrixSize)
          : newPref;
      setSolutionTex(
        effective
          ? result.display.solution
          : `\\text{[${result.display.matrixSize}]}${result.display.matrixUnits ?? ""}`,
      );
    }
  }

  // Display unit: only units of the same quantity as the result are offered. It changes how the result is shown,
  // never the value other blocks receive.
  const unitChoices = useMemo(() => displayUnitOptions(result?.solution?.baseUnits), [result?.solution?.baseUnits]);
  const chosenUnit = (def.displayOptions as { displayUnit?: string } | undefined)?.displayUnit;

  function handleDisplayUnitChange(val: string) {
    onDefinitionChange?.(block.id, {
      ...block.definition,
      displayOptions: { ...(def.displayOptions ?? {}), displayUnit: val || undefined },
    });
  }

  const isStale = useMemo(() => {
    if (!staleVarNames?.size) return false;
    return [...staleVarNames].some((v) => new RegExp(`\\b${v}\\b`, "i").test(def.raw ?? ""));
  }, [staleVarNames, def.raw]);

  // ── Edit mode ─────────────────────────────────────────────────────────────
  if (editing) {
    const showMatrixSelectVal =
      showMatrix === true ? "true" : showMatrix === false ? "false" : "auto";
    const hasMatrix = !!result?.solution?.size && result.solution.size !== "1x1";

    return (
      <div className="rounded-md border border-blue-400 bg-blue-50 p-3">
        <textarea
          ref={textareaRef}
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={handleKeyDown}
          rows={1}
          className="w-full resize-none rounded border-0 bg-transparent font-mono text-sm text-gray-900 focus:outline-none"
          placeholder="variableName = expression"
        />
        <div className="mt-2 flex flex-wrap items-center gap-2">
          <button
            onClick={handleSave}
            className="rounded bg-blue-600 px-3 py-1 text-xs text-white hover:bg-blue-700"
          >
            Save
          </button>
          <button
            onClick={handleCancel}
            className="rounded border border-gray-300 px-3 py-1 text-xs text-gray-600 hover:bg-gray-50"
          >
            Cancel
          </button>

          {unitChoices.length > 1 && (
            <div className="ml-auto flex items-center gap-1.5 text-xs text-gray-500">
              <label className="font-medium">Display unit:</label>
              <select
                value={chosenUnit && unitChoices.includes(chosenUnit) ? chosenUnit : ""}
                onChange={(e) => handleDisplayUnitChange(e.target.value)}
                className="rounded border border-gray-300 bg-white px-2 py-0.5 text-xs text-gray-700 focus:outline-none focus:ring-1 focus:ring-blue-400"
              >
                <option value="">Default</option>
                {unitChoices.map((u) => (<option key={u} value={u}>{u}</option>))}
              </select>
            </div>
          )}
          {hasMatrix && (
            <div className={`${unitChoices.length > 1 ? "" : "ml-auto "}flex items-center gap-1.5 text-xs text-gray-500`}>
              <label className="font-medium">Matrix display:</label>
              <select
                value={showMatrixSelectVal}
                onChange={(e) => handleShowMatrixChange(e.target.value)}
                className="rounded border border-gray-300 bg-white px-2 py-0.5 text-xs text-gray-700 focus:outline-none focus:ring-1 focus:ring-blue-400"
              >
                <option value="auto">Auto</option>
                <option value="true">Show values</option>
                <option value="false">Show size</option>
              </select>
            </div>
          )}
        </div>
      </div>
    );
  }

  // ── Viewer-mode plain-number input ────────────────────────────────────────
  // When not editing, not in edit mode, but the equation is a plain numeric
  // assignment (e.g. `a = 5 m`), show an inline editable number input so
  // viewers can change the value and see downstream results update.
  if (!canEdit && plainNum && onViewerRawChange) {
    const handleViewerChange = (e: React.ChangeEvent<HTMLInputElement>) => {
      setViewerValue(e.target.value);
    };
    const commitViewerChange = () => {
      const parsed = parseFloat(viewerValue);
      if (isNaN(parsed)) { setViewerValue(String(plainNum.value)); return; }
      const newRaw = `${plainNum.lhs} = ${parsed}${plainNum.unit ? ` ${plainNum.unit}` : ""}`;
      const newDisplayEq = rawToLatex(newRaw);
      onViewerRawChange(block.id, newRaw, newDisplayEq);
    };
    const handleViewerKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
      if (e.key === "Enter") commitViewerChange();
    };

    return (
      <div
        onClick={handleClick}
        className={[
          "flex items-center justify-center gap-2 rounded px-2 py-2",
          isSelected ? "bg-blue-50 ring-1 ring-blue-300" : "hover:bg-gray-50",
        ].join(" ")}
      >
        <KatexSpan tex={`${plainNum.lhs} =`} />
        <input
          type="number"
          value={viewerValue}
          onChange={handleViewerChange}
          onBlur={commitViewerChange}
          onKeyDown={handleViewerKeyDown}
          onClick={(e) => e.stopPropagation()}
          className="w-24 rounded border border-gray-300 px-2 py-0.5 text-center font-mono text-sm focus:border-blue-400 focus:outline-none"
        />
        {plainNum.unit && <KatexSpan tex={rawToLatex(plainNum.unit)} />}
      </div>
    );
  }

  // ── View mode ──────────────────────────────────────────────────────────────
  // When a model view is active, replace the equation with the model string rendered via rawToLatex
  const lhs = (def.raw ?? "").split("=")[0].trim();
  const modelDisplay = (() => {
    if (!modelView || modelView === "equation") return null;
    const modelStrings: Record<string, string | undefined> = {
      numerical:  result?.display.numericalModel,
      units:      result?.display.unitsModel,
      dimensions: result?.display.dimensionsModel,
      quantity:   result?.display.quantitiesModel,
    };
    const rhs = modelStrings[modelView];
    if (!rhs) return null;
    return rawToLatex(`${lhs} = ${rhs}`);
  })();

  // Show stored DB display until the solver sets solutionTex
  const combinedTex = modelDisplay
    ?? (solutionTex ? `${displayEq} = ${solutionTex}` : (storedDisplay || displayEq));

  return (
    <div
      onClick={handleClick}
      onDoubleClick={handleDoubleClick}
      style={def.fontSize ? { fontSize: def.fontSize } : undefined}
      className={[
        "relative flex flex-col items-center rounded px-2 py-2 group",
        isSelected ? "bg-blue-50 ring-1 ring-blue-300" : isSolving ? "bg-gray-100" : "hover:bg-gray-50",
        isStale ? "border-l-2 border-orange-300 bg-orange-50/40" : "",
        canEdit ? "cursor-pointer" : "",
      ]
        .filter(Boolean)
        .join(" ")}
    >
      {onResolve && (
        <button
          onClick={(e) => { e.stopPropagation(); onResolve(block.id); }}
          title="Re-solve this equation"
          className="absolute top-1 right-8 p-1 rounded text-blue-400 hover:text-blue-600 hover:bg-blue-100 opacity-0 group-hover:opacity-100 transition-opacity"
        >
          <RefreshCw size={16} />
        </button>
      )}
      {errors.length > 0 ? (
        <span className="text-sm text-red-500" title={errors.join("\n")}>
          {errors[0]}
        </span>
      ) : (
        <KatexSpan tex={combinedTex} />
      )}
      {result?.solution?.large && (
        <span className="text-xs text-gray-500 mt-1">
          {result.solution.large.cells.toLocaleString("en-US")} values, kept by the Python solver on your computer. Smallest {formatLarge(result.solution.large.min)}, largest {formatLarge(result.solution.large.max)}.
        </span>
      )}
      {notStoredCells > 0 && !result && (
        <span className="text-xs text-gray-500 mt-1">
          The {notStoredCells.toLocaleString("en-US")} values of this result are not saved. {onResolve ? "Press the refresh button above to solve it again." : "Solve the document to see them."}
        </span>
      )}
    </div>
  );
}
