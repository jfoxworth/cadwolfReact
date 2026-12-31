"""The probability functions for complex arguments: the analytic continuation of each one, found from its power series.

The real functions are unchanged; these run only when an argument has an imaginary part. A trial point that is too far from
the origin for the series to converge is handed to the browser solver (Unsupported)."""
from __future__ import annotations

import math

import numpy as np
import scipy.special as sps

from .errors import Unsupported

_MAX_TERMS = 4000


def _series_sum(first, ratio, name: str):
    """Sum of a series whose terms are first, first*ratio(0), first*ratio(0)*ratio(1), ..."""
    term, total = first, first
    for n in range(_MAX_TERMS):
        term = term * ratio(n)
        total = total + term
        if abs(term) <= 1e-17 * max(abs(total), 1e-300):
            return total
    raise Unsupported(f"{name}() of this complex argument is solved by the browser solver.")


def lower_gamma_reg(a, z, name="chi2cdf"):
    """P(a, z) = z^a e^-z sum z^n / Gamma(a + n + 1)."""
    a, z = complex(a), complex(z)
    if z == 0:
        return 0j
    if abs(z) > 60:
        raise Unsupported(f"{name}() of this complex argument is solved by the browser solver.")
    s = _series_sum(1.0 / sps.gamma(a + 1), lambda n: z * sps.gamma(a + n + 1) / sps.gamma(a + n + 2), name)
    return np.exp(a * np.log(z) - z) * s


def beta_reg(x, a, b, name="fcdf"):
    """I_x(a, b) = x^a (1-x)^b / (a B(a, b)) * 2F1(a + b, 1; a + 1; x)."""
    x, a, b = complex(x), complex(a), complex(b)
    if x == 0:
        return 0j
    if abs(x) >= 0.95:
        raise Unsupported(f"{name}() of this complex argument is solved by the browser solver.")
    s = _series_sum(1.0 + 0j, lambda n: (a + b + n) / (a + 1 + n) * x, name)
    B = sps.gamma(a) * sps.gamma(b) / sps.gamma(a + b)
    return np.exp(a * np.log(x) + b * np.log(1 - x)) / (a * B) * s


def hyp2f1_series(a, b, c, z, name):
    z = complex(z)
    if abs(z) >= 0.95:
        raise Unsupported(f"{name}() of this complex argument is solved by the browser solver.")
    return _series_sum(1.0 + 0j, lambda n: (a + n) * (b + n) / ((c + n) * (n + 1)) * z, name)


def chi2cdf(x, k):
    return lower_gamma_reg(k / 2, x / 2, "chi2cdf")


def poisscdf(k, lam):
    return 1 - lower_gamma_reg(k + 1, lam, "poisscdf")


def expcdf(x, mu):
    return 1 - np.exp(-x / mu)


def binocdf(k, n, p):
    return beta_reg(1 - p, n - k, k + 1, "binocdf")


def binopdf(k, n, p):
    return sps.gamma(n + 1) / (sps.gamma(k + 1) * sps.gamma(n - k + 1)) * np.exp(k * np.log(p) + (n - k) * np.log(1 - p))


def fcdf(x, d1, d2):
    return beta_reg(d1 * x / (d1 * x + d2), d1 / 2, d2 / 2, "fcdf")


def tcdf(t, df):
    c = sps.gamma((df + 1) / 2) / (math.sqrt(math.pi) * np.sqrt(df) * sps.gamma(df / 2))
    return 0.5 + t * c * hyp2f1_series(0.5, (df + 1) / 2, 1.5, -t * t / df, "tcdf")


def normcdf(x, mu, sigma):
    return 0.5 * (1 + sps.erf((x - mu) / (sigma * math.sqrt(2))))


def _newton(f, p, x0, name):
    z = complex(x0)
    for _ in range(100):
        h = 1e-6 * max(1.0, abs(z))
        df = (f(z + h) - f(z - h)) / (2 * h)
        if df == 0:
            break
        step = (f(z) - p) / df
        z = z - step
        if abs(step) < 1e-13 * max(1.0, abs(z)):
            return z
    raise Unsupported(f"{name}() of this complex argument is solved by the browser solver.")


def chi2inv(p, k):
    x0 = 2 * sps.gammaincinv(max(k.real, 1e-300) / 2, min(max(p.real, 1e-12), 1 - 1e-12))
    return _newton(lambda z: chi2cdf(z, k), p, x0, "chi2inv")


def finv(p, d1, d2):
    b = sps.betaincinv(max(d1.real, 1e-300) / 2, max(d2.real, 1e-300) / 2, min(max(p.real, 1e-12), 1 - 1e-12))
    return _newton(lambda z: fcdf(z, d1, d2), p, d2.real * b / (d1.real * (1 - b)), "finv")


def tinv(p, df):
    import scipy.stats as st
    return _newton(lambda z: tcdf(z, df), p, st.t.ppf(min(max(p.real, 1e-12), 1 - 1e-12), df.real), "tinv")


def norminv(p, mu, sigma):
    z = _newton(lambda w: normcdf(w, 0, 1), p, sps.ndtri(min(max(p.real, 1e-12), 1 - 1e-12)), "norminv")
    return mu + sigma * z


COMPLEX = {"chi2cdf": chi2cdf, "poisscdf": poisscdf, "expcdf": expcdf, "binocdf": binocdf, "binopdf": binopdf,
           "fcdf": fcdf, "tcdf": tcdf, "chi2inv": chi2inv, "finv": finv, "tinv": tinv}
