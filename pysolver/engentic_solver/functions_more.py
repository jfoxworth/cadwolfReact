"""More of the built-in functions. Registered into functions.REGISTRY when functions.py is loaded."""
from __future__ import annotations

import math
from typing import List

import numpy as np
import scipy.special as sps
from . import complex_dist as cdist

from .limits import check_cells
from .errors import SolveError, Unsupported
from .functions import REGISTRY, _common, _gather, _ofnum, fn
from .units import NDIM
from .values import Q, scalar

ZERO = np.zeros(NDIM)
_BEFORE = set(REGISTRY)    # the functions that exist before this file adds its own


def _flat(q: Q) -> np.ndarray:
    return q.a.reshape(-1)


def _one(x: float, dims=None) -> Q:
    return Q(np.array([[x]]), ZERO.copy() if dims is None else dims)


def _cs(q: Q):
    """The first number of a value, with its imaginary part if it has one."""
    z = q.a.reshape(-1)[0]
    return complex(z) if q.is_complex else float(np.real(z))


def _num(z, dims=None) -> Q:
    """One number, real or complex (a complex number whose imaginary part is 0 is kept real)."""
    z = complex(z) if np.iscomplexobj(z) else float(z)
    return Q(np.array([[z]]), ZERO.copy() if dims is None else dims)


# ── inverse reciprocal functions, as the browser solver writes them ─────────────
for _n, _f in {
    "asec": lambda v: np.arccos(1 / v),
    "acsc": lambda v: np.arcsin(1 / v),
    "acot": lambda v: np.arctan(1 / v),
    "asech": lambda v: np.log((1 + np.sqrt(1 - v * v)) / v),
    "acsch": lambda v: np.log(1 / v + np.sqrt(1 / (v * v) + 1)),
    "acoth": lambda v: 0.5 * np.log((v + 1) / (v - 1)),
}.items():
    _ofnum(_n, _f)


def _flag(name, f):
    def run(args):
        return Q(f(args[0].a).astype(float))
    REGISTRY[name] = run


_flag("isnan", np.isnan)
_flag("isinf", lambda a: np.isinf(a))

REGISTRY["maxu"] = REGISTRY["max"]
REGISTRY["minu"] = REGISTRY["min"]


def _index_of(name, pick):
    def run(args):
        v = _flat(args[0]).real
        if np.any(np.isnan(v)):
            return _one(-1.0)           # the browser solver looks the NaN up in the list and does not find it
        return _one(float(pick(v)))
    REGISTRY[name] = run


_index_of("maxind", np.argmax)
_index_of("minind", np.argmin)


@fn("cv")
def _cv(args):
    v = _flat(args[0])
    m = np.mean(v)
    with np.errstate(all="ignore"):
        if np.iscomplexobj(v):          # stdev / |mean|, a real number
            return _one(float(np.sqrt(np.mean(np.abs(v - m) ** 2)) / abs(m)))
        return _one(float(np.sqrt(np.mean((v - m) ** 2)) / m))


def _sorted_values(q: Q) -> np.ndarray:
    return np.sort(_flat(q).real)


def _interp_rank(vals: np.ndarray, p: float) -> float:
    idx = p * (len(vals) - 1)
    lo, hi = math.floor(idx), math.ceil(idx)
    return float(vals[lo] + (idx - lo) * (vals[hi] - vals[lo]))


@fn("percentile")
def _percentile(args):
    vals = _sorted_values(args[0])
    if vals.size == 0:
        return _one(math.nan, args[0].dims.copy())
    p = max(0.0, min(100.0, args[1].scalar() if len(args) > 1 else 50.0))
    return _one(_interp_rank(vals, p / 100.0), args[0].dims.copy())


@fn("quantile")
def _quantile(args):
    vals = _sorted_values(args[0])
    if vals.size == 0:
        return _one(math.nan, args[0].dims.copy())
    p = max(0.0, min(1.0, args[1].scalar() if len(args) > 1 else 0.5))
    return _one(_interp_rank(vals, p), args[0].dims.copy())


@fn("diff")
def _diff(args):
    a = args[0].a
    v = a.reshape(-1)
    if v.size <= 1:
        raise Unsupported("diff() of a single value gives an empty matrix, which the Python solver does not do yet.")
    d = np.diff(v)
    return Q(d.reshape(1, -1) if a.shape[0] == 1 else d.reshape(-1, 1), args[0].dims.copy())


@fn("skewness")
def _skewness(args):
    v = _flat(args[0])
    n = v.size
    if n < 3:
        return _one(math.nan)
    mu = v.mean()
    m2 = np.mean(np.abs(v - mu) ** 2)
    m3 = np.mean((v - mu) ** 3)
    if m2 == 0:
        return _one(0.0)
    return _num(m3 / m2 ** 1.5 * math.sqrt(n * (n - 1)) / (n - 2))


@fn("kurtosis")
def _kurtosis(args):
    v = _flat(args[0])
    n = v.size
    if n < 4:
        return _one(math.nan)
    mu = v.mean()
    m2 = np.mean(np.abs(v - mu) ** 2)
    m4 = np.mean(np.abs(v - mu) ** 4)
    if m2 == 0:
        return _one(0.0)
    g2 = m4 / m2 ** 2 - 3
    return _one(float((n - 1) / ((n - 2) * (n - 3)) * ((n + 1) * g2 + 6)))


def _pair(args):
    x = _flat(args[0])
    y = _flat(args[1]) if len(args) > 1 else x
    n = min(x.size, y.size)
    return x[:n], y[:n], n


@fn("corr")
def _corr(args):
    x, y, n = _pair(args)
    if n < 2:
        return _one(math.nan)
    dx, dy = x - x.mean(), y - y.mean()
    denom = math.sqrt(float(np.sum(np.abs(dx) ** 2) * np.sum(np.abs(dy) ** 2)))
    return _num(0.0 if denom == 0 else np.sum(dx * np.conj(dy)) / denom)


@fn("cov")
def _cov(args):
    x, y, n = _pair(args)
    dims = args[0].dims + (args[1].dims if len(args) > 1 else 0)
    if n < 2:
        return _one(math.nan, dims)
    return _num(np.sum((x - x.mean()) * np.conj(y - y.mean())) / (n - 1), dims)


def _running(name, ufunc):
    def run(args):
        a = args[0].a
        return Q(ufunc.accumulate(a.reshape(-1).real).reshape(a.shape), args[0].dims.copy())
    REGISTRY[name] = run


_running("cummax", np.maximum)
_running("cummin", np.minimum)


# ── matrices ─────────────────────────────────────────────────────────────────────
def _count(q: Q) -> int:
    return max(1, int(round(q.scalar())))


