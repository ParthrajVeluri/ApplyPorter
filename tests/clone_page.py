#!/usr/bin/env python3
"""Make a local copy of an application page and serve it, to test filling without the real site.

    .venv/bin/python tests/clone_page.py save <url>    # opens the page once, only to read it
    .venv/bin/python tests/clone_page.py serve         # prints the local address of each copy

The page's own scripts run in the copy, so its dropdowns work. The copy cannot reach the
real site: the server refuses submissions and uploads, and tells the browser to block
every other address. Copies are kept in tests/clones/, which is not committed.
"""
import json
import sys
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import urlsplit

CLONES = Path(__file__).parent / "clones"
PORT = 8123
TEXT = ("text/", "javascript", "json", "xml")


def save(url):
    from playwright.sync_api import sync_playwright
    files = {}

    def record(response):
        # Some pages also load their form with POST; those replies are kept to play back.
        method = "" if response.request.method == "GET" else "POST "
        if response.status == 200:
            try:
                files[method + response.url.split("#")[0]] = (response.headers.get("content-type", ""), response.body())
            except Exception:  # some responses, such as preloads, have no body
                pass

    with sync_playwright() as p:
        browser = p.chromium.launch()
        page = browser.new_page()
        page.on("response", record)
        page.goto(url)
        page.wait_for_selector("input[type=file]", state="attached")
        page.wait_for_timeout(4000)
        address = page.url.split("#")[0]
        browser.close()

    parts = urlsplit(address)
    folder = CLONES / parts.netloc
    folder.mkdir(parents=True, exist_ok=True)
    (CLONES / ".gitignore").write_text("*\n")
    index = {"page": parts.path, "origin": f"{parts.scheme}://{parts.netloc}", "files": {}}
    for i, (name, (kind, body)) in enumerate(files.items()):
        (folder / str(i)).write_bytes(body)
        index["files"][name] = [str(i), kind]
    (folder / "index.json").write_text(json.dumps(index, indent=1))
    print(f"Saved {len(files)} files of {address}")


def local(site):
    """Each copied site gets its own name, so that paths like /assets/x.js keep working."""
    return f"{site.replace('.', '-')}.localhost:{PORT}"


def load():
    return {local(path.parent.name): (path.parent, json.loads(path.read_text()))
            for path in sorted(CLONES.glob("*/index.json"))}


class Copy(BaseHTTPRequestHandler):
    sites = {}
    refused = []  # what a page tried to send, by address only

    def log_message(self, *_):
        pass

    def reply(self, status, kind="text/plain", body=b""):
        self.send_response(status)
        self.send_header("Content-Type", kind)
        self.send_header("Content-Length", str(len(body)))
        # The browser itself blocks everything outside this copy.
        here = f"http://{self.headers.get('Host')}"
        self.send_header("Content-Security-Policy",
                         f"default-src {here} data: blob: 'unsafe-inline' 'unsafe-eval'; form-action {here}")
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self, method=""):
        folder, index = self.sites.get(self.headers.get("Host"), (None, None))
        if not index:
            return self.reply(404)
        path = self.path
        if path.startswith("/_other/"):  # a file from another server, such as a CDN
            url = "https://" + path.removeprefix("/_other/")
        else:
            url = index["origin"] + path
        files = index["files"]
        if method and method + url not in files:
            return self.refuse()
        name = files.get(method + url) or next(
            (f for u, f in files.items() if u.split("?")[0] == url.split("?")[0]), None)
        if not name:
            return self.reply(404)
        body = (folder / name[0]).read_bytes()
        if any(t in name[1] for t in TEXT):
            here = f"http://{self.headers['Host']}"
            text = body.decode("utf-8", errors="replace").replace(index["origin"], here)
            for host in {urlsplit(u.removeprefix("POST ")).netloc for u in files} - {urlsplit(index["origin"]).netloc}:
                text = text.replace(f"https://{host}", f"{here}/_other/{host}")
            # The changed addresses no longer match the checksums a page may give for its files.
            for use in ('integrity="', '"integrity"', ".integrity"):
                text = text.replace(use, use.replace("integrity", "data-integrity" if use[0] == "i" else "unchecked"))
            body = text.encode()
        self.reply(200, name[1], body)

    def refuse(self):
        self.refused.append(f"{self.command} {self.path}")
        self.reply(403, body=b"This is a local copy. Nothing was sent.")

    def do_POST(self):
        self.rfile.read(int(self.headers.get("Content-Length") or 0))  # ignored
        self.do_GET("POST ")

    do_PUT = do_PATCH = do_DELETE = refuse


def start(port=PORT):
    Copy.sites = load()
    return ThreadingHTTPServer(("127.0.0.1", port), Copy)


if __name__ == "__main__":
    if sys.argv[1:2] == ["save"] and len(sys.argv) == 3:
        save(sys.argv[2])
    elif sys.argv[1:] == ["serve"]:
        server = start()
        for host, (_, index) in Copy.sites.items():
            print(f"http://{host}{index['page']}", flush=True)
        server.serve_forever()
    else:
        sys.exit(__doc__)
