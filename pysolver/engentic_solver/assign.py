"""Assignment to part of a matrix:  M[1][2] = 5,  M[:][1] = [9;9;9],  M[0:1][1:2] = [...],  M[:][:][1] = N.

The rules are those of solver/steps/29-matrix-subcomp.ts. Every index is 0-based, the first is the row; an index is a
number or an expression, ":" for every position, or a span a:b (both ends included, an empty end meaning the start or
the end). The numbers on the right must have the size of the part being set. One extra index is allowed, with a length
of 1: that adds a dimension. Setting past the end makes the matrix larger, and what is missing is 0."""
from __future__ import annotations

from typing import List, Optional, Tuple

import numpy as np

from .errors import SolveError
from .evaluator import Env, evaluate
from .parser import Parser, tokenize
from .values import Q

MAX_ELEMENTS = 1_000_000


def split_indices(name: str) -> Optional[Tuple[str, List[str]]]:
    """'M[0][1:2]' -> ('M', ['0', '1:2']). A comma inside one bracket also separates indices. None if the brackets do not balance."""
    first = name.index("[")
    base = name[:first].strip()
    indices: List[str] = []
    depth, cur, inside = 0, "", False
    for ch in name[first:]:
        if ch in "[(":
            depth += 1
            if depth == 1 and ch == "[":
                inside, cur = True, ""
                continue
        elif ch in "])":
            depth -= 1
            if depth == 0 and ch == "]":
                indices.append(cur.strip())
                inside, cur = False, ""
                continue
            if depth < 0:
                return None
        elif ch == "," and depth == 1 and inside:
            indices.append(cur.strip())
            cur = ""
            continue
        elif depth == 0 and ch.strip() != "":
            return None
        if inside:
            cur += ch
    if depth != 0:
        return None
    return base, indices


def _split_colon(text: str) -> List[str]:
    parts, depth, cur = [], 0, ""
    for ch in text:
        if ch in "[(":
            depth += 1
        if ch in "])":
            depth -= 1
        if ch == ":" and depth == 0:
            parts.append(cur.strip())
            cur = ""
        else:
            cur += ch
    parts.append(cur.strip())
    return parts


def _eval_index(expr: str, env: Env) -> Optional[float]:
    try:
        return float(expr) if expr != "" else None
    except ValueError:
        pass
    try:
        tree = Parser(tokenize(expr), is_variable=lambda n: env.get(n) is not None).parse()
        return evaluate(tree, env).scalar()
    except SolveError:
        return None


def is_part_assignment(lhs: str) -> bool:
    if "[" not in lhs:
        return False
    split = split_indices(lhs)
    return bool(split and split[0])


def assign_part(lhs: str, rhs: Q, env: Env) -> Tuple[str, Q]:
    """The name and the whole new value of the matrix after `lhs = rhs`."""
    split = split_indices(lhs)
    if not split or not split[0]:
        raise SolveError(f"Format7: '{lhs}' is not a valid variable name.")
    base_name, indices = split
    if not indices or any(s == "" for s in indices):
        raise SolveError(f'Every index of {base_name} needs a number, ":", or a span such as 0:2.')
    base = env.get(base_name)
    if base is None:
        raise SolveError(f"You are setting part of {base_name}, but no matrix named {base_name} has been defined above this equation.")

    base_sizes = list(base.a.shape)
    num_dims = len(base_sizes)
    n = len(indices)
    if n != num_dims and n != num_dims + 1:
        raise SolveError(f"{base_name} has {num_dims} dimensions, so {num_dims} indices are needed (for example {base_name}{'[0]' * num_dims}), but {n} were given.")

    first, last, length = [], [], []
    for d in range(n):
        dim_size = base_sizes[d] if d < num_dims else 1
        parts = _split_colon(indices[d])
        if len(parts) == 1:
            a = _eval_index(parts[0], env)
            b = a
        elif len(parts) == 2:
            a = 0.0 if parts[0] == "" else _eval_index(parts[0], env)
            b = float(dim_size - 1) if parts[1] == "" else _eval_index(parts[1], env)
        else:
            raise SolveError(f"Index {d} of {base_name} has {len(parts)} parts. It must be one number, or two numbers separated by a colon (a:b).")
        if a is None or b is None:
            raise SolveError(f"Index {d} of {base_name} ({indices[d]}) could not be evaluated.")
        if a != int(a) or b != int(b) or a < 0 or b < 0:
            raise SolveError(f"Index {d} of {base_name} ({indices[d]}) must be a whole number that is 0 or more.")
        if b < a:
            raise SolveError(f"Index {d} of {base_name} ({indices[d]}) ends before it starts.")
        first.append(int(a)); last.append(int(b)); length.append(int(b - a) + 1)

    if n == num_dims + 1 and length[n - 1] != 1:
        raise SolveError(f"To add a dimension to {base_name}, the last index must be a single position, not {indices[n - 1]}.")

    rhs_sizes = list(rhs.a.shape)
    mismatch = len(rhs_sizes) > n and any(s != 1 for s in rhs_sizes[n:])
    for d in range(n):
        if mismatch:
            break
        if length[d] != (rhs_sizes[d] if d < len(rhs_sizes) else 1):
            mismatch = True
    if mismatch:
        raise SolveError(f"You are setting a part of {base_name} that is {'x'.join(map(str, length))} to a value that is {rhs.size_text()}. The two sizes must match.")

    if not np.all(np.abs(base.dims - rhs.dims) < 1e-9):
        raise SolveError(f"You are setting part of {base_name} to a value with different units than {base_name} has.")

    new_sizes = [max(base_sizes[d] if d < num_dims else 1, last[d] + 1) for d in range(n)]
    total = int(np.prod(new_sizes))
    if total > MAX_ELEMENTS:
        raise SolveError(f"This would make {base_name} {'x'.join(map(str, new_sizes))}, which is more than {MAX_ELEMENTS:,} numbers.")

    dtype = complex if (np.iscomplexobj(base.a) or np.iscomplexobj(rhs.a)) else float
    out = np.zeros(new_sizes, dtype=dtype)
    # the old numbers; a new dimension starts as the old matrix in position 0 of it
    old_slice = tuple(slice(0, s) for s in base_sizes) + ((0,) if n == num_dims + 1 else ())
    out[old_slice] = base.a if n == num_dims else base.a.reshape(base_sizes + [1])[..., 0]
    out[tuple(slice(first[d], last[d] + 1) for d in range(n))] = rhs.a.reshape(length)
    return base_name, Q(out, base.dims.copy())
