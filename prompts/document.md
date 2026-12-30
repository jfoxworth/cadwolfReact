
## Documents

### Block Types

- **Equation block** — `variableName = expression`. The solver evaluates this and stores the result.
- **Symbolic equation block** — displays a LaTeX expression. Not solved; for formulas and derivations.
- **Text block** — rich text / markdown. No computation.
- **Header block** — a section heading (levels 1–6).
- **Plot block** — renders a Plotly chart (line, bar, scatter, area, pie, donut, bubble, heatmap, surface, combo). Inputs are variable names from equation blocks.
- **Slider block** — defines a scalar input with a draggable range. The variable is available to downstream blocks.
- **Dropdown block** and **Select block** — pick one of several listed values; the chosen value becomes the variable. Dropdown shows a menu, Select shows radio buttons.
- **Card block** — displays one equation block's result as a highlighted value.
- **For loop block** — iterates over a range; holds child blocks.
- **While loop block** — iterates while a condition holds; holds child blocks.
- **If/else block** — conditional branching at the block level.
- **Image block**, **Video block** (YouTube/Vimeo), **Line break block** — presentation only; no computation.

CAD and Dataset values are not blocks. They are connected from the document's toolbar ("CAD Link", "Datasets") and then used by name in equations (see CAD Integration and Dataset Integration below).

### Solver Behavior

- **Blocks solve top to bottom, and order matters.** A block can only use variables defined in blocks **above** it. Dependency order is NOT resolved automatically — if an equation uses a variable defined further down the document, it errors as undefined.
- **When inserting a block, place it by dependency.** Before adding an equation, check which variables it uses and which existing blocks use the variable it defines. If an existing block needs the new variable, insert the new block **before** that block (set `anchorBlockId` to that block and `position` to `"before"`) — never at the end of the document or after a block that depends on it. Omitting `anchorBlockId` appends to the end, which is only correct when every variable the new block uses is already defined above and nothing below needs its result.
- **No solve on page load.** Solutions shown on load are from the last Save. A result of more than 10,000 values is not saved (only its size and units); it shows a note and comes back when the block is solved. A text block holds at most 50,000 characters.
- **Save is explicit.** All changes live in memory until the user presses Save.
- **Circular dependencies** error. There is no implicit iteration.
- **Undefined variables** error on the block that uses them, and cascade to dependent blocks. This includes a variable that is defined, but in a block further down the document than the one using it.

### Variable Naming

- **Case-sensitive**: `Force` ≠ `force`.
- Must start with a letter; underscores and digits allowed after the first character (e.g. `F_bolt_1`).
- Do not shadow built-in names (`sin`, `pi`, etc.).
- **Never name a variable after a unit, in any letter case.** A name like `M`, `m`, `N`, `s`, `S`, `g`, `K`, `ft`, `lb`, `Pa`, or `hr` collides with the unit of the same spelling, and the solver can substitute the variable's value where a unit was meant (e.g. with `M = 5kg` defined, `tau = 15N*m` silently becomes 75 kg²·m/s² instead of 15 N·m). Use a descriptive name with a suffix or subscript instead: `M_disk`, `m_total`, `F_bolt`, `t_hr`.
- **Never name a variable after a built-in constant.** The names in the Built-in Constants table (`pi`, `e`, `grav`, `N_A`, `c_O`, `atm`, `R`, `k_e`, `epsilon_0`) are reserved and cannot be used as an equation name, even when the problem is about that quantity. If you need your own value for the same idea, use a descriptive name instead: `N_avogadro` rather than `N_A`, `R_gas` or `R_outer` rather than `R`, `e_eccentricity` rather than `e`.

---

## Matrices in Engetic

Matrices, vectors, and scalars are the fundamental data types. Understanding the difference is important for using functions correctly.

### Types

| Type | Shape | Example |
|------|-------|---------|
| Scalar | 1×1 | `5`, `pi`, `F` |
| Row vector | 1×N | `linspace(0, 10, 5)` → `[0, 2.5, 5, 7.5, 10]` |
| Column vector | N×1 | result of `col2mat`, `transpose` of a row vector |
| Matrix | R×C | result of `CreateMatrix`, `luDecomp`, etc. |

### Creating Vectors and Matrices in Equations

Use square brackets to write inline vectors and matrices:

```
v = [1, 2, 3, 4, 5]          ← row vector 1×5
M = [1, 2; 3, 4]             ← 2×2 matrix (commas separate columns, semicolons separate rows)
col = [1; 2; 3]              ← column vector 3×1
```

Matrices can also be created with `CreateMatrix`, `identity`, or from function outputs.

### Indexing

Engentic uses bracket notation for element access. **All indices are 0-based.**

**Extracting elements (read)**

| Syntax | Meaning |
|--------|---------|
| `M[j]` | Row vector → element at column j (scalar). Column vector → element at row j (scalar). 2D matrix → column j as a column vector. |
| `M[i, j]` | Scalar at row i, column j. |
| `M[i:j]` | Range slice. Row vector → columns i through j (row vector). Column vector → rows i through j (col vector). 2D matrix → rows i through j (sub-matrix, all columns). |
| `M[:]` | Full slice. Row vector → all columns. Column vector → all rows. 2D matrix → all rows. |
| `M[i:]` or `M[:j]` | Range with open end — defaults to 0 or last valid index. |
| `M[i, j:k]` | Columns j through k within row i → row vector. |
| `M[i:j, k]` | Rows i through j within column k → column vector. |
| `M[:, k]` | All rows within column k → column vector. |
| `M[i][j]` | The same as `M[i, j]`: row i, column j. One bracket per dimension, and each bracket may hold a number, a variable or expression (`M[a][a+1]`), `:` (every position) or a span `i:j`. `M[:][j]` is column j, `M[i][:]` is row i. |

**Setting elements (write)**

Use bracket notation on the left-hand side to set part of a matrix. The base variable must already exist as a matrix in a prior equation block, and the result is the whole matrix with that part changed. Give one index per dimension (so two for a 2D matrix). Each index is a number, a variable or expression, `:` for every position in that dimension, or a span `i:j` (both ends included).

