// Build mode on a Document page works in three steps instead of one:
//
//   1. Classify (prompts/document-classify.md). The model reads the request and the document and
//      submits classify_request: a scenario (what job the next steps are doing and what they are
//      being given), a problem statement (the problem, its inputs and the expected result) and
//      the required results (the minimum that must be found, not a limit on what is solved).
//      All are added to the end of the user's message, which already holds the document, so the
//      next two steps receive them. If this step fails, the build stops and asks the user to
//      try again.
//   2. Solve (prompts/document-solve.md + the platform reference). The model's only job is the
//      mathematics: it submits the equations with solve_problem. They are solved here, on the
//      server, and the results and errors go back to it until they are clean or
//      the rounds run out. Nothing reaches the user's document in this step.
//      The equations are then checked by a separate call (prompts/document-verify.md), still part
//      of step 2: it tests the results with check equations that the same solver runs, and reports
//      whether the numbers are right and the required results were found. If not, the findings go
//      back to the solving conversation once, at a higher effort. The check equations are never
//      added to the document.
//   3. Write (prompts/document-write.md + the platform reference). A separate call is given the
//      solved equations and writes the document around them with write_document: headers, text,
//      symbolic equations, and each solved equation placed by step number, so this step cannot
//      change a number. Code checks every step appears once, in order. The blocks are then sent to
//      the browser as ordinary block proposals, so applying, re-solving and Undo work as before.
//
// The order these happen in is the graph in graphs/documentBuild.ts. This file holds the tools, the
// checks and the prompts.
//
// This is the same split the part agent uses (agents/partAgent.ts) and it reuses its solver call
// and its checks. See app/ai/document/page.tsx for the picture.
import { readFileSync } from "fs";
import { join } from "path";
import type Anthropic from "@anthropic-ai/sdk";
import { solvePartEquations, type SolvedEquation } from "@/agents/solvePartDocument";
import { STEP_ROLES, type StepRole } from "@/agents/partAgentTools";
import { textToHtml } from "@/agents/writeDesignDocument";

export const CLASSIFY_TOOL_NAME = "classify_request";
export const SOLVE_PROBLEM_TOOL_NAME = "solve_problem";
export const ADD_STEPS_TOOL_NAME = "add_steps";
export const WRITE_DOCUMENT_TOOL_NAME = "write_document";
export const RUN_CHECKS_TOOL_NAME = "run_checks";
export const REPORT_VERDICT_TOOL_NAME = "report_verdict";

export const MAX_CLASSIFY_ROUNDS = 2;
export const MAX_SOLVE_ROUNDS = 2;
// Batches solve method (see runSolveBatches): the model adds a few steps per call.
export const MAX_BATCH_ROUNDS = 30;
export const MAX_BATCH_STEPS = 25;
export const MAX_BATCH_REJECTIONS = 3;
export const MAX_WRITE_ROUNDS = 2;
// The check: calls to run check equations, then the verdict. A failed check sends the findings back to
// the solving step this many times.
export const MAX_VERIFY_ROUNDS = 4;
export const MAX_VERIFY_RETRIES = 1;
const MAX_CHECKS = 30;
export const MAX_STEPS = 120;
const MAX_BLOCKS = 300;
export const MAX_TOKENS = 16000;

// ─── tools ──────────────────────────────────────────────────────────────────

export const CLASSIFY_TOOL: Anthropic.Tool = {
  name: CLASSIFY_TOOL_NAME,
  description:
    "Set the task up for the steps after you. Give the scenario, the problem statement and the required results. Do not solve anything and do not write any of the document.",
  input_schema: {
    type: "object",
    properties: {
      scenario: {
        type: "string",
        description:
          "One or two sentences addressed to the next steps (\"You are ...\") saying what job they are doing and what the problem statement and the document are for in it.",
      },
      problem_statement: {
        type: "string",
        description:
          "The task in plain prose: the problem, the inputs it gives (values and units as stated), and the expected result. Self-contained. No solution.",
      },
      required_results: {
        type: "array",
        items: { type: "string" },
        description:
          "Every result the request or the document asks to have found, one short plain phrase each, such as \"maximum stress\". This is the minimum the next step must solve, not a limit. Names of results only: no values or equations. An empty list only if there is nothing to calculate.",
      },
    },
    required: ["scenario", "problem_statement", "required_results"],
  },
};

