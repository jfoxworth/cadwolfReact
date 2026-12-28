// Build mode on a Document page, as a graph. The tools, the checking rules and the prompts are in
// app/api/chat/documentBuild.ts; this is the order they happen in.
//
//   prepare -> classify <-> checkClassify -> understood
//   understood -> solve <-> checkSolve              (one call, the default)
//              -> solveBatch <-> checkBatch         (batches)
//   checkSolve -> switchToBatches -> solveBatch     (auto: the one call was cut off)
//   checkSolve -> startVerify -> verify <-> checkVerify    (one call only: a separate check of the maths)
//   checkVerify -> retrySolve -> solve              (the check failed: once, at a higher effort)
//   -> startWrite -> write <-> checkWrite -> end, or plainDocument
//
// Each "check" node runs what the model sent and decides whether to ask again. While it runs it
// writes the events the chat panel and the playground read to the "custom" stream.
import { AIMessage, HumanMessage, ToolMessage, type AIMessageChunk, type BaseMessage } from "@langchain/core/messages";
import { END, MessagesValue, ReducedValue, START, StateGraph, StateSchema, type LangGraphRunnableConfig } from "@langchain/langgraph";
import { z } from "zod";
import {
  ADD_STEPS_TOOL, ADD_STEPS_TOOL_NAME, CLASSIFY_TOOL, CLASSIFY_TOOL_NAME, CUT_OFF, CUT_OFF_BATCH,
  MAX_BATCH_REJECTIONS, MAX_BATCH_ROUNDS, MAX_BATCH_STEPS, MAX_CLASSIFY_ROUNDS, MAX_SOLVE_ROUNDS,
  MAX_STEPS, MAX_TOKENS, MAX_VERIFY_RETRIES, MAX_VERIFY_ROUNDS, MAX_WRITE_ROUNDS, REPORT_VERDICT_TOOL,
  REPORT_VERDICT_TOOL_NAME, RUN_CHECKS_TOOL, RUN_CHECKS_TOOL_NAME, SOLVE_PROBLEM_TOOL, SOLVE_PROBLEM_TOOL_NAME,
  WRITE_DOCUMENT_TOOL, WRITE_DOCUMENT_TOOL_NAME, WRITE_LEAD,
  blocksAroundEquations, classifySystemPrompt, evaluateChecks, evaluateDocument, evaluateSolution, formatClassification, formatSteps,
  formatStepsForCheck, formatVerdictForSolve, plainDocument, readVerdict, solveSystemPrompt, verifySystemPrompt, writeSystemPrompt,
  type ProposedBlock, type SolveMode, type Solution, type Step, type Verdict,
} from "@/app/api/chat/documentBuild";
import { SEARCH_TOOL, SEARCH_TOOL_NAME } from "@/app/api/chat/tools";
import { createModel, prepareCall, providerTools, type ModelChoice } from "@/lib/ai/models";
import { modelIdOf, replyEnd, stopReason, thinkingText } from "@/lib/ai/reply";
import { addCall, checkBudget, fromLangChain, newUsageTally, type UsageTally } from "@/lib/ai/usage";
import { PROVIDERS, findModel, nextEffort, runChoice, type EffortKey, type Provider } from "@/lib/ai/catalog";
import { searchDocuments } from "@/utils/searchEmbeddings";
import { withImages, withPageContext } from "./chatContext";

