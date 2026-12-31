"""Solves one SOLVE_DOCUMENT message from the page: the same message the browser's worker gets
(solver/worker/worker-types.ts), answered with one result per block that was solved.

The solver keeps the full values of a session's blocks, so a result too large to send in full (see
document.MAX_FULL_CELLS) can still be used by the blocks below it. A page that sends a different equation or
position for a block gets that block solved again; a stored value is never used for text it was not made from.

A result carries numbers, size and unit exponents only. The page builds the displayed equation and the unit
text from them (solver/python/display.ts), so that both solvers show a result the same way.
"""
from __future__ import annotations

import re
from collections import OrderedDict
from typing import Dict, List, Optional, Tuple

import numpy as np

from . import units as U
from .document import explain_later_definition, to_output
from .statement import Done, run_statement
from .errors import SolveError, Unsupported
from .evaluator import Env
from .values import Q

EQUATION_TYPES = {"EQUATION", "SLIDER", "DROPDOWN", "SELECT_BLOCK"}
MAX_SESSIONS = 16


def log(text: str) -> None:
    """Shows the user what the solver is doing. The server sets this to print; it does nothing otherwise."""


def _shown(text: str) -> str:
    one_line = " ".join(str(text).split())
    return one_line if len(one_line) <= 200 else one_line[:197] + "..."

NUMBER_WORDS = {"NaN": float("nan"), "Infinity": float("inf"), "-Infinity": float("-inf")}


def _num(v) -> float:
    """A number from the page: JSON has no NaN or Infinity, so those arrive as null or as the words."""
    if v is None:
        return float("nan")
    if isinstance(v, str):
        return NUMBER_WORDS.get(v, float("nan"))
    return float(v)


def decode_solution(sol: Dict) -> Q:
    """A value the page already has (its own solver's result, or one the Python solver sent earlier) as an array.
    The page's solver keeps numbers in the unit the user wrote, with `multiplier` to reach SI; both are handled."""
    size = [int(n) for n in str(sol.get("size", "1x1")).split("x")]
    while len(size) < 2:
        size.append(1)
    mult = _num(sol.get("multiplier", 1))
    real = np.zeros(size)
    imag = np.zeros(size)
    for key, v in (sol.get("real") or {}).items():
        idx = tuple(int(p) for p in key.split("-"))
        if len(idx) == len(size) and all(i < n for i, n in zip(idx, size)):
            real[idx] = _num(v) * mult
    has_imag = False
    for key, v in (sol.get("imag") or {}).items():
        idx = tuple(int(p) for p in key.split("-"))
        if len(idx) == len(size) and all(i < n for i, n in zip(idx, size)):
            imag[idx] = _num(v) * mult
            has_imag = has_imag or imag[idx] != 0
    base = sol.get("baseUnits") or sol.get("base") or [0] * 8
    return Q(real + 1j * imag if has_imag else real, np.array([float(x) for x in base]))


class Session:
    """What the solver remembers for one open document: block id -> (equation text, order, [(name, value), ...]).
    The first name is the block's main result; a block that gives several (a [C, R] = ... line) lists the others."""

    def __init__(self):
        self.values: Dict[str, Tuple[str, int, List[Tuple[str, Q]]]] = {}


class Sessions:
    def __init__(self):
        self.by_id: "OrderedDict[str, Session]" = OrderedDict()

    def get(self, sid: str) -> Session:
        if sid in self.by_id:
            self.by_id.move_to_end(sid)
        else:
            self.by_id[sid] = Session()
            while len(self.by_id) > MAX_SESSIONS:
                self.by_id.popitem(last=False)
        return self.by_id[sid]


def _lhs(raw: str) -> str:
    return raw.split("=")[0].strip()


def _solve_block(raw: str, order: int, env: Env, defined_at: Dict[str, int]) -> Tuple[str, Optional[Done], Optional[str]]:
    """(name as written, what the line gave, error). Raises Unsupported for what the Python solver does not do yet."""
    name = _lhs(raw)
    try:
        done = run_statement(raw, env)
        return name, done, None
    except Unsupported:
        raise
    except SolveError as err:
        return name, None, explain_later_definition(str(err), order, defined_at)


def _entries(done: Done) -> List[Tuple[str, Q]]:
    main = done.name
    if main.startswith("["):
        main = main[1:-1].split(",")[0].strip()
    out = [(main, done.first if done.first is not None else done.value)]
    out += [(n, v) for n, v in done.outputs if v is not None]
    return out


