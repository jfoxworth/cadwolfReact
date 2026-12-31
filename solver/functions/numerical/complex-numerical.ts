import type { Matrix, SolveContext } from "../../types";
import type { C } from "../complex-math";
import { c, add, sub, mul, div, scale, cabs, cpow } from "../complex-math";
import { evaluateWithComplex, type UnitInfo } from "./eval-with";

// Complex versions of secant, ode4, derivative and derivativeun.
//   secant      the same iteration, with complex values: x(n+1) = x(n) - f(x(n))·(x(n) - x(n-1)) / (f(x(n)) - f(x(n-1)))
//   ode4        the same Runge-Kutta steps with complex states, and complex x when the path goes through the complex plane
//   derivative  the stencil is linear in y, so it is applied to the real and the imaginary part, then divided by h^order
//   derivativeun  the same three-point Lagrange derivative as the real function; the nearest bracket is the one at the
//               smallest distance |q - x|
// bisect, falsepos and incsearch are not here: they need the sign of f on a real interval, which a complex value does not have.

const sortedKeys = (m: Matrix): string[] =>
  Object.keys(m).sort((a, b) => {
    const [ar, ac] = a.split("-").map(Number);
    const [br, bc] = b.split("-").map(Number);
    return ar !== br ? ar - br : ac - bc;
  });
const vec = (re: Matrix, im: Matrix): C[] =>
  sortedKeys({ ...re, ...im }).map((k) => c(re[k] ?? 0, im[k] ?? 0));

export async function secantComplexImpl(
  rawExpr: string,
  x1In: C,
  x2In: C,
  es: number,
  maxit: number,
  ctx: SolveContext,
  xUnit?: UnitInfo,
): Promise<{ real: Matrix; imag: Matrix }> {
  const evalAt = async (x: C): Promise<C> => {
    const r = await evaluateWithComplex(rawExpr, "secant", ctx, [{ name: "x", value: x.re, imag: x.im, unit: xUnit }]);
    return c(r.re, r.im);
  };
  let x1 = x1In, x2 = x2In;
  let y1 = await evalAt(x1);
  let ea = 100;
  let iter = 0;
  for (iter = 0; iter < maxit; iter++) {
    const y2 = await evalAt(x2);
    const denom = sub(y2, y1);
    if (cabs(denom) < 1e-14) break;
    const xNew = sub(x2, div(mul(y2, sub(x2, x1)), denom));
    if (cabs(xNew) !== 0) ea = (cabs(sub(xNew, x2)) / cabs(xNew)) * 100;
    if (ea < es || cabs(y2) < 1e-14) { x2 = xNew; break; }
    x1 = x2; y1 = y2;
    x2 = xNew;
  }
  return { real: { "0-0": x2.re, "0-1": ea, "0-2": iter + 1 }, imag: { "0-0": x2.im, "0-1": 0, "0-2": 0 } };
}

function splitTopLevel(s: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let current = "";
  for (const ch of s) {
    if (ch === "(" || ch === "[") depth++;
    else if (ch === ")" || ch === "]") depth--;
    if (ch === "," && depth === 0) { parts.push(current.trim()); current = ""; }
    else current += ch;
  }
  if (current.trim()) parts.push(current.trim());
  return parts;
}
function stripBrackets(s: string): string {
  const t = s.trim();
  return (t.startsWith("[") && t.endsWith("]")) || (t.startsWith("(") && t.endsWith(")")) ? t.slice(1, -1).trim() : t;
}

