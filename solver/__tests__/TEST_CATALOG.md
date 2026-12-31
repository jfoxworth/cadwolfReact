# Test Catalog

This file documents all unit tests across `solver/__tests__/`. Update it whenever tests are added, removed, or changed. Each entry lists the test file, test count, and what scenarios are covered.

---

## solver/functions/basic/

| Function | Test File | Tests | Coverage |
|----------|-----------|-------|----------|
| `abs` | `__tests__/basic/abs.test.ts` | 14 | Scalar (+/−/0/float), row vector, 2D matrix (2×2, 3×3), empty matrix, pipeline (+/−/float/0), pipeline vector, pipeline inline 2D |
| `ceil` | `__tests__/basic/ceil.test.ts` | 16 | Scalar (pos/neg/int/small), with unit multiplier, row vector, 2D matrix (2×2, 3×3), empty matrix, pipeline (5 scalar cases), pipeline vector, pipeline inline 2D |
| `floor` | `__tests__/basic/floor.test.ts` | 16 | Scalar (pos/neg/int/small), with unit multiplier, row vector, 2D matrix (2×2, 3×3), empty matrix, pipeline (5 scalar cases), pipeline vector, pipeline inline 2D |
| `max` | `__tests__/basic/max.test.ts` | 17 | Scalar (+/−/0), vector (start/end/middle/all-neg/mixed/dupe/float), 2D matrix (2×2, 3×3, all-neg), pipeline (2 scalar), pipeline vector (2 cases), pipeline inline 2D |
| `maxInd` | `__tests__/basic/maxInd.test.ts` | 13 | Scalar, max at start/end/middle, all-same, all-neg, floats, mixed, 5-element, pipeline vector (3 cases), pipeline scalar |
| `maxu` | `__tests__/basic/maxu.test.ts` | 12 | Scalar (+/−/0), vector (basic/all-neg/mixed/floats), 2D matrix (2×2, 3×2), pipeline (2 scalar), pipeline vector (2 cases) |
| `min` | `__tests__/basic/min.test.ts` | 17 | Scalar (+/−/0), vector (start/end/middle/all-neg/mixed/dupe/float), 2D matrix (2×2, 3×3, all-neg), pipeline (2 scalar), pipeline vector (2 cases), pipeline inline 2D |
| `minInd` | `__tests__/basic/minInd.test.ts` | 13 | Scalar, min at start/end/middle, all-same, all-neg, floats, mixed, 5-element, pipeline vector (3 cases), pipeline scalar |
| `minu` | `__tests__/basic/minu.test.ts` | 12 | Scalar (+/−/0), vector (basic/all-neg/mixed/floats), 2D matrix (2×2, 3×2), pipeline (2 scalar), pipeline vector (2 cases) |
| `round` | `__tests__/basic/round.test.ts` | 22 | n=0 (pos/neg/half/int/zero), n=2, n=3, n=-1 (×2), row vector (2 cases), 2D matrix (2×2, 3×3), empty, pipeline (5 scalar), pipeline vector, pipeline inline 2D |
| `sign` | `__tests__/basic/sign.test.ts` | 18 | Scalar (+int/−int/0/+float/−float/large+/large−), vector (mixed/all-pos/all-neg), 2D matrix (2×2, 3×3), empty, pipeline (5 scalar), pipeline vector (2 cases), pipeline inline 2D |
| `sign` with values | `__tests__/basic/sign-cases.test.ts` | 6 | `sign(x, pos, neg, zero)`: the value for each case (left out: 1, −1, 0), `sign(y − L, 1, 0)` as a step, more than four arguments and a complex x are errors |

**Total basic tests: ~170**

---

### abs — Test Details (`__tests__/basic/abs.test.ts`)

**Direct call — scalar:**
- Positive scalar `{ "0-0": 5 }` → `5`
- Negative scalar `{ "0-0": -5 }` → `5`
- Zero `{ "0-0": 0 }` → `0`
- Negative float `{ "0-0": -3.7 }` → `3.7`

**Direct call — vector:**
- Row vector `[-3, 2, -1, 0]` → `[3, 2, 1, 0]`
- All-negative vector → all positive

**Direct call — 2D matrix:**
- 2×2 matrix `[[-1,2],[-3,4]]` → `[[1,2],[3,4]]`
- 3×3 matrix with mixed values → all positive

**Direct call — edge:**
- Empty matrix `{}` → `{}`

**Pipeline:**
- `x = abs(5)` → `5`
- `x = abs(-5)` → `5`
- `x = abs(-3.7)` → `3.7`
- `x = abs(0)` → `0`
- Vector `[-3, 0, 5, -1.5]` via `documentEquations` → element-wise abs
- All-positive vector → unchanged
- Inline 2D `abs([-1,2;-3,4])` → `[[1,2],[3,4]]`

---

### ceil — Test Details (`__tests__/basic/ceil.test.ts`)

**Direct call — scalar (no multiplier):**
- `3.1` → `4`
- `-3.9` → `-3`
- `5.0` → `5`
- `-4.0` → `-4`
- `0.001` → `1`
- `-0.001` → `0`

**Direct call — with unit multiplier:**
- `1.2` with mult `0.5` → `1.5`
- `2.0` with mult `0.5` → `2.0`
- `3.1` with mult `0` → `4` (fallback to plain ceil)

**Direct call — vector:**
- `[1.1, -2.9, 3.0, -0.5]` → `[2, -2, 3, 0]`

**Direct call — 2D matrix:**
- 2×2: `[[1.1,2.9],[-1.1,-2.9]]` → `[[2,3],[-1,-2]]`
- 3×3: mixed values verified element-wise

**Direct call — edge:**
- Empty matrix `{}` → `{}`

