import { NextRequest, NextResponse } from "next/server";
import { getSessionUser } from "@/utils/getSessionUser";
import { chatGraph } from "@/graphs/chat";
import { documentBuildGraph } from "@/graphs/documentBuild";
import { derivePageType } from "@/graphs/chatContext";
import { getBalanceCredits, newUsageTally, parseRequestedTeamId, recordUsage, resolveAccount, resolvePageFile, runBudgetDollars, spendBlock } from "@/utils/aiCredits";
import { traceConfig, tracingOn } from "@/lib/ai/tracing";
import { plainErrorMessage } from "@/lib/ai/models";
import { requestChoice } from "@/utils/aiChoice";
import { imagesForAi } from "@/utils/imageAccess";
import { checkRateLimit } from "@/utils/rateLimit";

// What one chat request may carry and how fast one user may send them. Past a limit the route answers
// before any model call is made.
const MAX_REQUEST_BYTES = 1_500_000;
const MAX_MESSAGES = 50;
const MAX_MESSAGE_CHARS = 50_000;
const MAX_PAGE_CONTEXT_CHARS = 500_000;
const MAX_IMAGES = 5;
const MAX_REQUESTS_PER_MINUTE = 10;

const tooLarge = (error: string) => NextResponse.json({ error }, { status: 413 });

export async function POST(req: NextRequest) {
  const { userId } = await getSessionUser();

  const allowedUserId = process.env.ALLOWED_CHAT_USER_ID
    ? parseInt(process.env.ALLOWED_CHAT_USER_ID)
    : null;

  if (!allowedUserId || userId !== allowedUserId) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const { limited } = checkRateLimit(`chat:${userId}`, { limit: MAX_REQUESTS_PER_MINUTE, windowMs: 60_000 });
  if (limited) return NextResponse.json({ error: "Too many requests. Please slow down." }, { status: 429 });

  if (Number(req.headers.get("content-length") ?? 0) > MAX_REQUEST_BYTES) return tooLarge("Request too large");

  const { messages, pagePath, pageContext, pageImages, pageEquations, selectedBlockContext, mode, readOnly, provider, modelKey, effortKey, trace, teamId, solveMode } = await req.json();

  if (!messages || !Array.isArray(messages)) {
    return NextResponse.json({ error: "Invalid request" }, { status: 400 });
  }
  if (messages.length > MAX_MESSAGES) return tooLarge("Too many messages in this conversation");
  if (messages.some((m: unknown) => JSON.stringify(m ?? "").length > MAX_MESSAGE_CHARS)) return tooLarge("A message is too long");
  if (typeof pageContext === "string" && pageContext.length > MAX_PAGE_CONTEXT_CHARS) return tooLarge("This page is too large to send to the assistant");
  if (Array.isArray(pageImages) && pageImages.length > MAX_IMAGES) return tooLarge("Too many images");

  // Which credits pay: the user's own or a team's. The client's teamId is only a request; the server
  // checks the user belongs to that team.
  const account = await resolveAccount(userId, parseRequestedTeamId(teamId));
  const blocked = await spendBlock(account);
  if (blocked) {
    return NextResponse.json({ error: blocked.message }, { status: 402 });
  }

  const choice = await requestChoice(userId, { provider, modelKey, effortKey });

  // What the browser says about the page, keeping only values of the expected type.
  const strings = (value: unknown) => (Array.isArray(value) ? value.filter((v): v is string => typeof v === "string") : []);
  const page = {
    pagePath: typeof pagePath === "string" ? pagePath : undefined,
    pageContext: typeof pageContext === "string" ? pageContext : undefined,
    selectedBlockContext: typeof selectedBlockContext === "string" ? selectedBlockContext : undefined,
    pageImages: await imagesForAi(strings(pageImages)),
    mode: typeof mode === "string" ? mode : undefined,
    readOnly: readOnly === true,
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
  const twoStepBuild = pageType === "document" && mode === "build" && !page.readOnly;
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
      const totalUsage = newUsageTally(await runBudgetDollars(account));
      const file = await resolvePageFile(page.pagePath, userId).catch(() => null);

      try {
        const run = {
          streamMode: "custom" as const,
          signal: abort.signal,
          runId,
          ...traceConfig(twoStepBuild ? "document build" : "chat", {
            userId, teamId: account.teamId, fileId: file?.fileId ?? null, page: pageType,
            mode: page.mode, ...choice,
          }),
        };
        const context = { userId, ...choice, usage: totalUsage };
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
              { ...run, context: { ...context, trace: trace === true, showThinking: true } },
            )
          : await chatGraph.stream({ messages, ...page }, { ...run, context });
        for await (const event of events) emit(event as unknown as Record<string, unknown>);
      } catch (err) {
        const message = err instanceof Error ? err.message : "Something went wrong.";
        try { emit({ type: "error", message: plainErrorMessage(message) }); } catch { /* stream already cancelled */ }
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
          try { emit({ type: "usage", input: totalUsage.input, output: totalUsage.output, cost: totalUsage.cost, balance, provider: choice.provider, model: choice.model }); } catch { /* stream already cancelled */ }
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
