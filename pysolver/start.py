"""Starts the Engentic solver on this computer:  python3 start.py   (add --port 8765 to change the port)."""
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

from engentic_solver.__main__ import main

main()
