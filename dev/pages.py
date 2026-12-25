"""Serves the test pages and the copies of real pages, in dev mode only.

    http://localhost:8000/                 a list of all of them
    http://localhost:8000/pages/x.html     a made-up form from dev/pages/
    http://<site>.localhost:8000/...       a copy that dev/clone_page.py saved in dev/clones/

A copy cannot reach the real site: submissions and uploads are refused here, and the browser is
told to block every other address.
"""
import json
from functools import lru_cache
from html import escape
from pathlib import Path
from urllib.parse import urlsplit

from fastapi.responses import FileResponse, HTMLResponse, Response

HERE = Path(__file__).resolve().parent
CLONES = HERE / "clones"
TEXT = ("text/", "javascript", "json", "xml")
ABOUT = {
    "form.html": "One page with every kind of field",
    "workday.html": "An application with several steps, like Workday",
    "blocks.html": "Jobs, schools and projects that must be added with a button",
    "dates.html": "Every kind of date field",
    "empty.html": "A page without a form",
}
refused = []  # what a copy tried to send, by address only


def respond(method, host, path, query=""):
    """The reply to a request for a test page or a copy, or None if it is for something else."""
    name = host.rsplit(":", 1)[0]
    if name.endswith(".localhost"):
        return from_copy(method, host, path + (f"?{query}" if query else ""))
    if method != "GET" or name != "localhost":
        return None
    if path == "/":
        return HTMLResponse(overview(host))
    file = HERE / path.removeprefix("/")
    if path.startswith("/pages/") and file.resolve().parent == HERE / "pages" and file.is_file():
        return FileResponse(file)
    return None


def overview(host):
    """The list of test pages and copies."""
    port = host.partition(":")[2]
    links = [(f"/pages/{name}", name, about) for name, about in ABOUT.items()]
    copies = [(f"http://{local_name(p.parent.name)}:{port}{index(p)['page']}", p.parent.name, "Copy of a real page")
              for p in sorted(CLONES.glob("*/index.json"))]
    items = "".join(f'<li><a href="{escape(url)}">{escape(name)}</a><p>{escape(about)}</p>' for url, name, about in links + copies)
    return f"""<!DOCTYPE html><html lang="en"><meta charset="utf-8"><title>ApplyPorter test pages</title>
<style>:root{{color-scheme:light dark}}body{{font:16px/1.5 system-ui;max-width:40rem;margin:3rem auto;padding:0 1rem}}
ul{{list-style:none;padding:0}}li{{padding:.75rem 0;border-top:1px solid #8884}}p{{margin:0;opacity:.7}}</style>
<h1>Test pages</h1><p>Open one, click the ApplyPorter icon, then “Fill this form”. Nothing is sent to a company.</p>
<ul>{items}</ul></html>"""


# ---------- Copies of real pages ----------

def local_name(site):
    """Each copied site gets its own name, so that paths like /assets/x.js keep working."""
    return f"{site.replace('.', '-')}.localhost"


@lru_cache(maxsize=8)
def index(path):
    """What clone_page.py noted about a saved page. Restart the server after copying it again."""
    return json.loads(path.read_text(encoding="utf-8"))


def from_copy(method, host, path):
    """A saved file of the copy that belongs to this host name."""
    here = f"http://{host}"
    # The browser itself blocks everything outside this copy.
    headers = {"Content-Security-Policy":
               f"default-src {here} data: blob: 'unsafe-inline' 'unsafe-eval'; form-action {here}"}
    folder = next((p.parent for p in CLONES.glob("*/index.json")
                   if local_name(p.parent.name) == host.rsplit(":", 1)[0]), None)
    if not folder:
        return Response(status_code=404, headers=headers)
    about = index(folder / "index.json")
    files = about["files"]
    # Files of other servers, such as a CDN, are asked for under /_other/.
    url = "https://" + path.removeprefix("/_other/") if path.startswith("/_other/") else about["origin"] + path
    if method == "POST" and "POST " + url in files:  # some pages load their form this way
        url = "POST " + url
    elif method != "GET":
        refused.append(f"{method} {path}")
        return Response("This is a local copy. Nothing was sent.", 403, headers)
    name = files.get(url) or next((f for u, f in files.items() if u.split("?")[0] == url.split("?")[0]), None)
    if not name:
        return Response(status_code=404, headers=headers)
    body = (folder / name[0]).read_bytes()
    if any(t in name[1] for t in TEXT):
        body = with_local_addresses(body, about, here)
    return Response(body, headers={**headers, "Content-Type": name[1]})


def with_local_addresses(body, about, here):
    """The text of a file, with the addresses in it changed to those of the copy."""
    text = body.decode("utf-8", errors="replace").replace(about["origin"], here)
    hosts = {urlsplit(u.removeprefix("POST ")).netloc for u in about["files"]}
    for host in hosts - {urlsplit(about["origin"]).netloc}:
        text = text.replace(f"https://{host}", f"{here}/_other/{host}")
    # The changed addresses no longer match the checksums a page may give for its files.
    for old, new in (('integrity="', 'data-integrity="'), ('"integrity"', '"unchecked"'), (".integrity", ".unchecked")):
        text = text.replace(old, new)
    return text.encode()
