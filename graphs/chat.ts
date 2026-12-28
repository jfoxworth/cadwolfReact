// The chat assistant on every page (Build mode on a Document page is separate: documentBuild.ts).
//
//   prepare -> model -> serverTools -> model            (the model looked something up)
//                    -> continueReply -> model          (the reply hit the length limit)
//                    -> proposeEdits -> end             (edits for the browser to apply)
//                    -> end
//
// While it runs it writes the events the chat panel reads ({type: "text"}, {type: "tool_use"})
// to the "custom" stream.
import { AIMessage, HumanMessage, ToolMessage, type AIMessageChunk, type BaseMessage } from "@langchain/core/messages";
import { END, MessagesValue, ReducedValue, START, StateGraph, StateSchema, type LangGraphRunnableConfig } from "@langchain/langgraph";
import { z } from "zod";
import {
  TOOLS_BY_PAGE_TYPE, SEARCH_TOOL_NAME, READ_DOCUMENT_TOOL_NAME, READ_PART_TREE_TOOL_NAME,
  getPartTreeTools, getDocumentTools,
} from "@/app/api/chat/tools";
import { getSystemPrompt } from "@/app/api/chat/systemPrompt";
import { createModel, prepareCall, providerTools, type ModelChoice } from "@/lib/ai/models";
import { modelIdOf, replyEnd } from "@/lib/ai/reply";
import { addCall, checkBudget, fromLangChain, newUsageTally, type UsageTally } from "@/lib/ai/usage";
import { PROVIDERS, findModel, runChoice, type EffortKey, type Provider } from "@/lib/ai/catalog";
import { searchDocuments } from "@/utils/searchEmbeddings";
import { readDocumentForChat } from "@/utils/readDocument";
import { readPartTreeForChat } from "@/utils/readPartTree";
import { derivePageType, withImages, withPageContext } from "./chatContext";

const MAX_TOKENS = 16000;
// A request asking for a lot of content can run past MAX_TOKENS before finishing, and a model can
// keep looking things up. Both are continued automatically, this many times at most.
export const MAX_CONTINUATIONS = 3;
// OpenAI's models send one edit and wait to hear back before the next, so they are asked again
// until they stop, this many times at most. The others send all their edits in one reply.
const ONE_EDIT_AT_A_TIME = new Set(["openai"]);
export const MAX_EDIT_ROUNDS = 12;

// Tools run here, with the result fed back to the model. Every other tool is a proposed edit that
// the browser applies.
const SERVER_TOOL_NAMES = new Set<string>([SEARCH_TOOL_NAME, READ_DOCUMENT_TOOL_NAME, READ_PART_TREE_TOOL_NAME]);

const ChatState = new StateSchema({
  messages: MessagesValue,
  pagePath: z.string().optional(),
  pageContext: z.string().optional(),
  pageImages: z.array(z.string()).optional(),
  selectedBlockContext: z.string().optional(),
  mode: z.string().optional(),
  readOnly: z.boolean().optional(),
  /** Continuations used so far in this turn. */
  attempt: z.number().default(0),
  /** Times the model has been told its edits were proposed, in this turn. */
  editRounds: z.number().default(0),
  /** Estimated dollars, shown in Studio and LangSmith. Charging uses the usage tally. */
  cost: new ReducedValue(z.number().default(0), { reducer: (a: number, b: number) => a + b }),
});

// Set per run, not saved in the graph's state. Loose, so the app can also pass objects Studio
// has no use for (the usage tally, and a stand-in model in tests).
const ChatRunContext = z.looseObject({
  userId: z.number().optional(),
  provider: z.enum(PROVIDERS as [Provider, ...Provider[]]).optional(),
  /** A model key from lib/ai/catalog.ts, e.g. "haiku", "sol" or "flash". */
  model: z.string().optional(),
  effort: z.enum(["low", "medium", "high", "xhigh", "max"]).optional(),
});

export interface ChatContextValues {
  userId?: number;
  provider?: Provider;
  model?: string;
  effort?: EffortKey;
  usage?: UsageTally;
  makeModel?: (choice: ModelChoice, options: { maxTokens: number }) => ReturnType<typeof createModel>;
}

