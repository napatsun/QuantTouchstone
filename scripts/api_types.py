"""Write the types of the API for the web, or with --check only compare them (`make lint`).

They come from the OpenAPI of the code itself: no database, no network and no real setting.
"""

import json
import os
import subprocess
import sys
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
WEB = ROOT / "apps/web"
TYPES = WEB / "lib/api/schema.d.ts"
MADE_UP = {"RUN_MODE": "local", "API_JWT_SECRET": "only-to-read-the-routes-of-the-api"}


def openapi() -> str:
    # The settings of the shell must not decide anything here.
    os.environ.clear()
    os.environ.update(MADE_UP)
    from app.main import create_app

    return json.dumps(create_app().openapi())


def types() -> str:
    environment = dict(os.environ)
    with tempfile.TemporaryDirectory() as folder:
        source, result = Path(folder, "openapi.json"), Path(folder, "schema.d.ts")
        source.write_text(openapi())
        subprocess.run(
            ["pnpm", "--dir", str(WEB), "exec", "openapi-typescript", source, "--output", result],
            env=environment,
            check=True,
            stdout=subprocess.DEVNULL,
        )
        return result.read_text()


def main(arguments: list[str]) -> int:
    new = types()
    if arguments != ["--check"]:
        TYPES.write_text(new)
        return 0
    if TYPES.is_file() and TYPES.read_text() == new:
        return 0
    print(
        f"{TYPES.relative_to(ROOT)} does not match the API. "
        "Run: uv run --no-sync python scripts/api_types.py",
        file=sys.stderr,
    )
    return 1


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