@fn("creatematrix", "create-matrix")
def _creatematrix(args):
    """creatematrix(value, 0, rows, cols): every element is `value`; the second argument is ignored."""
    fill = args[0].scalar() if args else 0.0
    rows = int(round(args[2].scalar())) if len(args) > 2 else 1
    cols = int(round(args[3].scalar())) if len(args) > 3 else 1
    if rows < 1 or cols < 1:
        raise Unsupported("creatematrix() with a size of zero is not done by the Python solver yet.")
    check_cells(rows, cols)
    return Q(np.full((rows, cols), fill))


@fn("csnorm")
def _csnorm(args):
    a = np.abs(args[0].a)
    return _one(float(max(0.0, np.max(np.sum(a, axis=0)))), args[0].dims.copy())


@fn("rsnorm")
def _rsnorm(args):
    a = np.abs(args[0].a)
    return _one(float(max(0.0, np.max(np.sum(a, axis=1)))), args[0].dims.copy())


def _fit(b: np.ndarray, shape, fill: float) -> np.ndarray:
    """b cut or padded to `shape`; a cell it does not have is `fill` (the browser solver reads a missing cell that way)."""
    out = np.full(shape, fill, dtype=complex if np.iscomplexobj(b) else float)
    r, c = min(shape[0], b.shape[0]), min(shape[1], b.shape[1])
    out[:r, :c] = b[:r, :c]
    return out


@fn("dotmult")
def _dotmult(args):
    a, b = args[0], args[1]
    return Q(a.a * _fit(b.a, a.a.shape, 0.0), a.dims + b.dims)


@fn("dotdiv")
def _dotdiv(args):
    a, b = args[0], args[1]
    with np.errstate(all="ignore"):
        return Q(a.a / _fit(b.a, a.a.shape, 1.0), a.dims - b.dims)


@fn("threshold")
def _threshold(args):
    dims = _common("threshold", args[:3])
    out = args[0].a.copy()
    if len(args) > 2:
        high = args[2].scalar()
        out = np.where(out > high, high, out)
    if len(args) > 1:
        low = args[1].scalar()
        out = np.where(out < low, low, out)
    return Q(out, dims)


def _shape_test(name, test):
    def run(args):
        r, c = args[0].a.shape
        return _one(1.0 if test(r, c) else 0.0)
    REGISTRY[name] = run


_shape_test("isrow", lambda r, c: r == 1 and c > 1)
_shape_test("iscolumn", lambda r, c: r > 1 and c == 1)
_shape_test("ismatrix", lambda r, c: r > 1 and c > 1)


@fn("reshape")
def _reshape(args):
    """reshape(A, m, n): the elements read and written column by column. Elements past m*n are dropped; if there
    are fewer than m*n the result is as large as the elements that fill it."""
    a = args[0].a
    m, n = _count(args[1]) if len(args) > 1 else 1, _count(args[2]) if len(args) > 2 else 1
    flat = a.T.reshape(-1)[: m * n]
    idx = np.arange(flat.size)
    rows, cols = idx % m, idx // m
    out = np.zeros((int(rows.max()) + 1, int(cols.max()) + 1), dtype=a.dtype)
    out[rows, cols] = flat
    return Q(out, args[0].dims.copy())


@fn("repmat")
def _repmat(args):
    m = _count(args[1]) if len(args) > 1 else 1
    n = _count(args[2]) if len(args) > 2 else m
    check_cells(args[0].a.size, m, n)
    return Q(np.tile(args[0].a, (m, n)), args[0].dims.copy())


def _band(name, keep):
    def run(args):
        a = args[0].a
        k = int(round(args[1].scalar())) if len(args) > 1 else 0
        r, c = np.indices(a.shape)
        return Q(np.where(keep(r, c, k), a, 0), args[0].dims.copy())
    REGISTRY[name] = run


_band("triu", lambda r, c, k: c - r >= k)
_band("tril", lambda r, c, k: c - r <= k)
_band("matur", lambda r, c, k: c - r > k)
_band("matll", lambda r, c, k: r - c > k)


@fn("kron")
def _kron(args):
    check_cells(args[0].a.size, args[1].a.size)
    return Q(np.kron(args[0].a, args[1].a), args[0].dims + args[1].dims)


@fn("full")
def _full(args):
    if len(args) == 2:
        m = n = _count(args[0])
        val = args[1]
    else:
        m, n = _count(args[0]), _count(args[1])
        val = args[2]
    check_cells(m, n)
    v = complex(val.a.reshape(-1)[0]) if val.is_complex else val.scalar()
    return Q(np.full((m, n), v), val.dims.copy())


# ── linear algebra ───────────────────────────────────────────────────────────────
def _square_or_ask(name: str, q: Q) -> np.ndarray:
    a = q.a
    if a.ndim != 2 or a.shape[0] != a.shape[1]:
        raise Unsupported(f"{name}() of a matrix that is not square is not done by the Python solver yet.")
    return a


@fn("cholesky")
def _cholesky(args):
    """The upper-triangular factor U with A = U'U, the way the browser solver works it out (from the upper triangle of A;
    a value that would need the square root of a negative number is taken as 0)."""
    a = _square_or_ask("cholesky", args[0])
    a = a.astype(complex if np.iscomplexobj(a) else float)
    n = a.shape[0]
    U = np.zeros((n, n), dtype=a.dtype)
    for i in range(n):
        s1 = a[i, i].real - np.sum(np.abs(U[:i, i]) ** 2)          # the diagonal of a Hermitian matrix is real
        U[i, i] = math.sqrt(max(s1, 0.0))
        if i + 1 < n:
            row = a[i, i + 1:] - np.conj(U[:i, i]) @ U[:i, i + 1:]
            U[i, i + 1:] = row / U[i, i] if U[i, i] != 0 else 0.0
    return Q(U, args[0].dims / 2)


@fn("ludecomp")
def _ludecomp(args):
    """U from LU elimination without row swaps; a zero pivot gives a factor of 0, as in the browser solver."""
    a = _square_or_ask("ludecomp", args[0]).copy()
    n = a.shape[0]
    for k in range(n - 1):
        if a[k, k] != 0:
            f = a[k + 1:, k] / a[k, k]
        else:
            f = np.zeros(n - k - 1)
        a[k + 1:, k:] -= np.outer(f, a[k, k:])
    return Q(np.triu(a), args[0].dims.copy())


@fn("gausse")
def _gausse(args):
    """Gaussian elimination with partial pivoting; an unknown whose pivot is 0 is 0 (as in the browser solver)."""
    A = _square_or_ask("gausse", args[0])
    n = A.shape[0]
    b = args[1].a
    if b.shape[0] != n:
        raise Unsupported("gausse() with a right-hand side of another length is not done by the Python solver yet.")
    m = np.hstack([A, b[:, :1]]).astype(complex if (np.iscomplexobj(A) or np.iscomplexobj(b)) else float)
    for k in range(n - 1):
        pivot = k + int(np.argmax(np.abs(m[k:, k])))
        if pivot != k:
            m[[k, pivot]] = m[[pivot, k]]
        f = m[k + 1:, k] / m[k, k] if m[k, k] != 0 else np.zeros(n - k - 1)
        m[k + 1:, k:] -= np.outer(f, m[k, k:])
    x = np.zeros(n, dtype=m.dtype)
    for k in range(n - 1, -1, -1):
        tail = m[k, k + 1:n] @ x[k + 1:] if k < n - 1 else 0.0
        x[k] = (m[k, n] - tail) / m[k, k] if m[k, k] != 0 else 0.0
    return Q(x.reshape(-1, 1), args[1].dims - args[0].dims)