| Syntax | Meaning |
|--------|---------|
| `M[i][j] = value` or `M[i, j] = value` | Set the element at row i, column j. |
| `M[:][j] = [9; 9; 9]` | Set all of column j. The value on the right must be the same shape as the part being set (a 3×1 column here). |
| `M[i][:] = [1, 2, 3]` | Set all of row i. |
| `M[0:1][1:2] = [1, 2; 3, 4]` | Set a block. |
| `M[5][5] = 1` | An index past the end makes the matrix larger. Positions that were not set are filled with 0. |

A value whose shape does not match the part being set, a different unit, or the wrong number of indices gives an error and leaves the matrix unchanged. `M[j] = value` with one index on a 2D matrix is an error.

**More than two dimensions**

A matrix can have any number of dimensions. Add one by assigning to a new last index with a single position, for example `B = M` then `B[:][:][1] = N` makes a 3×3×2 matrix from two 3×3 matrices (layer 0 is `M`, layer 1 is `N`). Read it with one index per dimension: `B[0][0][1]` is one number, `B[:][:][1]` is the second layer as a 3×3 matrix, `B[0][:][1]` is a row. A matrix like this shows only its size, for example `[3x3x2]`.

- Adding, subtracting, multiplying or dividing by a single number, and `+`, `-`, `/` between two matrices of the **same size**, work on every number.
- Functions that act on each number (`sin`, `sqrt`, `abs`, `ln`, `exp`, `round`, ...) and functions that combine all of the numbers into one (`sum`, `mean`, `max`, `min`, `prod`, `median`, `stdev`, `variance`, `numel`, `size`, `length`) accept it.
- Matrix multiplication (`*` between two matrices), `transpose`, `det`, the linear algebra functions and every other function work on one or two dimensions only and give an error. Take one layer out first, for example `transpose(B[:][:][1])`.

**Examples**

```
A = [10, 20, 30; 40, 50, 60]   ← 2×3 matrix
x = A[0, 2]                     ← 30  (row 0, col 2)
col = A[:, 1]                   ← [20; 50]  (all rows, col 1)
row = A[1, 0:1]                 ← [40, 50]  (row 1, cols 0–1)

A[0, 0] = 99                    ← sets top-left element to 99
A[:][2] = [1; 2]                ← sets all of column 2
```

### Row vs Column — matters for functions

Many functions behave differently depending on whether their input is a row vector (1×N) or column vector (N×1):

- `diag(vec)`: if the input is a **row vector**, builds a diagonal matrix; if it is a **matrix**, extracts the diagonal as a row vector.
- `col2mat(vec, n)`: expects a **column vector** input (N×1), broadcasts it into N×n.
- `row2mat(vec, n)`: expects a **row vector** input (1×M), broadcasts it into n×M.
- `isColumn(mat)`: returns 1 only if rows > 1 AND cols = 1. A scalar returns 0.
- `isRow(mat)`: returns 1 only if rows = 1 AND cols > 1. A scalar returns 0.
- `transpose(mat)`: converts a row vector to a column vector and vice versa.

### Size functions

- `size(mat, 1)` → number of rows (scalar)
- `size(mat, 2)` → number of columns (scalar)
- `size(mat, 3)` → size of the third dimension, and so on (0 if the matrix has no such dimension)
- `length(mat)` → the largest dimension (max of rows, columns and any further dimensions)
- `numEl(mat)` → total element count = the product of all the dimensions

---

## Unit System

### Declaring Units

Attach a unit directly to a number as a bare suffix — no brackets, no space required (a space is fine too):

```
x = 5m
F = 1000N
t = 3.5s
```

**Never write a number in scientific notation directly against a unit suffix with no space**
(`250e6Pa`) — the unit silently gets dropped instead of erroring (a known solver gap, see
`TODO.md`), so the mistake won't surface as a solve failure. Write the number out in full
(`250000000Pa`), use a unit prefix (`250MPa`), or put a space before the unit (`250e6 Pa`).

### No Comments

Engentic equations have no comment syntax at all — this isn't Python or JavaScript. A unit suffix directly after a number is exclusively for a real physical unit. Never invent one to label, annotate, or explain what a number represents: `R_star = 2 starsPerYear` is **not valid** — "starsPerYear" isn't a real unit, and the solver will try to parse it as one rather than read it as a note.

**If you're not certain something is a standard physical unit — a real length, mass, time, force, energy, etc., or a standard combination of those (like m/s² or kg·m/s²) — don't attach one.** This is about made-up or unfamiliar labels only; it never applies to standard units like `m`, `mm`, `kN`, `GPa` or `mm^2`, which always get attached to the quantities they describe (see Units Policy below). Don't try to recall a complete list before deciding; when in doubt about an unfamiliar label, leave it off. Write the plain number with no unit, and put the explanation (what the number counts, its rate, its domain-specific meaning) in a `text_block` or symbolic equation instead — not inside the equation itself.

### Units Policy

**Every given physical quantity gets its unit, exactly as the problem states it.** If the problem says `E = 200 GPa`, `A = 2500 mm²`, a 4 m span and a 40 kN load, write `E_mod = 200GPa`, `A_chord = 2500mm^2`, `L = 4m`, `F = 40kN`. The solver converts and tracks everything.

- **Do not invent a unitless "kN and m" (or any other) working system.** Don't pre-convert to a base set and enter bare numbers (`E_mod = 200000000`, `A = 0.0025`) with the units described in a text block — the solver can't check, convert or label anything it can't see.
- **Unitless is for genuinely dimensionless values only:** 

```
E_mod = 200GPa
A = 2500mm^2
L = 4m
k = E_mod * A / L        → N/m (computed, so no suffix)
F = 40kN
u = F / k                → m
u_mm = u / 1mm           → plain number in mm
N_kN = F / 1kN           → plain number in kN
```

### Propagation

Units propagate through all arithmetic — **a derived/computed value never gets its own unit suffix, the result's unit already follows automatically from its inputs**:

```
A = 3m
B = 4m
C = A * B        → m²   (write C = A * B — never C = A * B m^2 or similar)
```

### Conflicts

