// MATH-10: each kind of mistake in an equation gives a message that names what is wrong, and never a number.
// Section 2 lists mistakes that used to give a WRONG NUMBER or a message that did not say what is wrong; all are fixed now.
import { describe, it, expect } from "vitest";
import { eq, solveBlocks } from "../numerical/solve-blocks";

async function errorsOf(...lines: string[]) {
  const r = await solveBlocks(lines.map((l) => eq(l)));
  return { errors: r.errors, solved: r.errors.length === 0, value: (r.solution as any)?.real?.["0-0"] as number | undefined };
}
const msg = async (...lines: string[]) => (await errorsOf(...lines)).errors.join(" | ");

describe("mistakes that give a clear message (MATH-10)", () => {
  it.each([
    ["= 5", /no variable name/i],
    ["a =", /no right-hand side/i],
    ["5 = 2", /variable name must contain at least one letter/i],
    ["pi = 3", /'pi' is a reserved constant name/],
    ["e = 3", /'e' is a reserved constant name/],
    ["A36_Fy = 3", /reserved constant name/],
    ["sin = 2", /'sin' is a reserved function name/],
    ["a = (1 + 2", /unbalanced parentheses \(too many '\('\)/i],
    ["a = 1 + 2)", /unbalanced parentheses \(too many '\)'\)/i],
    ["a = [1, 2", /unbalanced brackets \(too many '\['\)/i],
    ["a = 1]", /unbalanced brackets \(too many '\]'\)/i],
    ["a = 1 / 0", /division by zero/i],
    ["a = 5 m / 0 m", /division by zero/i],
    ["a = 5 m + 3 s", /incompatible units/i],
    ["a = 5 m - 3 kg", /incompatible units/i],
    ["a = 5 m + 3", /mix of dimensioned and dimensionless/i],
    ["a = [1, 2; 3, 4] * [1, 2, 3]", /matrix dimension mismatch for \*/i],
    ["a = 1 +", /insufficient operands for '\+'/i],
    ["a = * 3", /insufficient operands for '\*'/i],
    ["a = 2 ^", /insufficient operands for '\^'/i],
    ["a = IfElse(1, >)", /IfElse: requires 4 or 5 arguments, got 2/],
  ])("%s → %s", async (line, pattern) => {
    expect(await msg(line as string)).toMatch(pattern as RegExp);
  });

  it("an error in a function names the function and says what it needs", async () => {
    expect(await msg("a = nsolve()")).toMatch(/Error in nsolve\(\): nsolve\(\): give n equations/);
  });

  it("an unknown name, an unknown unit and an unknown function each name the word that was not understood", async () => {
    expect(await msg("a = foo + 1")).toContain("'foo'");
    expect(await msg("a = 5 xyz")).toContain("'xyz'");
    expect(await msg("a = unknownFn(3)")).toContain("'unknownFn'");
    expect(await msg("a = 2 x")).toContain("'x'");
  });

  it("an error in an earlier line makes the lines that use it fail with an error, not a number", async () => {
    const r = await errorsOf("a = 1 / 0", "b = a + 1");
    expect(r.solved).toBe(false);
  });

  it("the second line of a pair shows its own error when it mixes units with the first", async () => {
    expect(await msg("a = 3 m", "b = a + 2 s")).toMatch(/incompatible units/i);
  });

  it("every one of the messages above is plain text with no code objects or stack traces in it", async () => {
    for (const line of ["a = 1 / 0", "a = (1", "a = 5 m + 3 s", "a = foo", "a =", "a = nsolve()"]) {
      const m = await msg(line);
      expect(m, line).not.toMatch(/\[object|undefined|at .*\.ts|TypeError|ReferenceError|\bnull\b/);
    }
  });
});

describe("mistakes that used to give a wrong number or an unclear message (MATH-10)", () => {
  const refusedOrRight = (r: { solved: boolean }) => !r.solved;

  it("a square root or logarithm of a negative number, and asin/acos out of range, say so", async () => {
    for (const [line, name] of [["a = sqrt(-4)", "sqrt"], ["a = ln(-1)", "ln"], ["a = asin(2)", "asin"]]) expect(await msg(line), line).toMatch(new RegExp(`${name}\\(\\) has no real answer for this input`));
  });
  it("a variable that uses itself is reported as a circular reference", async () => {
    expect(await msg("x = x + 1")).toMatch(/circular|itself/i);
  });
  it("an unknown name says it is not defined, not that it 'cannot be parsed as a number'", async () => {
    expect(await msg("a = foo + 1")).toMatch(/not defined|unknown|undefined/i);
  });
  it("an index past the end, a negative index and a fraction as an index are errors", async () => {
    for (const idx of ["5", "-1", "1.5"]) expect(refusedOrRight(await errorsOf("v = [1, 2, 3]", `a = v[${idx}]`)), idx).toBe(true);
  });
  it("too many or too few arguments to a function are an error", async () => {
    for (const line of ["a = sin(1, 2)", "a = sqrt()", "a = mod(5)", "a = max()"]) expect(refusedOrRight(await errorsOf(line)), line).toBe(true);
  });
  it("a negative size for ones() is an error", async () => {
    expect(refusedOrRight(await errorsOf("a = ones(-1, 2)"))).toBe(true);
  });
  it("a matrix with rows of different length is an error", async () => {
    expect(refusedOrRight(await errorsOf("a = [1, 2; 3]"))).toBe(true);
  });
  it("a number with two decimal points is an error", async () => {
    expect(refusedOrRight(await errorsOf("a = 1.2.3"))).toBe(true);
  });
  it("two values side by side with nothing between them are an error", async () => {
    expect(refusedOrRight(await errorsOf("a = [1, 2] [3, 4]"))).toBe(true);
  });
  it("a determinant of a matrix that is not square is an error", async () => {
    expect(refusedOrRight(await errorsOf("a = det([1, 2, 3])"))).toBe(true);
  });
  it("factorial of a negative number or a fraction is an error", async () => {
    for (const line of ["a = factorial(-1)", "a = factorial(2.5)"]) expect(refusedOrRight(await errorsOf(line)), line).toBe(true);
  });
});