/** One step of the solve, as the model writes it. Shared by solve_problem and add_steps. */
const STEP_ITEM_SCHEMA = {
  type: "object",
  properties: {
    raw: { type: "string", description: "`name = expression` in the platform's syntax." },
    role: {
      type: "string",
      enum: [...STEP_ROLES],
      description:
        "given: a value stated in the problem or an assumption. choice: a decision such as a material or a size. calculation: worked out from earlier steps. output: a final result the user asked for.",
    },
    why: {
      type: "string",
      description:
        "One or two plain sentences, the way an engineer would explain it to a colleague: where a given comes from, why a choice was made, what a calculation finds. The next step turns these into the explanation a person reads.",
    },
  },
  required: ["raw", "why"],
};

export const SOLVE_PROBLEM_TOOL: Anthropic.Tool = {
  name: SOLVE_PROBLEM_TOOL_NAME,
  description:
    "Submit the mathematics for the request: its equations in the order they must be solved, each with its reason. They are solved and the results and errors come back. If anything is wrong, fix it and call this again with the WHOLE list. When nothing is wrong the list is accepted and you are done. If the request needs no calculation (a question, a note, a heading), call this with an empty list. Do not write headings or prose here.",
  input_schema: {
    type: "object",
    properties: {
      steps: {
        type: "array",
        description: "Every equation the request needs, one per step, in the order they must be solved. Empty if none.",
        items: STEP_ITEM_SCHEMA,
      },
    },
    required: ["steps"],
  },
};

/** The batches solve method's tool: the model adds a few steps per call and sees the results before the next call. */
export const ADD_STEPS_TOOL: Anthropic.Tool = {
  name: ADD_STEPS_TOOL_NAME,
  description:
    `Add the next equations of the mathematics for the request, each with its reason, in the order they must be solved. At most ${MAX_BATCH_STEPS} steps per call. A small problem fits in one call: send every equation and set done to true. They are solved after the equations already accepted, and the results and errors come back before you write the next ones. If anything is wrong the batch is not added: fix it and send that batch again. If an accepted step turns out to be wrong without giving an error, set replace_from to its step number: that step and every step after it are discarded and this batch takes their place. Set done to true when everything the request needs is solved. If the request needs no calculation (a question, a note, a heading), call this with an empty list and done set to true. Do not write headings or prose here.`,
  input_schema: {
    type: "object",
    properties: {
      steps: {
        type: "array",
        description: `The next equations, one per step, in the order they must be solved. At most ${MAX_BATCH_STEPS}. Empty if none.`,
        items: STEP_ITEM_SCHEMA,
      },
      done: {
        type: "boolean",
        description: "True when, with this batch, everything the request needs is solved and nothing more will be added.",
      },
      replace_from: {
        type: "integer",
        description: "Only to correct an accepted step that is wrong without giving an error. The number of the first step to replace: it and every step after it are discarded, and this batch is numbered from there. Write again every later step you still need.",
      },
    },
    required: ["steps"],
  },
};

export const WRITE_DOCUMENT_TOOL: Anthropic.Tool = {
  name: WRITE_DOCUMENT_TOOL_NAME,
  description:
    "Write the blocks to add to the document, in display order: headers, text, symbolic equations, and each solved calculation step placed once as an equation block. If something is wrong the problems are returned; fix them and call this again with ALL the blocks.",
  input_schema: {
    type: "object",
    properties: {
      blocks: {
        type: "array",
        description: "All the blocks to add, in display order.",
        items: {
          type: "object",
          properties: {
            type: { type: "string", enum: ["header", "text", "symbolic", "equation"] },
            text: { type: "string", description: "header: the heading. text: plain prose (no HTML or markdown); a blank line starts a new paragraph." },
            level: { type: "number", description: "header only: 1-4. Default 2." },
            latex: { type: "string", description: "symbolic only: a LaTeX expression, for a formula shown but not solved, e.g. \"\\\\sigma = \\\\frac{F}{A}\"." },
            step: { type: "number", description: "equation only: the number of the solved step to show here, as listed." },
          },
          required: ["type"],
        },
      },
    },
    required: ["blocks"],
  },
};