const BuildState = new StateSchema({
  messages: MessagesValue,
  pagePath: z.string().optional(),
  pageContext: z.string().optional(),
  pageImages: z.array(z.string()).optional(),
  selectedBlockContext: z.string().optional(),
  /** Raw text of the equations already in the document, in order. */
  existingEquations: z.array(z.string()).optional(),
  /** How the solve step works. Defaults to "one_call". */
  solveMode: z.enum(["one_call", "batches", "auto"]).optional(),

  /** The conversation every step starts from: the user's message with the page added, and later
   *  the scenario and problem statement. */
  base: z.array(z.any()).default(() => []),
  /** The current step's own conversation. */
  work: z.array(z.any()).default(() => []),
  round: z.number().default(0),
  nudged: z.boolean().default(false),
  /** The current step is over. */
  stepDone: z.boolean().default(false),

  classification: z.object({ scenario: z.string(), problemStatement: z.string(), requiredResults: z.array(z.string()) })
    .nullable().default(null),
  solution: z.any().default(null),
  /** The solving conversation, kept while the check runs so a failed check can go back to it. */
  solveWork: z.array(z.any()).default(() => []),
  /** What the check found, or null while it has not run or could not reach a verdict. */
  verdict: z.any().default(null),
  /** How many times a failed check has sent the solving step back. */
  verifyRetries: z.number().default(0),
  /** Anything the model said in words, with no tool call, while solving. */
  notes: z.string().default(""),
  cutOff: z.boolean().default(false),
  /** Batches only: the steps accepted so far, what is wrong with the last batch, and how many
   *  batches in a row have been rejected. */
  accepted: z.array(z.any()).default(() => []),
  open: z.array(z.string()).default(() => []),
  rejected: z.number().default(0),
  /** The blocks proposed to the user, in document order. */
  blocks: z.array(z.any()).default(() => []),
  /** The equations already sent to the document when the write step starts: each step's number and
   *  the id its block was sent with, so the text and headers can be placed beside them. */
  placed: z.array(z.any()).default(() => []),
  /** Estimated dollars, shown in Studio and LangSmith. Charging uses the usage tally. */
  cost: new ReducedValue(z.number().default(0), { reducer: (a: number, b: number) => a + b }),
});

const BuildRunContext = z.looseObject({
  userId: z.number().optional(),
  provider: z.enum(PROVIDERS as [Provider, ...Provider[]]).optional(),
  /** A model key from lib/ai/catalog.ts, e.g. "haiku", "sol" or "flash". */
  model: z.string().optional(),
  effort: z.enum(["low", "medium", "high", "xhigh", "max"]).optional(),
  /** Playground only: also stream what each call sent, its thinking, tool calls and replies. */
  trace: z.boolean().optional(),
  /** Stream each call's thinking to the chat. The playground gets it through `trace`. */
  showThinking: z.boolean().optional(),
});

export interface BuildContextValues {
  userId?: number;
  provider?: Provider;
  model?: string;
  effort?: EffortKey;
  trace?: boolean;
  showThinking?: boolean;
  usage?: UsageTally;
  makeModel?: (choice: ModelChoice, options: { maxTokens: number; showThinking?: boolean }) => ReturnType<typeof createModel>;
}

type State = typeof BuildState.State;
type Config = LangGraphRunnableConfig<z.infer<typeof BuildRunContext>>;

const contextOf = (config: Config) => (config.context ?? {}) as BuildContextValues;
const emit = (config: Config, event: Record<string, unknown>) => config.writer?.(event);
/** An event only the playground wants. */
const traced = (config: Config, event: Record<string, unknown>) => { if (contextOf(config).trace) emit(config, event); };
/** Tells the chat which stage the build is in, for the bar at the top of the panel. `again` marks a
 *  solve that a failed check sent back. */
const progress = (config: Config, stage: "understand" | "solve" | "check" | "write", again = false) =>
  emit(config, { type: "progress", stage, again });

// ─── one model call ────────────────────────────────────────────────────────

type Tool = Parameters<ReturnType<typeof createModel>["bindTools"]>[0][number];

/** Every tool call in a reply, including any whose arguments did not parse: each needs a result. */
function toolUses(reply: AIMessageChunk) {
  return [...(reply.tool_calls ?? []), ...(reply.invalid_tool_calls ?? [])].map((c) => ({
    id: c.id!,
    name: c.name ?? "",
    input: (typeof c.args === "object" && c.args ? c.args : {}) as Record<string, unknown>,
  }));
}

/** The last message as plain text: what the model was newly given in this call. */
function describeLast(messages: BaseMessage[]): string {
  // Tool results arrive as separate messages here; the API receives them as one.
  let from = messages.length - 1;
  while (from > 0 && messages[from].getType() === "tool" && messages[from - 1].getType() === "tool") from--;
  return messages.slice(from).map((m) =>
    typeof m.content === "string"
      ? m.content
      : m.content.map((b) => (b.type === "text" ? (b as { text: string }).text : `[${b.type}]`)).join("\n"),
  ).join("\n");
}

