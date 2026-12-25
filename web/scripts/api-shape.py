"""Prints the shape of the server's addresses, from which `npm run types` makes the portal's types."""
import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[2]))
import server  # noqa: E402

print(json.dumps(server.app.openapi()))