def solve_document_message(msg: Dict, sessions: Sessions) -> Dict:
    blocks = sorted(msg.get("blocks") or [], key=lambda b: b.get("order", 0))
    changed = next((b for b in blocks if b.get("id") == msg.get("changedBlockId")), None)
    if changed is None or changed.get("type") not in EQUATION_TYPES:
        return {"type": "SOLVE_DOCUMENT_RESULT", "results": []}
    if msg.get("importedFunctions") or msg.get("cadParts"):
        return {"type": "SOLVE_DOCUMENT_RESULT", "unsupported": "This document uses imported functions or CAD values, which the Python solver does not do yet."}

    session = sessions.get(str(msg.get("session") or "default"))
    eq_blocks = [b for b in blocks if b.get("type") in EQUATION_TYPES and (b.get("definition") or {}).get("raw")]
    present = {b["id"] for b in eq_blocks}
    for gone in [k for k in session.values if k not in present]:
        del session.values[gone]

    defined_at: Dict[str, int] = {}
    for b in eq_blocks:
        raw = b["definition"]["raw"]
        lhs = _lhs(raw)
        names = [n.strip() for n in lhs[1:-1].split(",")] if lhs.startswith("[") and lhs.endswith("]") else [lhs]
        for n in names:
            defined_at.setdefault(n.lower(), b["order"])

    resolved = {r.get("blockId"): r for r in (msg.get("resolvedMap") or [])}
    env = Env()
    try:
        # What the blocks above the changed one already have: the solver's own memory first, then the page's.
        for b in eq_blocks:
            if b["order"] >= changed["order"]:
                continue
            raw = b["definition"]["raw"]
            kept = session.values.get(b["id"])
            if kept and kept[0] == raw and kept[1] == b["order"]:
                for name, q in kept[2]:
                    env.set(name, q)
                continue
            r = resolved.get(b["id"])
            if r is not None and r.get("solution"):
                entries = [(r.get("variableName") or _lhs(raw), decode_solution(r["solution"]))]
                for rid, extra in resolved.items():
                    if isinstance(rid, str) and rid.startswith(b["id"] + ":out") and extra.get("solution"):
                        entries.append((extra["variableName"], decode_solution(extra["solution"])))
                for name, q in entries:
                    env.set(name, q)
                session.values[b["id"]] = (raw, b["order"], entries)
                continue
            if r is not None and r.get("error"):
                continue    # that block has an error: its name stays without a value
            name, done, err = _solve_block(raw, b["order"], env, defined_at)
            if done is not None:
                session.values[b["id"]] = (raw, b["order"], _entries(done))

        results: List[Dict] = []
        below = [b for b in eq_blocks if b["order"] >= changed["order"]]
        log(f"Request from the page: solving {len(below)} of {len(eq_blocks)} equations, starting at "
            + _shown((changed.get("definition") or {}).get("raw") or str(changed.get("id"))))
        for b in eq_blocks:
            if b["order"] < changed["order"]:
                continue
            raw = b["definition"]["raw"]
            log("Solver ... " + _shown(raw))
            name, done, err = _solve_block(raw, b["order"], env, defined_at)
            if err or (done is not None and done.errors):
                log("    error: " + _shown(err or done.errors[0]))
            res: Dict = {"blockId": b["id"], "order": b["order"], "variableName": name, "errors": [err] if err else [], "solution": None}
            if done is not None:
                session.values[b["id"]] = (raw, b["order"], _entries(done))
                res["variableName"] = done.name
                res["solution"] = to_output(done.value, False)
                res["errors"] = list(done.errors)
                if done.outputs:
                    res["outputs"] = [
                        {"blockId": f"{b['id']}:out{k}", "order": b["order"], "variableName": nm,
                         "solution": to_output(v, False) if v is not None else None,
                         "error": done.errors[k - 1] if v is None else None}
                        for k, (nm, v) in enumerate(done.outputs, start=1)
                    ]
            else:
                session.values.pop(b["id"], None)
            results.append(res)
    except Unsupported as why:
        log("    handed to the browser solver: " + _shown(why))
        return {"type": "SOLVE_DOCUMENT_RESULT", "unsupported": str(why)}
    return {"type": "SOLVE_DOCUMENT_RESULT", "results": results}


def solve_message(msg: Dict, sessions: Sessions) -> Dict:
    """Answers any message the page can send. Loops, if/else and while blocks are not done here yet: the page runs
    them in the browser."""
    kind = msg.get("type")
    if kind == "SOLVE_DOCUMENT":
        return solve_document_message(msg, sessions)
    return {"type": "ERROR", "message": f"The Python solver does not handle '{kind}' yet.", "unsupported": True}
