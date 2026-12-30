// Mistakes that used to give a wrong number with no error. Each is now an error with a message that says what is wrong
// (listed in TODO.md, found by the MATH-07, 08, 10 tests). The messages are checked, not only that there is an error.
import { describe, it, expect } from "vitest";
import { eq, solveBlocks } from "../numerical/solve-blocks";
import { solveDocument } from "../../worker/document-solver";
import { solvePartEquations } from "../../../agents/solvePartDocument";
import type { OrderedBlock } from "../../types";

async function run(...lines: string[]) {
  const r = await solveBlocks(lines.map((l) => eq(l)));
  return { error: r.errors.join(" | "), text: r.display.solution as string };
}

describe("wrong argument counts", () => {
  it.each([
    ["a = sin(1, 2)", /sin\(\) takes 1 argument, but was given 2/],
    ["a = sqrt()", /sqrt\(\) takes 1 argument, but was given 0/],
    ["a = mod(5)", /mod\(\) takes 2 arguments, but was given 1/],
    ["a = max()", /max\(\) takes at least 1 argument, but was given 0/],
    ["a = round(1, 2, 3)", /round\(\) takes 1 or 2 arguments/],
    ["a = atan2(1)", /atan2\(\) takes 2 arguments/],
  ])("%s", async (line, re) => { expect((await run(line)).error).toMatch(re); });
  it("the right counts still work", async () => {
    expect((await run("a = round(1.26, 1)")).text).toBe("1.3");
    expect((await run("a = max(1, 5, 3)")).text).toBe("5");
    expect((await run("a = log(100)")).text).toBe("2");
    expect((await run("a = log(8, 2)")).text).toBe("3");
  });
});

describe("indexes", () => {
  it.each([
    ["v = [1, 2, 3]", "a = v[5]", /Index 5 is outside the matrix: it has positions 0 to 2/],
    ["v = [1, 2, 3]", "a = v[-1]", /Index -1 is outside/],
    ["v = [1, 2, 3]", "a = v[1.5]", /must be a whole number, but 1.5/],
    ["m = [1, 2; 3, 4]", "a = m[2, 0]", /Index 2 is outside the matrix: it has positions 0 to 1/],
    ["m = [1, 2; 3, 4]", "a = m[0, 1.5]", /whole number/],
  ])("%s then %s", async (a, b, re) => { expect((await run(a, b)).error).toMatch(re); });
  it("valid indexes still work", async () => {
    expect((await run("v = [1, 2, 3]", "a = v[2]")).text).toBe("3");
    expect((await run("m = [1, 2; 3, 4]", "a = m[1, 1]")).text).toBe("4");
  });
});

describe("matrices and values that do not fit", () => {
  it("rows of different length", async () => { expect((await run("a = [1, 2; 3]")).error).toMatch(/same number of values.*2, 1/); });
  it("a value that cannot be solved inside a matrix is an error, not a 0", async () => { expect((await run("a = [1, foo, 3]")).error).toMatch(/Cannot solve the value "foo" in the matrix/); });
  it("two values side by side", async () => {
    expect((await run("a = [1, 2] [3, 4]")).error).toMatch(/next to each other with no operator/);
    expect((await run("x = 2", "y = 3", "a = x y")).error).toMatch(/next to each other/);
  });
  it("adding or subtracting vectors of different sizes", async () => {
    expect((await run("a = [1, 2, 3] + [1, 2]")).error).toMatch(/Cannot add matrices of different sizes \(1x3 and 1x2\)/);
    expect((await run("a = [1, 2, 3] - [1, 2]")).error).toMatch(/Cannot subtract matrices of different sizes/);
  });
  it("chained indexes with no space still work", async () => { expect((await run("m = [1, 2; 3, 4]", "a = m[1][0]")).text).toBe("3"); });
});

describe("functions with a bad value", () => {
  it("det of a matrix that is not square", async () => { expect((await run("a = det([1, 2, 3])")).error).toMatch(/must be square, but this one has 1 row and 3 columns/); });
  it("factorial of a negative number or a fraction", async () => {
    expect((await run("a = factorial(-1)")).error).toMatch(/whole number that is 0 or more/);
    expect((await run("a = factorial(2.5)")).error).toMatch(/whole number that is 0 or more/);
    expect((await run("a = factorial(5)")).text).toBe("120");
  });
  it("ones with a negative size", async () => { expect((await run("a = ones(-1, 2)")).error).toMatch(/size cannot be negative/); });
});

describe("symbols that are not operators, and numbers that are not numbers", () => {
  it("5! and 50%", async () => {
    expect((await run("a = 5!")).error).toMatch(/'!' is not an operator. Use factorial\(x\)/);
    expect((await run("a = 50%")).error).toMatch(/'%' is not an operator/);
  });
  it("1.2.3", async () => { expect((await run("a = 1.2.3")).error).toMatch(/Cannot parse token '1.2.3' as a number/); });
});

describe("infinity and not-a-number", () => {
  it("kept in a variable, they are still infinity and not-a-number in the next equation", async () => {
    expect((await run("big = 1e308 * 10", "a = big + 1")).text).toBe("Infinity");
    expect((await run("big = 1e308 * 10", "a = big")).text).toBe("Infinity");
    expect((await run("big = 1e308 * 10", "a = big - big")).text).toBe("NaN");
  });
  it("show without an imaginary part", async () => {
    expect((await run("a = -(1e308 * 10)")).text).toBe("-Infinity");
    expect((await run("a = 0 * (1e308 * 10)")).text).toBe("NaN");
    expect((await run("big = 1e308 * 10", "a = 1 / big")).text).toBe("0");
  });
});

describe("a minus sign before an imaginary number", () => {
  it("-1i, 2 * -1i and [1, -1i] keep the sign (a cell used to turn into 0)", async () => {
    expect((await run("a = -1i")).text).toBe("-1i");
    expect((await run("a = 2 * -1i")).text).toBe("-2i");
    expect((await run("a = [1, -1i]")).text).toContain("-1");
  });
});

describe("a variable that is defined further down the page", () => {
  const blocks = (lines: string[]): OrderedBlock[] => lines.map((raw, i) => ({ id: `eq-${i}`, order: i + 1, type: "EQUATION", definition: { raw, variableName: raw.split("=")[0].trim(), displayEq: "" } }) as OrderedBlock);
  const errorsOfDoc = async (lines: string[]) => (await solveDocument(blocks(lines), "eq-0", [])).results.map((r) => r.errors.join(" | "));

  it("says so, instead of 'not defined'", async () => {
    const [a, b] = await errorsOfDoc(["a = b + 1", "b = 2"]);
    expect(a).toMatch(/'b' is defined in a block further down.*move that block above this one/);
    expect(b).toBe("");
  });
  it("two blocks that use each other name the circle", async () => {
    const [a, b] = await errorsOfDoc(["a = b + 1", "b = a + 1"]);
    expect(a).toMatch(/'b' is defined in a block further down.*circular reference/);
    expect(b).toMatch(/'a' has no value because the block that defines it, above this one, has an error/);
  });
  it("a name that is defined nowhere is still 'not defined'", async () => {
    expect((await errorsOfDoc(["a = foo + 1"]))[0]).toMatch(/'foo' is not defined/);
  });
  it("the AI's solver gives the same message", async () => {
    const out = await solvePartEquations([{ index: 0, raw: "a = b + 1" }, { index: 1, raw: "b = 2" }], []);
    expect(out[0].error).toMatch(/'b' is defined in a block further down/);
  });
});
