// Grades a run made by eval-document-build.ts: code checks the expected answers, then a judge
// model rates the method and the explanation. See evals/document-build/README.md.
//
//   pnpm tsx --env-file=.env.local scripts/eval-document-build-grade.ts <results folder>
import { existsSync, readFileSync, readdirSync, writeFileSync } from "fs";
import { join } from "path";
import { parseArgs } from "util";
import { HumanMessage } from "@langchain/core/messages";
import { awaitAllCallbacks } from "@langchain/core/callbacks/promises";
import { solvePartEquations } from "@/agents/solvePartDocument";
import type { Step } from "@/app/api/chat/documentBuild";
import { withImages } from "@/graphs/chatContext";
import { findModel, fitEffort, isEffort, isProvider } from "@/lib/ai/catalog";
import { createModel, prepareCall, providerTools } from "@/lib/ai/models";
import { addCall, fromLangChain, newUsageTally } from "@/lib/ai/usage";

/** Relative difference within which a number matches. */
const TOLERANCE = 0.01;

const GRADE_TOOL = {
  name: "grade",
  description: "Give your grade of the document.",
  input_schema: {
    type: "object" as const,
    properties: {
      answers: { type: "number", description: "1-5: every result asked for is present and correct." },
      method: { type: "number", description: "1-5: the equations, assumptions and units are sound." },
      explanation: { type: "number", description: "1-5: an engineer can follow the problem and why each equation is there." },
      acceptable: { type: "boolean", description: "True only if an engineer could use this document: correct results by a sound method." },
      problems: { type: "array", items: { type: "string" }, description: "Each specific error or omission. Empty if none." },
    },
    required: ["answers", "method", "explanation", "acceptable", "problems"],
  },
};

const SYSTEM = `You grade an engineering calculation document that software produced from a user's request.
Work out the correct answers yourself from the request, the original document and its images before you read the produced one. If expected answers are given, treat them as correct.
The equations and their values were solved by the platform's solver: the arithmetic is right, but the equations, inputs and units chosen may be wrong. Text must not claim more than the equations show.
Submit your grade with the grade tool.`;

const read = <T>(file: string) => JSON.parse(readFileSync(file, "utf-8")) as T;
const folders = (dir: string) => readdirSync(dir, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name);
const csv = (rows: (string | number)[][]) =>
  rows.map((r) => r.map((c) => `"${String(c).replace(/"/g, '""')}"`).join(",")).join("\n") + "\n";

/** Looks for each expected value among the solved values. The solver does the unit handling: a
 *  matching value divided by the expected one is 1 with no unit. */
async function checkExpected(equations: string[], steps: Step[], expected: Record<string, string>) {
  const names = steps.filter((s) => !s.solved.error).map((s) => s.raw.split("=")[0].trim());
  const out: { quantity: string; expected: string; found: string | null }[] = [];
  for (const [quantity, value] of Object.entries(expected)) {
    const lines = [
      ...equations,
      `expected_value = ${value}`,
      ...names.map((name, i) => `match_${i} = ${name} / expected_value`),
    ];
    const solved = await solvePartEquations(lines.map((raw, index) => ({ index, raw })), []);
    const error = solved[equations.length]?.error;
    if (error) throw new Error(`Expected value "${value}" for "${quantity}" can't be read: ${error}`);
    const ratios = solved.slice(equations.length + 1);
    const at = ratios.findIndex((r) =>
      r.solution && !r.solution.units &&
      Object.values(r.solution.real).some((v) => Math.abs(v - 1) <= TOLERANCE),
    );
    out.push({ quantity, expected: value, found: at >= 0 ? names[at] : null });
  }
  return out;
}

