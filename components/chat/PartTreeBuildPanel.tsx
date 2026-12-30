"use client";

import { useEffect, useRef, useState } from "react";
import { useChat } from "@/context/ChatContext";
import type { BuildEvent } from "@/agents/types";
import { modelName } from "@/lib/ai/catalog";

// Part Tree Build mode: starts the agentic build (app/api/part-tree/build, see
// PART_TREE_BUILD_PROCESS.md) and shows its progress. Uses the company, model and effort chosen in the
// chat panel's picker. With "Design documents only" checked (the default) the build writes the
// design documents and creates the structure, then stops before the parts are built, so the
// design can be checked before the full build is paid for.
// The build works only from the requirements documents, so there is no prompt to type. The route and
// the coordinators still take a prompt, so this fixed one is sent.
const BUILD_PROMPT = "Read the requirements documents and build the system.";

interface Plan {
  items?: { id: number; name: string; kind: "system" | "part"; light: string }[];
  estimate?: { dollars: number; unknown: number };
  editedAfterBuild?: { id: number; name: string }[];
  error?: string;
}

function scopeBody(ids: number[], missing: boolean, replaceEdits: boolean) {
  if (ids.length > 0) return { itemIds: ids, replaceEdits };
  if (missing) return { missing: true, replaceEdits };
  return { replaceEdits };
}

const money = (n: number) => "$" + n.toFixed(n < 0.1 ? 4 : 2);

