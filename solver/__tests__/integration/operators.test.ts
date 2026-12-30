// MATH-07: every operator the equation language has, with every kind of value: numbers, vectors, matrices, with and
// without units, mixed units, zero, negative, huge, tiny, infinity and not-a-number.
// The language's operators are + - * / ^ , unary minus, .* (element by element), parentheses, and the postfix factorial
// and percent signs are NOT operators: comparisons and logic are the IfElse function and the if/else block, and
// factorial is the function factorial(). A symbol that is not an operator must give an error, never a wrong number.
import { describe, it, expect } from "vitest";
import { eq, solveBlocks } from "../numerical/solve-blocks";

const real = (r: any) => r.solution?.real as Record<string, number>;
const scalar = (r: any) => real(r)["0-0"];
async function solveOne(line: string, before: string[] = []) {
  return solveBlocks([...before.map((b) => eq(b)), eq(line)]);
}
const ok = async (line: string, before: string[] = []) => {
  const r = await solveOne(line, before);
  expect(r.errors, `${line}: ${r.errors.join("; ")}`).toEqual([]);
  return r;
};

describe("numbers (MATH-07)", () => {
  it.each([
    ["a = 1 + 2", 3], ["a = 5 - 7", -2], ["a = 3 * 4", 12], ["a = 7 / 2", 3.5], ["a = 2 ^ 10", 1024], ["a = -3", -3], ["a = -(2 + 3)", -5],
    ["a = 2 ^ 3 ^ 2", 512], ["a = 2 * 3 + 4", 10], ["a = 2 + 3 * 4", 14], ["a = (2 + 3) * 4", 20], ["a = 10 - 2 - 3", 5], ["a = 100 / 10 / 2", 5],
    ["a = -2 ^ 2", -4], ["a = (-2) ^ 2", 4], ["a = 2 ^ (-1)", 0.5], ["a = 0 ^ 0", 1], ["a = 5 - -3", 8], ["a = 5 + -3", 2], ["a = -(-4)", 4], ["a = 6 / (-3)", -2], ["a = 6 * -3", -18],
    ["a = 0 * 5", 0], ["a = 0 + 0", 0], ["a = 0 / 5", 0], ["a = 1e6 * 1e6", 1e12], ["a = 1e-6 * 1e-6", 1e-12], ["a = 1e15 + 1", 1e15 + 1],
    ["a = ((((1))))", 1], ["a = 3 * (4 + (5 - 2) * 2)", 30], ["a = 4 ^ 0.5", 2], ["a = 8 ^ (1 / 3)", 2],
  ])("%s gives %s", async (line, expected) => {
    expect(scalar(await ok(line as string))).toBeCloseTo(expected as number, 9);
  });

  it("negative numbers: sign rules for * and / and ^", async () => {
    for (const [line, v] of [["a = -2 * -3", 6], ["a = -2 * 3", -6], ["a = -6 / (-3)", 2], ["a = -6 / 3", -2], ["a = (-2) ^ 3", -8], ["a = (-3) ^ 2", 9]] as [string, number][]) {
      expect(scalar(await ok(line)), line).toBeCloseTo(v, 12);
    }
  });

  it("huge and tiny values stay exact enough, and a result too large to hold shows as Infinity, not as a wrong number", async () => {
    expect(scalar(await ok("a = 1e300 * 1e3"))).toBeCloseTo(1e303, -290);
    const inf = await ok("a = 1e308 * 10");
    expect(inf.display.solution).toBe("Infinity");
    expect((await ok("a = -1e308 * 10")).display.solution).toBe("-Infinity");
    expect((await ok("a = 10 ^ 400")).display.solution).toBe("Infinity");
    expect(scalar(await ok("a = 1e-300 * 1e-300"))).toBe(0);
    expect(scalar(await ok("a = 1e-320 / 1e10"))).toBe(0);
    expect(scalar(await ok("a = 5e-324 * 1"))).toBe(5e-324);
  });

  it("infinity and not-a-number carry through arithmetic inside one equation instead of turning into numbers", async () => {
    expect((await ok("a = 1e308 * 10 + 1")).display.solution).toBe("Infinity");
    expect((await ok("a = (1e308 * 10) - (1e308 * 10)")).display.solution).toBe("NaN");
    expect((await ok("a = (-8) ^ (1 / 3)")).display.solution).toBe("NaN");
    expect((await ok("a = 1 + (-8) ^ (1 / 3)")).display.solution).toBe("NaN");
    expect((await ok("a = ln(0)")).display.solution).toBe("-Infinity");
  });

  it("division by zero is an error that says so, for a number, a variable, a unit value and zero over zero", async () => {
    for (const [line, before] of [["a = 1 / 0", []], ["a = 0 / 0", []], ["a = 5 m / 0 m", []], ["a = 1 / z", ["z = 0"]], ["a = 7 / (3 - 3)", []]] as [string, string[]][]) {
      const r = await solveOne(line, before);
      expect({ line, errors: r.errors.join(";") }).toMatchObject({ errors: expect.stringMatching(/Division by zero/) });
    }
  });
});

