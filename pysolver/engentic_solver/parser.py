"""Turns an equation line into a tree. Operators: + - * / ^ .* and unary minus; numbers (with an optional unit
straight after them), names, function calls, matrix literals [1, 2; 3, 4], ranges [a:b] and [a:step:b], and indexing."""
from __future__ import annotations

import re
from dataclasses import dataclass
from typing import List, Optional, Tuple

from .errors import SolveError
from .units import is_unit_name

NUMBER = re.compile(r"(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?")
IDENT = re.compile(r"[A-Za-z_][A-Za-z0-9_]*")
OPS3 = ("==", "!=", "<=", ">=", ".*")


@dataclass
class Tok:
    kind: str       # num, id, op
    text: str
    spaced: bool    # whitespace before it


def tokenize(src: str) -> List[Tok]:
    out: List[Tok] = []
    i, n = 0, len(src)
    while i < n:
        ch = src[i]
        if ch.isspace():
            i += 1
            continue
        spaced = i > 0 and src[i - 1].isspace()
        m = NUMBER.match(src, i)
        if m and (ch.isdigit() or ch == "."):
            text = m.group(0)
            j = m.end()
            # 1.2.3 and 5.5.5e3 are not numbers
            if j < n and src[j] == "." and j + 1 < n and src[j + 1].isdigit():
                k = j
                while k < n and (src[k].isdigit() or src[k] == "."):
                    k += 1
                raise SolveError(f"Solve3: Cannot parse token '{src[i:k]}' as a number.")
            out.append(Tok("num", text, spaced))
            i = j
            continue
        m = IDENT.match(src, i)
        if m:
            out.append(Tok("id", m.group(0), spaced))
            i = m.end()
            continue
        if src[i:i + 2] in OPS3:
            out.append(Tok("op", src[i:i + 2], spaced))
            i += 2
            continue
        if ch == "!":
            raise SolveError("Format8: '!' is not an operator. Use factorial(x) for a factorial.")
        if ch == "%":
            raise SolveError("Format9: '%' is not an operator. Write the fraction as a number: 50% is 0.5.")
        if ch in "+-*/^()[],;:=<>":
            out.append(Tok("op", ch, spaced))
            i += 1
            continue
        raise SolveError(f"Format1: The character '{ch}' is not allowed in an equation.")
    return out


# ── tree ─────────────────────────────────────────────────────────────────────
@dataclass
class Num:
    value: float
    imag: bool = False


@dataclass
class UnitLit:
    value: float
    terms: List[Tuple[str, float]]     # [(symbol, power)]
    imag: bool = False


@dataclass
class Name:
    name: str


@dataclass
class Bin:
    op: str
    left: object
    right: object


@dataclass
class Neg:
    operand: object


# Functions that also keep the written tokens of each argument: ifelse reads its operator, the rest read an expression.
RAW_ARGUMENT_FNS = ("ifelse", "bisect", "secant", "falsepos", "incsearch", "ode4", "nsolve")


@dataclass
class Call:
    name: str
    args: List[object]
    raw: Optional[List[List[Tok]]] = None   # raw tokens of each argument (used by IfElse, whose second argument is an operator)


@dataclass
class MatrixLit:
    rows: List[List[object]]


@dataclass
class Range:
    start: object
    step: Optional[object]
    stop: object


@dataclass
class Index:
    target: object
    parts: List[object]      # each: an expression, or ("slice", start|None, stop|None)


@dataclass
class Slice:
    start: Optional[object]
    stop: Optional[object]