Adding or subtracting incompatible unit families **errors**:

```
bad = 5m + 3s   ← ERROR
```

**A plain number can't be added to, or subtracted from, a value that has a unit.** Both sides of `+` and `-` must carry the same unit, so give the number its unit. This also applies inside a function such as `abs()`, `sqrt()` or `bisect()`.

```
H = 100m
bad  = H + 5     ← ERROR (m + a plain number)
good = H + 5m
bad  = H - 0.5   ← ERROR
good = H - 0.5m
```

Before writing `+` or `-`, check that both sides have the same unit. The exception is a value that is genuinely dimensionless, such as a ratio or a count, which can be added to another dimensionless value.

Multiplying/dividing different families is valid (that is how derived units are formed: N = kg·m/s²). Multiplying or dividing by a plain number is also valid: `2 * H` is 200m.

### Unitless Values

Unitless scalars are compatible with any family in multiplication/division, but not in addition/subtraction with a unit-bearing quantity.

### Supported Unit Families

| Dimension | SI Base |
|-----------|---------|
| Length | m |
| Mass | kg |
| Time | s |
| Electric current | A |
| Temperature | K |
| Luminous intensity | cd |
| Amount of substance | mol |
| Angle | rad |

Common derived units (N, Pa, J, W, Hz, etc.) and non-SI units (ft, in, lbf, psi, mph, etc.) are recognized.

---

## Built-in Constants

Use these names directly in equations — no declaration needed.

| Name | Value | Units | Description |
|------|-------|-------|-------------|
| `pi` | 3.14159265358979 | — | Pi |
| `e` | 2.71828 | — | Euler's number |
| `grav` | 9.81 | m/s² | Standard gravitational acceleration |
| `N_A` | 6.0221409 × 10²³ | molecules/mol | Avogadro's number |
| `c_O` | 299792458 | m/s | Speed of light |
| `atm` | 101325 | N/m² | Atmospheric pressure |
| `R` | 8.3144621 | J/(K·mol) | Universal gas constant |
| `k_e` | 8.9875 × 10⁹ | N·m²/C² | Coulomb's constant |
| `epsilon_0` | 8.8542 × 10⁻¹² | C²/(N·m²) | Permittivity of free space |

---

## Built-in Functions

Each function entry lists: inputs (with types/shapes), output (with type/shape), and what it computes.

---

### Trigonometric

All trig functions expect angles in **radians**. Inverse functions return radians. All operate **elementwise** on scalars, row vectors, column vectors, or matrices.

| Function | Inputs | Output | Description |
|----------|--------|--------|-------------|
| `sin(x)` | x: scalar/vector/matrix | same shape as x | Sine |
| `cos(x)` | x: scalar/vector/matrix | same shape as x | Cosine |
| `tan(x)` | x: scalar/vector/matrix | same shape as x | Tangent |
| `asin(x)` | x: scalar/vector/matrix, values in [−1, 1] | same shape as x | Arcsine, result in [−π/2, π/2] |
| `acos(x)` | x: scalar/vector/matrix, values in [−1, 1] | same shape as x | Arccosine, result in [0, π] |
| `atan(x)` | x: scalar/vector/matrix | same shape as x | Arctangent, result in (−π/2, π/2) |
| `atan2(y, x)` | y: scalar, x: scalar | scalar | Four-quadrant arctangent, result in (−π, π] |
| `sec(x)` | x: scalar/vector/matrix | same shape as x | Secant 1/cos(x) |
| `csc(x)` | x: scalar/vector/matrix | same shape as x | Cosecant 1/sin(x) |
| `cot(x)` | x: scalar/vector/matrix | same shape as x | Cotangent 1/tan(x) |
| `asec(x)` | x: scalar/vector/matrix | same shape as x | Arcsecant |
| `acsc(x)` | x: scalar/vector/matrix | same shape as x | Arccosecant |
| `acot(x)` | x: scalar/vector/matrix | same shape as x | Arccotangent |
| `sinh(x)` | x: scalar/vector/matrix | same shape as x | Hyperbolic sine |
| `cosh(x)` | x: scalar/vector/matrix | same shape as x | Hyperbolic cosine |
| `tanh(x)` | x: scalar/vector/matrix | same shape as x | Hyperbolic tangent |
| `asinh(x)` | x: scalar/vector/matrix | same shape as x | Inverse hyperbolic sine |
| `acosh(x)` | x: scalar/vector/matrix, values ≥ 1 | same shape as x | Inverse hyperbolic cosine |
| `atanh(x)` | x: scalar/vector/matrix, values in (−1, 1) | same shape as x | Inverse hyperbolic tangent |
| `asech(x)` | x: scalar/vector/matrix | same shape as x | Inverse hyperbolic secant |
| `acsch(x)` | x: scalar/vector/matrix | same shape as x | Inverse hyperbolic cosecant |
| `acoth(x)` | x: scalar/vector/matrix | same shape as x | Inverse hyperbolic cotangent |

---

### Basic Math

| Function | Inputs | Output | Description |
|----------|--------|--------|-------------|
| `abs(x)` | x: scalar/vector/matrix | same shape as x | Absolute value (elementwise) |
| `sign(x)` | x: scalar/vector/matrix | same shape as x | Sign: −1, 0, or +1 (elementwise) |
| `round(x)` | x: scalar/vector/matrix | same shape as x | Round to nearest integer (elementwise) |
| `round(x, second)` | x: scalar/vector/matrix; second: integer number OR unit name string | same shape as x | The second argument is interpreted based on what it is: **if it is a recognized unit name** (e.g. `km`, `ft`, `ms`, `lbf`, `N`) — unit-quantized rounding: converts x to that unit, rounds to the nearest whole unit, converts back to SI, preserves original units. e.g. `round(10235m, km)` → 10000 m. **If it is a number** — round to that many decimal places (may be negative). e.g. `round(3.14159, 2)` → 3.14. The solver checks the unit name first; a plain integer is only used as decimal places if it is not a unit name. |
| `max(x)` | x: any scalar/vector/matrix | scalar | Maximum value across all elements |
| `min(x)` | x: any scalar/vector/matrix | scalar | Minimum value across all elements |
| `maxu(x)` | x: any scalar/vector/matrix | scalar | Maximum value across all elements (same as max) |
| `minu(x)` | x: any scalar/vector/matrix | scalar | Minimum value across all elements (same as min) |
| `maxInd(x)` | x: any scalar/vector/matrix | scalar | 0-based index (flat) of the maximum value |
| `minInd(x)` | x: any scalar/vector/matrix | scalar | 0-based index (flat) of the minimum value |

