import { describe, it, expect } from "vitest";
import { solveBlocks, eq } from "../numerical/solve-blocks";

// sign(x, pos, neg, zero): the value for each case. Left out they are 1, -1 and 0 (the old CADWOLF sign).
describe("sign with a value for each case", () => {
  it("sign(x) is still -1, 0 or 1", async () => {
    const r = await solveBlocks([eq("a = sign([-2, 0, 3])")]);
    expect([r.solution?.real["0-0"], r.solution?.real["0-1"], r.solution?.real["0-2"]]).toEqual([-1, 0, 1]);
  });
  it("sign(x, pos, neg, zero) gives the value of each case", async () => {
    const r = await solveBlocks([eq("a = sign([-2, 0, 3], 5, 7, 9)")]);
    expect([r.solution?.real["0-0"], r.solution?.real["0-1"], r.solution?.real["0-2"]]).toEqual([7, 9, 5]);
  });
  it("sign(x, 1, 0) is 1 for a positive x and 0 otherwise (a step)", async () => {
    const r = await solveBlocks([eq("L = 30 m"), eq("y = [10 m, 30 m, 45 m]"), eq("a = sign(y - L, 1, 0)")]);
    expect(r.errors).toHaveLength(0);
    expect([r.solution?.real["0-0"], r.solution?.real["0-1"], r.solution?.real["0-2"]]).toEqual([0, 0, 1]);
  });
  it("left out, neg is -1 and zero is 0", async () => {
    const r = await solveBlocks([eq("a = sign([-2, 0, 3], 5)")]);
    expect([r.solution?.real["0-0"], r.solution?.real["0-1"], r.solution?.real["0-2"]]).toEqual([-1, 0, 5]);
  });
  it("more than four arguments is an error", async () => {
    const r = await solveBlocks([eq("a = sign(1, 1, 2, 3, 4)")]);
    expect(r.errors.length).toBeGreaterThan(0);
  });
  it("a complex x with a value for each case is an error", async () => {
    const r = await solveBlocks([eq("a = sign(1+2i, 1, 0)")]);
    expect(r.errors.length).toBeGreaterThan(0);
  });
});