class Parser:
    def __init__(self, toks: List[Tok], is_variable=lambda n: False):
        self.t = toks
        self.p = 0
        self.is_variable = is_variable

    # helpers
    def peek(self, k: int = 0) -> Optional[Tok]:
        return self.t[self.p + k] if self.p + k < len(self.t) else None

    def next(self) -> Tok:
        tok = self.t[self.p]
        self.p += 1
        return tok

    def is_op(self, text: str, k: int = 0) -> bool:
        tok = self.peek(k)
        return tok is not None and tok.kind == "op" and tok.text == text

    def expect(self, text: str):
        if not self.is_op(text):
            raise SolveError(f"Format2: Expected '{text}'.")
        self.p += 1

    # expression parsing: + - < * / .* < unary minus < ^
    def parse(self):
        node = self.expr()
        if self.peek() is not None:
            tok = self.peek()
            if tok.kind in ("num", "id") or (tok.kind == "op" and tok.text in "([") :
                raise SolveError("Solve1: Two values are next to each other with no operator between them. Put +, -, * or / between them.")
            raise SolveError(f"Format2: Unexpected '{tok.text}'.")
        return node

    def expr(self):
        node = self.term()
        while self.peek() is not None and self.peek().kind == "op" and self.peek().text in ("+", "-"):
            op = self.next().text
            node = Bin(op, node, self.term())
        return node

    def term(self):
        node = self.unary()
        while self.peek() is not None and self.peek().kind == "op" and self.peek().text in ("*", "/", ".*"):
            op = self.next().text
            node = Bin(op, node, self.unary())
        return node

    def unary(self):
        if self.is_op("-"):
            self.p += 1
            return Neg(self.unary())
        if self.is_op("+"):
            self.p += 1
            return self.unary()
        return self.power()

    def power(self):
        base = self.postfix()
        if self.is_op("^"):
            self.p += 1
            # the exponent may carry its own sign: 2 ^ -2
            if self.is_op("-"):
                self.p += 1
                exp = Neg(self.power_operand())
            else:
                exp = self.power_operand()
            return Bin("^", base, exp)
        return base

    def power_operand(self):
        return self.power()

    def postfix(self):
        first = self.peek()
        node = self.primary()
        # a chain of brackets with nothing between them, m[1][0], is the same as m[1, 0]
        while self.is_op("[") and isinstance(node, (Name, Index, Call)) and not (self.peek().spaced):
            parts: List[object] = []
            self.p += 1
            parts.extend(self.index_list())
            while self.is_op("[") and not self.peek().spaced:
                self.p += 1
                parts.extend(self.index_list())
            node = Index(node, parts)
        # a unit straight after a matrix, a bracket or a function, [1, 2, 3] m, (2 + 3) m, sqrt(4) m, gives every value that unit
        after_unit = isinstance(node, (MatrixLit, Range, Call, Index, Name)) or (first is not None and first.kind == "op" and first.text == "(")
        if after_unit and self.peek() is not None and self.peek().kind == "id" \
                and is_unit_name(self.peek().text) and not self.is_variable(self.peek().text):
            lit = self.unit_literal(1.0)
            return Bin("*", node, lit)
        return node

    def index_list(self) -> List[object]:
        parts: List[object] = []
        while True:
            parts.append(self.index_part())
            if self.is_op(","):
                self.p += 1
                continue
            break
        self.expect("]")
        return parts

    def index_part(self):
        start = None
        if not self.is_op(":"):
            start = self.expr()
        if self.is_op(":"):
            self.p += 1
            stop = None
            if not (self.is_op(",") or self.is_op("]")):
                stop = self.expr()
            return Slice(start, stop)
        return start

    def primary(self):
        tok = self.peek()
        if tok is None:
            raise SolveError("Format3: The equation ends too soon: a value is missing on the right.")
        if tok.kind == "num":
            self.p += 1
            value = float(tok.text)
            nxt = self.peek()
            if nxt is not None and nxt.kind == "id":
                if nxt.text == "i" and not self.is_variable("i"):
                    self.p += 1
                    return Num(value, True)
                if is_unit_name(nxt.text):
                    return self.unit_literal(value)
            return Num(value)
        if tok.kind == "id":
            self.p += 1
            if self.is_op("("):
                return self.call(tok.text)
            if tok.text == "i" and not self.is_variable("i"):
                return Num(1.0, True)
            return Name(tok.text)
        if tok.kind == "op" and tok.text == "(":
            self.p += 1
            node = self.expr()
            self.expect(")")
            return node
        if tok.kind == "op" and tok.text == "[":
            return self.matrix()
        raise SolveError(f"Format2: Unexpected '{tok.text}'.")

    def unit_literal(self, value: float):
        terms: List[Tuple[str, float]] = []
        sign = 1.0
        while True:
            tok = self.peek()
            if tok is None or tok.kind != "id":
                break
            terms.append((self.next().text, sign * self.unit_power()))
            nxt = self.peek()
            after = self.peek(1)
            # m/s^2: a / or * followed by a unit name (not a variable) goes on with the unit
            if (nxt is not None and nxt.kind == "op" and nxt.text in ("*", "/") and after is not None and after.kind == "id"
                    and is_unit_name(after.text) and not self.is_variable(after.text) and not (self.peek(2) is not None and self.peek(2).kind == "op" and self.peek(2).text == "(")):
                sign = 1.0 if nxt.text == "*" else -1.0
                self.p += 1
                continue
            break
        return UnitLit(value, terms)

    def unit_power(self) -> float:
        if self.is_op("^"):
            k = 1
            neg = False
            if self.is_op("-", k):
                neg = True
                k += 1
            tok = self.peek(k)
            if tok is not None and tok.kind == "num":
                self.p += k + 1
                return -float(tok.text) if neg else float(tok.text)
        return 1.0

    def call(self, name: str):
        self.expect("(")
        low = name.lower()
        if low in RAW_ARGUMENT_FNS:
            groups: List[List[Tok]] = [[]]
            depth = 0
            while True:
                tok = self.peek()
                if tok is None:
                    raise SolveError("Format2: A bracket is not closed.")
                if tok.kind == "op" and tok.text in "([":
                    depth += 1
                elif tok.kind == "op" and tok.text in ")]":
                    if depth == 0:
                        self.p += 1
                        break
                    depth -= 1
                if tok.kind == "op" and tok.text == "," and depth == 0:
                    groups.append([])
                else:
                    groups[-1].append(tok)
                self.p += 1
            args: List[object] = []
            n_eq = len(groups) // 3
            for gi, g in enumerate(groups):
                if gi == 1 and low == "ifelse":
                    args.append(None)
                elif low == "nsolve" and (len(groups) % 3 != 0 or gi < n_eq or (gi - n_eq) % 2 == 0):
                    args.append(None)       # an equation or a name: read, not evaluated
                else:
                    sub = Parser(g, self.is_variable)
                    args.append(sub.parse() if g else None)
            return Call(name, args, groups)
        args = []
        if self.is_op(")"):
            self.p += 1
            return Call(name, args)
        while True:
            args.append(self.expr())
            if self.is_op(","):
                self.p += 1
                continue
            break
        self.expect(")")
        return Call(name, args)

    def matrix(self):
        self.expect("[")
        first = self.expr()
        # range: [a:b] or [a:step:b]
        if self.is_op(":"):
            self.p += 1
            second = self.expr()
            step, stop = None, second
            if self.is_op(":"):
                self.p += 1
                step, stop = second, self.expr()
            self.expect("]")
            return Range(first, step, stop)
        rows: List[List[object]] = [[first]]
        while True:
            if self.is_op(","):
                self.p += 1
                rows[-1].append(self.expr())
            elif self.is_op(";"):
                self.p += 1
                rows.append([self.expr()])
            else:
                break
        self.expect("]")
        return MatrixLit(rows)


def split_assignment(src: str) -> Tuple[str, str]:
    """('a', 'b + 1') from 'a = b + 1'; raises the same plain messages as the browser solver."""
    if "=" not in src:
        raise SolveError("Format4: An equation needs a variable name and an equals sign, for example x = 5.")
    # == and != and <= >= belong to IfElse arguments, not to the assignment
    m = re.match(r"^([^=]*?)=(?!=)(.*)$", src, re.S)
    lhs, rhs = m.group(1).strip(), m.group(2).strip()
    if not lhs:
        raise SolveError("Format5: The equation has no variable name before the equals sign.")
    if not rhs:
        raise SolveError("Format6: The equation has no right-hand side after the equals sign.")
    return lhs, rhs