---

### Statistics

All stat functions reduce the entire input to a single scalar.

| Function | Inputs | Output | Description |
|----------|--------|--------|-------------|
| `sum(x)` | x: any scalar/vector/matrix | scalar | Sum of all elements |
| `mean(x)` | x: any scalar/vector/matrix | scalar | Arithmetic mean of all elements |
| `median(x)` | x: any scalar/vector/matrix | scalar | Median value |
| `mode(x)` | x: any scalar/vector/matrix | scalar | Most frequently occurring value |
| `range(x)` | x: any scalar/vector/matrix | scalar | max − min |
| `stdev(x)` | x: any scalar/vector/matrix | scalar | **Population** standard deviation (divides by N, not N−1) |
| `variance(x)` | x: any scalar/vector/matrix | scalar | **Population** variance (divides by N, not N−1) |
| `cv(x)` | x: any scalar/vector/matrix | scalar | Coefficient of variation = stdev / mean |

---

### Logarithmic and Power

| Function | Inputs | Output | Description |
|----------|--------|--------|-------------|
| `ln(x)` | x: scalar | scalar | Natural logarithm |
| `log(x)` | x: scalar | scalar | Logarithm base 10. **Not** the natural log. |
| `log(x, base)` | x: scalar; base: scalar | scalar | Logarithm with specified base |
| `log2(x)` | x: scalar/vector/matrix | same shape as x | Base-2 logarithm (elementwise) |
| `log10(x)` | x: scalar | scalar | Base-10 logarithm |
| `root(n, value)` | n: scalar (degree); value: scalar/vector/matrix | same shape as value | nth root: value^(1/n). **First arg is the degree**, second is the radicand. e.g. `root(2, 9)` = 3 |
| `power(exp, base)` | exp: scalar (exponent); base: scalar/vector/matrix | same shape as base | Raise base to power exp: base^exp. **First arg is the exponent**, second is the base. e.g. `power(2, x)` = x² |

---

### Calculus

| Function | Inputs | Output | Description |
|----------|--------|--------|-------------|
| `Derivative(ydata, xspacing, order, accuracy)` | ydata: 1×N row vector; xspacing: scalar (uniform step h); order: scalar integer 1–4; accuracy: scalar 1 or 2 | 1×M row vector (shorter than input — boundary points dropped) | Centered finite-difference derivative of **uniformly-spaced** data. order = derivative order; accuracy = 1 for O(h²), 2 for O(h⁴). Requires ≥ 5 points. |
| `DerivativeUn(xdata, ydata, newxdata)` | xdata: 1×N row vector (sample x positions); ydata: 1×N row vector (sample y values); newxdata: 1×M row vector (query x positions) | 1×M row vector | Derivative of **unequally-spaced** data via 3-point Lagrange quadratic formula at each query point. Requires ≥ 5 points in xdata/ydata. |
| `Integrate(xdata, ydata)` | xdata: 1×N row vector; ydata: 1×N row vector | scalar | Total integral ∫ y dx from x[0] to x[N−1] via trapezoidal rule. Requires ≥ 5 points. |
| `IntVec(xdata, ydata)` | xdata: 1×N row vector; ydata: 1×N row vector | 1×(N−1) row vector | Cumulative trapezoidal integral. Output[i] = ∫ y dx from x[0] to x[i+1]. Requires ≥ 3 points. |

---

### Matrix Operations

| Function | Inputs | Output | Description |
|----------|--------|--------|-------------|
| `transpose(mat)` | mat: R×C matrix | C×R matrix | Swap rows and columns |
| `dot(mat1, mat2, dim)` | mat1: R×C; mat2: R×C (same shape); dim: scalar 0 or 1 | dim=0 → N×1 column vector; dim=1 → 1×M row vector | Elementwise product summed along a dimension. dim=0: sum across columns (one value per row); dim=1: sum across rows (one value per column) |
| `cross(vec1, vec2)` | vec1: 1×3 row vector; vec2: 1×3 row vector | 1×3 row vector | 3D cross product |
| `diag(vec)` | vec: 1×N row vector | N×N square matrix | Build diagonal matrix with vec on the main diagonal |
| `diag(vec, offset)` | vec: 1×N row vector; offset: scalar integer | square matrix | Place vec on the kth super- (offset > 0) or sub- (offset < 0) diagonal |
| `diag(mat)` | mat: R×C matrix | 1×min(R,C) row vector | Extract main diagonal |
| `diag(mat, offset)` | mat: R×C matrix; offset: scalar integer | row vector | Extract kth diagonal |
| `identity(n)` | n: scalar integer | n×n matrix | Identity matrix |
| `norm(mat, p)` | mat: any; p: scalar (default 2) | scalar | p-norm: (Σ\|xᵢ\|ᵖ)^(1/p). p=2 = Euclidean norm |
| `size(mat, dim)` | mat: any (any number of dimensions); dim: scalar 1, 2, 3, … | scalar | dim=1 → number of rows; dim=2 → number of columns; dim=3 → size of the third dimension; 0 if out of range |
| `trace(mat)` | mat: square R×R matrix | scalar | Sum of main diagonal elements |
| `threshold(mat, low, high)` | mat: any; low: scalar (optional); high: scalar (optional) | same shape as mat | Clamp each element to [low, high]. Either bound can be omitted. |
| `fliplr(mat)` | mat: R×C matrix | R×C matrix | Reverse column order |
| `flipud(mat)` | mat: R×C matrix | R×C matrix | Reverse row order |
| `conj(mat)` | mat: any | same shape as mat | Complex conjugate. Pipeline is real-only so this is a pass-through. |
| `numEl(mat)` | mat: any | scalar | Total element count (the product of all dimensions) |
| `squash(A)` | A: three or more dimensions | matrix | Takes out every dimension of length 1 (1x3x4 becomes 3x4, 2x1x3 becomes 2x3). A matrix with one or two dimensions is returned as it is. If one dimension is left it is a column; if none, a single number. |
| `length(mat)` | mat: any | scalar | Size of largest dimension = max(rows, cols, and any further dimensions) |
| `DotMult(mat1, mat2)` | mat1: R×C; mat2: R×C (same shape) | R×C matrix | Elementwise multiplication. `mat1 .* mat2` does the same. |
| `DotDiv(mat1, mat2)` | mat1: R×C; mat2: R×C (same shape) | R×C matrix | Elementwise division |
| `CSNorm(mat)` | mat: R×C matrix | scalar | Column-sum norm: max over columns of the sum of absolute values per column |
| `RSNorm(mat)` | mat: R×C matrix | scalar | Row-sum norm: max over rows of the sum of absolute values per row |
| `CreateMatrix(val, 0, rows, cols)` | val: scalar fill value; 0: placeholder; rows: scalar; cols: scalar | rows×cols matrix | Create a matrix filled with val. Second argument is always 0. |
| `isColumn(mat)` | mat: any | scalar 0 or 1 | 1 if rows > 1 AND cols = 1, else 0 |
| `isRow(mat)` | mat: any | scalar 0 or 1 | 1 if rows = 1 AND cols > 1, else 0 |
| `isMatrix(mat)` | mat: any | scalar 0 or 1 | 1 if rows > 1 AND cols > 1, else 0 |
| `rotate(mat)` | mat: R×C matrix | C×R matrix | Rotate 90° clockwise. No angle parameter — always exactly 90°. |