**Pipeline:**
- `ceil(3.1)` → `4`
- `ceil(-3.9)` → `-3`
- `ceil(5)` → `5`
- `ceil(-0.1)` → `0`
- `ceil(0.9)` → `1`
- Vector `[1.1, -2.9, 3.0, -0.5]` → `[2, -2, 3, 0]`
- Inline 2D `ceil([1.1,2.9;3.0,4.3])` → `[[2,3],[3,5]]`

---

### floor — Test Details (`__tests__/basic/floor.test.ts`)

**Direct call — scalar (no multiplier):**
- `3.9` → `3`
- `-3.1` → `-4`
- `5.0` → `5`
- `-4.0` → `-4`
- `0.999` → `0`
- `-0.001` → `-1`

**Direct call — with unit multiplier:**
- `1.7` with mult `0.5` → `1.5`
- `2.0` with mult `0.5` → `2.0`
- `3.9` with mult `0` → `3` (fallback to plain floor)

**Direct call — vector:**
- `[1.9, -2.1, 3.0, -0.5]` → `[1, -3, 3, -1]`

**Direct call — 2D matrix:**
- 2×2: `[[1.9,2.1],[-1.1,-2.9]]` → `[[1,2],[-2,-3]]`
- 3×3: mixed values verified element-wise

**Direct call — edge:**
- Empty matrix `{}` → `{}`

**Pipeline:**
- `floor(3.9)` → `3`
- `floor(-3.1)` → `-4`
- `floor(5)` → `5`
- `floor(0.9)` → `0`
- `floor(-0.1)` → `-1`
- Vector `[1.9, -2.1, 3.0, -0.5]` → `[1, -3, 3, -1]`
- Inline 2D `floor([1.9,2.1;3.7,4.3])` → `[[1,2],[3,4]]`

---

### max — Test Details (`__tests__/basic/max.test.ts`)

**Direct call — scalar:**
- Single positive → same
- Single negative → same
- Zero → 0

**Direct call — vector:**
- Max at start → first element
- Max at end → last element
- Max in middle → middle element
- All negative → least negative
- Mixed pos/neg → largest positive
- Duplicates → max value
- Floats → correct max

**Direct call — 2D matrix:**
- 2×2: overall max
- 3×3: max = 9 (at `[1-1]`)
- 2×3 all-negative: least negative

**Pipeline:**
- `max(7)` → `7`
- `max(-3)` → `-3`
- Vector `[2, 8, 5, 1]` → `8`
- All-negative vector → least negative
- Inline 2D `max([1,5;3,2])` → `5`

---

### maxInd — Test Details (`__tests__/basic/maxInd.test.ts`)

**Direct call:**
- Single element → `0`
- Max at index 0 → `0`
- Max at last index → `N-1`
- Max in middle → correct index
- All same values → `0`
- All negative → index of least-negative
- Float values → correct index
- Mixed pos/neg → index of largest
- 5-element vector, max at index 4

**Pipeline:**
- `[2, 8, 5, 1]` → index `1`
- `[10, 3, 7, 2, 9]` → index `0`
- All-negative `[-4, -1, -9, -2]` → index `1`
- Single scalar → `0`

---

### maxu — Test Details (`__tests__/basic/maxu.test.ts`)

**Direct call — scalar:** positive, negative, zero

**Direct call — vector:** basic, all-neg, mixed, floats

**Direct call — 2D matrix:** 2×2, 3×2

**Pipeline:**
- `maxu(7)` → `7`
- `maxu(-3)` → `-3`
- Vector `[2, 8, 5, 1]` → `8`
- All-negative vector → least negative

---

### min — Test Details (`__tests__/basic/min.test.ts`)

*(Mirror of max with min semantics)*

**Direct call — scalar:** positive, negative, zero

**Direct call — vector:** min at start/end/middle, all-negative, mixed, duplicates, floats

**Direct call — 2D matrix:** 2×2, 3×3, 2×3 all-negative

**Pipeline:**
- `min(7)` → `7`
- `min(-3)` → `-3`
- Vector `[2, 8, 1, 5]` → `1`
- All-negative vector `[-4, -1, -9, -2]` → `-9`
- Inline 2D `min([4,1;3,2])` → `1`

---

### minInd — Test Details (`__tests__/basic/minInd.test.ts`)

*(Mirror of maxInd with min semantics)*

**Direct call:** single, min at start/end/middle, all-same, all-neg, floats, mixed, 5-element

**Pipeline:**
- `[2, 8, 1, 5]` → index `2`
- `[10, 3, 7, 2, 9]` → index `3`
- All-negative `[-4, -1, -9, -2]` → index `2`
- Single scalar → `0`

---

### minu — Test Details (`__tests__/basic/minu.test.ts`)

*(Mirror of maxu with min semantics)*

**Direct call:** scalar (pos/neg/zero), vector (basic/all-neg/mixed/floats), 2D matrix (2×2, 3×2)

**Pipeline:**
- `minu(7)` → `7`
- `minu(-3)` → `-3`
- Vector `[2, 8, 1, 5]` → `1`
- All-negative vector → most negative

---

### round — Test Details (`__tests__/basic/round.test.ts`)

**Direct call — n=0 (default):**
- `3.4` → `3`
- `3.5` → `4` (half rounds up)
- `3.9` → `4`
- `-3.4` → `-3`
- `-3.9` → `-4`
- Exact integer → unchanged
- Zero → `0`

**Direct call — explicit n:**
- n=2: `3.14159` → `3.14`
- n=2: `-2.567` → `-2.57`
- n=3: `1.23456` → `1.235`
- n=-1: `15` → `20`
- n=-1: `14` → `10`

**Direct call — vector:**
- `[1.4, 2.6, -1.5, 0.0]` n=0 → `[1, 3, -1, 0]`
- `[1.15, 2.25, 3.35]` n=1 → `[1.2, 2.3, 3.4]`

**Direct call — 2D matrix:**
- 2×2 n=0: `[[1.4,2.6],[-3.5,4.1]]` → `[[1,3],[-3,4]]`
- 3×3 n=2: verified element-wise

**Direct call — edge:**
- Empty matrix → `{}`