export async function ode4ComplexImpl(
  rawExprStr: string,
  xRe: Matrix, xIm: Matrix,
  y0Re: Matrix, y0Im: Matrix,
  ctx: SolveContext,
  xUnit?: UnitInfo,
  yUnit?: UnitInfo,
  yUnits?: UnitInfo[],
): Promise<{ real: Matrix; imag: Matrix }> {
  const exprs = splitTopLevel(stripBrackets(rawExprStr));
  const nStates = exprs.length;
  const times = vec(xRe, xIm);
  const y0 = vec(y0Re, y0Im);
  let y: C[] = Array.from({ length: nStates }, (_, i) => y0[i] ?? c(0));
  const real: Matrix = {}, imag: Matrix = {};

  const derivs = async (x: C, state: C[]): Promise<C[]> => {
    const vars = [
      { name: "x", value: x.re, imag: x.im, unit: xUnit },
      ...state.map((z, i) => ({ name: `y${i}`, value: z.re, imag: z.im, unit: yUnits?.[i] ?? yUnit })),
    ];
    return Promise.all(exprs.map(async (e) => { const r = await evaluateWithComplex(e, "ode4", ctx, vars); return c(r.re, r.im); }));
  };

  if (times.length === 0) {
    y.forEach((z, s) => { real[`${s}-0`] = z.re; imag[`${s}-0`] = z.im; });
    return { real, imag };
  }
  for (let i = 0; i < times.length; i++) {
    const x = times[i]!;
    y.forEach((z, s) => { real[`${s}-${i}`] = z.re; imag[`${s}-${i}`] = z.im; });
    if (i < times.length - 1) {
      const dx = sub(times[i + 1]!, x);
      const half = scale(dx, 0.5);
      const k1 = await derivs(x, y);
      const k2 = await derivs(add(x, half), y.map((v, s) => add(v, mul(half, k1[s]!))));
      const k3 = await derivs(add(x, half), y.map((v, s) => add(v, mul(half, k2[s]!))));
      const k4 = await derivs(add(x, dx), y.map((v, s) => add(v, mul(dx, k3[s]!))));
      y = y.map((v, s) => add(v, mul(scale(dx, 1 / 6), add(add(k1[s]!, scale(k2[s]!, 2)), add(scale(k3[s]!, 2), k4[s]!)))));
    }
  }
  return { real, imag };
}

// derivative(y, h, order, accuracy) for complex y and/or h: the stencil for h = 1 on each part of y, divided by h^order.
export async function derivativeComplex(
  fn: (args: Matrix[], ctx: SolveContext) => Promise<Matrix>,
  yRe: Matrix, yIm: Matrix, h: C, order: number, accuracy: Matrix | undefined,
  ctx: SolveContext,
): Promise<{ real: Matrix; imag: Matrix }> {
  const rest = accuracy ? [accuracy] : [];
  const re = await fn([yRe, { "0-0": 1 }, { "0-0": order }, ...rest], ctx);
  const im = await fn([yIm, { "0-0": 1 }, { "0-0": order }, ...rest], ctx);
  const hn = cpow(h, c(order));
  const real: Matrix = {}, imag: Matrix = {};
  for (const k of new Set([...Object.keys(re), ...Object.keys(im)])) {
    const q = div(c(re[k] ?? 0, im[k] ?? 0), hn);
    real[k] = q.re; imag[k] = q.im;
  }
  return { real, imag };
}

// derivativeun(xlocs, f_x, newx) for complex data (the real function's algorithm, with complex arithmetic).
export function derivativeunComplex(xl: C[], fx: C[], nx: C[]): { real: Matrix; imag: Matrix } {
  const n = xl.length, nNew = nx.length;
  const real: Matrix = {}, imag: Matrix = {};
  if (n < 5) return { real: { "0-0": 0 }, imag: { "0-0": 0 } };
  let i = 1;
  for (let newi = 0; newi < nNew; newi++) {
    const q = nx[newi]!;
    let found = false;
    while (!found && i < n - 1) {
      const d0 = cabs(sub(q, xl[i - 1]!)), d1 = cabs(sub(q, xl[i]!)), d2 = cabs(sub(q, xl[i + 1]!));
      const nearest =
        (d1 < d0 && d1 < d2) || (d1 < d0 && d1 === d2) || (d1 === d0 && d1 < d2) ||
        (d1 < d2 && i === 1) || (d1 < d0 && i === n - 2);
      if (nearest) {
        found = true;
        const [x0, x1, x2] = [xl[i - 1]!, xl[i]!, xl[i + 1]!];
        const [f0, f1, f2] = [fx[i - 1] ?? c(0), fx[i] ?? c(0), fx[i + 1] ?? c(0)];
        const two = scale(q, 2);
        const t0 = mul(f0, div(sub(sub(two, x1), x2), mul(sub(x0, x1), sub(x0, x2))));
        const t1 = mul(f1, div(sub(sub(two, x0), x2), mul(sub(x1, x0), sub(x1, x2))));
        const t2 = mul(f2, div(sub(sub(two, x0), x1), mul(sub(x2, x0), sub(x2, x1))));
        const z = add(add(t0, t1), t2);
        real[`0-${newi}`] = z.re; imag[`0-${newi}`] = z.im;
      } else i++;
    }
    if (!found) { real[`0-${newi}`] = 0; imag[`0-${newi}`] = 0; }
  }
  if (Object.keys(real).length === 0) return { real: { "0-0": 0 }, imag: { "0-0": 0 } };
  return { real, imag };
}