export default function PartTreeBuildPanel() {
  const {
    currentFileId, provider, modelKey, effortKey, balance, setBalance, account,
    buildSelection, setBuildSelection, buildStatus, setBuildRunning, buildTick, bumpBuild,
  } = useChat();
  const outOfCredits = balance !== null && balance <= 0;
  const [designOnly, setDesignOnly] = useState(true);
  const [running, setRunning] = useState(false);
  const [wroteChanges, setWroteChanges] = useState(false);
  const [log, setLog] = useState<string[]>([]);
  const [designDocuments, setDesignDocuments] = useState<{ slug: string; name: string }[]>([]);
  const abortRef = useRef<AbortController | null>(null);
  // What the next run covers: the ticked items, or what is missing or out of date, or everything.
  const [missing, setMissing] = useState(false);
  const [replaceEdits, setReplaceEdits] = useState(false);
  // Run on the server without this tab: closing the tab does not stop it. Progress is the tree's lights and the run summary.
  const [background, setBackground] = useState(false);
  const [stopAsked, setStopAsked] = useState(false);
  const [plan, setPlan] = useState<Plan | null>(null);
  const selected = buildSelection.length > 0;
  const run = buildStatus?.run ?? null;

  useEffect(() => () => abortRef.current?.abort(), []);
  useEffect(() => () => setBuildRunning(false), [setBuildRunning]);

  // Closing or leaving the page stops a build that is tied to this tab.
  useEffect(() => {
    if (!running) return;
    const warn = (e: BeforeUnloadEvent) => { e.preventDefault(); e.returnValue = ""; };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [running]);

  // The plan: what would be built and what it cost last time. No model is called and nothing is charged.
  useEffect(() => {
    if (currentFileId === null || running) return;
    let cancelled = false;
    const timer = setTimeout(async () => {
      try {
        const res = await fetch("/api/part-tree/build?plan=1", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ partTreeId: currentFileId, prompt: BUILD_PROMPT, designOnly, dryRun: true, scope: scopeBody(buildSelection, missing, replaceEdits) }),
        });
        const body = await res.json().catch(() => null);
        if (cancelled) return;
        setPlan(res.ok ? body : { error: body?.error ?? "Could not work out what would be built." });
      } catch {
        if (!cancelled) setPlan(null);
      }
    }, 300);
    return () => { cancelled = true; clearTimeout(timer); };
  }, [currentFileId, buildSelection, missing, replaceEdits, designOnly, running, buildTick]);

  function describe(event: BuildEvent): string | null {
    switch (event.type) {
      case "start": return "Build started.";
      case "agent_start": return `${event.agent} started.`;
      case "agent_done": return `${event.agent} finished.`;
      case "notice": return event.message;
      case "design_document": return `${event.name} ${event.replaced ? "replaced" : "created"}.`;
      case "item": return `${event.created ? "Created" : "Kept existing"} ${event.kind}: ${event.name}`;
      case "usage": return `${modelName(event.provider, event.model)}: ${event.input.toLocaleString()} tokens in, ${event.output.toLocaleString()} out, ~$${event.cost.toFixed(event.cost < 0.1 ? 4 : 2)}`;
      case "error": return `Error: ${event.message}`;
      case "done": return "Done.";
    }
  }

  async function handleStop() {
    if (currentFileId === null) return;
    setStopAsked(true);
    await fetch(`/api/part-tree/${currentFileId}/build-stop`, { method: "POST" }).catch(() => {});
    bumpBuild();
  }

  async function handleStart(resume = false) {
    if (currentFileId === null) return;
    if (background) {
      // The server starts the run and answers at once; nothing is streamed to this tab.
      setStopAsked(false);
      setLog([]);
      const res = await fetch("/api/part-tree/build", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          partTreeId: currentFileId, prompt: BUILD_PROMPT, provider, modelKey, effortKey, designOnly, teamId: account, background: true,
          scope: resume ? { missing: true, replaceEdits } : scopeBody(buildSelection, missing, replaceEdits),
        }),
      }).catch(() => null);
      const body = res ? await res.json().catch(() => null) as { error?: string } | null : null;
      setLog(res?.ok
        ? ["The build is running on the server. You can close this tab. The lights in the tree and the summary above show where it is."]
        : [res?.status === 402 ? (body?.error ?? "Your AI balance is used up. Add more on the Billing page to continue.") : (body?.error ?? "Error: the build could not start.")]);
      bumpBuild();
      return;
    }
    setRunning(true);
    setBuildRunning(true);
    setWroteChanges(false);
    setLog([]);
    setDesignDocuments([]);
    const controller = new AbortController();
    abortRef.current = controller;

    const handle = (event: BuildEvent) => {
      const line = describe(event);
      if (line) setLog((prev) => [...prev, line]);
      if (event.type === "agent_start" || event.type === "design_document" || event.type === "error" || event.type === "item") bumpBuild();
      if (event.type === "usage" && typeof event.balance === "number") setBalance(event.balance);
      if (event.type === "design_document") setDesignDocuments((prev) => [...prev, { slug: event.slug, name: event.name }]);
      if (event.type === "design_document" || (event.type === "item" && event.created)) setWroteChanges(true);
    };

    try {
      const res = await fetch("/api/part-tree/build", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          partTreeId: currentFileId, prompt: BUILD_PROMPT, provider, modelKey, effortKey, designOnly, teamId: account,
          scope: resume ? { missing: true, replaceEdits } : scopeBody(buildSelection, missing, replaceEdits),
        }),
        signal: controller.signal,
      });
      if (!res.ok || !res.body) {
        const refusal = res.status === 402 ? await res.json().catch(() => null) as { error?: string } | null : null;
        const other = res.status === 402 ? null : await res.json().catch(() => null) as { error?: string } | null;
        setLog((prev) => [...prev, res.status === 402
          ? (refusal?.error ?? "Your AI balance is used up. Add more on the Billing page to continue.")
          : (other?.error ?? `Error: the build could not start (${res.status}).`)]);
        return;
      }
      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split("\n");
        buffer = lines.pop() ?? "";
        for (const line of lines) {
          if (!line.trim()) continue;
          try { handle(JSON.parse(line) as BuildEvent); } catch { /* ignore a malformed line */ }
        }
      }
    } catch (err) {
      if (!(err instanceof DOMException && err.name === "AbortError")) {
        setLog((prev) => [...prev, `Error: ${err instanceof Error ? err.message : String(err)}`]);
      }
    } finally {
      setRunning(false);
      setBuildRunning(false);
      bumpBuild();
    }
  }

  return (
    <div className="border-t border-gray-200 px-4 py-3 flex flex-col gap-2 overflow-y-auto min-h-0">
      <div className="text-sm font-semibold text-gray-900">Build this part tree</div>
      <p className="text-xs text-gray-500">
        Reads the requirements documents and writes a design document for every system and part,
        each next to the item it designs. To build again only part of the tree, tick the systems
        and parts in the tree: ticking one ticks everything beneath it, and the ticked items must
        form one connected branch. Items whose requirements or design above them changed show an
        amber triangle.
      </p>
      <p className="text-xs text-gray-500">
        The build works only from the requirements and design documents. There is no prompt to
        write: put everything the design needs in those documents.
      </p>

      {run && (
        <div className="rounded-lg border border-gray-200 bg-gray-50 px-3 py-2 text-xs text-gray-700">
          <div className="font-medium text-gray-900">
            {run.status === "stopping" ? "Build stopping…" : run.status === "running" ? (run.background ? "Build running in the background" : "Build running") : run.status === "done" ? "Last build finished" : run.status === "stopped" ? "Last build was stopped" : run.status === "interrupted" ? "Last build was interrupted" : "Last build failed"}
          </div>
          <div>
            {run.done} done, {run.running} running, {run.queued} waiting, {run.failed} failed, {money(run.cost)} so far
          </div>
          {!running && run.background && run.status === "running" && (
            <button
              onClick={handleStop}
              disabled={stopAsked}
              className="mt-1 px-2 py-1 rounded bg-gray-200 text-gray-800 hover:bg-gray-300 disabled:opacity-50"
            >
              {stopAsked ? "Stop asked, it stops within a few seconds" : "Stop the background build"}
            </button>
          )}
          {!running && (run.status === "interrupted" || run.status === "stopped" || run.status === "failed") && (
            <button
              onClick={() => handleStart(true)}
              disabled={outOfCredits}
              className="mt-1 px-2 py-1 rounded bg-blue-600 text-white hover:bg-blue-700 disabled:opacity-50"
            >
              Resume: build what is missing or out of date
            </button>
          )}
        </div>
      )}

      <label className="flex items-center gap-2 text-sm text-gray-700">
        <input type="checkbox" checked={designOnly} onChange={(e) => setDesignOnly(e.target.checked)} disabled={running} />
        Design documents only (don&apos;t build the parts)
      </label>

      <label className="flex items-start gap-2 text-sm text-gray-700">
        <input type="checkbox" className="mt-1" checked={background} onChange={(e) => setBackground(e.target.checked)} disabled={running} />
        <span>Run in the background (you can close this tab; a restart of the server ends it, then use Resume)</span>
      </label>

      {selected ? (
        <div className="text-sm text-gray-700 flex items-center justify-between gap-2">
          <span>{buildSelection.length} ticked in the tree</span>
          <button onClick={() => setBuildSelection([])} disabled={running} className="text-xs text-blue-600 hover:underline disabled:opacity-50">Clear ticks</button>
        </div>
      ) : (
        <label className="flex items-center gap-2 text-sm text-gray-700">
          <input type="checkbox" checked={missing} onChange={(e) => setMissing(e.target.checked)} disabled={running} />
          Only what is missing or out of date
        </label>
      )}

      {plan?.editedAfterBuild && plan.editedAfterBuild.length > 0 && (
        <label className="flex items-start gap-2 text-sm text-gray-700">
          <input type="checkbox" className="mt-1" checked={replaceEdits} onChange={(e) => setReplaceEdits(e.target.checked)} disabled={running} />
          <span>Replace my edits in {plan.editedAfterBuild.map((e) => e.name).join(", ")} (edited after they were built; left alone unless ticked)</span>
        </label>
      )}

      {plan?.error && <p className="text-xs text-red-600">{plan.error}</p>}
      {plan?.items && !running && (
        <p className="text-xs text-gray-600">
          Would build {plan.items.length} {plan.items.length === 1 ? "item" : "items"}
          {plan.estimate && plan.estimate.dollars > 0 ? ": about " + money(plan.estimate.dollars) + " (what the last builds cost)" : ""}
          {plan.estimate && plan.estimate.unknown > 0 ? (plan.estimate.dollars > 0 ? "; " : ": ") + plan.estimate.unknown + " never built, so no cost to go by" : ""}.
        </p>
      )}

      {running && (
        <p className="text-xs rounded-lg border border-amber-300 bg-amber-50 text-amber-900 px-3 py-2">
          Keep this tab open. Closing it stops the build. What was done is kept and charged, and Resume continues.
        </p>
      )}

      {outOfCredits && (
        <p className="text-xs text-red-600">Your AI balance is used up. Add more on the Billing page to build.</p>
      )}

      <div className="flex justify-end gap-2">
        {!running && wroteChanges && (
          <button
            onClick={() => window.location.reload()}
            className="px-3 py-1.5 text-sm rounded-lg bg-gray-100 text-gray-800 hover:bg-gray-200 transition"
          >
            Reload page
          </button>
        )}
        {running && (
          <button
            onClick={() => abortRef.current?.abort()}
            className="px-3 py-1.5 text-sm rounded-lg text-gray-600 hover:bg-gray-100 transition"
          >
            Stop
          </button>
        )}
        <button
          onClick={() => handleStart()}
          disabled={running || (run?.status === "running" || run?.status === "stopping") && run.background || currentFileId === null || outOfCredits || plan?.items?.length === 0}
          className="px-3 py-1.5 text-sm rounded-lg bg-blue-600 text-white hover:bg-blue-700 disabled:opacity-50 transition"
        >
          {running ? "Running…" : background ? "Start in the background" : selected ? "Build " + buildSelection.length + " ticked" : missing ? "Build what is missing" : designOnly ? "Build design documents" : "Build everything"}
        </button>
      </div>

      {log.length > 0 && (
        <pre className="bg-gray-50 border rounded-lg p-3 text-xs text-gray-800 whitespace-pre-wrap max-h-40 overflow-y-auto">
          {log.join("\n")}
        </pre>
      )}

      {designDocuments.map(({ slug, name }) => (
        <a
          key={slug}
          href={`/document/${slug}`}
          target="_blank"
          rel="noreferrer"
          className="text-sm text-blue-600 hover:underline"
        >
          {name}
        </a>
      ))}
    </div>
  );
}
