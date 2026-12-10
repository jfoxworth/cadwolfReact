import { NextRequest, NextResponse } from "next/server";
import { getSessionUser } from "@/utils/getSessionUser";
import { chatGraph } from "@/graphs/chat";
import { documentBuildGraph } from "@/graphs/documentBuild";
import { derivePageType } from "@/graphs/chatContext";
import { getBalanceCredits, newUsageTally, parseRequestedTeamId, recordUsage, resolveAccount, resolvePageFile, spendBlock } from "@/utils/aiCredits";
import { traceConfig, tracingOn } from "@/lib/ai/tracing";
import { db } from "@/utils/db";
import { DEFAULT_MODEL_KEY, isAiModelKey, DEFAULT_EFFORT_KEY, isAiEffortKey } from "@/utils/aiModels";

export async function POST(req: NextRequest) {
  const { userId } = await getSessionUser();

  const allowedUserId = process.env.ALLOWED_CHAT_USER_ID
    ? parseInt(process.env.ALLOWED_CHAT_USER_ID)
    : null;

  if (!allowedUserId || userId !== allowedUserId) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const { messages, pagePath, pageContext, pageImages, pageEquations, selectedBlockContext, mode, modelKey, effortKey, trace, teamId, solveMode } = await req.json();

  if (!messages || !Array.isArray(messages)) {
    return NextResponse.json({ error: "Invalid request" }, { status: 400 });
  }

  // Which credits pay: the user's own or a team's. The client's teamId is only a request; the server
  // checks the user belongs to that team.
  const account = await resolveAccount(userId, parseRequestedTeamId(teamId));
  const blocked = await spendBlock(account);
  if (blocked) {
    return NextResponse.json({ error: blocked.message }, { status: 402 });
  }

  // The client sends only a model *key*, validated against the allowlist — never a raw model id.
  // Falls back to the user's saved preference if the key is missing or unrecognized.
  let aiModelKey = isAiModelKey(modelKey) ? modelKey : null;
  let aiEffortKey = isAiEffortKey(effortKey) ? effortKey : null;
  if (!aiModelKey || !aiEffortKey) {
    const saved = await db.user.findUnique({ where: { id: userId }, select: { aiModel: true, aiEffort: true } });
    aiModelKey ??= isAiModelKey(saved?.aiModel) ? saved.aiModel : DEFAULT_MODEL_KEY;
    aiEffortKey ??= isAiEffortKey(saved?.aiEffort) ? saved.aiEffort : DEFAULT_EFFORT_KEY;
  }

  // What the browser says about the page, keeping only values of the expected type.
  const strings = (value: unknown) => (Array.isArray(value) ? value.filter((v): v is string => typeof v === "string") : []);
  const page = {
    pagePath: typeof pagePath === "string" ? pagePath : undefined,
    pageContext: typeof pageContext === "string" ? pageContext : undefined,
    selectedBlockContext: typeof selectedBlockContext === "string" ? selectedBlockContext : undefined,
    pageImages: strings(pageImages),
    mode: typeof mode === "string" ? mode : undefined,
  };
  const pageType = derivePageType(page.pagePath);

  const encoder = new TextEncoder();

  // NDJSON, not plain text: a response can be a mix of prose and one or more proposed block edits
  // (tool calls), so each line is a typed event instead of a raw text chunk. { type: "text", text }
  // streams incrementally; { type: "tool_use", ... } is emitted once per completed call. All of
  // this may span more than one underlying API call — the client just sees more events arrive
  // before the stream closes.
  // Build mode on a Document page runs in three steps (classify, solve, then write) — see
  // (graphs/documentBuild.ts). Everything else is the chat graph (graphs/chat.ts).
  const twoStepBuild = pageType === "document" && mode === "build";
  const abort = new AbortController();
  // The graph's run id is also its LangSmith trace id, saved with the charge.
  const runId = crypto.randomUUID();
  const readable = new ReadableStream({
    async start(controller) {
      const emit = (event: Record<string, unknown>) => {
        controller.enqueue(encoder.encode(`${JSON.stringify(event)}\n`));
      };

      // Summed across every underlying API call this request makes (tool-result rounds and
      // length-limit continuations each count) and reported once at the end as a "usage" event.
      const totalUsage = newUsageTally();
      const file = await resolvePageFile(page.pagePath, userId).catch(() => null);

      try {
        const run = {
          streamMode: "custom" as const,
          signal: abort.signal,
          runId,
          ...traceConfig(twoStepBuild ? "document build" : "chat", {
            userId, teamId: account.teamId, fileId: file?.fileId ?? null, page: pageType,
            mode: page.mode, provider: "anthropic", model: aiModelKey, effort: aiEffortKey,
          }),
        };
        const context = { userId, model: aiModelKey, effort: aiEffortKey, usage: totalUsage };
        const events = twoStepBuild
          ? await documentBuildGraph.stream(
              {
                messages,
                ...page,
                existingEquations: strings(pageEquations),
                // How the solve step works. Only the playground asks for anything but one call.
                solveMode: solveMode === "batches" || solveMode === "auto" ? solveMode : "one_call",
              },
              // `trace` is set only by the playground (/ai/documentPlayground), to also stream
              // what each call sent and thought.
              { ...run, context: { ...context, trace: trace === true } },
            )
          : await chatGraph.stream({ messages, ...page }, { ...run, context });
        for await (const event of events) emit(event as unknown as Record<string, unknown>);
      } catch (err) {
        const message = err instanceof Error ? err.message : "Something went wrong.";
        // LangChain appends a link to its own help pages, which means nothing to our users.
        try { emit({ type: "error", message: message.split("\n\nTroubleshooting URL:")[0] }); } catch { /* stream already cancelled */ }
      } finally {
        if (totalUsage.input || totalUsage.output) {
          // Charge the user for what this request used, then report the new balance with it.
          let balance: number | null = null;
          try {
            balance = await recordUsage({
              account,
              pageType: file?.pageType ?? "workspace",
              fileId: file?.fileId ?? null,
              source: twoStepBuild ? "document_build" : "chat",
              usage: totalUsage,
              traceId: tracingOn() ? runId : null,
            });
          } catch (err) {
            console.error("[chat] could not record AI usage:", err);
            balance = await getBalanceCredits(account).catch(() => null);
          }
          try { emit({ type: "usage", input: totalUsage.input, output: totalUsage.output, cost: totalUsage.cost, balance }); } catch { /* stream already cancelled */ }
        }
        try { controller.close(); } catch { /* already closed by the client */ }
      }
    },
    cancel() {
      abort.abort();
    },
  });

  return new NextResponse(readable, {
    headers: {
      "Content-Type": "application/x-ndjson; charset=utf-8",
      "Transfer-Encoding": "chunked",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