async function ask(
  state: State, config: Config, label: string, system: string, tools: Tool[],
  options: { streamText?: boolean; higherEffort?: boolean } = {},
): Promise<{ reply: AIMessageChunk; cost: number }> {
  const ctx = contextOf(config);
  const chosen = runChoice(ctx);
  // A solve sent back by a failed check runs one effort level up (if the model has one).
  const choice = options.higherEffort ? { ...chosen, effort: nextEffort(findModel(chosen.provider, chosen.model)!, chosen.effort) } : chosen;
  const started = Date.now();
  traced(config, { type: "step", label, system, user: describeLast(state.work) });

  // The playground and the chat ask for the thinking.
  checkBudget(ctx.usage);
  const showThinking = Boolean(ctx.trace || ctx.showThinking);
  const model = (ctx.makeModel ?? createModel)(choice, { maxTokens: MAX_TOKENS, showThinking });
  // Prompt caching: the retry rounds and the write step read the tools and system prompt at a
  // fraction of the price.
  const call = prepareCall(choice.provider, system, state.work as BaseMessage[]);
  const stream = await model.bindTools(providerTools(choice.provider, tools)).stream(call.messages, { ...call.options, signal: config.signal });
  let reply: AIMessageChunk | undefined;
  for await (const chunk of stream) {
    reply = reply ? reply.concat(chunk) : chunk;
    if (options.streamText && chunk.text) emit(config, { type: "text", text: chunk.text });
    const thinking = showThinking ? thinkingText(chunk) : "";
    // The step name is the label up to the call number, e.g. "Step 2: Solve".
    if (thinking) emit(config, { type: "thinking", step: label.split(",")[0], text: thinking });
  }
  if (!reply) throw new Error("The model sent no reply.");

  const tally = newUsageTally();
  const who = {
    provider: choice.provider,
    model: choice.model,
    modelId: modelIdOf(reply, findModel(choice.provider, choice.model)!.id),
  };
  const usage = fromLangChain(reply);
  addCall(tally, who, usage);
  if (ctx.usage) addCall(ctx.usage, who, usage);

  traced(config, {
    type: "step_done",
    stop: stopReason(reply),
    seconds: Math.round((Date.now() - started) / 100) / 10,
    // Tokens served from the prompt cache and tokens written to it, to check caching works.
    input: usage.input,
    output: usage.output,
    cacheRead: usage.cacheRead,
    cacheWrite: usage.cacheWrite,
    // Words already streamed to the chat are not repeated here.
    text: options.streamText ? "" : reply.text,
    tools: toolUses(reply).map((u) => ({ name: u.name, input: u.input })),
  });
  return { reply, cost: tally.cost };
}

const lastReply = (state: State) => state.work[state.work.length - 1] as AIMessageChunk;

/** A cut-off reply can hold a half-written tool call, so it is never used: it is replaced by its
 *  text and the model is told to try again. */
function afterCutOff(state: State, config: Config, note: string): BaseMessage[] {
  const reply = lastReply(state);
  traced(config, { type: "reply", text: note });
  return [...state.work.slice(0, -1), new AIMessage(reply.text || "(continuing)"), new HumanMessage(note)];
}

const toolResult = (id: string, content: string, isError = false) =>
  new ToolMessage({ tool_call_id: id, content, ...(isError ? { status: "error" as const } : {}) });

/** Adds text to the end of the last user message (which may be a string or content blocks). */
function appendToLast(messages: BaseMessage[], extra: string): BaseMessage[] {
  const last = messages[messages.length - 1];
  if (!last || last.getType() !== "human") return [...messages, new HumanMessage(extra)];
  const content = typeof last.content === "string"
    ? `${last.content}\n\n${extra}`
    : [...last.content, { type: "text" as const, text: extra }];
  return [...messages.slice(0, -1), new HumanMessage({ content })];
}

/** A fresh conversation for the next step. */
const newStep = (work: BaseMessage[]) => ({ work, round: 0, nudged: false, stepDone: false });

// ─── step 1: classify ──────────────────────────────────────────────────────

function prepare(state: State, config: Config) {
  progress(config, "understand");
  const last = state.messages[state.messages.length - 1];
  const base = last?.getType() === "human"
    ? [...state.messages.slice(0, -1), new HumanMessage({ content: withImages(withPageContext(last.text, { ...state, mode: "build" }), state.pageImages) })]
    : [...state.messages];
  // Everything from an earlier turn of the same Studio conversation is cleared.
  return { base, ...newStep(base), classification: null, solution: null, solveWork: [], verdict: null, verifyRetries: 0, notes: "", cutOff: false, accepted: [], open: [], rejected: 0, blocks: [], placed: [] };
}

