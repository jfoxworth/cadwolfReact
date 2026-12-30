// MATH-08: how a result is shown (6 significant digits, scientific notation for very large and very small, units,
// matrices, Infinity, NaN, negative zero) while the stored value keeps every digit.
import { describe, it, expect } from "vitest";
import { eq, solveBlocks } from "../numerical/solve-blocks";

const solve = async (line: string, before: string[] = []) => {
  const r = await solveBlocks([...before.map((b) => eq(b)), eq(line)]);
  expect(r.errors, `${line}: ${r.errors.join("; ")}`).toEqual([]);
  return r;
};
const shown = async (line: string, before: string[] = []) => (await solve(line, before)).display.solution;

describe("six significant digits are shown, all digits are kept (MATH-08)", () => {
  it.each([
    ["a = 1 / 3", "0.333333"], ["a = 2 / 3", "0.666667"], ["a = 3.14159265358979", "3.14159"], ["a = 123.456789012345", "123.457"],
    ["a = 0.1 + 0.2", "0.3"], ["a = 100", "100"], ["a = 1000000", "1000000"], ["a = 0.5", "0.5"], ["a = 7", "7"], ["a = -2.5", "-2.5"],
    ["a = 0.000123", "0.000123"], ["a = 1.5e10", "15000000000"], ["a = 99999.95", "99999.9"],
  ])("%s is shown as %s", async (line, text) => { expect(await shown(line as string)).toBe(text); });

  it("a large whole number keeps its size: only the first six digits are kept and the rest are zeros", async () => {
    expect(await shown("a = 123456789")).toBe("123457000");
    expect(await shown("a = 1234567890123")).toBe("1234570000000");
  });

  it("the stored value keeps every digit, so later lines use the exact number and not the shortened one", async () => {
    const r = await solve("a = 1 / 3");
    expect(r.solution!.real["0-0"]).toBe(1 / 3);
    expect((await solve("c = a * 3", ["a = 1 / 3"])).solution!.real["0-0"]).toBeCloseTo(1, 15);
    expect((await solve("a = 0.1 + 0.2")).solution!.real["0-0"]).toBe(0.1 + 0.2);
    expect((await solve("a = 123456789")).solution!.real["0-0"]).toBe(123456789);
  });

  it("the typed equation is kept as written next to the answer", async () => {
    expect((await solve("a = 1 / 3")).display.numericalModel).toBe("1 / 3");
    expect((await solve("a = 0.1+0.2")).display.numericalModel).toBe("0.1+0.2");
  });
});

describe("very large and very small numbers (MATH-08)", () => {
  it.each([
    ["a = 1e21", "1e+21"], ["a = 1e100", "1e+100"], ["a = 1e-10", "1e-10"], ["a = 1e-100", "1e-100"], ["a = -1e-30", "-1e-30"], ["a = 2.5e-7", "2.5e-7"],
    ["a = 1.23456789e50", "1.23457e+50"], ["a = 9.99e-20", "9.99e-20"],
  ])("%s is shown as %s", async (line, text) => { expect(await shown(line as string)).toBe(text); });

  it("the smallest and largest numbers that exist are kept exactly", async () => {
    expect((await solve("a = 5e-324")).solution!.real["0-0"]).toBe(5e-324);
    expect((await solve("a = 1.7976931348623157e308")).solution!.real["0-0"]).toBe(1.7976931348623157e308);
  });

  it("a number too large to hold shows as Infinity or -Infinity, and an impossible one as NaN", async () => {
    expect(await shown("a = 1e308 * 10")).toBe("Infinity");
    expect(await shown("a = 10 ^ 400")).toBe("Infinity");
    expect(await shown("a = ln(0)")).toBe("-Infinity");
    expect(await shown("a = (-8) ^ (1 / 3)")).toBe("NaN");
  });
});

describe("zero and negative zero (MATH-08)", () => {
  it("zero, minus zero and the product of zero and a negative all show as 0", async () => {
    for (const line of ["a = 0", "a = -0", "a = 0 * -1", "a = -1 * 0", "a = 0 / (-5)", "a = abs(-0)"]) expect(await shown(line), line).toBe("0");
  });
  it("a value that is exactly zero never shows a sign or a leftover digit", async () => {
    for (const line of ["a = 5 - 5", "a = 0.1 * 3 - 0.3 + 0.3 - 0.3 + (0.3 - 0.3)", "a = 2 ^ 0 - 1"]) expect(await shown(line), line).toMatch(/^0$|^-?\d\.?\d*e-\d+$/);
  });
});

describe("units beside the number (MATH-08)", () => {
  it.each([
    ["a = 5 m / 3", "1.66667 \\, m"], ["a = 12345.6789 kg", "12345.7 \\, kg"], ["a = 1e6 m", "1000000 \\, m"], ["a = 1e-6 m", "0.000001 \\, m"],
    ["a = 1500 mm", "1.5 \\, m"], ["a = 0.5 kPa", "500 \\, Pa"], ["a = 6 m / 2 s", "3 \\, \\frac{m}{s}"], ["a = 5 m * 3 s", "15 \\, s \\cdot m"], ["a = (3 m) ^ 2", "9 \\, m^{2}"],
  ])("%s is shown as %s", async (line, text) => { expect(await shown(line as string)).toBe(text); });

  it("a value with no unit shows no unit", async () => { expect(await shown("a = 6 m / 2 m")).toBe("3"); });
});

describe("vectors and matrices (MATH-08)", () => {
  it("a row shows in one line, a matrix in rows, a column one below the other, every cell with the same six-digit rule", async () => {
    expect(await shown("v = [1, 2, 3]")).toBe("\\begin{bmatrix}1 & 2 & 3\\end{bmatrix}");
    expect(await shown("M = [1, 2; 3, 4]")).toBe("\\begin{bmatrix}1 & 2 \\\\ 3 & 4\\end{bmatrix}");
    expect(await shown("c = transpose([1, 2])")).toBe("\\begin{bmatrix}1 \\\\ 2\\end{bmatrix}");
    expect(await shown("v = [1 / 3, 2 / 3, 1e-10]")).toBe("\\begin{bmatrix}0.333333 & 0.666667 & 1e-10\\end{bmatrix}");
  });
  it("a matrix with a unit shows the unit once after it", async () => {
    expect(await shown("v = [1, 2, 3] m")).toBe("\\begin{bmatrix}1 & 2 & 3\\end{bmatrix} \\, m");
  });
  it("a matrix reports its size as rows by columns, and a single number as 1x1", async () => {
    expect((await solve("M = [1, 2, 3; 4, 5, 6]")).solution!.size).toBe("2x3");
    expect((await solve("a = 5")).solution!.size).toBe("1x1");
    expect((await solve("v = [1, 2, 3]")).solution!.size).toBe("1x3");
  });
  it("a complex answer shows its real and imaginary parts, and a result with no imaginary part shows only the real part", async () => {
    expect(await shown("z = 3 + 4i")).toBe("3 + 4i");
    expect(await shown("z = 3 - 4i")).toBe("3 - 4i");
    expect(await shown("z = sqrt(3 + 4i)")).toBe("2 + 1i");
    expect(await shown("z = (3 + 4i) * (3 - 4i)")).toBe("25");
  });

});
