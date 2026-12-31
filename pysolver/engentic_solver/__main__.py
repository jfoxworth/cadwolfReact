"""`python -m engentic_solver` and the `engentic-solver` command start the local helper."""
import argparse

from .server import DEFAULT_PORT, serve


def main() -> None:
    p = argparse.ArgumentParser(prog="engentic-solver", description="Solves Engentic documents on this computer.")
    p.add_argument("--port", type=int, default=DEFAULT_PORT, help=f"port on 127.0.0.1 (default {DEFAULT_PORT})")
    p.add_argument("--allow-origin", action="append", default=[], metavar="URL",
                   help="another site allowed to use this helper, for example https://my-company.example (repeatable)")
    args = p.parse_args()
    serve(args.port, args.allow_origin)


if __name__ == "__main__":
    main()
