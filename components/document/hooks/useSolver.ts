"use client";

import { useEffect, useRef, useCallback, useState } from "react";
import type { CadPart, DatasetCellMap, ImportedFunction, OrderedBlock, ResolvedEquation, SolveResult } from "@/solver/types";
import type { EnergyUnit } from "@/solver/units/energy-form";
import { mergeResults } from "@/solver/solve-block";
import type { SolveDocumentMessage, WorkerInput, WorkerOutput } from "@/solver/worker/worker-types";
import type { SolverChoice } from "@/solver/python/choice";
import { findHelper, solveWithHelper, type Helper } from "@/solver/python/client";

export type SolverResults = Map<string, SolveResult>;

/** Where equations are being solved, as far as the user needs to know when the Python choice is on. */
export interface PythonStatus {
  state: "off" | "connected" | "not-connected";
  /** Set when the last solve was done in the browser although Python is chosen, and why. */
  note?: string;
}

interface UseSolverReturn {
  results: SolverResults;
  solvingIds: Set<string>;
  solve: (blocks: OrderedBlock[], changedBlockId: string, cadParts?: Record<string, CadPart>) => void;
  ready: boolean;
  setEnergyUnit: (energyUnit: EnergyUnit) => void;
  setSolverLocation: (location: SolverChoice) => void;
  pythonStatus: PythonStatus;
  /** True while the Python solver on the user's computer is running and in use for this document. */
  pythonActive: boolean;
}

