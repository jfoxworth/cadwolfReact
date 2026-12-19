// Runs the Document Build graph on saved documents, once per model, and saves what each step did.
// Reads the database, never writes it. See evals/document-build/README.md.
//
//   pnpm tsx --env-file=.env.local scripts/eval-document-build.ts
import { mkdirSync, readFileSync, writeFileSync } from "fs";
import { join } from "path";
import { parseArgs } from "util";
import { awaitAllCallbacks } from "@langchain/core/callbacks/promises";
import { documentBuildGraph } from "@/graphs/documentBuild";
import type { ProposedBlock, Step } from "@/app/api/chat/documentBuild";
import { findModel, fitEffort, isEffort, isProvider, type EffortKey, type Provider } from "@/lib/ai/catalog";
import { availableProviders, createModel, type ModelChoice } from "@/lib/ai/models";
import { newUsageTally } from "@/lib/ai/usage";
import { buildDocumentPageContext } from "@/utils/blockToText";
import { checkPermission } from "@/utils/checkPermission";
import { db } from "@/utils/db";
import { resolveFileRoute } from "@/utils/resolveRoute";
import { componentToBlock } from "@/utils/transformers";

const ROOT = join(process.cwd(), "evals", "document-build");
const DEFAULT_MODELS = [
  "anthropic:haiku", "anthropic:sonnet", "anthropic:opus",
  "openai:luna", "openai:terra", "openai:sol",
  "google:flash", "xai:grok", "deepseek:flash",
].join(",");
const BUILD_TIMEOUT_MS = 20 * 60 * 1000;

interface Entry {
  /** Left out or empty, the build starts from a blank document with the prompt alone. */
  link?: string;
  name?: string;
  prompt?: string;
  expected?: Record<string, string>;
}

interface Input {
  name: string;
  link: string;
  prompt: string;
  expected: Record<string, string>;
  pagePath: string;
  pageContext: string;
  pageImages: string[];
  existingEquations: string[];
}

interface Call {
  label: string;
  sent: string;
  thinking: string;
  replies: string[];
  [key: string]: unknown;
}

type Model = { provider: Provider; model: string };
type Solved = { steps: Step[]; problems: string[] } | null;

const save = (dir: string, file: string, value: unknown) =>
  writeFileSync(join(dir, file), typeof value === "string" ? value : JSON.stringify(value, null, 2));

const slugify = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40);

const csv = (rows: (string | number)[][]) =>
  rows.map((r) => r.map((c) => `"${String(c).replace(/"/g, '""')}"`).join(",")).join("\n") + "\n";

function parseModels(list: string): Model[] {
  const available = availableProviders();
  return list.split(",").map((item) => {
    const [provider, model] = item.trim().split(":");
    if (!isProvider(provider) || !model || !findModel(provider, model)) throw new Error(`Unknown model "${item}".`);
    if (!available.includes(provider)) throw new Error(`There is no API key for "${item}".`);
    return { provider, model };
  });
}

/** What the document page would send with this document open, as app/api/playground/context does. */
async function loadInput(entry: Entry, index: number, userId: number): Promise<Input> {
  const number = String(index + 1).padStart(2, "0");
  if (!entry.link?.trim()) {
    const prompt = entry.prompt?.trim();
    if (!prompt) throw new Error("Give a link, a prompt or both.");
    return {
      name: `${number}-${slugify(entry.name ?? prompt)}`,
      link: "",
      prompt,
      expected: entry.expected ?? {},
      pagePath: "/document/blank",
      pageContext: "",
      pageImages: [],
      existingEquations: [],
    };
  }

  const path = new URL(entry.link, "http://localhost").pathname;
  const [route, ...segments] = path.split("/").filter(Boolean).map(decodeURIComponent);
  if (route !== "document" || segments.length === 0) throw new Error("Not a document link.");

  const found = await resolveFileRoute("document", segments, userId);
  if (!found || found.fileTypeId !== "Document") throw new Error("No document at this link in this database.");
  if (!(await checkPermission(found.id, userId, "view"))) throw new Error("You can't view this document.");

  const file = await db.file.findUniqueOrThrow({ where: { id: found.id }, select: { name: true } });
  const components = await db.component.findMany({
    where: { fileId: found.id, inEdit: 1, deletedAt: null },
    orderBy: { order: "asc" },
  });
  const blocks = components.map(componentToBlock);

  return {
    name: `${number}-${slugify(entry.name ?? file.name)}`,
    link: entry.link,
    prompt: entry.prompt ?? "",
    expected: entry.expected ?? {},
    pagePath: path,
    pageContext: buildDocumentPageContext(blocks, blocks).text,
    pageImages: blocks
      .filter((b) => b.type === "IMAGE")
      .map((b) => (b.definition as { src?: string }).src)
      .filter((src): src is string => !!src),
    existingEquations: blocks
      .filter((b) => b.type === "EQUATION")
      .map((b) => (b.definition as { raw?: string }).raw)
      .filter((raw): raw is string => typeof raw === "string" && raw.trim() !== ""),
  };
}

