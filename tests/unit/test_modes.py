"""What dev mode shows, and prod mode hides."""
import base64
import json
import re

import pytest
from fastapi.testclient import TestClient
from test_model import answer, config, openai_says  # noqa: F401  (fixtures)

import server
from backend.settings import in_dev_mode, settings

EXTENSION = {"Origin": "chrome-extension://x"}
FORM = {"profile": {"resume": {}}, "fields": [{"id": "1", "label": "Zorb size", "kind": "text"}]}
RESUME = {"name": "resume.txt", "data": base64.b64encode(b"private-text").decode()}


@pytest.fixture
def client():
    """Talks to the server like the extension does."""
    return TestClient(server.app, base_url="http://localhost", headers=EXTENSION, raise_server_exceptions=False)


def test_prod_is_the_default(config):  # noqa: F811
    config("")
    assert settings()["app"]["mode"] == "prod" and not in_dev_mode()
    config("[model]\nprovider = openai")
    assert not in_dev_mode()


def test_replies_say_nothing_about_costs_in_prod(config, openai_says, client):  # noqa: F811
    openai_says(answer('{"opinion": [], "work_permission": [], "demographic": [], "consent": [], "extra": [], "answers": []}'))
    for mode in ("dev", "prod"):
        config(f"[app]\nmode = {mode}")
        health, reply = client.get("/health").json(), client.post("/answers", json=FORM).json()
        assert health["mode"] == mode and health["provider"] == "openai"  # who gets the text is always said
        assert set(reply["page"]) == {"before", "questions", "drafts"} and reply["page"]["questions"] == 1
        technical = re.search(r"dollars|tokens|limit|gpt-|on_gpu|spent", json.dumps([health, reply]))
        assert bool(technical) == (mode == "dev")


@pytest.mark.parametrize("name, data", [("resume.txt", b""), ("resume.xyz", b"x"), ("resume.pdf", b"private-text")])
def test_errors_in_prod_name_no_internals(config, client, caplog, name, data):  # noqa: F811
    config("")
    reply = client.post("/resume", json={"name": name, "data": base64.b64encode(data).decode()})
    assert reply.status_code == 422 and reply.json()["error"]
    assert not re.search(r"/tmp|\.py|\.config|\.env|private-text|installed|LibreOffice", reply.text)
    assert "private-text" not in caplog.text and "AppError at " in caplog.text


def test_a_missing_key_is_not_mentioned_in_prod(config, client, monkeypatch, tmp_path):  # noqa: F811
    from backend.ai import model
    config("")
    monkeypatch.delenv("OPENAI_API_KEY")
    monkeypatch.setattr(model, "ROOT", tmp_path)
    error = client.post("/resume", json=RESUME).json()["error"]
    assert "not available right now" in error and "key" not in error.lower()


@pytest.mark.parametrize("mode", ["dev", "prod"])
def test_crashes_show_and_log_no_content(config, client, caplog, monkeypatch, mode):  # noqa: F811
    def crash(*_, **__):
        raise ValueError("private-text")
    config(f"[app]\nmode = {mode}")
    monkeypatch.setattr(server, "answer_fields", crash)
    reply = client.post("/answers", json=FORM)
    assert reply.status_code == 500 and "private-text" not in reply.text + caplog.text
    assert "ValueError at " in caplog.text


def test_test_pages_exist_only_in_dev(config, client):  # noqa: F811
    paths = ["/", "/pages/form.html", "/pages/workday.html"]
    config("[app]\nmode = dev")
    assert [client.get(p).status_code for p in paths] == [200] * 3
    for outside in ("/pages/../pages.py", "/pages/%2e%2e/pages.py", "/pages/", "/pages.py", "/pages/no.html"):
        assert client.get(outside).status_code == 404
    config("")
    assert [client.get(p).status_code for p in paths] == [404] * 3


def test_copies_of_real_pages_send_nothing(config, client, monkeypatch, tmp_path):  # noqa: F811
    from dev import pages
    folder = tmp_path / "jobs.example.com"
    folder.mkdir()
    (folder / "0").write_text('<script src="https://cdn.example/a.js" integrity="x"></script>https://jobs.example.com/apply')
    (folder / "1").write_text("script")
    (folder / "index.json").write_text(json.dumps({"page": "/job/1", "origin": "https://jobs.example.com", "files": {
        "https://jobs.example.com/job/1": ["0", "text/html"], "https://cdn.example/a.js": ["1", "text/javascript"]}}))
    monkeypatch.setattr(pages, "CLONES", tmp_path)
    host = "http://jobs-example-com.localhost"
    page = client.get(f"{host}/job/1")
    assert page.status_code == 200 and "https://" not in page.text and ' integrity=' not in page.text
    assert f"form-action {host}" in page.headers["content-security-policy"]
    assert client.get(f"{host}/_other/cdn.example/a.js").text == "script"
    assert client.post(f"{host}/job/1", content="private-text").status_code == 403
    assert client.post(f"{host}/answers", json=FORM).status_code == 403  # not even to this server
    assert host + "/job/1" in client.get("/").text.replace(":/job", "/job")
    config("")
    assert client.get(f"{host}/job/1").status_code == 403


def test_a_real_server_warns_if_any_extension_may_use_it(config, monkeypatch, capsys):  # noqa: F811
    monkeypatch.setattr(server.uvicorn, "run", lambda *_, **__: None)
    for text, warned in (("", True), ("[server]\nextensions = abc", False), ("[app]\nmode = dev", False)):
        config(text)
        server.main()
        assert ("warning" in capsys.readouterr().out) == warned