async function classify(state: State, config: Config) {
  const { reply, cost } = await ask(state, config, `Step 1: Classify, call ${state.round + 1}`, classifySystemPrompt(), [CLASSIFY_TOOL]);
  return { work: [...state.work, reply], cost };
}

/** Takes the scenario, problem statement and required results. All three must be there; if they
 *  are still missing after the last round, `understood` stops the build. */
function checkClassify(state: State, config: Config) {
  const reply = lastReply(state);
  const again = (work: BaseMessage[], extra: object = {}) =>
    ({ work, round: state.round + 1, stepDone: state.round + 1 >= MAX_CLASSIFY_ROUNDS, ...extra });

  if (replyEnd(reply) === "cut_off") return again(afterCutOff(state, config, CUT_OFF));

  const uses = toolUses(reply);
  const use = uses.find((u) => u.name === CLASSIFY_TOOL_NAME);
  if (!use) {
    if (state.nudged) return { stepDone: true };
    return again([...state.work, new HumanMessage(`Call ${CLASSIFY_TOOL_NAME} now. It is your only output.`)], { nudged: true });
  }

  const scenario = typeof use.input.scenario === "string" ? use.input.scenario.trim() : "";
  const problemStatement = typeof use.input.problem_statement === "string" ? use.input.problem_statement.trim() : "";
  // An empty list is allowed (nothing to calculate); a missing one is not.
  const list = use.input.required_results;
  const requiredResults = Array.isArray(list)
    ? list.filter((r): r is string => typeof r === "string").map((r) => r.trim()).filter(Boolean)
    : null;
  if (scenario && problemStatement && requiredResults) {
    traced(config, { type: "reply", text: "Accepted." });
    return { classification: { scenario, problemStatement, requiredResults }, stepDone: true };
  }

  const text = `${!scenario ? "The scenario is empty. " : ""}${!problemStatement ? "The problem statement is empty. " : ""}${!requiredResults ? "The required results list is missing. " : ""}Call ${CLASSIFY_TOOL_NAME} again with all three.`;
  traced(config, { type: "reply", text });
  return again([...state.work, ...uses.map((u) => toolResult(u.id, u.name === CLASSIFY_TOOL_NAME ? text : "Unknown tool.", true))]);
}

/** Shows the user what the task was taken to be, and hands it to the next steps. */
function understood(state: State, config: Config) {
  const c = state.classification;
  // Thrown so the chat shows it and LangSmith marks the run as failed.
  if (!c) throw new Error("I couldn't set up the problem from your request, so the build was stopped. Please try again in Build mode.");
  emit(config, { type: "understood", scenario: c.scenario, problem: c.problemStatement });
  const base = appendToLast(state.base as BaseMessage[], formatClassification(c));
  return { base, ...newStep(base) };
}

// ─── step 2: solve ─────────────────────────────────────────────────────────

async function search(use: { input: Record<string, unknown> }, config: Config): Promise<string> {
  const userId = contextOf(config).userId ?? Number(process.env.ALLOWED_CHAT_USER_ID);
  let content: string;
  try {
    const found = await searchDocuments(userId, String(use.input.query ?? ""));
    content = found.length > 0
      ? found.map((r) => `[Document: "${r.fileName}"] ${r.chunkText}`).join("\n\n")
      : "No relevant content found.";
  } catch (err) {
    content = `Search failed: ${err instanceof Error ? err.message : "unknown error"}`;
  }
  traced(config, { type: "reply", text: `Document search:\n${content}` });
  return content;
}

async function solve(state: State, config: Config) {
  progress(config, "solve", state.verifyRetries > 0);
  const { reply, cost } = await ask(state, config, `Step 2: Solve, call ${state.round + 1}`, solveSystemPrompt(), [SOLVE_PROBLEM_TOOL, SEARCH_TOOL], { higherEffort: state.verifyRetries > 0 });
  return { work: [...state.work, reply], cost };
}