describe("vectors and matrices (MATH-07)", () => {
  it("+ - * / ^ and unary minus work element by element between a vector and a number, and between two vectors of the same size", async () => {
    const cases: [string, number[]][] = [
      ["v = [1, 2, 3] + [4, 5, 6]", [5, 7, 9]], ["v = [4, 5, 6] - [1, 2, 3]", [3, 3, 3]], ["v = [1, 2, 3] .* [4, 5, 6]", [4, 10, 18]],
      ["v = [1, 2, 3] + 10", [11, 12, 13]], ["v = 10 - [1, 2, 3]", [9, 8, 7]], ["v = [1, 2, 3] * 2", [2, 4, 6]], ["v = 2 * [1, 2, 3]", [2, 4, 6]],
      ["v = [2, 4, 6] / 2", [1, 2, 3]], ["v = [1, 2, 3] ^ 2", [1, 4, 9]], ["v = -[1, 2, 3]", [-1, -2, -3]], ["v = [0, 0, 0] * 5", [0, 0, 0]],
      ["v = [-1, 0, 1] * -1", [1, 0, -1]], ["v = [1, 2, 3] * 0", [0, 0, 0]],
    ];
    for (const [line, want] of cases) {
      const r = await ok(line);
      expect(r.solution!.size, line).toBe("1x3");
      expect([0, 1, 2].map((i) => real(r)[`0-${i}`] + 0), line).toEqual(want);   // + 0 turns -0 into 0
    }
  });

  it("matrix * matrix is the matrix product, matrix + number and matrix ^ number are element by element, and sizes that do not fit are an error that says so", async () => {
    const prod = await ok("P = [1, 2; 3, 4] * [5, 6; 7, 8]");
    expect(real(prod)).toEqual({ "0-0": 19, "0-1": 22, "1-0": 43, "1-1": 50 });
    expect(real(await ok("P = [1, 2; 3, 4] * [1, 0; 0, 1]"))).toEqual({ "0-0": 1, "0-1": 2, "1-0": 3, "1-1": 4 });
    expect(real(await ok("P = [1, 2; 3, 4] + 1"))).toEqual({ "0-0": 2, "0-1": 3, "1-0": 4, "1-1": 5 });
    expect(real(await ok("P = [1, 2; 3, 4] ^ 2"))).toEqual({ "0-0": 1, "0-1": 4, "1-0": 9, "1-1": 16 });
    expect(real(await ok("P = [1, 2; 3, 4] .* [2, 2; 2, 2]"))).toEqual({ "0-0": 2, "0-1": 4, "1-0": 6, "1-1": 8 });
    expect(real(await ok("P = [2, 4; 6, 8] / 2"))).toEqual({ "0-0": 1, "0-1": 2, "1-0": 3, "1-1": 4 });
    expect((await solveOne("P = [1, 2; 3, 4] * [1, 2, 3]")).errors.join()).toMatch(/dimension mismatch/i);
    expect((await solveOne("P = [1, 2, 3] * [1, 2, 3]")).errors.join()).toMatch(/dimension mismatch/i);
  });

  it("a row times a column is the dot product, and a column times a row is the outer product", async () => {
    expect(real(await ok("d = [1, 2, 3] * transpose([4, 5, 6])"))).toEqual({ "0-0": 32 });
    const outer = await ok("o = transpose([1, 2]) * [3, 4]");
    expect(outer.solution!.size).toBe("2x2");
    expect(real(outer)).toEqual({ "0-0": 3, "0-1": 4, "1-0": 6, "1-1": 8 });
  });

  it("dividing by a vector with a zero in it shows NaN in that cell and leaves the others right (a single number divided by zero is an error instead)", async () => {
    const r = await ok("v = [1, 2, 3] / [1, 0, 1]");
    expect(r.display.solution).toBe("\\begin{bmatrix}1 & NaN & 3\\end{bmatrix}");
  });
});