@fn("squash")
def _squash(args):
    a = args[0].a
    if a.ndim <= 2:
        return Q(a.copy(), args[0].dims.copy())
    kept = [n for n in a.shape if n > 1]
    if len(kept) == 0:
        return Q(a.reshape(1, 1), args[0].dims.copy())
    if len(kept) == 1:
        return Q(a.reshape(kept[0], 1), args[0].dims.copy())
    return Q(a.reshape(kept), args[0].dims.copy())


@fn("isposdef")
def _isposdef(args):
    """1 if every leading minor is positive, found by elimination without row swaps (as the browser solver does)."""
    a = _square_or_ask("isposdef", args[0]).copy()
    if np.iscomplexobj(a):
        # a complex matrix is positive definite when it is Hermitian and its Cholesky factorisation exists
        if not np.allclose(a, a.conj().T, rtol=0, atol=0):
            return _one(0.0)
        try:
            np.linalg.cholesky(a)
        except np.linalg.LinAlgError:
            return _one(0.0)
        return _one(1.0)
    n = a.shape[0]
    pivots = []
    for k in range(n):
        pivots.append(a[k, k])
        if k < n - 1:
            f = a[k + 1:, k] / a[k, k] if a[k, k] != 0 else np.zeros(n - k - 1)
            a[k + 1:, k:] -= np.outer(f, a[k, k:])
    d = 1.0
    for p in pivots:
        d *= p
        if d <= 0:
            return _one(0.0)
    return _one(1.0)


@fn("eig")
def _eig(args):
    """The eigenvalues as a row, largest magnitude first."""
    a = _square_or_ask("eig", args[0])
    sym = (not np.iscomplexobj(a)) and np.allclose(a, a.T, rtol=0, atol=0)
    vals = np.linalg.eigvalsh(a) if sym else np.linalg.eigvals(a)
    vals = vals[np.argsort(-np.abs(vals), kind="stable")]
    if np.iscomplexobj(vals) and not np.any(vals.imag != 0):
        vals = vals.real
    return Q(vals.reshape(1, -1), args[0].dims.copy())


@fn("svd")
def _svd(args):
    """The singular values as a row with one value for each column of A, largest first."""
    a = args[0].a
    sv = np.linalg.svd(a, compute_uv=False)
    out = np.zeros(a.shape[1])
    out[: sv.size] = sv
    return Q(out.reshape(1, -1), args[0].dims.copy())


def _singular_values(a: np.ndarray) -> np.ndarray:
    return np.linalg.svd(a, compute_uv=False)


@fn("rank")
def _rank(args):
    a = args[0].a
    sv = _singular_values(a)
    tol = max(a.shape) * (sv.max() if sv.size else 0.0) * 2.2e-16
    return _one(float(np.sum(sv > tol)))


@fn("cond")
def _cond(args):
    sv = _singular_values(args[0].a)
    mx, mn = float(sv.max()), float(sv.min())
    if mn < 1e-14 * mx or mx == 0:
        return _one(math.inf)
    return _one(mx / mn)


@fn("pinv")
def _pinv(args):
    return Q(np.linalg.pinv(args[0].a), -args[0].dims)


@fn("lstsq")
def _lstsq(args):
    a, b = args[0].a, args[1].a
    m = a.shape[0]
    vec = (b[:, 0] if b.shape[1] == 1 or b.shape[0] >= m else b[0, :])[:m]
    if vec.size < m:
        vec = np.concatenate([vec, np.zeros(m - vec.size)])
    x = np.linalg.lstsq(a, vec, rcond=None)[0]
    return Q(x.reshape(-1, 1), args[1].dims - args[0].dims)


@fn("expm")
def _expm(args):
    import scipy.linalg as sla
    a = args[0].a
    if a.shape[0] != a.shape[1]:
        raise SolveError("expm: matrix must be square")
    return Q(sla.expm(a))


def _gram_schmidt(a: np.ndarray):
    """The columns of A made orthonormal one after the other (modified Gram-Schmidt), and the matrix R that goes with it."""
    m, n = a.shape
    q = a.astype(complex if np.iscomplexobj(a) else float).copy()
    r = np.zeros((n, n), dtype=q.dtype)
    for j in range(n):
        for i in range(j):
            d = np.vdot(q[:, i], q[:, j])
            r[i, j] = d
            q[:, j] -= d * q[:, i]
        norm = float(np.sqrt(np.sum(np.abs(q[:, j]) ** 2)))
        r[j, j] = norm
        if norm > 1e-14:
            q[:, j] /= norm
    return q, r


@fn("qr")
def _qr(args):
    which = int(round(args[1].scalar())) if len(args) > 1 else 1
    q, r = _gram_schmidt(args[0].a)
    if which == 2:
        return Q(r, args[0].dims.copy())
    return Q(q)


@fn("orth")
def _orth(args):
    a = args[0].a
    q, r = _gram_schmidt(a)
    diag = np.real(np.diag(r))
    tol = max(a.shape) * (diag.max() if diag.size else 0.0) * 2.2e-16
    keep = [j for j in range(a.shape[1]) if diag[j] > tol]
    if not keep:
        return Q(np.zeros((a.shape[0], 1)))
    return Q(q[:, keep])


@fn("nullspace", "null-space")
def _nullspace(args):
    """A basis of the vectors x with A x = 0: reduced row echelon form, one vector for each column without a pivot."""
    a = args[0].a.astype(complex if np.iscomplexobj(args[0].a) else float)
    rows, cols = a.shape
    mat = a.copy()
    pivots = []
    pr = 0
    for c in range(cols):
        if pr >= rows:
            break
        col = np.abs(mat[pr:, c])
        best = int(np.argmax(col))
        if col[best] < 1e-10:
            continue
        r = pr + best
        mat[[pr, r]] = mat[[r, pr]]
        mat[pr] = mat[pr] / mat[pr, c]
        for other in range(rows):
            if other != pr:
                mat[other] = mat[other] - mat[other, c] * mat[pr]
        pivots.append(c)
        pr += 1
    free = [c for c in range(cols) if c not in pivots]
    if not free:
        return Q(np.zeros((cols, 1)))
    out = np.zeros((cols, len(free)), dtype=a.dtype)
    for k, fc in enumerate(free):
        out[fc, k] = 1.0
        for pi, pc in enumerate(pivots):
            out[pc, k] = -mat[pi, fc]
    return Q(out)