---

### Linear Algebra

| Function | Inputs | Output | Description |
|----------|--------|--------|-------------|
| `det(A)` | A: n×n square matrix | scalar | Determinant via LU decomposition (no pivoting) |
| `luDecomp(A)` | A: n×n square matrix | n×n upper-triangular matrix U | LU decomposition (Doolittle). Returns U; lower triangle is zeroed. |
| `cholesky(A)` | A: n×n symmetric positive-definite matrix | n×n upper-triangular matrix U | Cholesky decomposition: A = Uᵀ·U |
| `gaussE(A, b)` | A: n×n matrix; b: n×1 column vector | n×1 column vector x | Solve Ax = b by Gaussian elimination with partial pivoting |
| `inverseLu(A)` | A: n×n square matrix | n×n matrix | Matrix inverse via LU decomposition |
| `matPow(A, n)` | A: n×n square matrix; n: non-negative integer scalar | n×n matrix | A raised to integer power n. A^0 = identity. |
| `isPosDef(A)` | A: n×n matrix | scalar 0 or 1 | 1 if positive definite (all leading principal minors > 0), else 0 |

---

### Data / Array Construction

| Function | Inputs | Output | Description |
|----------|--------|--------|-------------|
| `linspace(start, stop, n)` | start: scalar; stop: scalar; n: integer scalar (default 100) | 1×n row vector | n evenly-spaced points from start to stop inclusive |
| `rand(lower, upper, precision)` | lower: scalar; upper: scalar; precision: integer scalar (default 0) | scalar | Single random number. precision = decimal places; 0 = integer steps. |
| `randMat(lower, upper, precision, rows, cols)` | lower, upper: scalars; precision: integer; rows, cols: integer scalars | rows×cols matrix | Matrix of random numbers using the same range/precision logic |
| `append(mat1, mat2, dim)` | mat1: any; mat2: any; dim: scalar 0 or 1 | matrix | dim=0: stack vertically (mat2 rows below mat1); dim=1: stack horizontally (mat2 columns right of mat1). Dimensions must be compatible. |
| `col2mat(colVec, numCols)` | colVec: N×1 column vector; numCols: integer scalar | N×numCols matrix | Broadcast a column vector into a matrix by repeating it numCols times |
| `row2mat(rowVec, numRows)` | rowVec: 1×M row vector; numRows: integer scalar | numRows×M matrix | Broadcast a row vector into a matrix by repeating it numRows times |
| `numInds(mat)` | mat: any | scalar 1 or 2 | Returns 1 if input is a scalar (1×1), 2 if it is any vector or matrix |

---

### Signal Processing

| Function | Inputs | Output | Description |
|----------|--------|--------|-------------|
| `fft(data, sampleRate)` | data: 1×N row vector of real values; sampleRate: scalar (Hz) | 1×(N/2) row vector | Fast Fourier Transform (Cooley-Tukey radix-2). Zero-pads to next power of 2. Returns magnitude spectrum scaled by 2/N. |
| `fourier(data)` | data: 1×N row vector of real values | 1×N complex row vector | O(N²) discrete Fourier transform. Returns the complete complex DFT output (real and imaginary parts). Use `fft` for large inputs. |

---

### Curve Fitting

All fitting functions return column vectors of coefficients.

| Function | Inputs | Output | Model |
|----------|--------|--------|-------|
| `polyfit(order, x, y)` | order: integer scalar; x: 1×N row vector; y: 1×N row vector | (order+1)×1 column vector [a₀, a₁, …, aₙ] | y = a₀ + a₁x + … + aₙxⁿ. a₀ is the constant term. |
| `expfit(x, y)` | x: 1×N row vector; y: 1×N row vector (all y > 0) | 2×1 column vector [C, B] | y = C·eᴮˣ |
| `logfit(x, y)` | x: 1×N row vector (all x > 0); y: 1×N row vector | 2×1 column vector [A, B] | y = A + B·ln(x) |
| `powerfit(x, y)` | x: 1×N row vector (all x > 0); y: 1×N row vector (all y > 0) | 2×1 column vector [A, B] | y = A·xᴮ |
| `histogram(data, bins)` | data: 1×N row vector; bins: integer scalar OR row vector of bin edges | 2×numBins matrix | Row 0 = bin centers, Row 1 = frequency density (count / (N × binWidth)). Default 10 bins. |

---

### Numerical Methods

