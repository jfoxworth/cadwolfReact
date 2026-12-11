// Scripted replies for the part tree agents. Which reply depends on the tool asked for, whose turn
// it is (named in the user message) and the round.
import { SCRIPTS, tool, text } from "./fake-anthropic.mjs";

const call = (name, input) => ({ content: [tool(name, input)], stop: "tool_use" });
const words = () => ({ content: [text("Let me think.")], stop: "end_turn" });
const cut = () => ({ content: [text("Long ")], stop: "max_tokens" });

const textOf = (m) => (typeof m.content === "string" ? m.content : m.content.map((b) => b.text ?? "").join(""));
const subject = (body) => {
  const first = textOf(body.messages[0]);
  return /^System: (.+)$/m.exec(first)?.[1] ?? /^Part: (.+)$/m.exec(first)?.[1] ?? "root";
};

const child = (name, kind) => ({ name, kind, count: 1, purpose: `the ${name}` });
const STRUCTURE = { root: [child("Frame", "system"), child("Shelf", "part")], Frame: [child("Arm", "part")] };
const names = (who) => STRUCTURE[who].map((c) => c.name);
const step = (raw, role = "calculation") => ({ raw, role, why: "because" });

const GOOD = {
  report_structure: (who) => call("report_structure", { children: STRUCTURE[who] ?? [], openQuestions: ["What wall?"] }),
  assign_requirements: (who) => call("assign_requirements", { assignments: [{ id: 3, scope: "all" }, { id: 4, scope: "children", children: names(who) }] }),
  report_interfaces: (who) => call("report_interfaces", { interfaces: [{ node: names(who)[0], inputs: [{ name: "load", from: "requirement 4", note: "n" }, { name: "x", from: "nowhere", note: "" }], outputs: [{ name: "reaction", note: "n" }] }] }),
  report_details: (who) => call("report_details", { given: [{ node: names(who)[0], text: "5 mm thick" }], intent: [{ node: "this system", text: "bolted" }] }),
  write_orientation: (who) => call("write_orientation", { system: "The whole shelf.", children: names(who).map((n) => ({ name: n, text: `Design the ${n}.` })) }),
  write_calculation: (who, round) => {
    if (round === 0) return { content: [tool("lookup_material", { query: "A36" })], stop: "tool_use" };
    if (round === 1) return call("write_calculation", { steps: [step("A = 2 m^2"), step("s = F_load / nothing")] });
    // The Shelf imports the load requirement; the Arm imports nothing.
    const imports = who === "Shelf" ? [{ sourceFileId: 3, sourceVariableName: "F_load", localAlias: "P" }, { sourceFileId: 99, sourceVariableName: "nope" }] : [];
    return call("write_calculation", { imports: imports.slice(0, 1), steps: [step("A = 2 m^2", "given"), step(who === "Shelf" ? "s = P / A" : "s = 500 N / A", "output")] });
  },
  write_document: (who, round) =>
    call("write_document", { blocks: round === 0
      ? [{ type: "text", text: "partial" }, { type: "equation", step: 1 }]
      : [{ type: "header", text: who }, { type: "text", text: "How it was designed." }, { type: "equation", step: 1 }, { type: "equation", step: 2 }] }),
};

const scenario = (over = {}) => (round, toolName, body) => {
  const who = subject(body);
  return (over[toolName] ?? GOOD[toolName])(who, round, body);
};

Object.assign(SCRIPTS, {
  p_happy: scenario(),
  p_prose: scenario({ report_structure: (who, round) => (round === 0 ? words() : GOOD.report_structure(who)) }),
  p_silent: scenario({ report_structure: words }),
  p_rootcut: scenario({ assign_requirements: cut }),
  p_systemcut: scenario({ report_interfaces: (who) => (who === "Frame" ? cut() : GOOD.report_interfaces(who)) }),
  p_empty: scenario({ report_structure: () => call("report_structure", { children: [] }) }),
  p_unsolved: scenario({ write_calculation: () => call("write_calculation", { steps: [step("s = nothing_here")] }) }),
  p_fallback: scenario({ write_document: () => call("write_document", { blocks: [] }) }),
  p_nocalc: scenario({ write_calculation: (who) => (who === "Arm" ? words() : call("write_calculation", { steps: [step("a = 1 m")] })) }),
  p_partcut: scenario({ write_calculation: (who) => (who === "Arm" ? cut() : call("write_calculation", { steps: [step("a = 1 m")] })) }),
  p_slow: scenario({ report_interfaces: () => ({ content: [text("one two three four five six seven eight")], stop: "end_turn", delay: 500 }) }),
});