# ── probability ──────────────────────────────────────────────────────────────────
def _param(arg, shape, default: float) -> np.ndarray:
    """A parameter spread over the shape of the data: a single value everywhere, or one value for each element
    (an element it has no value for takes its first value)."""
    if arg is None:
        return np.full(shape, default, dtype=float)
    a = arg.a.real.astype(float)
    if a.size == 1:
        return np.full(shape, float(a.reshape(-1)[0]))
    return _fit(a, shape, float(a[0, 0]))


def _dist_complex(name, nparams, defaults, args):
    """Each element of x with its parameters, as complex numbers (a parameter with one value is used for every element)."""
    x = args[0].a.astype(complex)
    ps = []
    for i in range(nparams):
        q = args[i + 1].a.astype(complex) if len(args) > i + 1 else np.array([[complex(defaults[i])]])
        ps.append(np.full(x.shape, q.reshape(-1)[0]) if q.size == 1 else _fit(q, x.shape, q[0, 0]))
    out = np.empty(x.shape, dtype=complex)
    f = cdist.COMPLEX[name]
    with np.errstate(all="ignore"):
        for idx in np.ndindex(x.shape):
            out[idx] = f(x[idx], *[p[idx] for p in ps])
    return Q(out)


def _dist(name, nparams, f, defaults=None):
    """A distribution function of x and up to `nparams` parameters; f works on arrays of the shape of x."""
    defaults = defaults or [1.0] * nparams

    def run(args):
        if any(a.is_complex for a in args) and name in cdist.COMPLEX:
            return _dist_complex(name, nparams, defaults, args)
        x = args[0].a.real.astype(float)
        ps = [_param(args[i + 1] if len(args) > i + 1 else None, x.shape, defaults[i]) for i in range(nparams)]
        with np.errstate(all="ignore"):
            out = f(x, *ps)
        return Q(out)
    REGISTRY[name] = run


def _binocdf(k, n, p):
    k = np.floor(k)
    n = np.round(n)
    out = sps.betainc(np.maximum(n - k, 1e-300), k + 1, 1 - p)
    out = np.where(k >= n, 1.0, out)
    out = np.where(p == 1, np.where(k >= n, 1.0, 0.0), out)
    out = np.where(p == 0, 1.0, out)
    bad = (k < 0) | (n <= 0) | (p < 0) | (p > 1)
    return np.where(bad, np.where(k < 0, 0.0, 1.0), out)


def _binopdf(k, n, p):
    k, n = np.round(k), np.round(n)
    out = sps.comb(n, k) * p ** k * (1 - p) ** (n - k)
    out = np.where(p == 0, np.where(k == 0, 1.0, 0.0), out)
    out = np.where(p == 1, np.where(k == n, 1.0, 0.0), out)
    bad = (k < 0) | (k > n) | (n < 0) | (p < 0) | (p > 1)
    return np.where(bad, 0.0, out)


_dist("binocdf", 2, _binocdf, [1.0, 0.5])
_dist("binopdf", 2, _binopdf, [1.0, 0.5])
_dist("chi2cdf", 1, lambda x, k: np.where(x <= 0, 0.0, np.where(k <= 0, np.nan, sps.gammainc(np.maximum(k, 1e-300) / 2, np.maximum(x, 0) / 2))))
_dist("chi2inv", 1, lambda p, k: np.where((k <= 0) | (p < 0) | (p >= 1), np.nan, np.where(p == 0, 0.0, 2 * sps.gammaincinv(np.maximum(k, 1e-300) / 2, np.clip(p, 0, 1)))))
_dist("expcdf", 1, lambda x, mu: np.where(x <= 0, 0.0, np.where(mu <= 0, np.nan, 1 - np.exp(-x / np.where(mu <= 0, 1, mu)))))
_dist("fcdf", 2, lambda x, d1, d2: np.where(x <= 0, 0.0, np.where((d1 <= 0) | (d2 <= 0), np.nan,
      sps.betainc(np.maximum(d1, 1e-300) / 2, np.maximum(d2, 1e-300) / 2, d1 * np.maximum(x, 0) / (d1 * np.maximum(x, 0) + d2)))))
_dist("finv", 2, lambda p, d1, d2: np.where((d1 <= 0) | (d2 <= 0) | (p < 0) | (p >= 1), np.nan, np.where(p == 0, 0.0,
      d2 * sps.betaincinv(np.maximum(d1, 1e-300) / 2, np.maximum(d2, 1e-300) / 2, np.clip(p, 0, 1)) /
      (d1 * (1 - sps.betaincinv(np.maximum(d1, 1e-300) / 2, np.maximum(d2, 1e-300) / 2, np.clip(p, 0, 1)))))))
_dist("poisscdf", 1, lambda k, lam: np.where(np.floor(k) < 0, 0.0, np.where(lam <= 0, 1.0, sps.gammaincc(np.floor(k) + 1, np.maximum(lam, 1e-300)))))


def _tcdf(t, df):
    safe = np.maximum(df, 1e-300)
    x = safe / (safe + t * t)
    ib = sps.betainc(safe / 2, 0.5, x)
    return np.where(df <= 0, np.nan, np.where(t >= 0, 1 - 0.5 * ib, 0.5 * ib))


def _tinv(p, df):
    import scipy.stats as st
    ok = (df > 0) & (p > 0) & (p < 1)
    out = st.t.ppf(np.where(ok, p, 0.5), np.where(ok, df, 1.0))
    return np.where(ok, out, np.nan)


_dist("tcdf", 1, _tcdf)
_dist("tinv", 1, _tinv)


def _unit_check(name: str, args: List[Q]) -> np.ndarray:
    return _common(name, args)


def _normal_complex(args, f, defaults, dims=None):
    x = args[0].a.astype(complex)
    mu = _cs(args[1]) if len(args) > 1 else defaults[0]
    sigma = _cs(args[2]) if len(args) > 2 else defaults[1]
    out = np.empty(x.shape, dtype=complex)
    with np.errstate(all="ignore"):
        for idx in np.ndindex(x.shape):
            out[idx] = f(x[idx], complex(mu), complex(sigma))
    return Q(out, ZERO.copy() if dims is None else dims)


@fn("normcdf")
def _normcdf(args):
    """normcdf(x, mu, sigma): arguments with units must agree; the result is a probability."""
    _common("normcdf", args)
    if any(a.is_complex for a in args):
        return _dist_complex("normcdf", 2, [0.0, 1.0], args) if False else _normal_complex(args, cdist.normcdf, [0.0, 1.0])
    x = args[0].a.real.astype(float)
    mu = args[1].scalar() if len(args) > 1 else 0.0
    sigma = args[2].scalar() if len(args) > 2 else 1.0
    return Q(0.5 * (1 + sps.erf((x - mu) / (sigma * math.sqrt(2)))))


