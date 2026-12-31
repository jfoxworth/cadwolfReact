# engentic-solver (Python)

Solves the equation blocks of an Engentic document with NumPy and SciPy, on your own computer.

## Use it with Engentic
There are two ways to get it. Both run the same code.

**1. Download the folder (nothing to install).** Download `engentic-solver.zip` (from the site's Python Solver page, `/python-solver`), unzip it, open a terminal in the
unzipped folder and run:
```
python3 start.py
```
(`python3 -m engentic_solver` does the same.) This needs Python 3.9 or newer with NumPy and SciPy already installed (`python3 -m pip install numpy scipy` if they are not).

**2. Install it.** (Once the package is published.)
```
python3 -m pip install engentic-solver        # or: uvx engentic-solver
engentic-solver
```
NumPy and SciPy are installed with it.

Leave it running. Engentic looks for it when a document opens and uses it when it is there; with no helper running the
browser solves the document, as before. In a document's properties the user can pick "Python on Your Computer" or
"JavaScript in Browser" instead of "Automatic"; that choice lasts for the browser session and is not saved on the document. Anything the helper does not do yet (a function it lacks, a loop or if/else block, imported functions,
CAD values, datasets) is solved by the browser solver for that change, with a note on the page, never a wrong answer.

The helper listens only on `127.0.0.1:8765` (`--port` changes it). It answers only pages of https://engentic.tech,
https://www.engentic.tech and http://localhost:3000; add others with `--allow-origin https://...` (repeatable) or the
`ENGENTIC_ALLOWED_ORIGINS` environment variable (comma separated). Every request needs the token that only an allowed
page is given, and a request that names any other host is refused.

## Build the download
```
python3 make_zip.py        # writes ../public/engentic-solver.zip, which the site serves at /engentic-solver.zip
```
Until the package is published to PyPI, `uv build --wheel` makes a file that `python3 -m pip install <file>.whl` installs.

## What it does and does not do
- Does: equation blocks with units, vectors and matrices (any number of dimensions), about 180 functions, part
  assignment such as `M[1][2] = 5`, lines such as `[C, R] = f(...)`. It uses all of your computer's memory and cores,
  and results with more than 10,000 values stay with the helper and reach the page as a summary.
- Complex numbers work in every function, and give the same answers as the browser solver (each function has complex
  test cases in the comparison corpus). A few places where the browser solver is wrong are listed in
  `tests/known_differences.json`.
- Hands to the browser solver (with a note on the page): solve blocks, imported functions, CAD values and datasets.
  Loop, while and if/else blocks always run in the browser; they stop with a message if they use a
  result that has more than 10,000 values.
- `fourier`, `bisect`, `secant`, `falsepos`, `incsearch`, `ode4`, `nsolve`, `derivative` and `derivativeun` are done
  here, with the same steps as the browser solver (so the same answers); `fourier` uses `numpy.fft`.
- Refuses one equation that would make a matrix of more than 250 million numbers (about 2 GB), so a typing mistake
  such as `ones(100000, 100000)` gives a message and does not fill your memory.

## Safety
It runs no code from the page: equations are read by its own parser and nothing is run with `eval`, `exec`, a shell or
a file read. It listens on `127.0.0.1` only, answers only the allowed sites, and needs the token (see above).
It keeps results in memory only, for the last 16 documents, and writes nothing to disk.

## Try it
```python
from engentic_solver import solve_lines
solve_lines(["L = 4 m", "F = 40 kN", "M = F * L"])      # one result per line: value, size, unit exponents, errors
```
A result with more than 10,000 values comes back as a summary (size, min, max, first values, a sample for plots);
`solve_lines(lines, full=True)` returns every value.

## Tests
```
uv venv .venv && uv pip install --python .venv/bin/python numpy scipy pytest
PYTHONPATH=. .venv/bin/python -m pytest
```
- `tests/test_parity.py` runs the 662 cases of `corpus/cases.json` and compares with `corpus/expected.json` (what the
  browser solver gives; `pnpm vitest run solver/__tests__/parity` keeps that file honest). Values are compared in SI
  units, units by their base exponents, and errors by whether there is one.
- `tests/known_differences.json` lists the cases where the browser solver is wrong or undefined and this solver is
  deliberately different, each with the reason. They are expected to fail, so one that starts to agree is reported.
- `tests/test_server.py` runs a real helper on a free port: who is allowed in (other sites, a wrong host, no token), a
  document solved from the changed block down, the solver's memory of values it did not send in full, error wording,
  and that what it cannot do is reported as such.
- `tests/test_data_in_sync.py` checks that the unit tables here are identical to `solver/units/*.json`.