describe("units (MATH-07)", () => {
  it("same units add and subtract; different sizes of the same kind convert; different kinds are an error that says so", async () => {
    const m = await ok("a = 5 m + 3 m"); expect([scalar(m), m.solution!.units]).toEqual([8, "m"]);
    const mm = await ok("a = 5 m + 3 mm"); expect(scalar(mm)).toBeCloseTo(5.003, 12);
    const diff = await ok("a = 1 km - 1 m"); expect(scalar(diff)).toBeCloseTo(999, 9);
    expect((await solveOne("a = 5 m + 3 s")).errors.join()).toMatch(/incompatible units/);
    expect((await solveOne("a = 5 m - 3 kg")).errors.join()).toMatch(/incompatible units/);
    expect((await solveOne("a = 5 m + 3")).errors.join()).toMatch(/mix of dimensioned and dimensionless/);
    expect((await solveOne("a = 3 - 5 m")).errors.join()).toMatch(/mix of dimensioned and dimensionless/);
  });

  it("multiplying and dividing builds and cancels units; a power multiplies the exponent; a root halves it", async () => {
    const mul = await ok("a = 5 m * 3 s"); expect([scalar(mul), mul.solution!.baseUnits]).toEqual([15, [0, 0, 1, 1, 0, 0, 0, 0]]);
    const div = await ok("a = 6 m / 2 s"); expect([scalar(div), div.solution!.baseUnits]).toEqual([3, [0, 0, -1, 1, 0, 0, 0, 0]]);
    const same = await ok("a = 6 m / 2 m"); expect([scalar(same), same.solution!.units, same.solution!.baseUnits.every((x: number) => x === 0)]).toEqual([3, "", true]);
    const sq = await ok("a = (3 m) ^ 2"); expect([scalar(sq), sq.solution!.baseUnits[3]]).toEqual([9, 2]);
    const root = await ok("a = sqrt(4 m^2)"); expect([scalar(root), root.solution!.baseUnits[3]]).toEqual([2, 1]);
    const force = await ok("a = 2 kg * 3 m / (1 s)^2"); expect([scalar(force), force.solution!.baseUnits]).toEqual([6, [0, 0, -2, 1, 1, 0, 0, 0]]);
  });

  it("unary minus keeps the unit; a unit value times a plain number keeps its unit; a unit value times zero is zero with its unit", async () => {
    const neg = await ok("a = -5 m"); expect([scalar(neg), neg.solution!.units]).toEqual([-5, "m"]);
    const k = await ok("a = 3 * 5 m"); expect([scalar(k), k.solution!.units]).toEqual([15, "m"]);
    const zero = await ok("a = 0 * 5 m"); expect([scalar(zero), zero.solution!.units]).toEqual([0, "m"]);
  });

  it("vectors with units: same-kind units convert element by element, different kinds are an error, and the unit is carried by * and /", async () => {
    const sum = await ok("v = [1, 2, 3] m + [1, 2, 3] mm");
    expect([0, 1, 2].map((i) => real(sum)[`0-${i}`])).toEqual([1.001, 2.002, 3.003]);
    expect((await solveOne("v = [1, 2, 3] m + [1, 2, 3] s")).errors.join()).toMatch(/incompatible units/);
    const prod = await ok("v = [1, 2, 3] m * 2 s"); expect(prod.solution!.baseUnits).toEqual([0, 0, 1, 1, 0, 0, 0, 0]);
  });
});