type State = typeof ChatState.State;
type Config = LangGraphRunnableConfig<z.infer<typeof ChatRunContext>>;

const contextOf = (config: Config) => (config.context ?? {}) as ChatContextValues;
const lastReply = (messages: BaseMessage[]) => messages[messages.length - 1] as AIMessageChunk;
/** Every tool call in a reply, including any the length limit cut short: each needs a result. */
const allCalls = (reply: AIMessageChunk) => [...(reply.tool_calls ?? []), ...(reply.invalid_tool_calls ?? [])];

/** The ids of tool calls whose arguments the length limit cut off. */
function cutShortIds(reply: AIMessageChunk): Set<string | undefined> {
  const complete = (args: string) => {
    try { JSON.parse(args); return true; } catch { return false; }
  };
  if (replyEnd(reply) !== "cut_off") return new Set();
  return new Set((reply.tool_call_chunks ?? []).filter((c) => !complete(c.args ?? "")).map((c) => c.id));
}

function toolsFor(pageType: string, mode: string | undefined, readOnly?: boolean) {
  return pageType === "part-tree" ? getPartTreeTools(mode)
    // A document that is not checked out gets Overview's read-only tools, whatever the mode.
    : pageType === "document" ? getDocumentTools(readOnly ? "overview" : mode)
    : (TOOLS_BY_PAGE_TYPE[pageType] ?? []);
}

/** Adds the page the user is on, and what is on it, to their latest message. */
function prepare(state: State) {
  const last = state.messages[state.messages.length - 1];
  if (!last || last.getType() !== "human") return { attempt: 0, editRounds: 0 };
  const content = withImages(withPageContext(last.text, state), state.pageImages);
  // Same id, so this replaces the message rather than adding one.
  return { attempt: 0, editRounds: 0, messages: [new HumanMessage({ id: last.id, content })] };
}