/** The proposed blocks as readable markdown. Text blocks hold simple HTML. */
function toMarkdown(blocks: ProposedBlock[], steps: Step[]): string {
  const plain = (html: string) =>
    html.replace(/<\/p>|<br\s*\/?>/g, "\n").replace(/<[^>]+>/g, "")
      .replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, "&")
      .trim();
  return blocks.map((b) => {
    if (b.name === "header_block") return `${"#".repeat(b.input.level)} ${b.input.text}`;
    if (b.name === "text_block") return plain(b.input.text);
    if (b.name === "symbolic_equation_block") return `$$${b.input.expression}$$`;
    const step = steps.find((s) => s.raw === b.input.raw);
    return `\`${b.input.raw}\`  → ${step?.solved.summary ?? "not solved"}`;
  }).join("\n\n") + "\n";
}

async function build(input: Input, choice: Model, effort: EffortKey, dir: string) {
  mkdirSync(dir, { recursive: true });
  const usage = newUsageTally();
  const calls: Call[] = [];
  const blocks: ProposedBlock[] = [];
  const messages: string[] = [];
  let classification: unknown = null;
  let solution = null as Solved;
  let plainFallback = false;
  let failure = "";
  const started = Date.now();
  const used = fitEffort(findModel(choice.provider, choice.model)!, effort);

  try {
    const stream = await documentBuildGraph.stream(
      {
        messages: [{ role: "user", content: input.prompt }],
        pagePath: input.pagePath,
        pageContext: input.pageContext,
        pageImages: input.pageImages,
        existingEquations: input.existingEquations,
        solveMode: "one_call",
      },
      {
        streamMode: ["custom", "updates"],
        context: {
          // Only used by document search, which is off (no VOYAGE_API_KEY).
          userId: 0,
          ...choice,
          effort: used,
          usage,
          // `trace` reports each call. `showThinking` builds the model as the chat does, asking
          // for the thinking, so the cost and answers are the app's.
          trace: true,
          showThinking: true,
          makeModel: (c: ModelChoice, o: { maxTokens: number; showThinking?: boolean }) => createModel(c, { maxTokens: o.maxTokens, showThinking: o.showThinking }),
        },
        signal: AbortSignal.timeout(BUILD_TIMEOUT_MS),
        runName: "document build eval",
        tags: [`case:${input.name}`, `model:${choice.provider}:${choice.model}`],
      },
    );

    for await (const [mode, data] of stream as AsyncIterable<["custom" | "updates", Record<string, unknown>]>) {
      if (mode === "updates") {
        for (const [node, update] of Object.entries(data) as [string, Record<string, unknown> | null][]) {
          if (update?.classification) classification = update.classification;
          if (update?.solution) solution = update.solution as Solved;
          // The equations are sent before the text, so the document's order is the state's.
          if (Array.isArray(update?.blocks) && update.blocks.length > 0) blocks.splice(0, blocks.length, ...(update.blocks as ProposedBlock[]));
          if (node === "plainDocument") plainFallback = true;
        }
        continue;
      }
      const { type, ...event } = data;
      const call = calls[calls.length - 1];
      if (type === "step") calls.push({ label: String(event.label), sent: String(event.user), thinking: "", replies: [] });
      else if (type === "step_done" && call) Object.assign(call, event);
      else if (type === "thinking" && call) call.thinking += String(event.text);
      else if (type === "reply" && call) call.replies.push(String(event.text));
      else if (type === "text") messages.push(String(event.text));
    }
  } catch (err) {
    failure = err instanceof Error ? err.message : String(err);
  }

  const of = (step: number) => calls.filter((c) => c.label.startsWith(`Step ${step}`));
  const steps = solution?.steps ?? [];
  const totals = {
    document: input.name,
    provider: choice.provider,
    model: choice.model,
    effort: used,
    status: failure ? "failed" : "finished",
    failure,
    seconds: Math.round((Date.now() - started) / 100) / 10,
    calls: calls.length,
    equations: steps.length,
    unresolved: solution?.problems.length ?? 0,
    plainFallback,
    blocks: blocks.length,
    inputTokens: usage.input,
    cacheReadTokens: usage.cacheRead,
    cacheWriteTokens: usage.cacheWrite,
    outputTokens: usage.output,
    cost: usage.cost,
  };
  save(dir, "1-classify.json", { classification, calls: of(1) });
  save(dir, "2-solve.json", { solution, calls: of(2) });
  save(dir, "3-write.json", { blocks, messages, calls: of(3) });
  save(dir, "document.md", toMarkdown(blocks, steps));
  save(dir, "totals.json", totals);
  return totals;
}

