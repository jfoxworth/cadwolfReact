"""Units and constants. The data files are copies of solver/units/*.json (a test checks they are identical), so the
browser solver and this one read the same table."""
from __future__ import annotations

import json
import re
from functools import lru_cache
from importlib import resources
from typing import Dict, List, Optional, Tuple

import numpy as np

from .errors import SolveError

# Order of the base-unit exponents, the same as the browser solver: [A, K, s, m, kg, cd, mol, rad].
DIMS = ["A", "K", "s", "m", "kg", "cd", "mol", "rad"]
NDIM = 8


def _float(text) -> float:
    """Like JavaScript parseFloat: a bad entry (the data has an "X") is NaN, not an error."""
    try:
        return float(text)
    except (TypeError, ValueError):
        return float("nan")


def _load(name: str):
    with resources.files("engentic_solver").joinpath("data", name).open("r", encoding="utf-8") as f:
        return json.load(f)


@lru_cache(maxsize=1)
def _tables():
    parse = {}
    for u in _load("parseUnits.json"):
        parse[u["base_unit"]] = np.array([float(u.get(k, 0) or 0) for k in DIMS])
    scale = {}
    for u in _load("scaleUnits.json"):
        # a few rows spell the key conv_fac; the browser solver reads those as NaN, this one reads the number
        scale[u["unit"]] = (u["conv_unit"], _float(u.get("conv_factor", u.get("conv_fac"))))
    consts = {}
    for c in _load("constants.json"):
        base = json.loads(c["Base"])
        consts[c["name"]] = (float(c["value"]), c["units"], np.array([float(base.get(k, 0) or 0) for k in DIMS]))
    return parse, scale, consts


def is_unit_name(name: str) -> bool:
    parse, scale, _ = _tables()
    return name in scale or name in parse


def constant(name: str) -> Optional[Tuple[float, np.ndarray]]:
    """(value in SI, dimensions) of a built-in constant such as pi or grav, or None."""
    _, _, consts = _tables()
    c = consts.get(name)
    if c is None:
        return None
    value, unit_text, dims = c
    # The value is written in the constant's own units (grav = 9.81 m/s^2), so it is already SI for these.
    return value, dims


def constant_names() -> List[str]:
    return list(_tables()[2].keys())


def unit_factor_dims(symbol: str, _seen: Optional[set] = None) -> Tuple[float, np.ndarray]:
    """How many SI units one `symbol` is, and its dimensions."""
    parse, scale, _ = _tables()
    seen = _seen or set()
    if symbol in scale:
        conv, factor = scale[symbol]
        if conv == symbol or symbol in seen:
            if symbol in parse:
                return factor, parse[symbol].copy()
            raise SolveError(f"Unit '{symbol}' is not defined.")
        f2, d2 = compound_factor_dims(conv, seen | {symbol})
        return factor * f2, d2
    if symbol in parse:
        return 1.0, parse[symbol].copy()
    raise SolveError(f"Unit '{symbol}' is not defined.")


def parse_compound(text: str) -> List[Tuple[str, float]]:
    """'kg*m/s^2' -> [('kg', 1), ('m', 1), ('s', -2)], the same rules as solver/units/parse-compound.ts."""
    if not text or not text.strip():
        return []
    expanded = re.sub(r"/\(([^)]+)\)", lambda m: "/" + m.group(1).replace("*", "/"), text.strip())
    terms: List[List] = []
    sign = 1
    for part in re.split(r"([*/])", expanded):
        p = part.strip()
        if p == "*":
            sign = 1
            continue
        if p == "/":
            sign = -1
            continue
        if p == "":
            continue
        if "^" in p:
            sym, _, exp = p.partition("^")
            sym = sym.strip()
            power = sign * float(exp)
        else:
            sym, power = p, float(sign)
        if sym:
            for t in terms:
                if t[0] == sym:
                    t[1] += power
                    break
            else:
                terms.append([sym, power])
    return [(s, p) for s, p in terms if p != 0]


def compound_factor_dims(text: str, _seen: Optional[set] = None) -> Tuple[float, np.ndarray]:
    parse, scale, _ = _tables()
    if text in parse:
        return 1.0, parse[text].copy()
    if text in scale and (_seen is None or text not in _seen):
        return unit_factor_dims(text, _seen)
    factor, dims = 1.0, np.zeros(NDIM)
    for sym, power in parse_compound(text):
        f, d = unit_factor_dims(sym, _seen)
        factor *= f ** power
        dims = dims + d * power
    return factor, dims
