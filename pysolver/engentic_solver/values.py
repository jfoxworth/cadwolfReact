"""A value in a document: a NumPy array (at least two dimensions; a single number is 1x1) in SI units, plus the
exponents of the 8 SI base units."""
from __future__ import annotations

from dataclasses import dataclass, field
from typing import Optional

import numpy as np

from .units import NDIM


@dataclass
class Q:
    a: np.ndarray                      # real or complex, ndim >= 2
    dims: np.ndarray = field(default_factory=lambda: np.zeros(NDIM))
    # More results some functions give besides the main one ([C, R] = polyfit(...) gives R squared as well).
    extra: list = field(default_factory=list)

    def __post_init__(self):
        self.a = np.asarray(self.a)
        if self.a.ndim == 0:
            self.a = self.a.reshape(1, 1)
        elif self.a.ndim == 1:
            self.a = self.a.reshape(1, -1)

    @property
    def has_unit(self) -> bool:
        return bool(np.any(self.dims != 0))

    @property
    def is_scalar(self) -> bool:
        return self.a.size == 1

    @property
    def is_complex(self) -> bool:
        return np.iscomplexobj(self.a) and bool(np.any(self.a.imag != 0))

    def scalar(self) -> float:
        return float(np.real(self.a.reshape(-1)[0]))

    def size_text(self) -> str:
        return "x".join(str(n) for n in self.a.shape)

    def with_array(self, a, dims: Optional[np.ndarray] = None) -> "Q":
        return Q(a, self.dims.copy() if dims is None else dims)


def scalar(x, dims=None) -> Q:
    return Q(np.array([[x]]), np.zeros(NDIM) if dims is None else dims)


def same_dims(a: np.ndarray, b: np.ndarray) -> bool:
    return bool(np.all(np.abs(a - b) < 1e-9))