async function checkSolve(state: State, config: Config) {
  const reply = lastReply(state);
  const again = (work: BaseMessage[], extra: object = {}) =>
    ({ work, round: state.round + 1, stepDone: state.round + 1 >= MAX_SOLVE_ROUNDS, ...extra });

  if (replyEnd(reply) === "cut_off") return again(afterCutOff(state, config, CUT_OFF), { cutOff: true });

  const uses = toolUses(reply);
  if (uses.length === 0) {
    if (state.solution || state.nudged) return { notes: reply.text, stepDone: true };
    return again(
      [...state.work, new HumanMessage(`Call ${SOLVE_PROBLEM_TOOL_NAME} now. It is your only output. If the request needs no calculation, call it with an empty list.`)],
      { notes: reply.text, nudged: true },
    );
  }

  let solution = state.solution as Solution | null;
  const results: ToolMessage[] = [];
  for (const use of uses) {
    if (use.name === SOLVE_PROBLEM_TOOL_NAME) {
      solution = await evaluateSolution(use.input, state.existingEquations ?? []);
      traced(config, { type: "reply", text: solution.text });
      results.push(toolResult(use.id, solution.text));
    } else if (use.name === SEARCH_TOOL_NAME) {
      results.push(toolResult(use.id, await search(use, config)));
    } else {
      results.push(toolResult(use.id, "Unknown tool.", true));
    }
  }
  const next = again([...state.work, ...results], { solution });
  return solution && solution.problems.length === 0 ? { ...next, stepDone: true } : next;
}

/** Auto: the one call was cut off by the length limit and did not end clean, so the solve step is
 *  done again in batches. The one-call calls are already counted in the usage. */
function switchToBatches(state: State, config: Config) {
  const note = "The problem was too long to solve in one call, so I'm solving it in batches.";
  traced(config, { type: "reply", text: note });
  emit(config, { type: "text", text: `*${note}*\n\n` });
  return { ...newStep(state.base as BaseMessage[]), solution: null, notes: "" };
}

async function solveBatch(state: State, config: Config) {
  progress(config, "solve");
  const { reply, cost } = await ask(state, config, `Step 2: Solve, batch ${state.round + 1}`, solveSystemPrompt("batches"), [ADD_STEPS_TOOL, SEARCH_TOOL]);
  return { work: [...state.work, reply], cost };
}

/** The model adds a few steps per call. Each batch is solved after the ones already accepted. A
 *  batch with problems is not added and is sent again; after MAX_BATCH_REJECTIONS rejections in a
 *  row the last batch is kept with its problems, so the write step reports them as unresolved. */
async function checkBatch(state: State, config: Config) {
  const reply = lastReply(state);
  const accepted = [...(state.accepted as Step[])];
  let { open, rejected } = state;
  let notes = state.notes;
  let finished = false;

  const done = (extra: object) => {
    const stepDone = finished || state.round + 1 >= MAX_BATCH_ROUNDS;
    const solution: Solution | null = accepted.length > 0 || open.length > 0 ? { steps: accepted, problems: open, text: "" } : null;
    return { accepted, open, rejected, notes, round: state.round + 1, stepDone, ...(stepDone ? { solution } : {}), ...extra };
  };

  if (replyEnd(reply) === "cut_off") return done({ work: afterCutOff(state, config, CUT_OFF_BATCH) });

  const uses = toolUses(reply);
  if (uses.length === 0) {
    notes = reply.text;
    if (accepted.length > 0 || state.nudged) {
      finished = true;
      return done({});
    }
    return done({
      nudged: true,
      work: [...state.work, new HumanMessage(`Call ${ADD_STEPS_TOOL_NAME} now. It is your only output. If the request needs no calculation, call it with an empty list and done set to true.`)],
    });
  }

  const results: ToolMessage[] = [];
  for (const use of uses) {
    if (use.name === ADD_STEPS_TOOL_NAME) {
      // replace_from: this batch takes the place of an accepted step and everything after it.
      const from = Number(use.input.replace_from);
      const replacing = Number.isInteger(from) && from >= 1 && from <= accepted.length;
      const base = replacing ? accepted.slice(0, from - 1) : accepted;
      const batch = await evaluateSolution(use.input, state.existingEquations ?? [], {
        accepted: base,
        limit: Math.min(MAX_BATCH_STEPS, MAX_STEPS - base.length),
      });
      traced(config, { type: "reply", text: batch.text });
      results.push(toolResult(use.id, batch.text));
      if (batch.problems.length === 0) {
        accepted.splice(base.length, accepted.length, ...batch.steps);
        rejected = 0;
        open = [];
        if (use.input.done === true || (batch.steps.length === 0 && !replacing) || accepted.length >= MAX_STEPS) finished = true;
      } else {
        rejected++;
        open = batch.problems;
        if (rejected >= MAX_BATCH_REJECTIONS) {
          accepted.splice(base.length, accepted.length, ...batch.steps);
          finished = true;
        }
      }
    } else if (use.name === SEARCH_TOOL_NAME) {
      results.push(toolResult(use.id, await search(use, config)));
    } else {
      results.push(toolResult(use.id, "Unknown tool.", true));
    }
  }
  return done({ work: [...state.work, ...results] });
}

