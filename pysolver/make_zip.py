"""Writes engentic-solver.zip: the folder users download, unzip and run with `python3 start.py`."""
import pathlib
import zipfile

here = pathlib.Path(__file__).parent
out = here / "engentic-solver.zip"
with zipfile.ZipFile(out, "w", zipfile.ZIP_DEFLATED) as z:
    for f in sorted((here / "engentic_solver").rglob("*")):
        if f.is_file() and "__pycache__" not in f.parts and f.suffix != ".pyc":
            z.write(f, "engentic-solver/" + f.relative_to(here).as_posix())
    for name in ("start.py", "README.md", "pyproject.toml"):
        z.write(here / name, "engentic-solver/" + name)
print("wrote", out)