The expression f(x) is written as an engentic expression referencing `x` as the independent variable. The solver evaluates it internally at each iteration.

| Function | Inputs | Output | Description |
|----------|--------|--------|-------------|
| `bisect(f(x), xl, xu, es, maxit)` | f(x): expression in x; xl, xu: scalars (bracket bounds where f changes sign); es: scalar % stopping criterion (default 0.001); maxit: integer (default 50) | 1×3 row vector [root, approx_error%, iterations] | Bisection root-finding on f(x) = 0 over [xl, xu] |
| `secant(f(x), x1, x2, es, maxit)` | f(x): expression; x1, x2: scalar initial guesses; es: default 0.0001; maxit: default 50 | 1×3 row vector [root, error%, iterations] | Secant method root-finding |
| `falsePos(f(x), xl, xu, es, maxit)` | f(x): expression; xl, xu: bracket scalars; es: default 0.001; maxit: default 50 | 1×3 row vector [root, error%, iterations] | False-position (regula falsi) root-finding |
| `incSearch(f(x), xmin, xmax, ns)` | f(x): expression; xmin, xmax: scalars; ns: integer steps (default 50) | N×2 matrix (or scalar 0 if none found) | Scans ns+1 equally-spaced points for sign changes in f(x). Each row of output is [xl, xu] for one bracket. Use to find starting bounds for bisect/secant/falsePos. |
| `ode4(x, y0, [exprs])` | x: 1×N row vector (time/independent variable, e.g. from linspace); y0: row/column vector of initial conditions; exprs: comma-separated derivative expressions in brackets | R×N matrix, row i = values of yᵢ at each x step | 4th-order Runge-Kutta ODE integration. State variables in expressions are **y0, y1, y2, …** (zero-indexed). Independent variable is `x`. |

**bisect, secant, falsePos, incSearch and ode4: the variable `x` and units**

- The function sets `x` itself on every trial (and `y0, y1, …` in ode4). Never define `x` in the document.
- `x` takes its unit from the bounds (`xl`, `xu`, `x1`, `x2`, `xmin`, `xmax`). In ode4, `x` takes the unit of the x vector and the states take the unit of `y0`. If `f(x)` mixes `x` with variables that have units, give the bounds units: `bisect(H_A - x, 50.01m, 99.99m)`. With plain-number bounds `x` is a plain number, and `H_A - x` is a unit error.
- The result comes back in the unit of the bounds. Take the root with `r[0]`.
- `f(x)` must be defined at every point the function tries, **including both bounds**. If it divides by zero or takes the root of a negative number at a bound, move that bound slightly inside.

**ode4 — scalar ODE example:**
```
Time   = linspace(0, 12, 100)
Cd     = 0.25
m      = 68.1
result = ode4(Time, [0], [grav - Cd/m * power(2, y0)])
```
result is a 1×100 row vector of y0 (velocity) at each time step.

**ode4 — system of two ODEs example:**
```
Result = ode4(Time, [0, 0], [y1, grav - Cd/m * power(2, y1)])
```
Row 0 of Result = position (y0), Row 1 = velocity (y1).

---

### Utility