// ─── the check after solving (part of step 2) ──────────────────────────────

/** A separate call that tests the solved steps with check equations the solver runs, so a wrong
 *  formula that still gives a clean number is found before anything is written around it. It is
 *  given the problem and the solved steps, not the solving conversation. */
function startVerify(state: State, config: Config) {
  progress(config, "check");
  emit(config, { type: "text", text: "*Checking the solution…*\n\n" });
  const steps = (state.solution as Solution).steps;
  const base = appendToLast(
    state.base as BaseMessage[],
    `[Step 2 solved the problem. These are the solved steps, in order, with the platform's results. Check them as your instructions say, then call ${REPORT_VERDICT_TOOL_NAME}.\n\n${formatStepsForCheck(steps)}]`,
  );
  return { solveWork: state.work, verdict: null, ...newStep(base) };
}

async function verify(state: State, config: Config) {
  const { reply, cost } = await ask(state, config, `Step 2: Verify, call ${state.round + 1}`, verifySystemPrompt(), [RUN_CHECKS_TOOL, REPORT_VERDICT_TOOL]);
  return { work: [...state.work, reply], cost };
}

/** Runs the check equations it asked for and takes the verdict. A check that never reaches a verdict
 *  is left unconfirmed and the build goes on: it must not stop a build. */
async function checkVerify(state: State, config: Config) {
  const reply = lastReply(state);
  const solution = state.solution as Solution;
  const again = (work: BaseMessage[], extra: object = {}) =>
    ({ work, round: state.round + 1, stepDone: state.round + 1 >= MAX_VERIFY_ROUNDS, ...extra });

  if (replyEnd(reply) === "cut_off") return again(afterCutOff(state, config, CUT_OFF));

  const uses = toolUses(reply);
  if (uses.length === 0) {
    if (state.nudged) return { stepDone: true };
    return again([...state.work, new HumanMessage(`Call ${REPORT_VERDICT_TOOL_NAME} now. It is your only output.`)], { nudged: true });
  }

  const results: ToolMessage[] = [];
  let verdict: Verdict | null = null;
  for (const use of uses) {
    if (use.name === RUN_CHECKS_TOOL_NAME) {
      const text = await evaluateChecks(use.input, solution.steps, state.existingEquations ?? []);
      traced(config, { type: "reply", text });
      results.push(toolResult(use.id, text));
    } else if (use.name === REPORT_VERDICT_TOOL_NAME) {
      const read = readVerdict(use.input);
      if ("error" in read) {
        traced(config, { type: "reply", text: read.error });
        results.push(toolResult(use.id, read.error, true));
      } else {
        verdict = read;
        traced(config, { type: "reply", text: read.passed ? "The check passed." : `The check failed:\n${read.problems.join("\n")}` });
        results.push(toolResult(use.id, "Recorded."));
      }
    } else {
      results.push(toolResult(use.id, "Unknown tool.", true));
    }
  }
  if (verdict) return { verdict, stepDone: true };
  return again([...state.work, ...results]);
}

function afterVerify(state: State) {
  if (!state.stepDone) return "verify";
  const verdict = state.verdict as Verdict | null;
  return verdict && !verdict.passed && state.verifyRetries < MAX_VERIFY_RETRIES ? "retrySolve" : "startWrite";
}

/** The check failed: the solving conversation goes on with what the check found. */
function retrySolve(state: State, config: Config) {
  const verdict = state.verdict as Verdict;
  emit(config, { type: "text", text: "*A check found a problem with the solution. Solving it again…*\n\n" });
  traced(config, { type: "reply", text: `Back to the solve, one effort level higher:\n${verdict.problems.join("\n")}` });
  return {
    ...newStep([...(state.solveWork as BaseMessage[]), new HumanMessage(formatVerdictForSolve(verdict))]),
    verdict: null,
    verifyRetries: state.verifyRetries + 1,
  };
}