**Pipeline:**
- `round(3.4)` → `3`
- `round(3.5)` → `4`
- `round(3.9)` → `4`
- `round(-3.6)` → `-4`
- `round(3.14159, 2)` → `3.14`
- Vector `[1.4, 2.6, 3.5, 4.1]` → `[1, 3, 4, 4]`
- Inline 2D `round([1.4,2.6;3.5,4.1])` → `[[1,3],[4,4]]`

---

### sign — Test Details (`__tests__/basic/sign.test.ts`)

**Direct call — scalar:**
- Positive integer → `1`
- Negative integer → `-1`
- Zero → `0`
- Positive float → `1`
- Negative float → `-1`
- Large positive → `1`
- Large negative → `-1`

**Direct call — vector:**
- `[-3, 0, 5]` → `[-1, 0, 1]`
- All positive → all `1`
- All negative → all `-1`

**Direct call — 2D matrix:**
- 2×2 mixed → element-wise signs
- 3×3 mixed → verified all 9 elements

**Direct call — edge:**
- Empty matrix → `{}`

**Pipeline:**
- `sign(5)` → `1`
- `sign(-5)` → `-1`
- `sign(0)` → `0`
- `sign(0.001)` → `1`
- `sign(-0.001)` → `-1`
- Vector `[-3, 0, 5]` → `[-1, 0, 1]`
- 5-element vector `[2, -4, 0, 7, -1]` → `[1, -1, 0, 1, -1]`
- Inline 2D `sign([-1,0;2,-3])` → `[[-1,0],[1,-1]]`

---

---

## solver/functions/basic/ — Unit Tests

All unit tests are in **`__tests__/basic/units.test.ts`** and use `solveDocument` to run the full pipeline including unit conversion (step 22: scaleUnits).

### Unit Categories

| Category | Description | Examples | Conv Factor |
|----------|-------------|---------|-------------|
| Simple | SI base units, factor = 1 | m, s, kg | 1 |
| Compound | Two SI units combined, factor = 1 | m/s, N*m | 1 |
| Converted | Non-SI, requires conversion to SI | ft, in, lb | 0.3048, 0.0254, 0.4536 |

For converted units, the stored `solution.real["0-0"]` is `rawValue × conv_factor` (SI value). Tests compute expected values as `rawValue × conv_factor` using the same formula.

### Function-by-Function Unit Coverage

| Function | Simple (m) | Compound (m/s, N\*m) | Converted (ft, in, lb) | Notes |
|----------|-----------|---------------------|------------------------|-------|
| `abs` | 3 tests | 2 tests | 3 tests (ft, in, lb) | Result unit = "m" or "kg" |
| `ceil` | 3 tests | 2 tests | 3 tests (ft, in, lb) | Expected = Math.ceil(val × factor) |
| `floor` | 3 tests | 2 tests | 3 tests (ft, in, lb) | Expected = Math.floor(val × factor) |
| `max` | 2 tests | 1 test | 2 tests (ft, lb) | Scalar input |
| `maxInd` | 2 tests | 1 test | 1 test | Result is dimensionless index |
| `maxu` | 2 tests | 1 test | 1 test (ft) | Same impl as max |
| `min` | 2 tests | 1 test | 2 tests (ft, lb) | Scalar input |
| `minInd` | 1 test | 1 test | 1 test | Result is dimensionless index |
| `minu` | 2 tests | 1 test | 1 test (ft) | Same impl as min |
| `round` | 3 tests | 2 tests | 3 tests (ft, in, lb) | Expected = Math.round(val × factor) |
| `sign` | 3 tests | 2 tests | 3 tests (ft, in, lb) | Result is dimensionless (−1, 0, 1); result unit = "" |

**Total unit tests: ~55**

### Key Assertions for Converted Units

```typescript
const FT_M  = 0.3048;      // 1 ft in meters
const IN_M  = 0.0254;      // 1 in in meters
const LB_KG = 0.45359237;  // 1 lb in kilograms

// Example: abs(-5 ft) stored as SI meters
expect(r.solution?.real["0-0"]).toBeCloseTo(5 * FT_M, 4); // 1.524 m

// Example: ceil(3.7 ft) in m → ceil(1.1278) = 2
expect(r.solution?.real["0-0"]).toBeCloseTo(Math.ceil(3.7 * FT_M), 4); // 2 m
```

---

## solver/functions/numerical/ — Unit Tests

These functions evaluate an expression many times with trial values of `x` (and, for `ode4`, `y0`, `y1`, …). The unit of `x` comes from the bounds (or the x vector for `ode4`), the root or bracket comes back in that unit, and an expression that fails to evaluate (for example a unit conflict) is reported as an error. The shared evaluator is `functions/numerical/eval-with.ts`. Tests solve equation blocks top to bottom through `numerical/solve-blocks.ts`.

| Function | Test File | Tests | Coverage |
|----------|-----------|-------|----------|
| `bisect` | `__tests__/numerical/bisect.test.ts` | 6 | Plain-number root; x takes the unit of the bounds (variable in m, root in m); bounds in mm give the same root; a unit conflict in f(x) is an error, not a wrong root; bounds with different units are an error; a three-reservoir junction head with unit-bearing variables, `sign`, `abs`, `sqrt` and `log10` solves with no unit error |
| `falsepos` | `__tests__/numerical/false-pos.test.ts` | 5 | Same five cases as `bisect` |
| `secant` | `__tests__/numerical/secant.test.ts` | 5 | Same five cases as `bisect`, with two starting guesses |
| `incsearch` | `__tests__/numerical/inc-search.test.ts` | 4 | Plain-number bracket; bracket returned in the bounds' unit; unit conflict in f(x) is an error; bounds with different units are an error |
| `ode4` | `__tests__/numerical/ode4.test.ts` | 6 | Plain-number integration; y takes the unit of y0 with x in s and the derivative in m/s; a unit conflict in the derivative is an error; starting values with different units (`[0m, 0m/s]`): each state keeps its own unit, the result is plain SI numbers, and a derivative that mixes two states' units is an error |