@fn("norminv")
def _norminv(args):
    dims = _common("norminv", args[1:3]) if len(args) > 1 else ZERO.copy()
    if any(a.is_complex for a in args):
        return _normal_complex(args, cdist.norminv, [0.0, 1.0], dims)
    p = args[0].a.real.astype(float)
    mu = args[1].scalar() if len(args) > 1 else 0.0
    sigma = args[2].scalar() if len(args) > 2 else 1.0
    with np.errstate(all="ignore"):
        z = np.where(p <= 0, -np.inf, np.where(p >= 1, np.inf, sps.ndtri(np.clip(p, 1e-320, 1 - 1e-16) if False else np.where((p > 0) & (p < 1), p, 0.5))))
        z = np.where(p <= 0, -np.inf, np.where(p >= 1, np.inf, z))
    return Q(mu + sigma * z, dims)


@fn("randn")
def _randn(args):
    if any(a.is_complex for a in args):
        raise SolveError("complex arguments are not supported by randn(): its arguments are sizes, which must be real numbers")
    rows = max(1, int(round(args[0].scalar()))) if args else 1
    cols = max(1, int(round(args[1].scalar()))) if len(args) > 1 else 1
    check_cells(rows, cols)
    return Q(np.random.standard_normal((rows, cols)))


# ── data ─────────────────────────────────────────────────────────────────────────
def _vec_out(v: np.ndarray, row: bool = True) -> np.ndarray:
    return v.reshape(1, -1) if row else v.reshape(-1, 1)


@fn("any")
def _any(args):
    return _one(1.0 if np.any(_flat(args[0]) != 0) else 0.0)


@fn("all")
def _all(args):
    v = _flat(args[0])
    return _one(1.0 if v.size == 0 or np.all(v != 0) else 0.0)


@fn("countnonzero", "count-nonzero")
def _countnonzero(args):
    return _one(float(np.count_nonzero(_flat(args[0]))))


@fn("numinds", "num-inds")
def _numinds(args):
    return _one(1.0 if args[0].a.size == 1 else 2.0)


@fn("nonzero")
def _nonzero(args):
    idx = np.flatnonzero(_flat(args[0]))
    if idx.size == 0:
        raise Unsupported("nonzero() of numbers that are all 0 gives an empty matrix, which the Python solver does not do yet.")
    return Q(_vec_out(idx.astype(float)))


@fn("argsort")
def _argsort(args):
    v = _flat(args[0]).real
    desc = len(args) > 1 and args[1].scalar() < 0
    order = np.argsort(-v if desc else v, kind="stable")
    return Q(_vec_out(order.astype(float)))


@fn("flatten")
def _flatten(args):
    return Q(_vec_out(_flat(args[0])), args[0].dims.copy())


@fn("roll")
def _roll(args):
    a = args[0].a
    n = int(round(args[1].scalar())) if len(args) > 1 else 0
    return Q(np.roll(a.reshape(-1), n).reshape(a.shape), args[0].dims.copy())


@fn("repeat")
def _repeat(args):
    n = max(1, int(round(args[1].scalar()))) if len(args) > 1 else 1
    check_cells(args[0].a.size, n)
    return Q(_vec_out(np.repeat(_flat(args[0]), n)), args[0].dims.copy())


@fn("unique")
def _unique(args):
    a = args[0].a
    return Q(_vec_out(np.unique(a.reshape(-1).real), a.shape[0] == 1), args[0].dims.copy())


@fn("clip")
def _clip(args):
    a = args[0].a.real
    lo = args[1].scalar() if len(args) > 1 else -math.inf
    hi = args[2].scalar() if len(args) > 2 else math.inf
    return Q(np.minimum(hi, np.maximum(lo, a)), args[0].dims.copy())


@fn("where")
def _where(args):
    dims = _common("where", args[1:3])
    cond = args[0].a

    def pick(q: Q):
        return np.full(cond.shape, q.a.reshape(-1)[0]) if q.a.size == 1 else _fit(q.a.real, cond.shape, 0.0)

    return Q(np.where(cond != 0, pick(args[1]), pick(args[2])), dims)


@fn("searchsorted")
def _searchsorted(args):
    a = _flat(args[0]).real
    if a.size > 1 and np.any(np.diff(a) < 0):
        raise Unsupported("searchsorted() of numbers that are not in order is not done by the Python solver yet.")
    v = _flat(args[1]).real
    found = np.searchsorted(a, v, side="right").astype(float)
    return Q(_vec_out(found))


@fn("meshgrid")
def _meshgrid(args):
    x, y = _flat(args[0]), _flat(args[1])
    which = int(round(args[2].scalar())) if len(args) > 2 else 1
    m, n = y.size, x.size
    check_cells(m, n)
    dims = args[1].dims.copy() if which == 2 else args[0].dims.copy()
    return Q(np.tile(y.reshape(-1, 1), (1, n)) if which == 2 else np.tile(x.reshape(1, -1), (m, 1)), dims)


@fn("append")
def _append(args):
    a, b = args[0], args[1]
    index = int(round(args[2].scalar())) if len(args) > 2 else 0
    if a.has_unit and b.has_unit and not np.all(np.abs(a.dims - b.dims) < 1e-9):
        raise SolveError("Append: cannot join matrices with different units")
    dims = a.dims.copy() if a.has_unit else b.dims.copy()
    r1, c1 = a.a.shape
    r2, c2 = b.a.shape
    dtype = complex if np.iscomplexobj(a.a) or np.iscomplexobj(b.a) else float
    if index == 0:
        out = np.zeros((r1 + r2, max(c1, c2)), dtype=dtype)
        out[:r1, :c1] = a.a
        out[r1:, :c2] = b.a
    else:
        out = np.zeros((max(r1, r2), c1 + c2), dtype=dtype)
        out[:r1, :c1] = a.a
        out[:r2, c1:] = b.a
    return Q(out, dims)


def _row_value(a: np.ndarray, i: int) -> float:
    """Element i of row 0, or 0 if the matrix has no such cell (a column vector has only its first)."""
    return a[0, i] if i < a.shape[1] else 0.0


@fn("intvec")
def _intvec(args):
    x, y = args[0].a, args[1].a
    n = y.size
    dims = args[0].dims + args[1].dims
    if n < 3:
        return _one(0.0, dims)
    xs = np.array([_row_value(x, i) for i in range(n)])
    ys = np.array([_row_value(y, i) for i in range(n)])
    cum = np.cumsum((ys[:-1] + ys[1:]) / 2 * np.diff(xs))
    return Q(_vec_out(cum), dims)


@fn("row2mat")
def _row2mat(args):
    rows = int(round(args[1].scalar())) if len(args) > 1 else 1
    v = args[0].a
    if rows < 1:
        raise Unsupported("row2mat() with fewer than 1 row is not done by the Python solver yet.")
    vals = np.array([_row_value(v, i) for i in range(v.size)])
    return Q(np.tile(vals.reshape(1, -1), (rows, 1)), args[0].dims.copy())