export function useSolver(
  initialBlocks: OrderedBlock[],
  importedFunctions: ImportedFunction[] = [],
  initialCadParts: Record<string, CadPart> = {},
  datasets: DatasetCellMap = new Map(),
  initialEnergyUnit: EnergyUnit = "auto",
  initialLocation: SolverChoice = "auto",
): UseSolverReturn {
  const workerRef = useRef<Worker | null>(null);
  const locationRef = useRef<SolverChoice>(initialLocation);
  // When the helper was last looked for and not found, so a page without it is not asked on every change.
  const helperMissedAtRef = useRef(0);
  const helperRef = useRef<Helper | null>(null);
  // Answers from the worker come back in the order the messages were sent: each message waits here for its answer.
  const workerWaitingRef = useRef<Array<() => void>>([]);
  // Python answers are applied one after another, so a slow answer never lands on top of a newer one.
  const pythonQueueRef = useRef<Promise<void>>(Promise.resolve());
  const sessionRef = useRef<string>("");
  const [pythonActive, setPythonActive] = useState(false);
  const probingRef = useRef<Promise<Helper | null> | null>(null);
  const [pythonStatus, setPythonStatus] = useState<PythonStatus>({ state: "off" });
  const resolvedMapRef = useRef<ResolvedEquation[]>([]);
  const cadPartsRef = useRef<Record<string, CadPart>>(initialCadParts);
  const importedFunctionsRef = useRef<ImportedFunction[]>(importedFunctions);
  const energyUnitRef = useRef<EnergyUnit>(initialEnergyUnit);
  const [results, setResults] = useState<SolverResults>(new Map());
  const [solvingIds, setSolvingIds] = useState<Set<string>>(new Set());
  const [ready, setReady] = useState(false);

  // Keep the ref in sync with the latest prop so solve() always uses current data.
  useEffect(() => {
    importedFunctionsRef.current = importedFunctions;
  }, [importedFunctions]);

  // Shows results that came back from either solver, and remembers them for the next solve.
  const applyResults = useCallback((newResults: SolveResult[]) => {
    // Clear solving indicators for the blocks that just finished
    const solvedIds = new Set(newResults.map((r) => r.blockId));
    setSolvingIds((prev) => {
      if (prev.size === 0) return prev;
      const next = new Set(prev);
      for (const id of solvedIds) next.delete(id);
      return next;
    });
    // Merge results into local state
    setResults((prev) => {
      const next = new Map(prev);
      for (const r of newResults) {
        next.set(r.blockId, r);
      }
      return next;
    });
    // Update our local resolvedMap reference so future solves see updated values, including the extra
    // outputs of blocks that return several (the other unknowns of a solve block).
    resolvedMapRef.current = mergeResults(resolvedMapRef.current, newResults);
  }, []);

  useEffect(() => {
    sessionRef.current = crypto.randomUUID();
    const worker = new Worker(new URL("@/solver/worker/worker.ts", import.meta.url));
    workerRef.current = worker;
    setReady(true);

    worker.onmessage = (e: MessageEvent<WorkerOutput>) => {
      const msg = e.data;
      if (msg.type === "SOLVE_DOCUMENT_RESULT") {
        applyResults(msg.results);
        workerWaitingRef.current.shift()?.();
      } else if (msg.type === "ERROR") {
        console.error("[solver worker]", msg.message);
        workerWaitingRef.current.shift()?.();
      }
    };

    return () => {
      worker.terminate();
      workerRef.current = null;
      setReady(false);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const solve = useCallback(
    (blocks: OrderedBlock[], changedBlockId: string, cadParts?: Record<string, CadPart>) => {
      if (cadParts) cadPartsRef.current = cadParts;
      if (!workerRef.current) return;
      // Mark only blocks at or after the changed block as in-flight.
      // Upstream blocks won't be re-solved so their IDs would never be cleared.
      const changedOrder =
        blocks.find((b) => b.id === changedBlockId)?.order ??
        blocks.find((b) => changedBlockId.startsWith(b.id))?.order ??
        Infinity; // block not in solver input — mark nothing as solving
      setSolvingIds(new Set(blocks.filter((b) => b.order >= changedOrder).map((b) => b.id)));
      const buildPayload = (): SolveDocumentMessage => ({
        type: "SOLVE_DOCUMENT",
        blocks,
        changedBlockId,
        resolvedMap: resolvedMapRef.current,
        cadParts: cadPartsRef.current,
        importedFunctions: importedFunctionsRef.current,
        datasets,
        energyUnit: energyUnitRef.current,
      });
      const worker = workerRef.current;
      const toWorker = (payload: WorkerInput) =>
        new Promise<void>((resolve) => {
          workerWaitingRef.current.push(resolve);
          worker.postMessage(payload);
        });
      if (locationRef.current === "browser") {
        void toWorker(buildPayload());
        return;
      }
      // Python on the user's computer, when it is running: ask the helper; whatever it cannot do is solved here in
      // the browser. With "auto" and no helper running, the browser solves it and nothing is said.
      pythonQueueRef.current = pythonQueueRef.current.then(async () => {
        const payload = buildPayload();
        const asked = locationRef.current === "python";
        if (!helperRef.current && (asked || Date.now() - helperMissedAtRef.current > 5000)) {
          helperRef.current = await findHelper();
          if (!helperRef.current) helperMissedAtRef.current = Date.now();
        }
        if (!helperRef.current) {
          setPythonStatus({ state: asked ? "not-connected" : "off" });
          setPythonActive(false);
          return toWorker(payload);
        }
        const usesBrowserOnly = (payload.datasets?.size ?? 0) > 0;
        let answer = usesBrowserOnly
          ? ({ kind: "browser", reason: "This document uses datasets the Python solver does not read yet." } as const)
          : await solveWithHelper(helperRef.current, payload, sessionRef.current);
        // A helper that was stopped and started again has a new token: ask for it once more and try again.
        if (answer.kind === "browser" && /refused/.test(answer.reason)) {
          helperRef.current = await findHelper();
          if (helperRef.current) answer = await solveWithHelper(helperRef.current, payload, sessionRef.current);
        }
        if (answer.kind === "results") {
          setPythonStatus({ state: "connected" });
          setPythonActive(true);
          applyResults(answer.results);
          return;
        }
        // The helper may have been stopped: look for it again at the next solve.
        if (/stopped answering|refused/.test(answer.reason)) helperRef.current = null;
        setPythonStatus(helperRef.current ? { state: "connected", note: answer.reason } : { state: asked ? "not-connected" : "off" });
        if (!helperRef.current) setPythonActive(false);
        return toWorker(payload);
      });
    },
    [applyResults],
  );

  // Looks for the helper without solving anything, so the page can show on load whether Python is in use.
  const probeHelper = useCallback(async () => {
    if (locationRef.current === "browser") { setPythonActive(false); return; }
    // The page is busy while it loads, so a first answer can come late: wait longer, and look once more before giving up.
    for (let attempt = 0; attempt < 3 && !helperRef.current; attempt++) {
      if (attempt > 0) await new Promise((r) => setTimeout(r, 3000));
      const stillAsked = () => locationRef.current !== "browser";
      if (!stillAsked()) break;
      probingRef.current ??= findHelper(undefined, 5000).finally(() => { probingRef.current = null; });
      helperRef.current = await probingRef.current;
    }
    if (!helperRef.current) helperMissedAtRef.current = Date.now();
    const choiceNow = () => locationRef.current;   // read again: it may have changed while waiting
    setPythonActive(!!helperRef.current && choiceNow() !== "browser");
  }, []);

  useEffect(() => { void probeHelper(); }, [probeHelper]);

  const setEnergyUnit = useCallback((energyUnit: EnergyUnit) => {
    energyUnitRef.current = energyUnit;
  }, []);

  const setSolverLocation = useCallback((location: SolverChoice) => {
    locationRef.current = location;
    helperRef.current = null;
    helperMissedAtRef.current = 0;
    setPythonStatus({ state: "off" });
    void probeHelper();
  }, [probeHelper]);

  return { results, solvingIds, solve, ready, setEnergyUnit, setSolverLocation, pythonStatus, pythonActive };
}
