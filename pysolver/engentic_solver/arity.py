"""How many arguments each function takes (the same table as solver/functions/arity.ts)."""
from __future__ import annotations

import math
from typing import Dict, Optional, Tuple

_ONE = (1, 1)
_TWO = (2, 2)
_ONE_OR_TWO = (1, 2)
_ONE_OR_MORE = (1, math.inf)

TABLE: Dict[str, Tuple[float, float]] = {}


def _set(names: str, rng):
    for n in names.split():
        TABLE[n] = rng


_set("""sin cos tan asin acos atan sinh cosh tanh asinh acosh atanh sec csc cot asec acsc acot asech acsch acoth
 abs floor ceil trunc sqrt cbrt exp expm1 log1p ln log2 log10 deg2rad rad2deg factorial erf erfc gamma lgamma sinc
 isnan isinf det transpose trace fliplr flipud conj real imag""", _ONE)
_set("atan2 mod hypot gcd lcm nchoosek root power dotmult dotdiv cross", _TWO)
TABLE["sign"] = (1, 4)
_set("round log ones zeros identity size", _ONE_OR_TWO)
_set("max min maxu minu sum mean median mode range", _ONE_OR_MORE)


def arity_error(name: str, count: int) -> Optional[str]:
    rng = TABLE.get(name)
    if rng is None or rng[0] <= count <= rng[1]:
        return None
    lo, hi = rng

    def plural(n):
        return f"{n} argument{'' if n == 1 else 's'}"

    needs = f"at least {plural(lo)}" if hi == math.inf else plural(lo) if lo == hi else f"{lo} or {int(hi)} arguments"
    return f"{name}() takes {needs}, but was given {count}."
