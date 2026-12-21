# Stage 2: are the documentation examples correct? (findings, 2026-12-19)

Method: every example equation on all 165 pages was run through the real solver (audit report.md in this
folder). I then compared each result with (a) the known mathematical answer and (b) what the page text says
the function does. The 180 checkable trigonometric examples were also computed independently in JavaScript.
Nothing in the solver was changed.

## A. The solver does not do what the page says (your decision: change the solver or change the page)
Each line was confirmed with a one-line example, not only from the page.

1. **Several functions use only their first argument.** The pages say they take "1 or more" values.
   `min(3,1,2)` returns 3 (should be 1); `max(3,1,2)` returns 3; `mean(1,2,6)` returns 1 (should be 3);
   `sum(1,2,3)` returns 1 (should be 6); `median(5,1,3)` returns 5 (should be 3); `range(1,9,4)` returns 0
   (should be 8); `minu`/`maxu` the same. Pages: Min Max Minu Maxu, mean median mode range, sum function.
   Source: `solver/functions/basic/min.ts` reads only `args[0]`.
2. **`ln`, `log` and `log10` do not work on vectors or matrices.** `ln([1,10,100])` returns one number (the
   first element's log). The page says they return "an item of the same size". `log2` works correctly.
3. **Complex numbers are mostly ignored.** `abs(3+4i)` returns 3 (should be 5); `ln(3+4i)` returns ln 3;
   `imag([1+2i,3+4i])` collapses to a 1x1 result. `imag(3+4i)` alone works. Affects the abs, ln/log,
   real/imag and conj pages (my audit shows only real parts, so I could not check those pages' other examples).
4. **`matpow` argument order.** Page: `MatPow(n, matrix)`. Solver: `matpow(matrix, n)` (`mat-pow.ts`). Every
   example on the page returns a wrong number as a result.
5. **`power(x, base)` with a vector exponent returns a single number.** Convention is exponent first, base
   second, and a vector base works, but `power(3*x, e)` (a vector exponent) does not. That breaks the expfit
   and Fourier/FFT examples (the fit comes back `[0;0]`; the Gaussian signal is all zeros).
6. **Units are dropped by `trace`, `rsnorm` and `csnorm`** (`trace([1,2;3,4] m)` returns 5, not 5 m).
7. **`erf(0)` returns 1e-9, not 0** (small approximation error; `erf(1)` is correct to about 7 digits).
8. **`firstPos` on a column vector returns only the first crossing**, on a row vector all of them.

## B. Problems in the pages themselves (fixable as page edits in Stage 3)
- logfit: four placeholder blocks `newEquation=1`, and examples use `x`, `y1` that are never defined.
- expfit: a stray block `d`, a block `R2=`, and examples depending on item A5 above.
- polyfit: blocks `R2=` and `R4=` with no right-hand side.
- Newton Cotes: the Simpson 3/8 example uses 9 points; the method needs 4, 7, 10, ... points.
- qr: the example names a variable `R`, a reserved constant. root function: `x=0:1:100` must be `[0:1:100]`.
- Misleading examples whose answer is arithmetically right but not what the variable says: `numAbove =
  countnonzero(data - 5)` (counts values different from 5, returns 7); `aboveThresh = nonzero(data - 5)`;
  `relu = where(v, v, 0)` and `where(x, x, -1*x)` (the condition is the value itself, so nothing is clipped).
- Cholesky: the example calls the result `Upper`, but the function returns the lower-triangular factor.
- Empty or missing: LUDecomp page is empty; parse-date (a stub function) has no examples; `isnan`, `isinf` and
  `squash` have no row on the functions page; six pages exist that nothing links to (Append, firstPos, IntVec,
  numinds, "rand randMat", round); the `rand` link has a trailing space in its slug.
- Probably deliberate error demos (the pages say they validate error messages): `asec(0)`, `acsc(0)`,
  `acoth(0)`, `asech(pi)` and the like return an error; `floor(10m, count)`; `floor(10, 2, 5)`.
  Not yet checked: that each of those pages actually says the error is expected.
- 54 pages have no Syntax or parameter section and 64 have no Notes section (audit report.md).

## C. Checked and correct
- Trigonometric (5 pages): 180 examples match an independent calculation, 0 differences.
- Checked by hand against the known answer and correct: abs (real inputs), cbrt, exp, expm1, factorial,
  floor/ceil with units, gcd, lcm, hypot, log1p, log2, maxInd/minInd, mod, nchoosek, round, sign, size, sqrt,
  trunc, all, any, append, arange, argsort, clip, cummax/cummin/cumprod/cumsum, diff, flatten, intvec, linspace,
  logspace, meshgrid, nonzero, numinds, percentile, quantile, rand/randmat shapes, repeat, roll, searchsorted,
  sort, unique, corr, cov (sample), stdev (population, as its page says), variance, kurtosis, skewness,
  every Matrix and Array page (conj and dot with complex entries not checkable), cholesky values, cond, cumtrapz,
  derivative, det, eig, expm, gausse, gradient, integrate, inverselu, isposdef, lstsq, newtoncotes (orders 1,
  2, 4), nullspace, orth, pinv, rank, solve, svd, trapz, binocdf/binopdf, chi2cdf/chi2inv, conv, expcdf,
  erfc, fcdf/finv, gamma, lgamma, histogram, ifelse, incsearch, interpolate, normcdf/norminv, ode4 (matches
  the closed-form solution), poisscdf, polyfit, powerfit, randn, secant, bisect, falsepos, spline, tcdf/tinv.

## D. Not verifiable by this audit
Random functions (only shape and range checked), plot blocks, and the imaginary part of any result.