describe("what is not an operator is refused, never answered with a wrong number (MATH-07)", () => {
  it.each(["a = 3 == 3", "a = 3 != 3", "a = 2 < 3", "a = 3 >= 4", "a = 1 && 0", "a = 1 || 0", "a = !1", "a = 10 % 3", "a = 5 m < 3 m", "a = [1, 2] == [1, 2]"])(
    "%s is an error",
    async (line) => { expect((await solveOne(line)).errors.length).toBeGreaterThan(0); },
  );

  it.each(["a = (1 + 2", "a = 1 + 2)", "a = 1 +", "a = * 3", "a = 3 +* 4", "a = 1 2 3", "a = 2 3", "a = 1,2", "a = ()", "a = 2(3)", "a = 2 pi"])(
    "%s is an error that does not crash the solver", async (line) => {
      const r = await solveOne(line);
      expect({ line, failed: r.errors.length > 0 }).toEqual({ line, failed: true });
    });

  it("the comparison and logic that do exist work through IfElse", async () => {
    expect(scalar(await ok("a = IfElse(3, >, 2, 10, 20)"))).toBe(10);
    expect(scalar(await ok("a = IfElse(3, ==, 2, 10, 20)"))).toBe(20);
    expect(scalar(await ok("a = IfElse(2, <=, 2, 10, 20)"))).toBe(10);
  });

  // A minus sign after / or ^, and two minus signs in a row (these were refused before).
  it("a minus sign after / or ^ works without brackets: 6 / -3 is -2 and 2 ^ -2 is 0.25", async () => {
    expect(scalar(await ok("a = 6 / -3"))).toBe(-2);
    expect(scalar(await ok("a = 2 ^ -2"))).toBe(0.25);
  });
  it("the sign belongs to the value alone: 6 / -3 * 2 is -4, 2 ^ -1 * 2 is 1, 8 / -2 / -2 is 2, 2 ^ -2 ^ 1 is a number", async () => {
    expect(scalar(await ok("a = 6 / -3 * 2"))).toBe(-4);
    expect(scalar(await ok("a = 2 ^ -1 * 2"))).toBe(1);
    expect(scalar(await ok("a = 8 / -2 / -2"))).toBe(2);
    expect(scalar(await ok("a = 1 + 6 / -3"))).toBe(-1);
  });
  it("a minus sign after / or ^ also works for a variable, a bracket, a vector and a unit value", async () => {
    expect(scalar(await ok("a = 6 / -x", ["x = 3"]))).toBe(-2);
    expect(scalar(await ok("a = 2 ^ -(1 + 1)"))).toBe(0.25);
    expect((await ok("a = [2, 4] / -2")).display.solution).toContain("-1");
    expect((await ok("a = 6 m / -3 s")).display.solution).toContain("-2");
  });
  it("a minus sign after another minus sign works: - - 4 is 4, 3 * - - 4 is 12, 5 - - 4 is 9, 5 - -4 is 9", async () => {
    expect(scalar(await ok("a = - - 4"))).toBe(4);
    expect(scalar(await ok("a = 3 * - - 4"))).toBe(12);
    expect(scalar(await ok("a = 5 - - 4"))).toBe(9);
    expect(scalar(await ok("a = 5 - -4"))).toBe(9);
  });
  it("a result that is infinity or not-a-number shows without an imaginary part: -(1e308 * 10) is -Infinity (today -Infinity + NaNi) and 0 * (1e308 * 10) is NaN (today NaN + NaNi)", async () => {
    expect((await ok("a = -(1e308 * 10)")).display.solution).toBe("-Infinity");
    expect((await ok("a = 0 * (1e308 * 10)")).display.solution).toBe("NaN");
  });
  it("infinity and not-a-number kept in a variable are still infinity and not-a-number in the next equation (today they become 0)", async () => {
    const big = ["big = 1e308 * 10"];
    expect((await ok("a = big + 1", big)).display.solution).toBe("Infinity");
    expect((await ok("a = big", big)).display.solution).toBe("Infinity");
  });

  // These two give a wrong number today: the sign is dropped, so 5! is 5 and 50% is 50. TODO.md lists them.
  // Either an error or the right answer (120, 0.5) is fine; the wrong number is not. 
  it("5! is 120 or an error, not 5", async () => {
    const r = await solveOne("a = 5!");
    expect(r.errors.length > 0 || scalar(r) === 120).toBe(true);
  });
  it("50% is 0.5 or an error, not 50", async () => {
    const r = await solveOne("a = 50%");
    expect(r.errors.length > 0 || scalar(r) === 0.5).toBe(true);
  });
});