async function main() {
  const { values } = parseArgs({
    options: {
      models: { type: "string", default: DEFAULT_MODELS },
      effort: { type: "string", default: "medium" },
      repeats: { type: "string", default: "1" },
      parallel: { type: "string", default: "3" },
      "max-dollars": { type: "string", default: "15" },
      only: { type: "string" },
    },
  });
  const models = parseModels(values.models);
  const effort = values.effort;
  if (!isEffort(effort)) throw new Error(`Unknown effort "${effort}".`);
  const positive = (name: string, text: string) => {
    const n = Number(text);
    if (!(n > 0)) throw new Error(`--${name} must be a number above zero.`);
    return n;
  };
  const repeats = Math.ceil(positive("repeats", values.repeats));
  const parallel = Math.ceil(positive("parallel", values.parallel));
  const maxDollars = positive("max-dollars", values["max-dollars"]);
  const userId = Number(process.env.ALLOWED_CHAT_USER_ID);
  if (!userId) throw new Error("ALLOWED_CHAT_USER_ID is not set. Run with --env-file=.env.local.");

  // Document search would send other documents' text to every company tested.
  delete process.env.VOYAGE_API_KEY;

  const entries = JSON.parse(readFileSync(join(ROOT, "documents.json"), "utf-8")) as Entry[];
  if (!Array.isArray(entries) || entries.length === 0) throw new Error("Add your documents to evals/document-build/documents.json.");

  const run = join(ROOT, "results", new Date().toISOString().replace(/[:.]/g, "-"));
  mkdirSync(run, { recursive: true });

  // Each document is read once, so every model gets the same input.
  const rows: (string | number)[][] = [[
    "document", "model", "repeat", "status", "seconds", "calls", "equations", "unresolved",
    "plain fallback", "input tokens", "output tokens", "cost", "failure",
  ]];
  const inputs: Input[] = [];
  // --only 2 runs just the second entry of documents.json.
  const only = values.only === undefined ? null : Number(values.only);
  if (only !== null && !(Number.isInteger(only) && only >= 1 && only <= entries.length)) {
    throw new Error(`--only must be a number from 1 to ${entries.length}.`);
  }
  for (const [i, entry] of entries.entries()) {
    if (only !== null && i + 1 !== only) continue;
    try {
      const input = await loadInput(entry, i, userId);
      mkdirSync(join(run, input.name), { recursive: true });
      save(join(run, input.name), "input.json", input);
      inputs.push(input);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      console.error(`Document ${i + 1} (${entry.link || "no link"}): ${message}`);
      rows.push([entry.name ?? (entry.link || `entry ${i + 1}`), "", "", "not loaded", "", "", "", "", "", "", "", "", message]);
      save(run, "summary.csv", csv(rows));
    }
  }

  const jobs = inputs.flatMap((input) =>
    models.flatMap((model) => Array.from({ length: repeats }, (_, r) => ({ input, model, repeat: r + 1 }))),
  );
  console.log(`${inputs.length} documents × ${models.length} models × ${repeats} = ${jobs.length} builds. Results: ${run}`);

  let spent = 0;
  let next = 0;
  const worker = async () => {
    while (next < jobs.length) {
      if (spent >= maxDollars) return;
      const { input, model, repeat } = jobs[next++];
      const folder = `${model.provider}-${model.model}${repeats > 1 ? `-run${repeat}` : ""}`;
      const t = await build(input, model, effort, join(run, input.name, folder));
      spent += t.cost;
      rows.push([
        t.document, `${t.provider}:${t.model}`, repeat, t.status, t.seconds, t.calls, t.equations, t.unresolved,
        t.plainFallback ? "yes" : "no", t.inputTokens, t.outputTokens, t.cost.toFixed(4), t.failure,
      ]);
      // Rewritten after every build, so a stopped run keeps its summary.
      save(run, "summary.csv", csv(rows));
      console.log(`${t.document}  ${t.provider}:${t.model}  ${t.status}  ${t.seconds}s  $${t.cost.toFixed(4)}  (total $${spent.toFixed(2)})`);
    }
  };
  await Promise.all(Array.from({ length: parallel }, worker));
  if (next < jobs.length) console.log(`Stopped at the $${maxDollars} limit with ${jobs.length - next} builds not run.`);
}

main()
  .catch((err) => {
    console.error(err instanceof Error ? err.message : err);
    process.exitCode = 1;
  })
  .finally(async () => {
    await awaitAllCallbacks(); // sends any LangSmith traces still waiting
    await db.$disconnect();
  });