// ─── step 3: write ─────────────────────────────────────────────────────────

function startWrite(state: State, config: Config) {
  progress(config, "write");
  const solution = state.solution as Solution | null;
  const steps = solution?.steps ?? [];

  if (solution && steps.length > 0) {
    const n = steps.length;
    const left = solution.problems.length;
    const errors = steps.filter((s) => s.solved.error).length;
    const equations = `${n} equation${n === 1 ? "" : "s"}`;
    emit(config, {
      type: "text",
      text: left === 0
        ? `*Solved ${equations}. Writing the document…*\n\n`
        : errors > 0
          ? `*Wrote ${equations}; ${errors} had ${errors === 1 ? "an error" : "errors"}. Writing the document…*\n\n`
          : `*Solved ${equations}, with ${left} problem${left === 1 ? "" : "s"} left. Writing the document…*\n\n`,
    });
  }

  // The equations go into the document now, solved and checked. The write step then adds the text and
  // headers around them, so the user is not waiting for the whole document before seeing results.
  const stamp = Date.now();
  const placed = steps.map((s, i) => ({ number: s.number, id: `build-${stamp}-eq${i}` }));
  steps.forEach((s, i) => emit(config, { type: "tool_use", id: placed[i].id, name: "equation_block", input: { raw: s.raw } }));
  if (placed.length > 0) emit(config, { type: "apply" });

  const parts: string[] = [];
  if (steps.length > 0) {
    parts.push(WRITE_LEAD, formatSteps(steps));
    if (solution && solution.problems.length > 0) {
      parts.push(`Problems the solver still reports:\n${solution.problems.join("\n")}\nSay plainly in the document that these are unresolved. Do not present them as solved.`);
    }
    const verdict = state.verdict as Verdict | null;
    if (verdict && !verdict.passed) {
      parts.push(`A separate check of these steps found problems that were not fixed:\n${verdict.problems.join("\n")}\nSay plainly in the document that these results could not be confirmed. Do not present them as verified.`);
      emit(config, { type: "text", text: "*A check of the results still found problems, so the document says they are unconfirmed.*\n\n" });
    }
    parts.push("]");
  } else {
    parts.push("[Step 2 found nothing to calculate for this request. Write whatever blocks it needs, or just answer in words.]");
  }
  if (state.notes.trim()) parts.push(`[Notes from step 2: ${state.notes.trim()}]`);

  return { ...newStep(appendToLast(state.base as BaseMessage[], parts.join("\n\n"))), placed };
}

async function write(state: State, config: Config) {
  const { reply, cost } = await ask(state, config, `Step 3: Write, call ${state.round + 1}`, writeSystemPrompt(), [WRITE_DOCUMENT_TOOL], { streamText: true });
  return { work: [...state.work, reply], cost };
}

/** Sends the finished document. The equations are already in it, so only the other blocks are sent,
 *  each beside its equation. The playground and the eval read the whole list from the "document" event. */
function emitBlocks(config: Config, blocks: ProposedBlock[], placed: { number: number; id: string }[]) {
  const stamp = Date.now();
  blocksAroundEquations(blocks, placed).forEach((b, i) =>
    emit(config, { type: "tool_use", id: `build-${stamp}-${i}`, name: b.name, input: b.input }));
  traced(config, { type: "document", blocks: blocks.map((b) => ({ name: b.name, input: b.input })) });
}

function checkWrite(state: State, config: Config) {
  const reply = lastReply(state);
  const steps = (state.solution as Solution | null)?.steps ?? [];
  const again = (work: BaseMessage[], extra: object = {}) =>
    ({ work, round: state.round + 1, stepDone: state.round + 1 >= MAX_WRITE_ROUNDS, ...extra });

  if (replyEnd(reply) === "cut_off") return again(afterCutOff(state, config, CUT_OFF));

  const uses = toolUses(reply);
  if (uses.length === 0) {
    // A plain answer is fine when there was nothing to calculate.
    if (steps.length === 0 || state.nudged) return { stepDone: true };
    return again([...state.work, new HumanMessage(`Call ${WRITE_DOCUMENT_TOOL_NAME} now. It is your only output.`)], { nudged: true });
  }

  const results: ToolMessage[] = [];
  let accepted: ProposedBlock[] | null = null;
  for (const use of uses) {
    if (use.name !== WRITE_DOCUMENT_TOOL_NAME) {
      results.push(toolResult(use.id, "Unknown tool.", true));
      continue;
    }
    const draft = evaluateDocument(use.input, steps);
    if (draft.problems.length === 0) accepted = draft.blocks;
    const text = draft.problems.length
      ? `Problems:\n${draft.problems.join("\n")}\n\nFix them and call ${WRITE_DOCUMENT_TOOL_NAME} again with ALL the blocks.`
      : "No problems. The blocks are added.";
    traced(config, { type: "reply", text });
    results.push(toolResult(use.id, text));
  }
  if (accepted) {
    emitBlocks(config, accepted, state.placed as { number: number; id: string }[]);
    return { blocks: accepted, stepDone: true };
  }
  return again([...state.work, ...results]);
}

