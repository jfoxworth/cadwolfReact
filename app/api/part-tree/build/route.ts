import { NextRequest, NextResponse } from "next/server";
import { getSessionUser } from "@/utils/getSessionUser";
import { checkPermission } from "@/utils/checkPermission";
import { db } from "@/utils/db";
import { requestChoice } from "@/utils/aiChoice";
import { runBuild } from "@/graphs/partTreeBuild";
import { traceConfig, tracingOn } from "@/lib/ai/tracing";
import { plainErrorMessage } from "@/lib/ai/models";
import type { BuildEvent, BuildScope } from "@/agents/types";
import { BuildRecorder, checkBranch, conflictingRun, estimateCost, getBuildStatus, readTreeShape, editedAfterBuild } from "@/utils/buildState";
import { getBalanceCredits, newUsageTally, parseRequestedTeamId, recordUsage, resolveAccount, runBudgetDollars, spendBlock } from "@/utils/aiCredits";
import { tooManyRequests } from "@/utils/rateLimit";

// How often a background run looks for a stop request.
const BACKGROUND_STOP_CHECK_MS = Number(process.env.PART_TREE_STOP_CHECK_MS) || 3000;

// Entry point for the agentic part tree build (see PART_TREE_BUILD_PROCESS.md). The build runs
// inside this one streaming request and reports progress as NDJSON events; the agents
// themselves live in agents/. The main coordinator, the system coordinators and the part
// agents are built. Stops after the design documents unless the request sets designOnly: false.
export async function POST(req: NextRequest) {
  const { userId } = await getSessionUser();

  // Same gate as /api/chat and the generate-document route: this calls (or will call) the
  // Anthropic API, so it is limited to the allow-listed user.
  const allowedUserId = process.env.ALLOWED_CHAT_USER_ID
    ? parseInt(process.env.ALLOWED_CHAT_USER_ID)
    : null;
  if (!allowedUserId || userId !== allowedUserId) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  // Every run spends AI credits: 10 starts a minute per person, the same allowance as the chat.
  // Asking for a plan (?plan=1, a dry run that costs nothing) has its own, larger allowance; the
  // body is checked below to really be one.
  const planCall = req.nextUrl.searchParams.get("plan") === "1";
  const limited = planCall
    ? tooManyRequests(`ai-plan:${userId}`, { limit: 60, windowMs: 60 * 1000 })
    : tooManyRequests(`ai:${userId}`, { limit: 10, windowMs: 60 * 1000 });
  if (limited) return limited;

  const { partTreeId, prompt, provider, modelKey, effortKey, designOnly, teamId, scope: rawScope, dryRun, background: rawBackground } = await req.json();

  if (typeof partTreeId !== "number" || typeof prompt !== "string") {
    return NextResponse.json({ error: "Invalid request" }, { status: 400 });
  }
  if (planCall && dryRun !== true) {
    const again = tooManyRequests(`ai:${userId}`, { limit: 10, windowMs: 60 * 1000 });
    if (again) return again;
  }
  // What to build: nothing given = the whole tree from nothing; itemIds = one connected branch;
  // missing = everything that is not built or is out of date.
  const itemIds: number[] | null = rawScope?.itemIds ?? null;
  if (rawScope !== undefined && (typeof rawScope !== "object" || rawScope === null)) {
    return NextResponse.json({ error: "Invalid request" }, { status: 400 });
  }
  if (itemIds !== null && (!Array.isArray(itemIds) || itemIds.length > 5000 || !itemIds.every((n) => Number.isInteger(n) && n > 0))) {
    return NextResponse.json({ error: "Invalid request" }, { status: 400 });
  }
  const onlyMissing = rawScope?.missing === true;
  if (onlyMissing && itemIds !== null) {
    return NextResponse.json({ error: "Choose either items or \"missing\", not both." }, { status: 400 });
  }
  const scope: BuildScope = { itemIds, onlyMissing, replaceEdits: rawScope?.replaceEdits === true };
  const scoped = itemIds !== null || onlyMissing;

  const partTree = await db.file.findUnique({
    where: { id: partTreeId },
    select: { fileTypeId: true, deletedAt: true },
  });
  if (!partTree || partTree.deletedAt || !["PartTree", "Part Tree"].includes(partTree.fileTypeId)) {
    return NextResponse.json({ error: "Part tree not found" }, { status: 404 });
  }
  if (!(await checkPermission(partTreeId, userId, "edit"))) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const shape = await readTreeShape(partTreeId);
  if (!shape) return NextResponse.json({ error: "Part tree not found" }, { status: 404 });
  if (itemIds) {
    const branch = checkBranch(shape, itemIds);
    if (!branch.ok) return NextResponse.json({ error: branch.error }, { status: 400 });
    for (const id of itemIds) {
      if (!(await checkPermission(id, userId, "edit"))) return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }
  }

  // A plan, with no model call and no charge: what would be built, what it cost last time, and
  // which documents the user edited after they were built.
  if (dryRun === true) {
    const status = await getBuildStatus(partTreeId);
    const light = new Map(status.items.map((i) => [i.fileId, i.light]));
    const names = new Map([...shape.systems, ...shape.parts].map(([id, v]) => [id, v.name]));
    let chosen = itemIds ?? [...names.keys()];
    if (onlyMissing) chosen = chosen.filter((id) => light.get(id) !== "done");
    const edited: { id: number; name: string }[] = [];
    if (designOnly === false) {
      for (const id of chosen) {
        if (shape.parts.has(id) && (await editedAfterBuild(id))) edited.push({ id, name: names.get(id) ?? "" });
      }
    }
    const estimate = await estimateCost(chosen);
    return NextResponse.json({
      items: chosen.map((id) => ({ id, name: names.get(id) ?? "", kind: shape.systems.has(id) ? "system" : "part", light: light.get(id) ?? "none" })),
      estimate,
      editedAfterBuild: edited,
    });
  }

  // Which credits pay: the user's own or a team's (the server checks the user belongs to that team).
  const account = await resolveAccount(userId, parseRequestedTeamId(teamId));
  const blocked = await spendBlock(account);
  if (blocked) {
    return NextResponse.json({ error: blocked.message }, { status: 402 });
  }

  // One run at a time on the same items.
  const clash = await conflictingRun(partTreeId, itemIds);
  if (clash) {
    return NextResponse.json(
      { error: "A build is already running on this part tree. Wait for it to finish, or stop it, before starting another that covers the same items." },
      { status: 409 },
    );
  }

  const choice = await requestChoice(userId, { provider, modelKey, effortKey });
  const background = rawBackground === true;

  // One build, whichever way it was started. `send` shows each event to someone watching (the stream of a
  // tab-tied run); a background run has nobody watching, and its progress is only the saved build state.
  async function execute(runId: string, signal: AbortSignal, send: (event: BuildEvent) => void) {
    const recorder = new BuildRecorder(partTreeId, userId, runId);
    const emit = (event: BuildEvent) => {
      void recorder.onEvent(event);
      send(event);
    };
    const usage = newUsageTally(await runBudgetDollars(account));
    let failed = false;
    await recorder.startRun({ itemIds, mode: onlyMissing ? "missing" : itemIds ? "branch" : "everything", background });
    try {
      await runBuild({
        userId,
        partTreeId,
        prompt,
        provider: choice.provider,
        modelKey: choice.model,
        effortKey: choice.effort,
        usage,
        // Design documents only unless the caller explicitly says designOnly: false, so a
        // build never spends on the parts without being asked to.
        designOnly: designOnly !== false,
        emit,
        signal,
        scope: scoped ? scope : { itemIds: null, onlyMissing: false, replaceEdits: scope.replaceEdits },
        recorder,
      }, {
        runId,
        ...traceConfig("part tree build", {
          userId, teamId: account.teamId, fileId: partTreeId, page: "part-tree", mode: "build",
          ...choice,
        }),
      });
    } catch (err) {
      failed = true;
      emit({ type: "error", message: plainErrorMessage(err instanceof Error ? err.message : String(err)) });
    } finally {
      await recorder.finish(failed ? "failed" : signal.aborted ? "stopped" : "done", usage.cost);
      // Charge for what the build used, even if it failed or the client left partway.
      if (usage.input || usage.output) {
        let balance: number | null = null;
        try {
          balance = await recordUsage({
            account, pageType: "part-tree", fileId: partTreeId, source: "part_tree_build", usage, traceId: tracingOn() ? runId : null,
          });
        } catch (err) {
          console.error("[part-tree/build] could not record AI usage:", err);
          balance = await getBalanceCredits(account).catch(() => null);
        }
        emit({ type: "usage", input: usage.input, output: usage.output, cost: usage.cost, balance, provider: choice.provider, model: choice.model });
      }
      if (!failed) emit({ type: "done" });
    }
  }

  // Background: the run goes on without this request. The answer is only the run id; the tree's lights and the run
  // summary show progress, and the stop route asks it to stop (it looks for that every few seconds). A restart of
  // the server ends it, and the run then shows as interrupted with Resume.
  if (background) {
    const runId = crypto.randomUUID();
    const stopper = new AbortController();
    const watcher = setInterval(() => {
      db.partTreeBuildRun.findUnique({ where: { runId }, select: { status: true } })
        .then((row) => { if (row?.status === "stopping") stopper.abort(); })
        .catch(() => { /* try again at the next look */ });
    }, BACKGROUND_STOP_CHECK_MS);
    void execute(runId, stopper.signal, () => {})
      .catch((err) => console.error("[part-tree/build] background run failed:", err))
      .finally(() => clearInterval(watcher));
    return NextResponse.json({ runId, background: true }, { status: 202 });
  }

  const encoder = new TextEncoder();
  const readable = new ReadableStream({
    async start(controller) {
      // The graph's run id is also its LangSmith trace id, saved with the charge.
      const runId = crypto.randomUUID();
      await execute(runId, req.signal, (event) => {
        try {
          controller.enqueue(encoder.encode(`${JSON.stringify(event)}\n`));
        } catch { /* client already disconnected */ }
      });
      try { controller.close(); } catch { /* already closed */ }
    },
  });

  return new Response(readable, {
    headers: { "Content-Type": "application/x-ndjson", "Cache-Control": "no-cache" },
  });
}