@fn("col2mat")
def _col2mat(args):
    cols = int(round(args[1].scalar())) if len(args) > 1 else 1
    v = args[0].a
    if cols < 1:
        raise Unsupported("col2mat() with fewer than 1 column is not done by the Python solver yet.")
    vals = np.array([v[i, 0] if i < v.shape[0] and v.shape[1] > 0 else 0.0 for i in range(v.size)])
    return Q(np.tile(vals.reshape(-1, 1), (1, cols)), args[0].dims.copy())


@fn("arange")
def _arange(args):
    if any(a.is_complex for a in args):
        # points start + k*step, where (stop - start) must be a real multiple of step
        nums = [_cs(a) for a in args]
        start, stop, step = (0.0, nums[0], 1.0) if len(nums) == 1 else (nums[0], nums[1], 1.0) if len(nums) == 2 else tuple(nums[:3])
        if step == 0:
            return _one(math.nan)
        ratio = (stop - start) / step
        if abs(np.imag(ratio)) > 1e-9 * max(1.0, abs(ratio)):
            raise SolveError("arange(): (stop - start) must be a real multiple of step")
        k = REGISTRY["arange"]([_one(0.0), _one(float(np.real(ratio))), _one(1.0)])
        return Q(start + k.a * step, _common("arange", args))
    dims = _common("arange", args)
    vals = [q.scalar() for q in args]
    if len(vals) == 1:
        start, stop, step = 0.0, vals[0], 1.0
    elif len(vals) == 2:
        start, stop, step = vals[0], vals[1], 1.0
    else:
        start, stop, step = vals[0], vals[1], vals[2]
    if step == 0:
        return _one(math.nan, dims)
    check_cells(max(math.ceil((stop - start) / step), 0) + 2 if math.isfinite((stop - start) / step) else 0)
    est = int(min(max(math.ceil((stop - start) / step), 0) + 2, 50_000_000))
    i = np.arange(est, dtype=float)
    v = start + i * step
    ok = v < stop - step * 1e-10 if step > 0 else v > stop - step * 1e-10
    count = int(np.argmin(ok)) if not ok.all() else est
    if count == 0:
        return _one(start, dims)
    return Q(_vec_out(v[:count]), dims)


@fn("logspace")
def _logspace(args):
    start = _cs(args[0]) if args else 0.0
    stop = _cs(args[1]) if len(args) > 1 else 1.0
    n = max(2, int(round(args[2].scalar()))) if len(args) > 2 else 50
    check_cells(n)
    i = np.arange(n, dtype=float)
    return Q(_vec_out(10.0 ** (start + (i / (n - 1)) * (stop - start))))


def _rand_values(lower: float, upper: float, mult: float, shape) -> np.ndarray:
    rng = np.random.default_rng()
    if lower >= 0:
        return lower + np.floor(rng.random(shape) * (upper * mult - lower * mult)) / mult
    return (np.floor(rng.random(shape) * (upper * mult - lower * mult + 1)) + lower * mult) / mult


@fn("rand")
def _rand(args):
    dims = _common("rand", args[:2])
    prec = int(round(args[2].scalar())) if len(args) > 2 else 0
    return Q(_rand_complex_aware(args, prec, (1, 1)), dims)


def _rand_complex_aware(args, prec: int, shape) -> np.ndarray:
    """Random numbers between lower and upper; with complex bounds the real and the imaginary part are drawn independently,
    each between the matching parts of lower and upper."""
    lo = _cs(args[0]) if args else 0.0
    hi = _cs(args[1]) if len(args) > 1 else 1.0
    if not (isinstance(lo, complex) or isinstance(hi, complex)):
        return _rand_values(lo, hi, 10.0 ** prec, shape)
    lo, hi = complex(lo), complex(hi)
    return _rand_values(lo.real, hi.real, 10.0 ** prec, shape) + 1j * _rand_values(lo.imag, hi.imag, 10.0 ** prec, shape)


@fn("randmat", "rand-mat")
def _randmat(args):
    dims = _common("randmat", args[:2])
    lower = args[0].scalar() if args else 0.0
    upper = args[1].scalar() if len(args) > 1 else 1.0
    prec = int(round(args[2].scalar())) if len(args) > 2 else 0
    rows = int(round(args[3].scalar())) if len(args) > 3 else 1
    cols = int(round(args[4].scalar())) if len(args) > 4 else 1
    if rows < 1 or cols < 1:
        raise Unsupported("randmat() with a size of zero is not done by the Python solver yet.")
    check_cells(rows, cols)
    return Q(_rand_complex_aware(args, prec, (rows, cols)), dims)


@fn("rotate")
def _rotate(args):
    return Q(np.rot90(args[0].a).copy(), args[0].dims.copy())


@fn("firstpos", "first-pos")
def _firstpos(args):
    """Where each row (or column) of numbers first goes from 0 or below to above 0."""
    a = args[0].a.real
    dim = args[1].scalar() if len(args) > 1 else -1
    rows, cols = a.shape
    out: List[float] = []
    scan_cols = dim == 0 or (dim < 0 and rows == 1) or (dim < 0 and rows > 1 and cols > 1)
    scan_rows = dim == 1 or (dim < 0 and cols == 1) or (dim < 0 and rows > 1 and cols > 1)
    two_d = rows > 1 and cols > 1
    if scan_cols:
        for r in range(rows):
            found = False
            for c in range(1, cols):
                if a[r, c - 1] <= 0 and a[r, c] > 0:
                    out.append(float(c))
                    found = True
                    if two_d:
                        break
            if not found and two_d:
                out.append(0.0)
    if scan_rows and not scan_cols:
        for c in range(cols):
            found = False
            for r in range(1, rows):
                if a[r - 1, c] <= 0 and a[r, c] > 0:
                    out.append(float(r))
                    found = True
                    break
            if not found and two_d:
                out.append(0.0)
    if not out:
        return _one(0.0)
    return Q(_vec_out(np.array(out)))