The root, bracket or y values carry the unit; for `bisect`, `falsepos` and `secant` the whole `[root, error%, iterations]` row is labelled with it, so the error and iteration count show the unit too.

---

## Standard rules for built-in functions: all arguments, element-wise logs, units

`__tests__/integration/variadic-and-unit-passthrough.test.ts` — 106 tests, run through the real pipeline.

- **All arguments are used, arrays are spread** (30 tests): for `min`, `max`, `minu`, `maxu`, `mean`, `median`, `mode`, `range` and `sum`, the same values given as all scalars, as a vector plus scalars, and as a matrix plus a scalar give the same answer (`sum([1,2,3], 4, 5)` = `sum(1,2,3,4,5)`). Also `min(1, 65, 2, 75, 8, -1)` = -1 and `max(...)` = 75, `mean(1,2,6)` = 3, and a single vector argument still works.
- **`ln`, `log`, `log10` are element-wise** (5 tests): a row vector and a 2x2 matrix keep their shape, `log(x, base)` on a vector, `log(x)` defaults to base 10, scalars unchanged.
- **Units pass through** (44 tests): 19 functions (the aggregators, `abs`, `stdev`, `cumsum`, `cummax`, `cummin`, `sort`, `diff`, `trace`, `csnorm`, `rsnorm`) each return the unit of their input, in metres and with the input given in feet; `trunc` in metres; `sum(1 m, 4 ft, 24 in)` adds in one unit; `min`/`max`/`mean` compare and average after conversion; an argument with no unit takes the unit of the others (`max(2 m, 0)`); arguments of different dimensions (`sum(1 m, 2 s)`) are an error.

- **Complex values** (12 tests): matrix literals keep the imaginary part of their cells (`[1+2i, 3+4i]`, `imag(...)` of it, a real matrix has none); `sum`, `mean`, `cumsum`, `diff` and `trace` add up the imaginary parts as well as the real parts (`sum(1+2i, 3+4i)` = 4+6i, `sum([1+2i, 3+4i], 5)` = 9+6i, `mean(1+2i, 3+4i, 5)` = 3+2i). When adding a function that is linear in its input, add it to `LINEAR_FNS` in `solver/steps/07-remove-builtin-equations.ts` and to these tests.
- **Ordering refuses complex numbers** (15 tests): `min`, `max`, `minu`, `maxu`, `minind`, `maxind`, `median`, `range`, `sort`, `cummax`, `cummin`, `percentile` and `quantile` give the error "complex numbers cannot be ordered" when any argument has an imaginary part; real input still works. When adding a function that needs an order between values, add it to `ORDERED_FNS` in `solver/steps/07-remove-builtin-equations.ts` and to these tests.

When a function is added that returns a quantity of the same dimension as its input, add it to the `KEEPS_UNIT` table in this file (and to `UNIT_TRANSPARENT_FNS` in `solver/steps/07-remove-builtin-equations.ts`).

---

## Complex arguments to built-in functions

`__tests__/math/complex-math.test.ts` (42 tests), `__tests__/linear-algebra/complex-linalg.test.ts` (35 tests) and `__tests__/integration/complex-functions.test.ts` (about 230 tests, through the real pipeline).

