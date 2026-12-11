import { writeFileSync } from "node:fs";
// Record what every API call reported, so later pricing code can be checked against the same counts.
const realFetch = globalThis.fetch;
let calls: Promise<any>[] = [];
globalThis.fetch = (async (url: any, init: any) => {
  const res = await realFetch(url, init);
  if (String(url).includes("api.anthropic.com")) {
    const model = JSON.parse(String(init.body)).model;
    calls.push(res.clone().text().then((t) => {
      const events = t.split("\n").filter((l) => l.startsWith("data: ")).map((l) => JSON.parse(l.slice(6)));
      const start = events.find((e) => e.type === "message_start")?.message.usage;
      const delta = events.find((e) => e.type === "message_delta");
      return { model, stop_reason: delta?.delta.stop_reason, usage: { ...start, ...delta?.usage } };
    }));
  }
  return res;
}) as typeof fetch;

async function main() {
  const { documentBuildGraph } = await import("@/graphs/documentBuild");
  const { newUsageTally } = await import("@/utils/aiCredits");

  const PROMPTS: Record<string, string> = {
    rod: "A round steel rod 20 mm in diameter and 1.5 m long carries a 30 kN tensile load. Find the stress and the elongation. E = 200 GPa.",
    beam: "Size check a simply supported W10x22 A992 steel beam spanning 18 ft with a uniform dead load of 0.4 kip/ft and live load of 0.8 kip/ft. Check bending strength and live load deflection.",
    tank: "Design a vertical cylindrical water tank holding 50,000 liters with height twice its diameter. Find the dimensions, the maximum hydrostatic pressure, the hoop stress for an 8 mm steel wall, the safety factor on a 250 MPa yield, and the time to drain it through a 50 mm orifice with a discharge coefficient of 0.62.",
  };
  const RUNS = [
    ["rod", "haiku", "one_call"], ["beam", "haiku", "one_call"], ["tank", "haiku", "one_call"], ["tank", "haiku", "batches"], ["tank", "haiku", "auto"],
    ["rod", "sonnet", "one_call"], ["beam", "sonnet", "one_call"], ["tank", "sonnet", "one_call"],
  ] as const;

  let total = 0;
  for (const [p, modelKey, solveMode] of RUNS) {
    const name = `${p}-${modelKey}-${solveMode}`;
    const usage = newUsageTally();
    const events: any[] = [];
    calls = [];
    const started = Date.now();
    let error: string | undefined;
    try {
      const stream = await documentBuildGraph.stream(
        { messages: [{ role: "user", content: PROMPTS[p] }], existingEquations: [], solveMode },
        { streamMode: "custom", context: { userId: 1, provider: "anthropic", model: modelKey, effort: "medium", usage, trace: false } },
      );
      for await (const e of stream) events.push(e);
    } catch (e: any) { error = e.message; }
    const seconds = Math.round((Date.now() - started) / 1000);
    const perCall = await Promise.all(calls);
    total += usage.cost;
    const types: Record<string, number> = {};
    events.forEach((e) => (types[e.type] = (types[e.type] ?? 0) + 1));
    writeFileSync(`phase0-checks/${process.env.OUT ?? "baseline-graph"}/${name}.json`, JSON.stringify({ prompt: PROMPTS[p], modelKey, effortKey: "medium", solveMode, seconds, error, usage, calls: perCall, events }, null, 1));
    console.log(name.padEnd(24), `calls ${perCall.length}`, `in ${usage.input}`, `cached ${usage.cacheRead}`, `out ${usage.output}`, `$${usage.cost.toFixed(4)}`, `${seconds}s`, JSON.stringify(types), error ?? "");
  }
  console.log("total $", total.toFixed(4));
}
main().then(() => process.exit(0));