@fn("spline")
def _spline(args):
    """Natural cubic spline through (x, y), worked out at the xi given; beyond the data the end pieces are continued."""
    import scipy.linalg as sla
    if args[0].is_complex:
        raise SolveError("spline(): argument 1 must be real")
    if len(args) > 2 and args[2].is_complex:
        raise SolveError("spline(): argument 3 must be real")
    xs, ys = _flat(args[0]).real, _flat(args[1])
    xi = args[2].a.real if len(args) > 2 else np.zeros((1, 0))
    n = min(xs.size, ys.size)
    dims = args[1].dims.copy()
    if n < 2 or xi.size == 0:
        return _num(ys[0] if ys.size else 0.0, dims)
    xk, yk = xs[:n], ys[:n]
    h = np.diff(xk)
    if np.any(h <= 0):
        raise Unsupported("spline() with x values that do not increase is not done by the Python solver yet.")
    m = np.zeros(n, dtype=yk.dtype)
    if n - 1 >= 2:
        sz = n - 2
        diag = 2 * (h[:-1] + h[1:])
        rhs = 6 * ((yk[2:] - yk[1:-1]) / h[1:] - (yk[1:-1] - yk[:-2]) / h[:-1])
        ab = np.zeros((3, sz))
        ab[1] = diag
        ab[0, 1:] = h[1:-1]
        ab[2, :-1] = h[1:-1]
        m[1:-1] = sla.solve_banded((1, 1), ab, rhs) if sz > 1 else rhs / diag
    t = xi.reshape(-1)
    j = np.searchsorted(xk[1:n - 1], t, side="left")
    hj = h[j]
    dt, dt1 = t - xk[j], xk[j + 1] - t
    out = ((dt1 ** 3 * m[j] + dt ** 3 * m[j + 1]) / (6 * hj) + (yk[j] / hj - m[j] * hj / 6) * dt1
           + (yk[j + 1] / hj - m[j + 1] * hj / 6) * dt)
    return Q(_vec_out(out, xi.shape[0] == 1), dims)


# ── calculus and signals ─────────────────────────────────────────────────────────
@fn("trapz")
def _trapz(args):
    y = _flat(args[0])
    dims = args[0].dims + (args[1].dims if len(args) > 1 else 0)
    if y.size < 2:
        return _one(0.0, dims)
    if len(args) > 1:
        x = _flat(args[1])
        n = min(y.size, x.size)
        return _num(np.sum(0.5 * (y[: n - 1] + y[1:n]) * np.diff(x[:n])), dims) if x.size >= y.size else _bad_x("trapz")
    return _num(np.sum(0.5 * (y[:-1] + y[1:])), dims)


def _bad_x(name: str):
    raise Unsupported(f"{name}() with fewer x values than y values is not done by the Python solver yet.")


@fn("cumtrapz")
def _cumtrapz(args):
    a = args[0].a
    y = a.reshape(-1)
    dims = args[0].dims + (args[1].dims if len(args) > 1 else 0)
    x = _flat(args[1]) if len(args) > 1 else np.arange(y.size, dtype=float)
    if x.size < y.size:
        _bad_x("cumtrapz")
    acc = np.concatenate([[0.0], np.cumsum(0.5 * (y[:-1] + y[1:]) * np.diff(x[: y.size]))])
    return Q(_vec_out(acc, a.shape[0] == 1), dims)


@fn("gradient")
def _gradient(args):
    a = args[0].a
    v = a.reshape(-1)
    h = _cs(args[1]) if len(args) > 1 else 1.0
    dims = args[0].dims - (args[1].dims if len(args) > 1 else 0)
    if v.size == 1:
        return Q(np.zeros((1, 1)), dims)
    g = np.empty(v.size, dtype=complex if (np.iscomplexobj(v) or np.iscomplex(h)) else float)
    g[0] = (v[1] - v[0]) / h
    g[-1] = (v[-1] - v[-2]) / h
    g[1:-1] = (v[2:] - v[:-2]) / (2 * h)
    return Q(_vec_out(g, a.shape[0] == 1), dims)


@fn("newtoncotes", "newton-cotes")
def _newtoncotes(args):
    x, y = _flat(args[0]).real, _flat(args[1]).real
    order = int(round(args[2].scalar())) if len(args) > 2 else 1
    n = x.size
    if n != y.size:
        raise SolveError("newton-cotes: x and y must be the same length")
    if n < 5:
        raise SolveError("newton-cotes: minimum 5 points required")
    if order == 2 and (n - 1) % 2 != 0:
        raise SolveError("newton-cotes: order 2 requires an even number of intervals")
    if order == 3 and (n - 1) % 3 != 0:
        raise SolveError("newton-cotes: order 3 requires (n-1) divisible by 3")
    if order == 4 and (n - 1) % 4 != 0:
        raise SolveError("newton-cotes: order 4 requires (n-1) divisible by 4")
    total = 0.0
    if order == 1:
        total = float(np.sum(0.5 * np.diff(x) * (y[:-1] + y[1:])))
    elif order == 2:
        i = np.arange(0, n - 2, 2)
        total = float(np.sum((1 / 6) * (x[i + 2] - x[i]) * (y[i] + 4 * y[i + 1] + y[i + 2])))
    elif order == 3:
        i = np.arange(0, n - 3, 3)
        total = float(np.sum((1 / 8) * (x[i + 3] - x[i]) * (y[i] + 3 * y[i + 1] + 3 * y[i + 2] + y[i + 3])))
    elif order == 4:
        i = np.arange(0, n - 4, 4)
        total = float(np.sum((1 / 90) * (x[i + 4] - x[i]) * (7 * y[i] + 32 * y[i + 1] + 12 * y[i + 2] + 32 * y[i + 3] + 7 * y[i + 4])))
    else:
        raise SolveError("newton-cotes: order must be 1, 2, 3, or 4")
    return _one(total, args[0].dims + args[1].dims)


@fn("conv")
def _conv(args):
    x, h = _flat(args[0]), _flat(args[1])
    out = np.convolve(x, h)
    row = args[0].a.shape[0] == 1 or args[1].a.shape[0] == 1
    return Q(_vec_out(out, row), args[0].dims + args[1].dims)


# ── fitting ──────────────────────────────────────────────────────────────────────
def _seq(a: np.ndarray) -> float:
    """The sum added up one after the other (NumPy's own sum adds in pairs, which rounds differently)."""
    return float(np.cumsum(a)[-1]) if a.size else 0.0


def _r_squared(ys: np.ndarray, predicted: np.ndarray) -> float:
    n = min(ys.size, predicted.size)
    if n == 0:
        return 0.0
    y, p = ys[:n], predicted[:n]
    if np.iscomplexobj(y) or np.iscomplexobj(p):     # 1 - sum |y - fit|^2 / sum |y - mean|^2
        ss_res = float(np.sum(np.abs(y - p) ** 2))
        ss_tot = float(np.sum(np.abs(y - y.mean()) ** 2))
    else:
        ss_res = _seq((y - p) ** 2)
        ss_tot = _seq((y - _seq(y) / y.size) ** 2)
    if ss_tot == 0:
        return 1.0 if ss_res == 0 else 0.0
    return 1 - ss_res / ss_tot


def _with_r2(main: Q, ys: np.ndarray, predicted: np.ndarray) -> Q:
    main.extra = [_one(_r_squared(ys, predicted))]
    return main


