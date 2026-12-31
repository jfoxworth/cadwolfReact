"""One equation line: `name = expression`, `M[1][2] = expression`, or `[a, b] = function(...)`.

Both the document solver used by the tests (document.solve_lines) and the service that answers the page
(service.solve_document_message) run a line through here, so they cannot disagree."""
from __future__ import annotations

import re
from dataclasses import dataclass, field
from typing import List, Optional, Tuple

import numpy as np

from . import units as U
from .assign import assign_part, is_part_assignment, split_indices
from .errors import SolveError, Unsupported
from .evaluator import Env, evaluate
from .parser import Call, Parser, split_assignment, tokenize
from .values import Q

RESERVED_FUNCTION_NAMES = {"sin", "cos", "tan", "sqrt", "abs", "exp", "ln", "log", "sum", "max", "min"}
NAME = re.compile(r"^[A-Za-z_][A-Za-z0-9_]*$")


def check_name(name: str):
    if not NAME.match(name):
        if re.search(r"[A-Za-z]", name) is None:
            raise SolveError("Format7: The variable name must contain at least one letter.")
        raise SolveError(f"Format7: '{name}' is not a valid variable name.")
    if U.constant(name) is not None or name == "e":
        raise SolveError(f"Format7: '{name}' is a reserved constant name.")
    if name.lower() in RESERVED_FUNCTION_NAMES:
        raise SolveError(f"Format7: '{name}' is a reserved function name.")


@dataclass
class Done:
    name: str                                   # the left-hand side as written ("x", "M[0][1]" becomes "M", "[C, R]" stays)
    value: Q                                    # the main result
    first: Optional[Q] = None                   # what the first name is given when that is only part of `value` (a row of a histogram)
    outputs: List[Tuple[str, Optional[Q]]] = field(default_factory=list)   # the other names of [a, b, c] = ... and their values
    errors: List[str] = field(default_factory=list)                         # a name the function gave no value for


def _names(lhs: str) -> List[str]:
    return [n.strip() for n in lhs[1:-1].split(",")]


def run_statement(raw: str, env: Env) -> Done:
    """Evaluates one line against the variables so far, and puts its results into `env`. Raises SolveError for a
    mistake, Unsupported for what this solver does not do yet."""
    lhs, rhs = split_assignment(raw)
    multi = lhs.startswith("[") and lhs.endswith("]") and not is_part_assignment(lhs)
    if multi:
        names = _names(lhs)
        if len(names) < 2 or any(n == "" for n in names):
            raise Unsupported("A list of names with fewer than two names is not done by the Python solver yet.")
        for n in names:      # only the form of a name in a list is checked (the browser solver allows R, a constant's name, here)
            if not NAME.match(n):
                raise SolveError(f"Format7: '{n}' is not a valid variable name.")
        tree = Parser(tokenize(rhs), is_variable=lambda n: env.get(n) is not None).parse()
        if not isinstance(tree, Call):
            raise Unsupported("Several names on the left of an expression that is not one function call are not done by the Python solver yet.")
        q = evaluate(tree, env)
        done = Done(lhs, q)
        if q.extra:
            values: List[Optional[Q]] = [q] + list(q.extra)
        elif q.a.shape[0] == len(names):
            # one matrix with a row for each name (histogram: the bin centres, then the densities)
            values = [Q(q.a[k:k + 1, :], q.dims.copy()) for k in range(len(names))]
            done.first = values[0]
        else:
            values = [q]
        for k in range(1, len(names)):
            v = values[k] if k < len(values) else None
            done.outputs.append((names[k], v))
            if v is None:
                done.errors.append(f"{names[k]}: this function does not return {k + 1} values")
        env.set(names[0], done.first if done.first is not None else q)
        for nm, v in done.outputs:
            if v is not None:
                env.set(nm, v)
        return done
    part = is_part_assignment(lhs)
    if not part and ("[" in lhs or "," in lhs or lhs.startswith("(")):
        raise Unsupported("An assignment to several names is not done by the Python solver yet.")
    check_name(split_indices(lhs)[0] if part else lhs)
    tree = Parser(tokenize(rhs), is_variable=lambda n: env.get(n) is not None).parse()
    q = evaluate(tree, env)
    if part:
        name, q = assign_part(lhs, q, env)
    else:
        name = lhs
    env.set(name, q)
    return Done(name, q)