async function main() {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      judge: { type: "string", default: "anthropic:opus" },
      effort: { type: "string", default: "medium" },
      parallel: { type: "string", default: "3" },
      "max-dollars": { type: "string", default: "10" },
    },
  });
  const run = positionals[0];
  if (!run || !existsSync(run)) throw new Error("Give the results folder of a run.");
  const [provider, model] = values.judge.split(":");
  if (!isProvider(provider) || !findModel(provider, model)) throw new Error(`Unknown judge "${values.judge}".`);
  if (!isEffort(values.effort)) throw new Error(`Unknown effort "${values.effort}".`);
  const effort = fitEffort(findModel(provider, model)!, values.effort);
  const parallel = Math.ceil(Number(values.parallel));
  const maxDollars = Number(values["max-dollars"]);
  if (!(parallel > 0) || !(maxDollars > 0)) throw new Error("--parallel and --max-dollars must be above zero.");

  const jobs = folders(run).flatMap((doc) => folders(join(run, doc)).map((build) => ({ doc, build })));
  const rows: (string | number)[][] = [[
    "document", "model", "status", "expected found", "answers", "method", "explanation", "acceptable", "problems", "judge cost",
  ]];
  let spent = 0;
  let next = 0;

  const grade = async (doc: string, build: string) => {
    const dir = join(run, doc, build);
    if (!existsSync(join(dir, "totals.json"))) return;
    const input = read<{
      prompt: string; pageContext: string; pageImages: string[]; existingEquations: string[];
      expected: Record<string, string>;
    }>(join(run, doc, "input.json"));
    const totals = read<{ status: string; failure: string }>(join(dir, "totals.json"));
    if (totals.status !== "finished") {
      rows.push([doc, build, totals.status, "", "", "", "", "no", totals.failure, "0"]);
      return;
    }

    const { solution } = read<{ solution: { steps: Step[] } | null }>(join(dir, "2-solve.json"));
    let found = "";
    try {
      const checks = await checkExpected(input.existingEquations, solution?.steps ?? [], input.expected);
      if (checks.length) found = `${checks.filter((c) => c.found).length}/${checks.length}`;
      writeFileSync(join(dir, "expected-check.json"), JSON.stringify(checks, null, 2));
    } catch (err) {
      found = err instanceof Error ? err.message : String(err);
    }

    // The judge is not told which model wrote the document.
    const text = [
      `The user's request:\n${input.prompt || "(none: the document states what is wanted)"}`,
      `The original document:\n${input.pageContext || "(empty)"}`,
      Object.keys(input.expected).length ? `Expected answers:\n${JSON.stringify(input.expected, null, 2)}` : "",
      `The produced additions to the document:\n${readFileSync(join(dir, "document.md"), "utf-8")}`,
    ].filter(Boolean).join("\n\n---\n\n");

    const llm = createModel({ provider, model, effort }, { maxTokens: 16000 });
    const call = prepareCall(provider, SYSTEM, [new HumanMessage({ content: withImages(text, input.pageImages) })], { cache: false });
    const reply = await llm.bindTools(providerTools(provider, [GRADE_TOOL])).invoke(call.messages, {
      ...call.options, runName: "document build grade", signal: AbortSignal.timeout(10 * 60 * 1000),
    });
    const tally = newUsageTally();
    addCall(tally, { provider, model, modelId: findModel(provider, model)!.id }, fromLangChain(reply as never));
    spent += tally.cost;

    const g = (reply as { tool_calls?: { name: string; args: Record<string, unknown> }[] })
      .tool_calls?.find((c) => c.name === GRADE_TOOL.name)?.args;
    if (!g) throw new Error("The judge gave no grade.");
    writeFileSync(join(dir, `grade-${provider}-${model}.json`), JSON.stringify(g, null, 2));
    rows.push([
      doc, build, totals.status, found, Number(g.answers), Number(g.method), Number(g.explanation),
      g.acceptable === true ? "yes" : "no", Array.isArray(g.problems) ? g.problems.join(" | ") : "", tally.cost.toFixed(4),
    ]);
  };

  const out = join(run, `grades-${provider}-${model}.csv`);
  const worker = async () => {
    while (next < jobs.length && spent < maxDollars) {
      const { doc, build } = jobs[next++];
      try {
        await grade(doc, build);
        console.log(`${doc}  ${build}  graded  (total $${spent.toFixed(2)})`);
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        console.error(`${doc}  ${build}: ${message}`);
        rows.push([doc, build, "not graded", "", "", "", "", "", message, ""]);
      }
      writeFileSync(out, csv(rows));
    }
  };
  await Promise.all(Array.from({ length: parallel }, worker));
  if (next < jobs.length) console.log(`Stopped at the $${maxDollars} limit with ${jobs.length - next} builds not graded.`);
  console.log(`Grades: ${out}`);
}

main()
  .catch((err) => {
    console.error(err instanceof Error ? err.message : err);
    process.exitCode = 1;
  })
  .finally(() => awaitAllCallbacks());