/** The model could not produce a valid document. The solved equations are still right, so they are
 *  added with their reasons rather than lose the work, and the user is told. */
function writePlainDocument(state: State, config: Config) {
  const steps = (state.solution as Solution | null)?.steps ?? [];
  const blocks = plainDocument(steps);
  emit(config, { type: "text", text: "\n\n*I couldn't write the full explanation, so I added a short reason for each solved equation.*" });
  emitBlocks(config, blocks, state.placed as { number: number; id: string }[]);
  return { blocks };
}

// ─── the graph ─────────────────────────────────────────────────────────────

function afterSolve(state: State) {
  if (!state.stepDone) return "solve";
  const solution = state.solution as Solution | null;
  if (state.solveMode === "auto" && state.cutOff && (!solution || solution.problems.length > 0)) return "switchToBatches";
  // The check needs solved steps and no solver errors; otherwise the write step reports what is wrong.
  return solution && solution.steps.length > 0 && solution.problems.length === 0 ? "startVerify" : "startWrite";
}

function afterWrite(state: State) {
  if (!state.stepDone) return "write";
  const steps = (state.solution as Solution | null)?.steps ?? [];
  return state.blocks.length === 0 && steps.length > 0 ? "plainDocument" : END;
}

export const documentBuildGraph = new StateGraph(BuildState, BuildRunContext)
  .addNode("prepare", prepare)
  .addNode("classify", classify)
  .addNode("checkClassify", checkClassify)
  .addNode("understood", understood)
  .addNode("solve", solve)
  .addNode("checkSolve", checkSolve)
  .addNode("switchToBatches", switchToBatches)
  .addNode("solveBatch", solveBatch)
  .addNode("checkBatch", checkBatch)
  .addNode("startVerify", startVerify)
  .addNode("verify", verify)
  .addNode("checkVerify", checkVerify)
  .addNode("retrySolve", retrySolve)
  .addNode("startWrite", startWrite)
  .addNode("write", write)
  .addNode("checkWrite", checkWrite)
  .addNode("plainDocument", writePlainDocument)
  .addEdge(START, "prepare")
  .addEdge("prepare", "classify")
  .addEdge("classify", "checkClassify")
  .addConditionalEdges("checkClassify", (s: State) => (s.stepDone ? "understood" : "classify"), ["classify", "understood"])
  .addConditionalEdges("understood", (s: State) => ((s.solveMode as SolveMode | undefined) === "batches" ? "solveBatch" : "solve"), ["solve", "solveBatch"])
  .addEdge("solve", "checkSolve")
  .addConditionalEdges("checkSolve", afterSolve, ["solve", "switchToBatches", "startVerify", "startWrite"])
  .addEdge("startVerify", "verify")
  .addEdge("verify", "checkVerify")
  .addConditionalEdges("checkVerify", afterVerify, ["verify", "retrySolve", "startWrite"])
  .addEdge("retrySolve", "solve")
  .addEdge("switchToBatches", "solveBatch")
  .addEdge("solveBatch", "checkBatch")
  .addConditionalEdges("checkBatch", (s: State) => (s.stepDone ? "startWrite" : "solveBatch"), ["solveBatch", "startWrite"])
  .addEdge("startWrite", "write")
  .addEdge("write", "checkWrite")
  .addConditionalEdges("checkWrite", afterWrite, ["write", "plainDocument", END])
  .addEdge("plainDocument", END)
  .compile()
  // A long batched solve takes far more than LangGraph's default of 25 steps.
  .withConfig({ recursionLimit: 150 });