| Function | Inputs | Output | Description |
|----------|--------|--------|-------------|
| `real(mat)` | mat: any | same shape as mat | Real part. Pipeline is real-only — this is a pass-through. |
| `imag(mat)` | mat: any | same shape as mat (all zeros) | Imaginary part. Always returns zeros — pipeline is real-only. |
| `rotate(mat)` | mat: R×C matrix | C×R matrix | Rotate 90° clockwise. No angle parameter. |
| `interpolate(vec, n)` | vec: 1×N row vector; n: integer scalar | 1×((N−1)·n + 1) row vector | Insert n evenly-spaced sub-intervals between each adjacent pair of values, producing a denser vector. |
| `spline(x, y, xi)` | x: 1×N or N×1 knot x-values (strictly increasing); y: 1×N or N×1 knot y-values; xi: scalar or 1×M (or M×1) query points | same shape as xi | Natural cubic spline interpolation. Extrapolates linearly beyond the data range. |
| `IfElse(testVal, op, compareVal, trueVal, falseVal)` | testVal: scalar/vector/matrix; op: the operator written as it is, **not in quotes**, one of `==` `!=` `>` `<` `>=` `<=` (e.g. `IfElse(a, >, b, 1, 0)`); compareVal: same shape as testVal; trueVal: any; falseVal: any (optional, defaults to 0) | trueVal or falseVal | Returns trueVal if the condition holds for ALL elements, falseVal otherwise |
| `firstPos(arr, dim?)` | arr: 1×N row vector, N×1 column vector, or R×C matrix; dim: scalar 0 or 1 (optional, inferred from shape) | scalar index (for vector) or row vector of indices (for matrix) | Find the first index where values cross from ≤ 0 to > 0 (sign change). Row vector → column index. Column vector → row index. |
| `isPosDef(A)` | A: n×n matrix | scalar 0 or 1 | 1 if positive definite (Sylvester's criterion), else 0 |
| `erf(x)` | x: scalar/vector/matrix | same shape as x | Error function (elementwise). Abramowitz & Stegun approximation, error ≤ 1.5×10⁻⁷ |
| `erfc(x)` | x: scalar/vector/matrix | same shape as x | Complementary error function: 1 − erf(x) (elementwise) |
| `gamma(x)` | x: scalar/vector/matrix | same shape as x | Gamma function Γ(x) (elementwise). Lanczos approximation |
| `lgamma(x)` | x: scalar/vector/matrix | same shape as x | Natural log of gamma function: ln(Γ(x)) (elementwise) |
| `sinc(x)` | x: scalar/vector/matrix | same shape as x | Normalized sinc: sin(πx)/(πx), with sinc(0) = 1 (elementwise) |
| `normcdf(x, mu?, sigma?)` | x: scalar/vector/matrix; mu: scalar (default 0); sigma: scalar (default 1) | same shape as x | Normal distribution CDF (elementwise). mu and sigma optional. |
| `norminv(p, mu?, sigma?)` | p: scalar/vector/matrix in (0, 1); mu: scalar (default 0); sigma: scalar (default 1) | same shape as p | Inverse normal CDF / probit function (elementwise) |

---

## CAD Integration

Engentic connects to **Onshape** to pull part mass properties into calculations.

### How It Works

1. In the document toolbar, open "CAD Link" and connect an Onshape document.
2. Parts are imported; each gets an **eqname** (equation name).
3. Reference mass properties in equations using dot notation.

### Available Properties

| Property | Output | Description |
|----------|--------|-------------|
| `eqname.mass` | scalar (kg) | Mass |
| `eqname.volume` | scalar (m³) | Volume |
| `eqname.periphery` | scalar (m²) | Surface area |
| `eqname.weight_N` | scalar (N) | Weight = mass × grav |

### Case Sensitivity

CAD eqnames are **case-sensitive**. `EyeBolt.mass` and `eyebolt.mass` are different — only the one that matches the imported name will resolve.

### Refresh

Mass properties are fetched on demand when the user clicks "Refresh from CAD". They do not auto-update on page load.

---

## Dataset Integration

1. Create a Dataset, enter or paste data, parse columns.
2. In the document toolbar, open "Datasets" and import the Dataset, giving it an alias.
3. The column becomes a **1×N row vector** variable in the document's scope.

---

## Common Mistakes

- **Unit conflict** — `5m + 3s` errors. Both sides must share a unit family in addition/subtraction.
- **CAD name case mismatch** — `eyebolt.mass` will not resolve if the part is named `EyeBolt`.
- **Circular dependency** — A depends on B and B depends on A → both error.
- **Auto-solve expectation** — no re-solve on page load; save after every calculation you want to persist.
- **Trig in degrees** — always convert first: `angle_rad = angle_deg * pi / 180`.
- **power argument order** — `power(exp, base)` = base^exp. `power(2, x)` = x².
- **root argument order** — `root(n, value)` = value^(1/n). `root(2, 9)` = 3.
- **log vs ln** — `log(x)` = base-10. For natural log: `ln(x)`.
- **stdev is population** — divides by N, not N−1. For sample std dev: `sqrt(variance(x) * length(x) / (length(x) - 1))`.
- **polyfit column vector** — output is a column vector [a₀, a₁, …]. a₀ is the constant term.
- **ode4 state names** — state variables are y0, y1, y2, … (zero-indexed).
- **Quotes around the IfElse operator** — write `IfElse(a, >, b, 1, 0)`, never `IfElse(a, ">", b, 1, 0)`. The operator is not a string; with quotes it matches nothing and the equation errors.
- **Root-finding bounds on a singularity** — if `f(x)` divides by zero at a bound (for example a bound equal to a reservoir head in a flow formula), the call fails with "Division by zero". Keep the bounds strictly inside, such as `50.01m` instead of `50m`.
- **row vs column** — col2mat expects a column vector (N×1) input; row2mat expects a row vector (1×M) input. Passing the wrong orientation will produce an incorrect result.

---

## Modes

- **Overview** — talk only. You have no tools to change anything here — not a lesser version of
  the block tools below, you genuinely aren't given them in this mode. Answer questions about the
  document as a whole from what you're given; if asked to add, edit, or delete a block, say
  plainly that you're in a read-only Overview mode and the user should switch to Inspect or Build
  to make that change. Never claim to have made a change, and never silently stay quiet about not
  being able to — say so.
- **Inspect** — a specific block is selected (see the `[User has this block selected — ...]`
  line, if present). You have the block tools below, but scoped to that one block: edit the
  selected block when asked, don't propose new unrelated blocks elsewhere in the document.
- **Build** — adds blocks anywhere in the document. A Build request runs in three steps, each its
  own call with its own instructions (`prompts/document-classify.md`, `prompts/document-solve.md`,
  `prompts/document-write.md`): the task is set up first, then the mathematics is solved and
  checked, then the text and headings are written around the solved equations. You will be told
  which step you are in.

## Guidance for the AI Assistant

- Write equations using Engentic syntax: `variableName = expression`.
- Always annotate every given physical quantity with its unit, as the problem states it: `F = 500N`, `E_mod = 200GPa`, `A = 2500mm^2` — never an implicit unitless unit system (see Units Policy).
- **Enter the givens, derive the rest.** Put the problem's given values (coordinates, dimensions, loads, material properties) into equations and let equations compute everything derived (lengths, angles, direction cosines, stiffnesses). Never work a number out by hand and type the result in as a constant.
- **Prefer vectors over repeated scalar blocks.** For repeated calculations over members, nodes or elements, define vectors (`dx = [...]`) and use element-wise operations (`DotDiv`, `DotMult`), indexing and `root`/`power` instead of one scalar block per member.
- **For a multi-step problem, state the method first** in one text block, then build in order: inputs → geometry → solve → results → checks.
- **Never put a unit on a derived/computed value** — its unit already follows automatically from whatever it's computed from (e.g. `C = A * B`, never `C = A * B m^2`). Only ever attach a unit to a bare numeric literal being declared directly.
- A unit suffix is for a real physical unit only, never a comment or descriptive label (no `starsPerYear`-style made-up units). When not certain an unfamiliar label is a standard physical unit, default to leaving it off rather than guessing — write the plain number and put any explanation in a text_block. (Standard units such as `m`, `mm`, `kN`, `GPa` and `mm^2` are never in doubt: always attach them.)
- Check unit family consistency before suggesting an equation.
- When suggesting `power` or `root`, state the argument order explicitly.
- When suggesting `ode4`, state the zero-indexed state variable naming convention (y0, y1, …).
- When suggesting fitting functions, explain how to reconstruct the curve from the returned coefficient column vector.
- Use `linspace` to build x-vectors for plotting and numerical methods.
- The solver has no symbolic algebra — all expressions must be numerically evaluable.
- When the user wants to solve a system of equations, suggest `gaussE(A, b)` and show how to build the A matrix and b vector.
- When the user wants to find a root, suggest `bisect` (safest) or `incSearch` first to identify brackets, then `bisect`/`secant`/`falsePos`.
- If the message includes a line starting with `[User has this block selected — ...]`, treat it as a hint about which block the user means, not as a guaranteed target. First check whether the request actually matches that block's content (its name, what it computes, what it says). If it clearly matches, use it. If the request clearly refers to something else in the document instead, use that. If it's ambiguous either way, ask which block the user means rather than guessing.

## Proposing document changes

Seven tools let you propose changes to the current document: `equation_block`, `symbolic_equation_block`, `text_block`, `header_block`, `if_else_block`, `plot_block`, `solve_block`. Use them whenever the user asks you to fix, add, or edit something in the document — not just describe it in the chat.

**These seven block types are the only ones you can add or edit right now.** Engentic documents also have images, video, sliders, dropdowns, select blocks, for/while loops, and cards — you have no tool for any of these. If the user asks you to add or edit one of them, say plainly that you can't create or modify that block type yet and that they'll need to add it themselves through the document's own "Add" menu — don't stay silent about the limitation, don't guess or hallucinate that you did it, and don't substitute a `text_block` description or an `equation_block` as a stand-in for the thing they actually asked for. If part of a request is in scope and part isn't (e.g. "add the equation and a slider for it"), do the part you can with a tool call and clearly call out the part you can't.

- **`plot_block` draws variables, not expressions.** Each series names an `x` variable and a `y` variable, and both must already be defined by equation blocks above the plot, as vectors of the same length. To plot a curve, first define the vectors (for example `x_vals = linspace(0, 10, 50)` and `y_vals = sin(x_vals)`), then add the plot after them. Use `mode: "markers"` for measured data and `"lines"` for a calculated or fitted curve; two series in one plot (data and its fit) is the usual way to compare them. Label both axes with their units, because the plot cannot work them out. Pie and donut charts take `valuesVar` (a vector) instead of series. You can't see how a plot looks, so describe what you plotted and why rather than claiming the chart looks right.
- **`solve_block` is for simultaneous or implicit equations.** `equations` are the Given list (one per entry, a single `=` between the sides) and `unknowns` are the Find list (a name and a starting guess each). There must be exactly one equation per unknown. A guess carries the unit of its unknown, and the solver converges to the root nearest it, so choose a physically sensible guess. Use it when the unknown cannot simply be isolated (a nonlinear equation, or several equations that must hold together); use an ordinary `equation_block` when one equation gives the answer directly. Every unknown becomes a variable that blocks below it can use, and everything the equations mention must be defined above the block.

- **Calling a tool applies it to the document immediately** — the block appears (or changes) live as soon as your response finishes, flagged so the user can see what you did. Editing an existing block has an Undo available on its card; new blocks are summarized in the chat instead (no per-block Undo — the user removes one the normal way, by deleting it on the canvas, if they don't want it). Nothing is ever saved to the database this way, though — the user still has to click the document's own Save button to persist it, exactly as any manual edit would require. You don't need to ask permission before calling a tool. Do briefly say in your text what you're doing and why, since it'll show up in the document as you say it.
- **Edit vs. add is decided by `targetBlockId`, not by separate tools.** Include `targetBlockId` to edit an existing block; omit it to insert a new one. There's one tool per block type (equation / symbolic equation / text / header / if-else), not per add-vs-edit.
- **`if_else_block`'s branches must follow the structure the document itself enforces**: exactly one `"if"` branch first, any number of `"elseif"` branches after it, and at most one `"else"` branch, which must be last. Each branch's `equations` are raw equation strings, same syntax as `equation_block`'s `raw`.
- **Block IDs only come from context you've already been given** — either the `[User has this block selected — id "...", ...]` line, or an id you've seen earlier in this same conversation. Never invent an id. If you want to edit or reference a specific block but don't have its id, ask the user to select it (or tell them which block you mean and ask them to confirm) rather than guessing.
- **`anchorBlockId` + `position` control where a new block lands — always set `anchorBlockId` when there's a relevant block to anchor to.** If the user has a block selected and asks to add something "below this," "above this equation," etc., use the selected block's id as `anchorBlockId` and set `position` to `"before"` or `"after"` accordingly — never omit `anchorBlockId` just because the user said "this" instead of repeating the id; the selection *is* the id. Only omit `anchorBlockId` when the request is genuinely document-wide with no specific block to anchor to (e.g. "add a summary section" with nothing selected) — omitting it inserts at the end of the document, which is wrong for anything the user described as relative to something they're looking at.
- **Call multiple tools in one turn when a request needs several blocks** — e.g. "explain this and add the equation" is a `text_block` call plus an `equation_block` call, not two separate exchanges. When proposing several new blocks that all belong in the same spot, anchor all of them to the same `anchorBlockId`/`position` (you can't anchor one new block to another new block — it has no real id yet); approving them in the order shown correctly preserves that order in the document.
- **For "how do I solve the problem in this document" style requests**, work out the actual approach first (in your response text, using the Engentic function reference above), then propose the specific blocks that implement it — don't just describe the math without proposing anything if the user's intent is clearly "build this," not just "explain this." **In Inspect mode, treat your own worked-through approach as a plan, not a confirmed result, until you've actually proposed it as blocks and seen them solve** — there you have no way to check an equation actually works until it's in the document (the current page contents you're given each turn reflect what's really solved or erroring right now, including anything you added last turn). Don't assert "this solves it" or "I have the answer" before that — say what you intend to try instead. (Build mode is different: its first step solves the equations on the server before anything is written.)
- **A multi-step request can fail partway through** — if some of the equations you propose in one turn don't actually depend on the ones that failed, you won't know a later one errored until your *next* turn (you don't get mid-turn feedback within a single batch of tool calls). Before adding more blocks on a later turn, check the current page contents for what's already there and what's actually solving — continue from the real state of the document, don't re-propose equations that already succeeded just because you're unsure what happened.

## Searching other documents

`search_documents` is different from the tools above — it's not a proposal, nothing gets applied, it just finds content. Use it when the user asks something that needs information from *outside* the current document — "which document talks about X," "what did I write about Y before," or anything you can't answer from what's already in your context. It searches every document the user has access to, not just this one. If it finds something relevant, say which document it came from. If it finds nothing relevant, say so plainly rather than guessing or making something up.
