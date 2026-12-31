"""Functions of complex arguments whose complex form is not the real form with NumPy's complex arithmetic.

call_function uses these only when an argument has an imaginary part; with real arguments the real functions run."""
from __future__ import annotations

import math
from typing import Callable, Dict, List

import numpy as np
import scipy.special as sps

from .errors import SolveError
from .values import Q

COMPLEX_IMPL: Dict[str, Callable[[List[Q]], Q]] = {}


def impl(*names):
    def wrap(f):
        for n in names:
            COMPLEX_IMPL[n] = f
        return f
    return wrap


def _keep(a: np.ndarray) -> np.ndarray:
    return a


def _per_element(args: List[Q], f) -> np.ndarray:
    a = args[0].a.astype(complex)
    out = np.empty(a.shape, dtype=complex)
    for idx in np.ndindex(a.shape):
        out[idx] = f(a[idx])
    return out


# ── elementwise ──────────────────────────────────────────────────────────────────────
@impl("sign")
def _sign(args):
    if len(args) > 1:
        raise SolveError("sign() with a value for each case needs a real number: a complex number has no positive or negative")
    m = np.abs(args[0].a)
    with np.errstate(all="ignore"):
        return Q(np.where(m == 0, 0, args[0].a / np.where(m == 0, 1, m)), args[0].dims * 0)


@impl("cbrt")
def _cbrt(args):
    return Q(_per_element(args, lambda z: 0j if z == 0 else np.exp(np.log(z) / 3)), args[0].dims / 3)


@impl("lgamma")
def _lgamma(args):
    return Q(_per_element(args, lambda z: np.log(sps.gamma(z))), args[0].dims * 0)


@impl("factorial")
def _factorial(args):
    return Q(_per_element(args, lambda z: sps.gamma(z + 1)), args[0].dims * 0)


def _per_part(name):
    """The real function on the real part and on the imaginary part (only the first argument is split)."""
    def run(args):
        from .functions import REGISTRY
        f = REGISTRY[name]
        a = args[0]
        re = f([Q(np.real(a.a), a.dims.copy())] + list(args[1:]))
        im = f([Q(np.imag(a.a), a.dims.copy())] + list(args[1:]))
        return Q(re.a + 1j * im.a, re.dims.copy())
    return run


for _n in ("trunc", "round", "floor", "ceil", "deg2rad", "rad2deg"):
    COMPLEX_IMPL[_n] = _per_part(_n)


@impl("norm")
def _norm(args):
    from .functions import REGISTRY
    mags = Q(np.abs(args[0].a), args[0].dims.copy())
    return REGISTRY["norm"]([mags] + list(args[1:]))


@impl("fft")
def _fft(args):
    data = args[0].a.reshape(-1).astype(complex)
    size = 1 << max(0, math.ceil(math.log2(max(len(data), 1))))
    padded = np.zeros(size, dtype=complex)
    padded[:len(data)] = data
    return Q((2.0 / size * np.abs(np.fft.fft(padded))[: size // 2]).reshape(1, -1), args[0].dims.copy())


@impl("hypot")
def _hypot(args):
    from .functions import REGISTRY
    return REGISTRY["hypot"]([Q(np.abs(a.a), a.dims.copy()) for a in args])


@impl("log")
def _log(args):
    base = complex(args[1].a.reshape(-1)[0]) if len(args) > 1 else 10.0
    with np.errstate(all="ignore"):
        return Q(np.log(args[0].a.astype(complex)) / np.log(base), args[0].dims * 0)


@impl("nchoosek")
def _nchoosek(args):
    n, k = complex(args[0].a.reshape(-1)[0]), complex(args[1].a.reshape(-1)[0])
    return Q(np.array([[sps.gamma(n + 1) / (sps.gamma(k + 1) * sps.gamma(n - k + 1))]]), args[0].dims * 0)


@impl("atan2")
def _atan2(args):
    y, x = args[0].a.astype(complex), args[1].a.astype(complex)
    with np.errstate(all="ignore"):
        return Q(-1j * np.log((x + 1j * y) / np.sqrt(x * x + y * y)), args[0].dims * 0)


@impl("mod")
def _mod(args):
    x, n = args[0].a.astype(complex), args[1].a.astype(complex)
    with np.errstate(all="ignore"):
        q = x / n
        return Q(x - n * (np.floor(q.real) + 1j * np.floor(q.imag)), args[0].dims.copy())


# ── Gaussian integers: gcd and lcm ───────────────────────────────────────────────────
def _round_gauss(z: complex) -> complex:
    return complex(math.floor(z.real + 0.5), math.floor(z.imag + 0.5))


def _first_quadrant(z: complex) -> complex:
    for _ in range(4):
        if z.real > 0 and z.imag >= 0 or z == 0:
            return z
        z *= 1j
    return z


def _ggcd(a: complex, b: complex) -> complex:
    a, b = _round_gauss(a), _round_gauss(b)
    while b != 0:
        a, b = b, a - b * _round_gauss(a / b)
    return _first_quadrant(a)


def _glcm(a: complex, b: complex) -> complex:
    a, b = _round_gauss(a), _round_gauss(b)
    if a == 0 or b == 0:
        return 0j
    return _first_quadrant(a * b / _ggcd(a, b))


def _two_arg(f):
    def run(args):
        a, b = args[0].a.astype(complex), args[1].a.astype(complex)
        shape = a.shape if a.size >= b.size else b.shape
        a, b = np.broadcast_to(a, shape), np.broadcast_to(b, shape)
        out = np.empty(shape, dtype=complex)
        for idx in np.ndindex(shape):
            out[idx] = f(a[idx], b[idx])
        return Q(out, args[0].dims.copy())
    return run


COMPLEX_IMPL["gcd"] = _two_arg(_ggcd)
COMPLEX_IMPL["lcm"] = _two_arg(_glcm)


@impl("mode")
def _mode(args):
    v = args[0].a.reshape(-1)
    best, best_n = v[0], 0
    for z in v:                              # the value that appears most often; the first one when several tie
        n = int(np.sum(v == z))
        if n > best_n:
            best, best_n = z, n
    return Q(np.array([[best]]), args[0].dims.copy())
