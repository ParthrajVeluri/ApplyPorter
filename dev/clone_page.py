#!/usr/bin/env python3
"""Makes a local copy of an application page, to test filling without the real site.

    .venv/bin/python -m dev.clone_page <url>     # opens the page once, only to read it

Then start server.py in dev mode: http://localhost:8000/ lists the copy. The page's own scripts run
in it, so its dropdowns work. Copies are kept in dev/clones/, which is not committed.
"""
import json
import sys
from urllib.parse import urlsplit

from dev.pages import CLONES


def save(url):
    """Open the page and keep every file it loads."""
    from playwright.sync_api import sync_playwright
    files = {}

    def record(response):
        """Keep one file."""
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


if __name__ == "__main__":
    if len(sys.argv) != 2 or not sys.argv[1].startswith("http"):
        sys.exit(__doc__)
    save(sys.argv[1])
