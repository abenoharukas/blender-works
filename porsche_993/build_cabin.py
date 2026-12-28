"""Pure-quad Class-A Porsche 993 Carrera generator entry point.
Delegates directly to build_seams.py and outputs ONLY out/993_clean.blend and out/993_clean.glb.
"""
from pathlib import Path
import runpy
import sys

ROOT = Path(__file__).resolve().parent
OUT = ROOT / 'out'


def build():
    OUT.mkdir(parents=True, exist_ok=True)
    orig_argv = sys.argv[:]
    try:
        sys.argv = [str(ROOT / 'build_seams.py')]
        runpy.run_path(str(ROOT / 'build_seams.py'), run_name='__main__')
    finally:
        sys.argv = orig_argv


if __name__ == '__main__':
    build()