async function callModel(state: State, config: Config) {
  const ctx = contextOf(config);
  checkBudget(ctx.usage);
  const choice = runChoice(ctx);
  const pageType = derivePageType(state.pagePath);
  const model = (ctx.makeModel ?? createModel)(choice, { maxTokens: MAX_TOKENS });

  let reply: AIMessageChunk | undefined;
  const tools = providerTools(choice.provider, toolsFor(pageType, state.mode, state.readOnly));
  const call = prepareCall(choice.provider, getSystemPrompt(pageType), state.messages);
  // Some companies reject an empty tool list.
  const bound = tools.length > 0 || choice.provider === "anthropic" ? model.bindTools(tools) : model;
  const stream = await bound.stream(call.messages, { ...call.options, signal: config.signal });
  for await (const chunk of stream) {
    reply = reply ? reply.concat(chunk) : chunk;
    if (chunk.text) config.writer?.({ type: "text", text: chunk.text });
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

  // Server-run tools are announced too, so they show in the transcript like any other call.
  const halfWritten = cutShortIds(reply);
  for (const call of reply.tool_calls ?? []) {
    // LangChain fills in what it can from a half-written call; never pass that on as an edit.
    config.writer?.({ type: "tool_use", id: call.id, name: call.name, input: halfWritten.has(call.id) ? {} : call.args });
  }
  return { messages: [reply], cost: tally.cost };
}

function afterModel(state: State) {
  const reply = lastReply(state.messages);
  if (allCalls(reply).some((c) => SERVER_TOOL_NAMES.has(c.name ?? ""))) {
    return state.attempt >= MAX_CONTINUATIONS ? "lookupLimit" : "serverTools";
  }
  if (replyEnd(reply) === "cut_off") return state.attempt >= MAX_CONTINUATIONS ? "outOfRoom" : "continueReply";
  return allCalls(reply).length > 0 ? "proposeEdits" : END;
}

async function runServerTool(name: string, args: Record<string, unknown>, userId: number): Promise<string> {
  if (name === SEARCH_TOOL_NAME) {
    try {
      const results = await searchDocuments(userId, (args.query as string | undefined) ?? "");
      return results.length > 0
        ? results.map((r) => `[Document: "${r.fileName}"] ${r.chunkText}`).join("\n\n")
        : "No relevant content found.";
    } catch (err) {
      return `Search failed: ${err instanceof Error ? err.message : "unknown error"}`;
    }
  }
  const fileId = Number(args.fileId);
  if (name === READ_DOCUMENT_TOOL_NAME) {
    try {
      return Number.isFinite(fileId) ? await readDocumentForChat(fileId, userId) : "That id isn't a valid document id.";
    } catch (err) {
      return `Couldn't read that document: ${err instanceof Error ? err.message : "unknown error"}`;
    }
  }
  if (name === READ_PART_TREE_TOOL_NAME) {
    try {
      return Number.isFinite(fileId) ? await readPartTreeForChat(fileId, userId) : "That id isn't a valid part tree id.";
    } catch (err) {
      return `Couldn't read that part tree: ${err instanceof Error ? err.message : "unknown error"}`;
    }
  }
  // A proposed edit in the same reply as a lookup: the browser applies it, but the API still
  // wants a result for it before the conversation can continue.
  return "Proposed to the user for review.";
}

async function serverTools(state: State, config: Config) {
  const userId = contextOf(config).userId ?? Number(process.env.ALLOWED_CHAT_USER_ID);
  const results: ToolMessage[] = [];
  for (const call of allCalls(lastReply(state.messages))) {
    const args = typeof call.args === "object" && call.args ? call.args : {};
    results.push(new ToolMessage({ tool_call_id: call.id!, name: call.name, content: await runServerTool(call.name ?? "", args, userId) }));
  }
  return { messages: results, attempt: state.attempt + 1 };
}

/** Continues with a fresh turn rather than resuming mid-reply: a tool call cut off partway cannot
 *  be spliced back together. The cut-off reply is replaced by its text alone, because its tool
 *  calls were already sent to the browser. */
function continueReply(state: State) {
  const reply = lastReply(state.messages);
  const proposed = allCalls(reply).map((c) => c.name).join(", ");
  return {
    attempt: state.attempt + 1,
    messages: [
      new AIMessage({ id: reply.id, content: reply.text || "(continuing)" }),
      new HumanMessage(`[You were cut off by a length limit before finishing. So far in this response you already proposed: ${proposed || "nothing yet"}. Continue the same task — don't repeat those, just pick up with whatever you haven't gotten to yet.]`),
    ],
  };
}

/** Closes each proposed edit with a result, so a conversation kept in Studio can go on. */
function proposeEdits(state: State) {
  return {
    editRounds: state.editRounds + 1,
    messages: allCalls(lastReply(state.messages)).map(
      (call) => new ToolMessage({ tool_call_id: call.id!, name: call.name, content: "Proposed to the user for review." }),
    ),
  };
}

function afterEdits(state: State, config: Config) {
  const askAgain = ONE_EDIT_AT_A_TIME.has(runChoice(contextOf(config)).provider);
  return askAgain && state.editRounds < MAX_EDIT_ROUNDS ? "model" : END;
}

function lookupLimit(_state: State, config: Config) {
  config.writer?.({ type: "text", text: "\n\n*(Reached this turn's lookup limit — try asking again if you still need more.)*" });
  return {};
}

function outOfRoom(_state: State, config: Config) {
  config.writer?.({ type: "text", text: "\n\n*(Ran out of room to finish this in one go — here's what I've added so far; ask me to continue for the rest.)*" });
  return {};
}

export const chatGraph = new StateGraph(ChatState, ChatRunContext)
  .addNode("prepare", prepare)
  .addNode("model", callModel)
  .addNode("serverTools", serverTools)
  .addNode("continueReply", continueReply)
  .addNode("proposeEdits", proposeEdits)
  .addNode("lookupLimit", lookupLimit)
  .addNode("outOfRoom", outOfRoom)
  .addEdge(START, "prepare")
  .addEdge("prepare", "model")
  .addConditionalEdges("model", afterModel, ["serverTools", "continueReply", "proposeEdits", "lookupLimit", "outOfRoom", END])
  .addEdge("serverTools", "model")
  .addEdge("continueReply", "model")
  .addConditionalEdges("proposeEdits", afterEdits, ["model", END])
  .addEdge("lookupLimit", END)
  .addEdge("outOfRoom", END)
  .compile()
  // Two steps for every round of edits, so more than LangGraph's default of 25.
  .withConfig({ recursionLimit: 60 });