Every function either handles a complex argument correctly or refuses it with an error; none drops the imaginary part silently.
- **Complex versions** (`solver/functions/complex-math.ts`, principal branch): `abs`, `sign`, `sqrt`, `cbrt`, `exp`, `expm1`, `ln`, `log1p`, `log`, `log10`, `log2`, all trig, hyperbolic and inverse functions, `sinc`, `power`, `dotmult`, `dotdiv`, `prod`, `cumprod`. `complex-math.test.ts` checks that each one equals the real function on real input (10 test points), checks known values (abs(3+4i) = 5, sqrt(3+4i) = 2+i, exp(iπ) = −1, ln, sin, round trips asin∘sin, power, prod, det), and the units of `abs`, `sqrt`, `power`.
- **Applied to the real and the imaginary part separately**: `sum`, `mean`, `cumsum`, `diff`, `trace`, `trunc`, `deg2rad`, `rad2deg`, `round`, `floor`, `ceil`, and the functions that only rearrange elements (`transpose`, `fliplr`, `flipud`, `reshape`, `repmat`, `repeat`, `flatten`, `roll`, `tril`, `triu`, `diag`, `rotate`, `col2mat`, `row2mat`, `matll`, `matur`, `append`, `where`).
- **Bilinear** (f(a,b) = f(ar,br) − f(ai,bi) + i·(f(ar,bi) + f(ai,br))): `dot`, `cross`, `kron`, `conv`.
- **Matrix**: `det` (complex elimination), `matpow` (whole-number exponent), `norm` of a complex vector (p-norm of the magnitudes; a complex matrix is an error).
- **Order-dependent** functions (`min`, `max`, `sort`, `median`, ...) give "complex numbers cannot be ordered".
- **Linear algebra** (`solver/functions/complex-linalg.ts`, tested in `__tests__/linear-algebra/complex-linalg.test.ts`, 35 tests): `solve`, `gausse`, `lstsq`, `inverselu`, `ludecomp`, `cholesky` (A = Uᴴ·U, A must be Hermitian), `qr` (Q unitary), `svd` (singular values, Jacobi), `eig` (general complex matrix, largest magnitude first), `rank`, `cond`, `pinv`, `nullspace`, `orth`, `expm`, `isposdef` (Hermitian with positive leading minors). Each is checked two ways: it equals the real function on a real matrix, and it satisfies identities on complex matrices (A·A⁻¹ = I, QᴴQ = I, Q·R = A, Σσ² = ‖A‖², A·A⁺·A = A, expm(iθσx) = cos θ·I + i sin θ·σx, eigenvalue sum = trace, product = det, ...).
- **Statistics** (`complex-stats.ts`): `variance`, `stdev`, `cv` (use |z − mean|², |mean|), `cov` and `corr` (second argument conjugated), `mode` (ties: first seen). `skewness` is the bias-corrected complex third moment over σ³ (σ² = mean |z − mean|²); `kurtosis` uses mean |z − mean|⁴ (a real number, so a circular normal cloud gives −1). Both equal the real functions on real data.
- **Applied to the magnitudes**: `csnorm`, `rsnorm`, `hypot`, `all`, `any`, `nonzero`, `countnonzero`. **Data-linear**: `trapz`, `cumtrapz`, `gradient`, `interpolate`, `spline`, `intvec`, `full`, `linspace` (the sizes, counts and sample points must be real). `isnan`, `isinf`: 1 where either part is NaN / infinite.
- **Signal**: `fourier` gives the DFT of a complex signal; `fft` of a complex signal gives all N bins, magnitude scaled by 1/N (a real signal gives the first N/2 bins scaled by 2/N).
- **Order-dependent** also includes `unique`, `clip`, `argsort`, `searchsorted`, `firstpos`, `histogram`, `threshold`.
- **Special functions and number theory** (`complex-special.ts`, tested in `__tests__/integration/complex-special-functions.test.ts`): `erf`, `erfc` (Taylor series for |Re z| < 2.5, continued fraction beyond), `gamma`, `lgamma`, `factorial` (Lanczos with reflection), `nchoosek`, `atan2` (−i·ln((x + iy)/√(x² + y²))), `mod` (floor on each part of the quotient), `gcd` and `lcm` (Gaussian integers, answer in the first quadrant, so lcm(1+i, 1−i) = 1+i).
- **Probability** (same file): `normcdf`, `expcdf`, `chi2cdf`, `tcdf`, `fcdf`, `binocdf`, `binopdf`, `poisscdf` are the analytic continuation of the real function (complex incomplete gamma by series and incomplete beta by continued fraction; `binopdf`, `binocdf` and `poisscdf` use the exact polynomial or sum when k and n are whole numbers). `norminv`, `chi2inv`, `tinv`, `finv` solve cdf(x) = p by Newton's method from the real inverse and report an error if they do not converge. Tests check closed forms (F(2,2): x/(1+x); χ² with 2 degrees: 1 − e^(−x/2); t with 2: ½ + t/(2√(2+t²))) and inverse(cdf(z)) = z.
- **Fits** (same file): `polyfit`, `logfit`, `expfit`, `powerfit` do complex least squares and still give r² as the second output (r² = 1 − Σ|y − ŷ|² / Σ|y − ȳ|²). The tests recover known complex coefficients exactly.
- **Sequences and random numbers**: `arange` (start + k·step; stop − start must be a real multiple of step), `logspace` (10^linspace), `meshgrid` (both parts copied), `rand` and `randmat` (real part drawn between the real parts of lower and upper, imaginary part between the imaginary parts). `numinds` and `squash` take the same path as for real input.
- **Numerical methods** (`functions/numerical/complex-numerical.ts`, tested in `__tests__/numerical/complex-numerical.test.ts`): `secant` (same iteration with complex numbers; also used when f(x) returns a complex value), `ode4` (complex states, and complex x for a path through the plane; the real case is unchanged), `derivative` (stencil on each part, divided by h^order, so h may be complex), `derivativeun` (nearest bracket by |q − x|), `integrate` and `newtoncotes` (bilinear in x and y, so a complex path works), `ifelse` (a branch may be complex; `==` and `!=` compare both parts; `<`, `>`, `<=`, `>=` on a complex test value is an error that points to `abs`). `bisect`, `falsepos` and `incsearch` look for a sign change of f on a real interval, so a complex bound gives an error that explains this and points to `secant`; a real interval where f(x) is complex also gives an error, instead of dropping the imaginary part.
- **Everything else**: only `randn` (its arguments are sizes) gives "complex arguments are not supported by randn()". The sweep test calls every registered function that takes a plain vector with a complex vector and checks it is in one of these groups; when adding a function, add it to the list in `07-remove-builtin-equations.ts` (COMPLEX_FNS, PER_PART_FNS, STRUCTURAL_FNS, BILINEAR_FNS, COMPLEX_OK, or a complex-*.ts file) and to `SUPPORTED` in the sweep test if it handles complex values.

---

## cholesky returns the upper factor

`__tests__/linear-algebra/cholesky.test.ts` — 5 tests. `cholesky(A)` returns the upper-triangular factor U with A = Uᵀ·U (as the documentation page, its formulas and its saved result describe): the page example matches the saved result to 9 digits, zeros below the diagonal, `[4, 2; 2, 3]` gives `[2, 1; 0, √2]`, Uᵀ·U reproduces A, and a pipeline call.

---

## Element-wise `power` and R² from the fitting functions

`__tests__/math/fit-r-squared-and-power-vector.test.ts` — 11 tests, solved as a document (one equation per block).

- **`power(exponent, base)` is element-wise in both arguments** (5 tests): vector base (`power(2, x)`), vector exponent (`power(x, 2)`, `5*power(3*x, e)`), two vectors of the same size paired element by element, two vectors of different sizes give an error.
- **`[C, R] = polyfit(order, x, y)`** (5 tests) gives the coefficients in `C` and the coefficient of determination in `R` (r² = 1 − Σ(y−ŷ)² / Σ(y−ȳ)²); the same for `logfit`, `expfit` and `powerfit`. Exact data gives R² = 1; hand-computed noisy data gives 0.64; a single name (`C = polyfit(...)`) still gets the coefficients only; asking for two values from a function that returns one (`[A, B] = sum(x)`) is an error on the block. A function returns its extra values by setting `ctx.extraOutputs`; `solveDocument` stores them under the extra names. A function that returns one matrix with a row per name is split by rows (1 test: `[xdata, ydata] = histogram(...)`).