export const RUN_CHECKS_TOOL: Anthropic.Tool = {
  name: RUN_CHECKS_TOOL_NAME,
  description:
    "Run check equations. They are solved after every solved step, so they can use any variable the steps define, and their values come back. Nothing here is added to the document. Call it as many times as you need, then call report_verdict.",
  input_schema: {
    type: "object",
    properties: {
      checks: {
        type: "array",
        description: "Check equations, one per item.",
        items: {
          type: "object",
          properties: {
            raw: { type: "string", description: "`name = expression` in the platform's syntax. Use new names, not names the steps define." },
            why: { type: "string", description: "What this check should come out as if the solution is right." },
          },
          required: ["raw"],
        },
      },
    },
    required: ["checks"],
  },
};

export const REPORT_VERDICT_TOOL: Anthropic.Tool = {
  name: REPORT_VERDICT_TOOL_NAME,
  description:
    "Report the result of the check. Call it once, when the checks are done.",
  input_schema: {
    type: "object",
    properties: {
      numbers: { type: "string", enum: ["pass", "fail"], description: "Are the calculations correct?" },
      intended: { type: "string", enum: ["pass", "fail"], description: "Are all the required results found, as the quantity and in the units the problem asks for?" },
      problems: {
        type: "array",
        items: { type: "string" },
        description: "When either is fail: each problem, with the step number, what the check showed and what it should be. Empty when both pass.",
      },
    },
    required: ["numbers", "intended", "problems"],
  },
};

interface StepInput {
  raw?: unknown;
  role?: unknown;
  why?: unknown;
}

interface WriteBlockInput {
  type?: unknown;
  text?: unknown;
  level?: unknown;
  latex?: unknown;
  step?: unknown;
}

// ─── step 1: solve ─────────────────────────────────────────────────────────

export interface Step {
  /** 1-based, as the model sees it. */
  number: number;
  raw: string;
  role: StepRole;
  why: string;
  solved: SolvedEquation;
}

export interface Solution {
  steps: Step[];
  /** What is still wrong: solve errors and missing reasons. Empty when accepted. */
  problems: string[];
  /** What the model is told after a round. */
  text: string;
}

const nameOf = (raw: string) => raw.split("=")[0]?.trim() ?? raw;

/** The solver reads top to bottom, so an equation can only use variables defined above it. Reports each
 *  step that uses a variable which a LATER step defines, and says which step to move. */
