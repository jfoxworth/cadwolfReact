import { NextRequest, NextResponse } from "next/server";
import { getSessionUser } from "@/utils/getSessionUser";
import { checkPermission } from "@/utils/checkPermission";
import { db } from "@/utils/db";
import { requestChoice } from "@/utils/aiChoice";
import { runBuild } from "@/graphs/partTreeBuild";
import { traceConfig, tracingOn } from "@/lib/ai/tracing";
import { plainErrorMessage } from "@/lib/ai/models";
import type { BuildEvent } from "@/agents/types";
import { getBalanceCredits, newUsageTally, parseRequestedTeamId, recordUsage, resolveAccount, runBudgetDollars, spendBlock } from "@/utils/aiCredits";
import { tooManyRequests } from "@/utils/rateLimit";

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
  const limited = tooManyRequests(`ai:${userId}`, { limit: 10, windowMs: 60 * 1000 });
  if (limited) return limited;

  const { partTreeId, prompt, provider, modelKey, effortKey, designOnly, teamId } = await req.json();

  if (typeof partTreeId !== "number" || typeof prompt !== "string") {
    return NextResponse.json({ error: "Invalid request" }, { status: 400 });
  }

  // Which credits pay: the user's own or a team's (the server checks the user belongs to that team).
  const account = await resolveAccount(userId, parseRequestedTeamId(teamId));
  const blocked = await spendBlock(account);
  if (blocked) {
    return NextResponse.json({ error: blocked.message }, { status: 402 });
  }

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

  const encoder = new TextEncoder();
  const choice = await requestChoice(userId, { provider, modelKey, effortKey });
  const readable = new ReadableStream({
    async start(controller) {
      const emit = (event: BuildEvent) => {
        try {
          controller.enqueue(encoder.encode(`${JSON.stringify(event)}\n`));
        } catch { /* client already disconnected */ }
      };
      const usage = newUsageTally(await runBudgetDollars(account));
      let failed = false;
      // The graph's run id is also its LangSmith trace id, saved with the charge.
      const runId = crypto.randomUUID();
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
          signal: req.signal,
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
        try { controller.close(); } catch { /* already closed */ }
      }
    },
  });

  return new Response(readable, {
    headers: { "Content-Type": "application/x-ndjson", "Cache-Control": "no-cache" },
  });
}