---

## solver/steps/ — units of sqrt, root and power inside a divided product

`__tests__/units/sqrt-in-denominator.test.ts` — 6 tests. `nu / (D * sqrt(g*h))` is dimensionless (it used to keep the sqrt's unit); the same quotient can be added to a dimensionless ratio (the pre-check in step 16 used to treat the unit inside the group as multiplied, not divided); a variable in place of the sqrt gives the same result; sqrt alone, multiplied and divided keep their units; a quotient that really has a unit, or two terms with different units, still cannot be added.

---

## solver/steps/01 — scientific notation

`__tests__/units/scientific-notation.test.ts` — 7 tests. The sign in a number's exponent (`1.004e-6`, `2.5e+3`) is part of the number: it used to be split off as an operator, so `1.004e-6 m^2/s` errored and `1.004e-6` alone read as `1.004 * e - 6`. Covers a positive and a negative exponent with a unit, capital `E`, an explicit `+`, a negative exponent with no unit, use inside expressions, and that `10-3`, `e-3` and `s2e-3` still subtract.

---

## utils/rawToLatex.ts

`__tests__/rawToLatex.test.ts` — 20 tests. The first 14 cover root, power, division to `\frac`, trig, abs, IfElse and sqrt. The last 6 cover a `power()` result next to `/`: `0.25/power(2, log10(...))` keeps each `\left` with its `(` (a brace-group operand used to be cut at the `(`, which made KaTeX fail with "Expected group as argument to \left"); `power(2, b) / c` puts `{b}^{2}` in the numerator (it used to give `{b}^\frac{{2}}{c}`); a bracketed base on both sides of `/`; and the reported equation and the power cases render in KaTeX with `throwOnError`.

---

## N·m or J (step 05b and step 27)

`__tests__/units/energy-form.test.ts` — 11 tests. An energy-dimension result shows as `N*m` when its inputs were forces or stresses (typed, from variables, a matrix, a distributed load, `MPa * m^3`), and as `J` when they were energies or only mass, length and time, including an energy added to force × distance and a velocity found from a force. The document setting `J` / `N*m` overrides the inputs.

---

## Assigning to part of a matrix, and matrices with more than two dimensions (steps 13, 26, 29, 32, 33)

`__tests__/matrix/assign.test.ts` — 24 tests. Assignment `M[r][c] = v`, `M[:][c] = column`, `M[r][:] = row`, `M[a:b][c:d] = block`, with numbers, expressions and the comma form `M[0,1]`, indices 0-based and row first. Growing the matrix past its end fills with 0. `M[:][:][1] = N` adds a third dimension (3x3 becomes 3x3x2); a later assignment can change one position or a whole layer of it. Errors leave the matrix unchanged: a part and a value of different sizes, the wrong number of indices, a matrix that does not exist, a non-whole-number index, a span that ends before it starts, different units. Units are kept and the new number is converted.

`__tests__/matrix/n-dimensional.test.ts` — 32 tests. On a 2x2x2 matrix `A`: reading `A[0][0][1]` (one number), `A[:][:][1]` (a layer), `A[0][:][1]` (row), `A[:][1][1]` (column), `A[0][0][:]`, `A[:][:][:]`, the comma form, a variable or expression as an index (also on a 2-D matrix: `P[a][a]`, `P[a-1][a]`), and errors for too few indices or an index outside the matrix. Arithmetic: number times / divided by / plus / minus the matrix, `A+A`, `A-A`, `A/A`, `-A`, `A^2`, units kept; two matrices of different sizes cannot be added, subtracted or divided; `*` between two matrices is refused when either has more than two dimensions; two-dimensional arithmetic is unchanged. Functions: those on the any-dimension list (`ANY_DIMENSION_FNS` in `07-remove-builtin-equations.ts`) keep all dimensions or use every number (`sum` 110, `max` 40, `mean`, `numel`), each per-number function gives the same numbers on a 3-D matrix as on a 2-D one with the same values, and `Transpose`, `det`, `inverselu`, `norm`, `fliplr`, `kron`, `dot`, `sort`, `cumsum` refuse a 3-D matrix with an error. `size(C, 3)` and `length(C)` on a 2x3x4 matrix give 4 and 4, `numel` 24; the two-dimensional results are unchanged. When adding a function that is safe for any number of dimensions, add it to `ANY_DIMENSION_FNS`.

`__tests__/matrix/dot-multiply-operator.test.ts` — 8 tests. The `.*` operator multiplies two same-size matrices element by element (`[1,2;3,4].*[5,6;7,8]` = `[5,12;21,32]`), is not the matrix product `*`, matches `DotMult`, works on vectors, next to other operators (`P.*Q+1`, `2*P.*Q`, `P.*Q.*P`, `(P+Q).*P`) and on 3-D matrices, multiplies every element by a plain number, adds units like `*` (N .* m), and refuses matrices of different sizes.

---

## Future Sections (to be added)

- `solver/functions/trig/` — sin, cos, tan, asin, acos, atan, atan2, sinh, cosh, tanh, asinh, acosh, atanh, sec, csc, cot, asec, acsc, acot, asech, acsch, acoth
- `solver/functions/log/` — ln, log10, log, root, power
- `solver/functions/stats/` — mean, sum, median, mode, range, stdev, variance, cv
- `solver/functions/matrix/` — transpose (unit passes through), size, createMatrix, identity, norm (unit of its input vector passes through, so v/norm(v) is unitless), csNorm, rsNorm, trace, conj, dotMult, dotDiv, dot, cross, threshold, isColumn, isRow, isMatrix, numEl, length, fliplr, flipud, diag
- `solver/functions/linear-algebra/` — cholesky, luDecomp, inverseLu, gaussE, squash, det, matPow
- `solver/functions/fitting/` — polyfit, powerfit, logfit, expfit, histogram
- `solver/functions/calculus/` — integrate, derivative, derivativeUn
- `solver/functions/numerical/` — incSearch, bisect, falsePos, secant, ode4
- `solver/functions/signal/` — fft, fourier
- `solver/functions/data/` — append (unit carried through; unitless padding adopts the other part's unit; mixed units error), rand, randMat, numInds, intVec, row2mat, col2mat
- `solver/functions/utility/` — real, imag, rotate, isPosDef, interpolate, ifElse, firstPos


## Units of every built-in function

`integration/unit-rules.test.ts` has one row per registered function (about 400 tests): the call, and the exact SI base-unit exponents the result must have. Each row runs with real data and again with a complex element in the data, and the unit must be the same. Two further tests fail if a registered function has no row, or is in neither `UNIT_RULES` nor `UNIT_SET_IN_STEP_07` (`steps/unit-rules.ts`), so a new function cannot be added without deciding what happens to its unit. `ode4` has its own unit tests in `numerical/ode4.test.ts`.

The rules (all in `steps/unit-rules.ts`, applied in step 07 after the function runs, including after the complex branches):
- **Unit passes through** (first argument): fliplr, flipud, reshape, repmat, repeat, flatten, roll, rotate, tril, triu, diag, col2mat, row2mat, matll, matur, real, imag, conj, interpolate, unique, fft, fourier, svd, eig, ludecomp, spline (y), logfit (y), qr(A, 2), and the ones set in step 07 (abs, sum, mean, min, sort, cumprod, ...).
- **Unit shared by several arguments** (a mismatch is an error): threshold, mod, gcd, lcm, linspace, arange, rand, randmat, where, full (the value), meshgrid (x or y by the third argument), norminv (mean and deviation).
- **Units combine**: kron, conv, cov, intvec, newtoncotes, trapz, cumtrapz (x·y); gradient (y/h); variance (u²); prod (u^count); det (u^n); matpow (u^k); cbrt (u^1/3); cholesky (u^1/2); solve and lstsq (b/A); inverselu and pinv (1/A).
- **No unit on the result**: counts, indices, flags and ratios (sign, all, any, rank, cond, minind, maxind, argsort, numel, size, corr, cv, skewness, kurtosis, nullspace, orth, qr(A, 1), normcdf, expcdf, atan2, ...). minind and maxind used to return the unit of the data; an index has none.
- **Functions of a number** (exp, ln, sin, asin, sinh, erf, gamma, ...): use the SI value of the argument and return a plain number, so sin(1 ft) is sin(0.3048) (`trig/*.test.ts`).
- **Unchanged from before**: histogram, expfit and powerfit give no unit; polyfit gives the unit of y.

## nsolve (coupled nonlinear equations)

`solver/__tests__/numerical/nsolve.test.ts` (18 tests). `[x, y] = nsolve(eq1, eq2, x, guess1, y, guess2)` solves n equations in n unknowns with Newton's method (complex arithmetic, forward-difference Jacobian, scaled unknowns, step halving, Levenberg-Marquardt damping when Newton steps do not reduce the error). Equations are `lhs == rhs` or an expression equal to 0. The first unknown is the result and the rest come back as extra outputs, each with the unit of its guess.
- Reaches the root nearest the guess (x²+y²=5, xy=2 gives (1,2) or (2,1)); residual form; one, two and three unknowns; variables defined earlier in the document.
- Units: unknowns with different units (m and s) each get their own unit; a guess in ft is converted; an equation mixing quantities is an error.
- Pipe flow: D, V, Re and f solved together with units; every equation is checked at the answer, for a smooth pipe and for a rough pipe (the full Colebrook equation with eps/(3.7 D); plain Newton steps overshoot there, so this also covers the Levenberg-Marquardt fallback).
- Complex: complex linear system, the complex root of x² = −4 from a complex guess, and a real problem still gives a real answer.
- Errors: no real solution, singular system, wrong argument count, an unknown listed twice, an unknown that is not a name.
- Unit rules: `nsolve` is listed in `unit-rules.test.ts` under `TESTED_ELSEWHERE`.

`solver/__tests__/regression/unit-defects-todo.test.ts` (9 tests): a quotient by a product of unit-bearing values cancels like the step-by-step division (`(G*power(4,d))/(power(3,D)*k)`), and a number with an exponent keeps the unit written straight after it (`250e6Pa`, `1.5e-3m`; fixed in `steps/01-get-variables.ts`). `signal/fourier.test.ts` (2 tests): `fourier` gives the complete complex result. `linear-algebra/squash.test.ts` (9 tests): `squash` takes out dimensions of length 1 (1x3x2 gives 3x2, 1x1x4 a column, 1x1x1 one number; two-dimensional input unchanged; units and imaginary parts kept).

`solver/__tests__/integration/unit-cancellation.test.ts` (9 tests): a quotient of like units is dimensionless, so `1 + 5 m/(2 m)`, `1 + eps/(3.7*D)` and `Re - rho*V*D/mu` work; real mismatches (`1 + 2 m`, `1 + 5 m/(2 s)`, `x + 3 s`) are still errors. Also a sum in brackets inside a larger sum (4 tests): `(x+2 m/s*t)-(9 m)`, `(a + v*t) - a` and a momentum balance on one line now work, because step 16 leaves a term holding a bracketed sum to step 26; `(a + v*t) - 3 s`, `(a + t) - a`, `(a + 1 s)*2` and `(a + v*t) + 3` are still errors.

## Solve block (Given / Find)

`solver/__tests__/integration/solve-block.test.ts` (12 tests). The Solve block holds a list of equations and a list of unknowns with starting guesses. `planSolveBlock` (`solver/solve-block.ts`) turns it into `[D, V, ...] = nsolve(...)`; an incomplete block sends nothing.
- **Plan** (7 tests): an empty block is silent; the equation string is built with the names and guesses; one unknown has no brackets; a single `=` becomes `==` and units in guesses are kept; a message for each mistake (missing guess, missing name, bad name, wrong count, duplicate, comma outside brackets); a comma inside brackets is fine.
- **In a document** (5 tests): every unknown comes back in `outputs` with its own unit; `mergeResults` keeps the extra outputs so a block solved later on its own still sees every unknown (and a test shows it fails without them: the page used to drop the extra outputs of `[C, R] = polyfit(...)` too); an unknown removed from the block stops being defined.


## Display unit

`solver/__tests__/integration/display-unit.test.ts` (10 tests). An equation block can show its result in another unit of the same quantity (`displayOptions.displayUnit`, chosen in the block's edit dropdown). Only the number and label shown change; the stored value and what later blocks receive stay in SI. The units offered come from `solver/units/display-units.ts`; temperature is left out because its conversion has an offset.
- **Options** (4 tests): only units of the same dimensions are offered (a force lists N, kN, lbf, kip and no length or pressure; time lists s, minute, hour, days; also pressure, speed, flow); a plain number and a temperature get none; every option converts by a plain positive factor; a unit of other dimensions is refused.
- **In an equation** (6 tests): 10000 N shown in lbf while the stored value and a later block stay in N; 7200 s in minutes and in hours; a force worked out from mass × acceleration; every entry of a vector; a unit of the wrong dimensions is ignored; a plain number is left alone.


## Operators, display, errors, speed, constants, worker (MATH-07 to MATH-11, MATH-15, MATH-16)

- `integration/operators.test.ts` (74 tests): + - * / ^ and unary minus on numbers, vectors, matrices and unit values, with zero, negative, huge, tiny, Infinity and NaN; what is not an operator (== != < >= && || ! %) is an error; the one-line IfElse works. The wrong or refused answers found by this file (`5!`, `50%`, `6 / -3`, `2 ^ -2`, `- - 4`, Infinity kept in a variable) are fixed and tested here.
- `integration/number-display.test.ts` (42 tests): six significant digits shown, every digit stored; scientific notation for very large and very small; Infinity, NaN, zero and negative zero; units beside the number; vectors, matrices and complex answers.
- `integration/wrong-number-fixes.test.ts`: the mistakes that used to give a wrong number and are now errors with a clear message (argument counts, indexes, ragged matrices, side-by-side values, `det`, `factorial`, `ones`, `!`, `%`, `1.2.3`), Infinity/NaN kept in variables, and `-1i`.
- `integration/error-messages.test.ts` (37 tests): 21 mistakes with a message that names the problem, plus the mistakes that used to give a wrong number or an unclear message (`sqrt(-4)`, a variable that uses itself, an unknown name, index past the end, extra or missing arguments, ragged matrix, ...), now all errors.
- `integration/performance.test.ts` (8 tests): 500 equations in one call, editing the first of 500, 100 one at a time, a 1e5-element vector, a 200 by 200 matrix, a 2,000-term sum. Budgets are about three times what was measured; the measured times are printed.
- `units/constants-and-materials.test.ts` (145 tests): every constant and all 129 material values from `data/material.json` (name rules, value, unit, ksi to Pa, reserved as variable names, use in equations).
- `worker/worker.test.ts` (16 tests): the Web Worker answers SOLVE_DOCUMENT, SOLVE_LOOP, SOLVE_WHILE_LOOP and SOLVE_IF_ELSE, stops runaway loops (10,000 passes), and answers a broken message with ERROR, never a crash.
- `integration/worker-vs-ai-solver.test.ts` (5 tests): a mixed document with good and bad lines gives the same values, units, sizes and errors from the worker (one call), the page's one-block-at-a-time path, and the AI's `solvePartEquations`.

## Parity corpus for the Python solver (`solver/__tests__/parity/generate-expected.test.ts`)
`pysolver/corpus/cases.json` holds 1062 equation documents (numbers, operators, units, vectors and matrices, indexing, about 180 functions, root finders, ode4, nsolve, derivatives, matrix part assignment, multi-name lines, complex-number cases for every function, small whole documents, and the mistakes that must be errors). `pysolver/corpus/expected.json` holds what this solver gives for each block (value in SI, size, units, errors; Infinity and NaN written as words). The test fails when the solver's answers drift from the file, so the Python solver is never compared against stale answers. After a deliberate change: `WRITE_PARITY=1 pnpm vitest run solver/__tests__/parity`.

The Python side lives in `pysolver/` (`pysolver/README.md`): `tests/test_parity.py` runs the same 1034 cases through the Python engine and compares (12 are known differences with reasons in `tests/known_differences.json`; a case where a line is handed to the browser solver is skipped); `tests/test_server.py` covers the helper (origins, host, token, large results, size limit); `tests/test_data_in_sync.py` and `tests/test_large.py` cover the shared unit tables and large results. They are not part of `pnpm test`; run them as the README says.

## Python helper connection (`solver/__tests__/python/`)
- `display.test.ts` (17 tests): the page makes the unit text and the displayed equation, result and models from the numbers, size and unit exponents the Python helper sends (`solver/python/display.ts`, steps 27 to 36). Each document is solved by the browser solver, its numbers are handed over as Python would send them, and the display must be identical: plain numbers, length and speed, force, pressure, energy and power, inches and feet, small and larger matrices, complex numbers, long unit fractions, constants, errors, NaN and Infinity, angles, a display unit, the energy setting, and a large result (kept as its first values plus a summary).
- `client.test.ts` (8 tests): finding the helper and talking to it with a stand-in network: the token and session are sent, results are finished into the page's display, and a function the helper lacks, a failure, a refusal or a stopped helper each give "solve it in the browser" with the reason.
- `live.test.ts` (3 tests, skipped unless `PYSOLVER_URL` names a running helper, e.g. `PYSOLVER_URL=http://127.0.0.1:8765`): the same document through the real network gives the same display as the browser solver (errors included); a document with a 2,000,000-value vector solves in seconds; an unknown function is handed back to the browser. The Python half is `pysolver/tests/test_server.py`.
