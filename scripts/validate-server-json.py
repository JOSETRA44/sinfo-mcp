"""Valida server.json contra el esquema oficial del registro MCP.

Uso:
    python scripts/validate-server-json.py [ruta/al/esquema.json]

Sin argumento descarga el esquema de la URL que declara el propio server.json
en `$schema`, de modo que la validacion sigue la version que el archivo dice
cumplir. Requiere `jsonschema` (pip install jsonschema). No publica nada.
"""

from __future__ import annotations

import json
import sys
import urllib.request
from pathlib import Path

import jsonschema

ROOT = Path(__file__).resolve().parents[1]


def main() -> int:
    server = json.loads((ROOT / "server.json").read_text(encoding="utf-8"))

    if len(sys.argv) > 1:
        schema = json.loads(Path(sys.argv[1]).read_text(encoding="utf-8"))
        source = sys.argv[1]
    else:
        source = server["$schema"]
        with urllib.request.urlopen(source, timeout=30) as response:  # noqa: S310 (URL fija del registro)
            schema = json.load(response)

    validator_class = jsonschema.validators.validator_for(schema)
    validator_class.check_schema(schema)
    errors = sorted(validator_class(schema).iter_errors(server), key=lambda error: list(error.path))

    for error in errors:
        location = "/".join(str(part) for part in error.path) or "(raiz)"
        print(f"server.json: {location}: {error.message}", file=sys.stderr)

    if errors:
        print(f"server.json NO cumple {source} ({len(errors)} error(es)).", file=sys.stderr)
        return 1
    print(f"server.json cumple {source}.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