@fn("polyfit")
def _polyfit(args):
    """polyfit(order, x, y): the coefficients, lowest power first, as a column; R squared is the second result."""
    order = int(round(args[0].scalar()))
    xs, ys = _flat(args[1]), _flat(args[2])
    if not (args[1].is_complex or args[2].is_complex):
        xs, ys = xs.real, ys.real
    n = min(xs.size, ys.size)
    m = order + 1
    dims = args[2].dims.copy()
    if n < m:
        return Q(np.zeros((m, 1)), dims)
    xs, ys = xs[:n], ys[:n]
    coef = np.polyfit(xs, ys, order)[::-1]
    if np.iscomplexobj(xs) or np.iscomplexobj(ys):
        coef = _complex_lstsq(np.vander(xs.astype(complex), m, increasing=True), ys.astype(complex))
        if coef is None:
            return Q(np.zeros((m, 1)), dims)
    return _with_r2(Q(coef.reshape(-1, 1), dims), ys, np.polynomial.polynomial.polyval(xs, coef))


def _two(a: float, b: float, dims=None) -> Q:
    return Q(np.array([[a], [b]]), ZERO.copy() if dims is None else dims)


def _complex_lstsq(A: np.ndarray, y: np.ndarray):
    """Least squares in the Hermitian sense (minimise the sum of |y - A c|^2); None when A has no unique answer."""
    if np.linalg.matrix_rank(A) < A.shape[1]:
        return None
    return np.linalg.lstsq(A, y, rcond=None)[0]


def _cfit(args):
    """The two data arguments of a fit, the number of pairs, and whether either one is complex."""
    xs, ys = _flat(args[0]), _flat(args[1])
    return xs, ys, min(xs.size, ys.size), (args[0].is_complex or args[1].is_complex)


@fn("powerfit")
def _powerfit(args):
    xs, ys, n, cx = _cfit(args)
    if cx:
        if n < 2:
            return _two(0.0, 0.0)
        x, y = xs[:n], ys[:n]
        ok = (x != 0) & (y != 0)
        count = int(ok.sum())
        if count < 2:
            return _two(0.0, 0.0)
        lx, ly = np.log(x[ok].astype(complex)), np.log(y[ok].astype(complex))
        coef = _complex_lstsq(np.column_stack([np.ones(count), lx]), ly)
        if coef is None:
            return _two(0.0, 0.0)
        a, b = np.exp(coef[0]), coef[1]
        return _with_r2(Q(np.array([[a], [b]])), y, a * np.power(x.astype(complex), b))
    xs, ys = xs.real, ys.real
    if n < 2:
        return _two(0.0, 0.0)
    x, y = xs[:n], ys[:n]
    ok = (x > 0) & (y > 0)
    count = int(ok.sum())
    if count < 2:
        return _two(0.0, 0.0)
    lx, ly = np.log(x[ok]), np.log(y[ok])
    denom = count * _seq(lx * lx) - _seq(lx) ** 2
    if denom == 0:
        return _two(0.0, 0.0)
    b = (count * _seq(lx * ly) - _seq(lx) * _seq(ly)) / denom
    a = math.exp((_seq(ly) - b * _seq(lx)) / count)
    return _with_r2(_two(a, float(b)), y, a * np.power(x, b))


@fn("logfit")
def _logfit(args):
    xs, ys, n, cx = _cfit(args)
    dims = args[1].dims.copy()
    if cx:
        if n < 2:
            return _two(0.0, 0.0, dims)
        x, y = xs[:n], ys[:n]
        ok = x != 0
        count = int(ok.sum())
        if count < 2:
            return _two(0.0, 0.0, dims)
        lx, yy = np.log(x[ok].astype(complex)), y[ok]
        coef = _complex_lstsq(np.column_stack([np.ones(count), lx]), yy.astype(complex))
        if coef is None:
            return _two(0.0, 0.0, dims)
        a, b = coef
        return _with_r2(Q(np.array([[a], [b]]), dims), yy, a + b * lx)
    xs, ys = xs.real, ys.real
    if n < 2:
        return _two(0.0, 0.0, dims)
    x, y = xs[:n], ys[:n]
    ok = x > 0
    count = int(ok.sum())
    if count < 2:
        return _two(0.0, 0.0, dims)
    lx, yy = np.log(x[ok]), y[ok]
    denom = count * _seq(lx * lx) - _seq(lx) ** 2
    if denom == 0:
        return _two(0.0, 0.0, dims)
    b = (count * _seq(lx * yy) - _seq(lx) * _seq(yy)) / denom
    a = (_seq(yy) - b * _seq(lx)) / count
    return _with_r2(_two(float(a), float(b), dims), yy, a + b * lx)


@fn("expfit")
def _expfit(args):
    xs, ys, n, cx = _cfit(args)
    if cx:
        if n < 2:
            return _two(0.0, 0.0)
        x, y = xs[:n].astype(complex), ys[:n].astype(complex)
        ok = y != 0
        count = int(ok.sum())
        if count < 2:
            return _two(0.0, 0.0)
        xo, yo = x[ok], y[ok]
        sw = np.abs(yo)                                  # the weights are |y|^2: each row is scaled by |y|
        coef = _complex_lstsq(np.column_stack([np.ones(count), xo]) * sw[:, None], np.log(yo) * sw)
        if coef is None:
            return _two(0.0, 0.0)
        a, b = coef
        return _with_r2(Q(np.array([[np.exp(a)], [b]])), y, np.exp(a) * np.exp(b * x))
    xs, ys = xs.real, ys.real
    if n < 2:
        return _two(0.0, 0.0)
    x, y = xs[:n], ys[:n]
    ok = y > 0
    count = int(ok.sum())
    if count < 2:
        return _two(0.0, 0.0)
    xo, yo = x[ok], y[ok]
    w = yo * yo
    lny = np.log(yo)
    W, Wx, Wxx = _seq(w), _seq(w * xo), _seq(w * xo * xo)
    Wy, Wxy = _seq(w * lny), _seq(w * xo * lny)
    det = W * Wxx - Wx * Wx
    if det == 0:
        return _two(0.0, 0.0)
    a = (Wxx * Wy - Wx * Wxy) / det
    b = (W * Wxy - Wx * Wy) / det
    return _with_r2(_two(math.exp(a), float(b)), y, math.exp(a) * np.exp(b * x))


@fn("histogram")
def _histogram(args):
    data = _flat(args[0]).real
    bins = _flat(args[1]).real if len(args) > 1 else np.zeros(0)
    if data.size == 0:
        return _one(0.0)
    if bins.size > 1:
        edges = np.sort(bins)
    else:
        num = max(1, int(round(bins[0]))) if bins.size == 1 else 10
        lo, hi = float(data.min()), float(data.max())
        step = ((hi - lo) or 1.0) / num
        edges = lo + np.arange(num + 1) * step
    counts, _ = np.histogram(data, bins=edges)
    width = np.diff(edges)
    centers = (edges[:-1] + edges[1:]) / 2
    with np.errstate(all="ignore"):
        density = np.where(width > 0, counts / (data.size * np.where(width > 0, width, 1)), 0.0)
    return Q(np.vstack([centers, density]))