export function usedBeforeDefined(steps: Step[]): string[] {
  const problems: string[] = [];
  const definedAt = new Map<string, number>();
  for (const s of steps) {
    const name = nameOf(s.raw).replace(/\(.*$/, "").toLowerCase();
    if (name && !definedAt.has(name)) definedAt.set(name, s.number);
  }
  for (const s of steps) {
    const eq = s.raw.indexOf("=");
    const own = nameOf(s.raw).replace(/\(.*$/, "").toLowerCase();
    const used = new Set((s.raw.slice(eq + 1).match(/[A-Za-z_][A-Za-z0-9_]*/g) ?? []).map((w) => w.toLowerCase()));
    for (const word of used) {
      const at = definedAt.get(word);
      if (word !== own && at !== undefined && at > s.number) {
        problems.push(`Step ${s.number} uses ${word}, which step ${at} defines below it. The solver reads from the top, so move step ${at} above step ${s.number}. Put every input before the equations that use it.`);
      }
    }
  }
  return problems;
}

/** Solves the model's list after the equations already in the document (so it can use those
 *  variables) and reports everything still wrong with it. */
export async function evaluateSolution(
  input: { steps?: unknown },
  existing: string[],
  /** Batches method only: the steps accepted so far (their equations are solved first and the new
   *  steps are numbered after them) and how many steps this call may add. */
  opts: { accepted?: Step[]; limit?: number } = {},
): Promise<Solution> {
  const batch = opts.accepted !== undefined;
  const accepted = opts.accepted ?? [];
  const limit = opts.limit ?? MAX_STEPS;
  const problems: string[] = [];

  const proposed: { raw: string; role: StepRole; why: string }[] = [];
  for (const s of (Array.isArray(input.steps) ? input.steps.slice(0, limit) : []) as StepInput[]) {
    const raw = typeof s?.raw === "string" ? s.raw.trim() : "";
    if (!raw.includes("=")) {
      problems.push(`A step was skipped because it is not an equation: "${raw}".`);
      continue;
    }
    proposed.push({
      raw,
      role: STEP_ROLES.includes(s.role as StepRole) ? (s.role as StepRole) : "calculation",
      why: typeof s.why === "string" ? s.why.trim() : "",
    });
  }

  let solved: SolvedEquation[] = [];
  if (proposed.length > 0) {
    const before = [...existing, ...accepted.map((s) => s.raw)].filter((r) => r.includes("=")).map((raw, i) => ({ index: -(i + 1), raw }));
    const all = await solvePartEquations(
      [...before, ...proposed.map((s, i) => ({ index: i, raw: s.raw }))],
      [],
    );
    solved = all.slice(before.length);
  }

  const steps: Step[] = proposed.map((s, i) => ({ ...s, number: accepted.length + i + 1, solved: solved[i] }));
  for (const step of steps) {
    const name = nameOf(step.raw);
    if (!step.why) problems.push(`Step ${step.number} (${name}) has no reason. Every step needs one.`);
    if (step.solved.error) {
      problems.push(`Step ${step.number}: ${step.raw} → ${step.solved.error}`);
    }
  }
  problems.push(...usedBeforeDefined(steps));

  const sent = Array.isArray(input.steps) ? input.steps.length : 0;
  const trimmed = batch && sent > limit ? `Only the first ${limit} steps were used. Send the rest in the next call.` : "";
  const text = batch ? [
    steps.length ? "Results:\n" + steps.map((s) => `step ${s.number} [${s.role}] ${s.raw} → ${s.solved.summary}`).join("\n") : "",
    problems.length
      ? `Problems:\n${problems.join("\n")}\n\n${problems.length} problem${problems.length === 1 ? "" : "s"}. This batch was NOT added. Fix them and call ${ADD_STEPS_TOOL_NAME} again with this batch, corrected.`
      : `No problems. Accepted. ${accepted.length + steps.length} step${accepted.length + steps.length === 1 ? "" : "s"} so far. Add the next steps, or set done to true if the request is fully solved.`,
    trimmed,
  ].filter(Boolean).join("\n\n") : [
    steps.length ? "Results:\n" + steps.map((s) => `step ${s.number} [${s.role}] ${s.raw} → ${s.solved.summary}`).join("\n") : "",
    problems.length
      ? `Problems:\n${problems.join("\n")}\n\n${problems.length} problem${problems.length === 1 ? "" : "s"}. Fix them and call ${SOLVE_PROBLEM_TOOL_NAME} again with the whole list.`
      : "No problems. The list is accepted.",
  ].filter(Boolean).join("\n\n");

  return { steps, problems, text };
}

// ─── the check after solving (part of step 2) ──────────────────────────────

export interface Verdict {
  passed: boolean;
  numbers: "pass" | "fail";
  intended: "pass" | "fail";
  problems: string[];
}

/** The solved steps as the checker sees them: equation and value, without the solver's reasons. */
export function formatStepsForCheck(steps: Step[]): string {
  return steps.map((s) => `[step ${s.number}] ${s.raw}\n  result: ${s.solved.summary}`).join("\n");
}

/** Solves the checker's equations after the document's equations and the solved steps, and returns
 *  what it is told. They are not kept: nothing here reaches the document. */
export async function evaluateChecks(input: { checks?: unknown }, steps: Step[], existing: string[]): Promise<string> {
  const proposed = (Array.isArray(input.checks) ? input.checks.slice(0, MAX_CHECKS) : [])
    .map((c) => (typeof (c as { raw?: unknown })?.raw === "string" ? (c as { raw: string }).raw.trim() : ""))
    .filter((raw) => raw.includes("="));
  if (proposed.length === 0) return "No check equations were given. Each one is `name = expression`.";

  const before = [...existing, ...steps.map((s) => s.raw)].filter((r) => r.includes("=")).map((raw, i) => ({ index: -(i + 1), raw }));
  const all = await solvePartEquations([...before, ...proposed.map((raw, i) => ({ index: i, raw }))], []);
  return all.slice(before.length).map((c) => `${c.raw} → ${c.summary}`).join("\n");
}

/** Reads the verdict the checker submitted, or says what is missing from it. */
export function readVerdict(input: Record<string, unknown>): Verdict | { error: string } {
  const numbers = input.numbers;
  const intended = input.intended;
  if ((numbers !== "pass" && numbers !== "fail") || (intended !== "pass" && intended !== "fail")) {
    return { error: `Set numbers and intended to "pass" or "fail", then call ${REPORT_VERDICT_TOOL_NAME} again.` };
  }
  const problems = (Array.isArray(input.problems) ? input.problems : [])
    .filter((p): p is string => typeof p === "string").map((p) => p.trim()).filter(Boolean);
  const passed = numbers === "pass" && intended === "pass";
  if (!passed && problems.length === 0) return { error: `You failed it but listed no problems. List each one, with its step number, and call ${REPORT_VERDICT_TOOL_NAME} again.` };
  return { passed, numbers, intended, problems: passed ? [] : problems };
}

/** What the solving step is told when the check fails: the problems, then what to do. */
export function formatVerdictForSolve(v: Verdict): string {
  return `[A separate check of your solution found problems:\n${v.problems.map((p) => `- ${p}`).join("\n")}\n\nFix them and call ${SOLVE_PROBLEM_TOOL_NAME} again with the WHOLE list. Work out what is correct from the problem itself, not from the formulas you first chose.]`;
}

// ─── step 2: write ─────────────────────────────────────────────────────────

export type ProposedBlock =
  | { name: "header_block"; input: { text: string; level: number } }
  | { name: "text_block"; input: { text: string } }
  | { name: "symbolic_equation_block"; input: { expression: string } }
  /** `step` is the solved step this block shows. It is for placing the other blocks, and is not sent. */
  | { name: "equation_block"; input: { raw: string }; step?: number };

/** Builds the blocks from the model's list and reports what is wrong with it: every solved step
 *  must appear once, in order, so no equation can be changed or lost. */
export function evaluateDocument(
  input: { blocks?: unknown },
  steps: Step[],
): { blocks: ProposedBlock[]; problems: string[] } {
  const problems: string[] = [];
  const blocks: ProposedBlock[] = [];
  const used: number[] = [];
  let texts = 0;

  for (const b of (Array.isArray(input.blocks) ? input.blocks.slice(0, MAX_BLOCKS) : []) as WriteBlockInput[]) {
    const text = typeof b?.text === "string" ? b.text.trim() : "";
    if (b?.type === "header" && text) {
      const level = Math.min(Math.max(Math.round(Number(b.level) || 2), 1), 4);
      blocks.push({ name: "header_block", input: { text, level } });
    } else if (b?.type === "text" && text) {
      texts++;
      blocks.push({ name: "text_block", input: { text: textToHtml(text) } });
    } else if (b?.type === "symbolic" && typeof b.latex === "string" && b.latex.trim()) {
      blocks.push({ name: "symbolic_equation_block", input: { expression: b.latex.trim() } });
    } else if (b?.type === "equation") {
      const n = Number(b.step);
      const step = steps.find((s) => s.number === n);
      if (!step) problems.push(`An equation block refers to step ${b.step}, which does not exist.`);
      else if (used.includes(n)) problems.push(`Step ${n} is placed more than once.`);
      else if (used.length && n < used[used.length - 1]) problems.push(`Step ${n} is placed after step ${used[used.length - 1]}. Keep the steps in their numbered order.`);
      else {
        used.push(n);
        blocks.push({ name: "equation_block", input: { raw: step.raw }, step: n });
      }
    } else {
      problems.push(`A ${String(b?.type ?? "unknown")} block was skipped because it was empty or malformed.`);
    }
  }
  if (steps.length > 0) {
    const missing = steps.filter((s) => !used.includes(s.number)).map((s) => s.number);
    if (missing.length) problems.push(`These steps are not in the document: ${missing.join(", ")}. Every step must appear once.`);
    if (texts === 0) problems.push("The document has no text. It must explain the problem and the solution.");
  }
  return { blocks, problems };
}

/** What the writing step falls back to: each step's reason, then its equation. Plain, but correct. */
export function plainDocument(steps: Step[]): ProposedBlock[] {
  const blocks: ProposedBlock[] = [];
  for (const s of steps) {
    blocks.push({ name: "text_block", input: { text: textToHtml(s.why || nameOf(s.raw)) } });
    blocks.push({ name: "equation_block", input: { raw: s.raw }, step: s.number });
  }
  return blocks;
}

/** A block to add to the document. The anchor is the id of an equation block already sent. */
export type PlacedBlock = { name: string; input: Record<string, unknown> };

/** The equations are sent first, as soon as the steps are solved and checked. This turns the written
 *  document into the rest: the headers, text and symbolic equations, each saying which equation it
 *  sits before. Blocks after the last equation go after it. `placed` maps each step number to the id
 *  its equation was sent with. Without equations to anchor to (nothing was solved), every block is
 *  sent, in order, with no anchor. */
export function blocksAroundEquations(blocks: ProposedBlock[], placed: { number: number; id: string }[]): PlacedBlock[] {
  const idOf = (n: number | undefined) => placed.find((p) => p.number === n)?.id;
  if (placed.length === 0) return blocks.map((b) => ({ name: b.name, input: { ...b.input } }));
  const out: PlacedBlock[] = [];
  let waiting: ProposedBlock[] = [];
  let lastEquation: string | undefined;
  const anchor = (b: ProposedBlock, id: string | undefined, position: "before" | "after"): PlacedBlock =>
    ({ name: b.name, input: id ? { ...b.input, anchorBlockId: id, position } : { ...b.input } });
  for (const b of blocks) {
    if (b.name !== "equation_block") { waiting.push(b); continue; }
    const id = idOf(b.step);
    out.push(...waiting.map((w) => anchor(w, id, "before")));
    waiting = [];
    lastEquation = id ?? lastEquation;
  }
  out.push(...waiting.map((w) => anchor(w, lastEquation, "after")));
  return out;
}

// ─── shared ────────────────────────────────────────────────────────────────

function readPrompt(file: string): string {
  return readFileSync(join(process.cwd(), "prompts", file), "utf-8");
}

/** The platform reference from document.md: everything before the chat-behaviour sections. */
function platformReference(): string {
  return readPrompt("document.md").split("\n## Modes")[0];
}

export function classifySystemPrompt(): string {
  return `${readPrompt("_shared.md")}\n\n${readPrompt("document-classify.md")}`;
}

/** How step 2 works. "one_call": the model writes every equation in one call and fixes what comes back
 *  (the default). "batches": it adds a few equations per call and sees their results before the next
 *  "auto": one call, and batches only if the one-call attempt is cut off by the
 *  length limit and does not end clean. */
export type SolveMode = "one_call" | "batches" | "auto";

export function solveSystemPrompt(mode: SolveMode = "one_call"): string {
  const file = mode === "batches" ? "document-solve-batches.md" : "document-solve.md";
  return `${readPrompt("_shared.md")}\n\n${readPrompt(file)}\n\n# Platform reference\n\n${platformReference()}`;
}

export function verifySystemPrompt(): string {
  return `${readPrompt("_shared.md")}\n\n${readPrompt("document-verify.md")}\n\n# Platform reference\n\n${platformReference()}`;
}

export function writeSystemPrompt(): string {
  return `${readPrompt("_shared.md")}\n\n${readPrompt("document-write.md")}\n\n# Platform reference\n\n${platformReference()}`;
}

export function formatSteps(steps: Step[]): string {
  return steps
    .map((s) => `[step ${s.number}] ${s.role}: ${s.raw}\n  result: ${s.solved.summary}\n  why: ${s.why}`)
    .join("\n");
}

export const CUT_OFF =
  "[You were cut off by a length limit before finishing, so that call was not used. Do it again with fewer words: shorter 'why' and text entries.]";

export interface Classification {
  scenario: string;
  problemStatement: string;
  /** The least that must be found. Empty when there is nothing to calculate. */
  requiredResults: string[];
}

/** How the next two steps are shown what step 1 produced. The document is already in the last
 *  user message, which this is added to the end of. */
export function formatClassification(c: Classification): string {
  const results = c.requiredResults.length
    ? `\n\nResults that must be included:\n${c.requiredResults.map((r) => `- ${r}`).join("\n")}\nSolve every one of these, and anything needed on the way to them. Do not add checks, alternative methods or extra results unless the request asks for them.`
    : "";
  return `[Step 1 set the task up.\n\nScenario: ${c.scenario}\n\nProblem statement: ${c.problemStatement}${results}]`;
}

export const CUT_OFF_BATCH =
  "[You were cut off by a length limit before finishing, so that call was not used. Send a smaller batch: fewer steps, and shorter 'why' entries.]";

/** How the writing step introduces the solved steps. The closing "]" is added after the steps. */
export const WRITE_LEAD =
  "[Step 2 is done. The mathematics for this request was solved by the platform's solver. These are the solved steps, in order. Write the blocks that go into the document around them, placing each step once as an equation block with its number.";
