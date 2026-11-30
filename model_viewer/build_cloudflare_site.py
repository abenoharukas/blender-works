#!/usr/bin/env python3
"""Stage the two browser experiences for Cloudflare Workers Static Assets."""

from pathlib import Path
import shutil


ROOT = Path(__file__).resolve().parents[1]
VIEWER = ROOT / "model_viewer"
OUTPUT = VIEWER / "out" / "cloudflare"


def main() -> None:
    if OUTPUT.exists():
        shutil.rmtree(OUTPUT)
    OUTPUT.mkdir(parents=True)

    viewer_output = OUTPUT / "model_viewer"
    viewer_output.mkdir()
    shutil.copytree(VIEWER / "assets", viewer_output / "assets")
    for name in ("index.html", "main.js", "styles.css", "favicon.svg"):
        shutil.copy2(VIEWER / name, viewer_output / name)

    shutil.copytree(
        ROOT / "streets" / "web",
        OUTPUT / "streets" / "web",
        ignore=shutil.ignore_patterns("out", ".DS_Store", "README.md", "*.blend"),
    )

    shutil.copy2(VIEWER / "cloudflare-index.html", OUTPUT / "index.html")
    shutil.copy2(VIEWER / "favicon.svg", OUTPUT / "favicon.svg")

    files = [path for path in OUTPUT.rglob("*") if path.is_file()]
    total_bytes = sum(path.stat().st_size for path in files)
    largest = max(files, key=lambda path: path.stat().st_size)
    print(f"Staged {len(files)} files ({total_bytes / 1024 / 1024:.2f} MiB)")
    print(f"Largest file: {largest.relative_to(OUTPUT)} ({largest.stat().st_size / 1024 / 1024:.2f} MiB)")
    print(OUTPUT)


if __name__ == "__main__":
    main()
