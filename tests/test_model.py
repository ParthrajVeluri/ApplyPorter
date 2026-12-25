"""The model layer with fake replies; nothing is sent to OpenAI or Ollama."""
import base64
import io
import json
from types import SimpleNamespace as Reply

import httpx2 as httpx
import openai
import pytest
from fastapi.testclient import TestClient

import facts
import form_filler as ff
import model
import server

KEY = "sk-test-not-a-real-key"


@pytest.fixture
def config(monkeypatch, tmp_path):
    client = model.openai_client  # tests may replace it

    def write(text):
        path = tmp_path / "test.config"
        path.write_text(text)
        monkeypatch.setenv("APPLYPORTER_CONFIG", str(path))
        model.settings.cache_clear()
        client.cache_clear()
    monkeypatch.setenv("OPENAI_API_KEY", KEY)
    write("")
    yield write
    model.settings.cache_clear()
    client.cache_clear()


@pytest.fixture
def openai_says(config, monkeypatch):
    requests = []

    def says(reply):
        def create(**request):
            requests.append(request)
            if isinstance(reply, Exception):
                raise reply
            return reply
        monkeypatch.setattr(model, "openai_client", lambda: Reply(responses=Reply(create=create)))
        return requests
    return says


def answer(text='{"questions": []}', status="completed", kind="output_text", tier="default"):
    usage = Reply(input_tokens=3000, output_tokens=100,
                  input_tokens_details=Reply(cached_tokens=2000, cache_write_tokens=500))
    return Reply(status=status, service_tier=tier, usage=usage, output_text=text,
                 output=[Reply(type="message", content=[Reply(type=kind)])])


def test_only_luna_is_used(openai_says, config):
    for text in ("", "[openai]\nflex = no\nmax_cents = 0"):  # also without a config file
        config(text)
        sent = openai_says(answer())
        model.chat("task", "data", facts.SelfIdQuestions, 50)
        assert (sent[0]["model"], sent[0]["store"], sent[0]["max_output_tokens"]) == ("gpt-6-luna", False, 50)
    assert model.model_name() == "gpt-6-luna"


def test_every_task_starts_with_the_same_text(openai_says):
    sent = openai_says(answer())
    shared = ("rules", "resume", "facts")
    model.chat("task 1", "data 1", facts.SelfIdQuestions, 50, shared=shared)
    openai_says(answer('{"drafts": [], "names": []}'))
    model.chat("task 2", "data 2", ff.Drafts, 50, shared=shared)
    first, second = (r["input"] for r in sent)
    assert first[:2] == second[:2]
    assert [p["text"] for p in first[1]["content"]] == ["resume", "facts"]
    assert all(p["prompt_cache_breakpoint"] for p in first[1]["content"])
    assert first[2]["type"] == "configuration_update" and "text" not in sent[0]


def test_real_tasks_share_their_start(monkeypatch, resume):
    starts = []

    def chat(task, text, answer_type, *_, shared=(), **__):
        starts.append(shared)
        if answer_type is ff.Drafts:
            return ff.Drafts(drafts=[ff.Draft(id="1", text="I work. [R1]")], names=[])
        return ff.ModelAnswers(opinion=[1], work_permission=[], demographic=[], consent=[], extra=[], answers=[],
                               drafts=[ff.Draft(id="1", text="I work. [R1]")])
    monkeypatch.setattr(ff, "chat", chat)
    profile = ff.Profile(resume=resume, facts=[{"topic": "a", "value": "b", "private": False}])
    fields = [ff.Field(id="1", label="Unknown file", kind="file"), ff.Field(id="2", label="Why?", kind="textarea")]
    ff.answer_fields(fields, profile, "Company A")
    ff.draft_answers(fields[1:], profile, "Company B")
    assert len(starts) == 2 and all(start == starts[0] for start in starts) and len(starts[0]) == 3
    assert "Company" not in "".join(starts[0])


def test_every_resume_text_is_shown_once(resume):
    lines = ff.profile_lines(ff.Profile(resume=resume))
    shown = ff.show_resume(lines)
    assert all(value in shown for _, value in ff.strings(resume))
    assert len(shown.splitlines()) < 1.4 * len(lines) and len(lines) < len(list(ff.strings(resume)))


def test_instructions_in_the_shared_part_are_reused_with_the_format(openai_says):
    sent = openai_says(answer())
    model.chat("", "data", facts.SelfIdQuestions, 50, shared=("rules", "resume"))
    assert [m.get("type", m.get("role")) for m in sent[0]["input"]] == [
        "configuration_update", "developer", "user", "user"]


def test_cost(openai_says, config):
    config("[openai]\nflex = no")
    openai_says(answer())
    with model.spending() as spent:
        model.chat("t", "d", facts.SelfIdQuestions, 50)
    assert spent.dollars == pytest.approx((500 * .10 + 500 * .125 + 2000 * .01 + 100 * .5) / 1e6)
    assert (spent.calls, spent.tokens_in, spent.tokens_reused) == (1, 3000, 2000)


def test_flex_costs_half(openai_says, config):
    config("[openai]\nflex = no")
    openai_says(answer())
    with model.spending() as normal:
        model.chat("t", "d", facts.SelfIdQuestions, 50)
    config("[openai]\nflex = yes")
    openai_says(answer(tier="flex"))
    with model.spending() as flex:
        model.chat("t", "d", facts.SelfIdQuestions, 50)
    assert flex.dollars == pytest.approx(normal.dollars / 2)


def http_error(kind, status, code=None):
    response = httpx.Response(status, request=httpx.Request("POST", "https://api.openai.com"))
    return kind(f"bad key {KEY}", response=response, body={"code": code})


@pytest.mark.parametrize("problem, words", [
    (http_error(openai.AuthenticationError, 401), "did not accept the key"),
    (http_error(openai.RateLimitError, 429, "insufficient_quota"), "no credit"),
    (http_error(openai.RateLimitError, 429), "flex = no"),
    (http_error(openai.NotFoundError, 404), "cannot use gpt-6-luna"),
    (http_error(openai.InternalServerError, 500), "error 500"),
    (openai.APITimeoutError(httpx.Request("POST", "https://api.openai.com")), "too long"),
    (openai.APIConnectionError(request=httpx.Request("POST", "https://api.openai.com")), "Cannot reach OpenAI"),
    (answer(status="incomplete"), "cut off"), (answer(kind="refusal"), "declined"),
    (answer(text="{}"), "wrong form"),
])
def test_problems_are_explained_without_the_key(openai_says, config, problem, words, capfd):
    config("[openai]\nmax_cents = 0")
    openai_says(problem)
    body = {"name": "resume.txt", "data": base64.b64encode(b"private-text").decode()}
    with TestClient(server.app, base_url="http://localhost") as client:
        reply = client.post("/resume", json=body, headers={"Origin": "chrome-extension://x"})
    assert reply.status_code == 422 and words in reply.json()["error"]
    logged = "".join(capfd.readouterr())
    assert KEY not in reply.text + logged and "private-text" not in logged


def test_a_missing_key_is_explained(config, monkeypatch, tmp_path):
    monkeypatch.delenv("OPENAI_API_KEY")
    monkeypatch.setattr(model, "HERE", tmp_path)
    with pytest.raises(model.AppError, match="No OpenAI key"):
        model.openai_client()


@pytest.mark.parametrize("text, words", [
    ("[model]\nprovider = other", "provider must be"), ("[openai]\ncache = 1h", "cache must be"),
    ("[openai]\nprice = 1, 2", "four numbers"), ("[openai]\nmax_cents = x", "max_cents must be"), ("[openai]\nmodle = x", "unknown setting"),
    ("provider = openai", "cannot be read"), ("[openai]\nreasoning = lots", "reasoning must be"),
    ("[openai]\nmax_fact_tokens = x", "max_fact_tokens must be"),
    ("[openai]\nwriting_model = other", "please remove")])
def test_config_mistakes(config, text, words):
    config(text)
    with pytest.raises(model.AppError, match=words):
        model.settings()


def test_ollama(config, monkeypatch):
    config("[model]\nprovider = ollama\n[ollama]\nmodel = small")
    sent = []

    def urlopen(request, timeout):
        sent.append(json.loads(request.data))
        return io.BytesIO(json.dumps({"done_reason": "stop", "message": {"content": '{"questions": []}'}}).encode())
    monkeypatch.setattr(model.urllib.request, "urlopen", urlopen)
    with model.spending() as spent:
        model.chat("task", "data", facts.SelfIdQuestions, 50, shared=("rules", "resume"))
    assert sent[0]["model"] == "small" and spent.calls == 0
    assert sent[0]["messages"][0]["content"].startswith("rules\n\nresume\n\ntask")


def test_health_says_who_gets_the_data(config):
    with TestClient(server.app, base_url="http://localhost") as client:
        health = client.get("/health").json()
    assert health["provider"] == "openai" and health["questions"] == 30 and KEY not in json.dumps(health)


def test_the_limit_grows_with_the_page(config):
    def cents(**page):
        with model.spending(limited=True, **page) as spent:
            return spent.limit * 100
    assert cents() == pytest.approx(0.05)
    assert cents(questions=5) == pytest.approx(0.06) and cents(questions=3, drafts=2) == pytest.approx(0.096)
    assert cents(questions=300) == cents(drafts=50) == pytest.approx(0.2)
    with model.spending() as spent:  # reading a resume
        assert spent.limit is None and spent.left is None
    config("[openai]\nmax_cents = 0")
    with model.spending(limited=True) as spent:
        assert spent.limit is None


def test_a_call_that_was_not_made_does_not_raise_the_limit(openai_says, config):
    openai_says(answer())
    with model.spending(limited=True) as spent:
        with pytest.raises(model.LimitReached), model.asking(2, 1):
            model.chat("t", "long text " * 9000, facts.SelfIdQuestions, 100)
        assert (spent.questions, spent.drafts) == (0, 0)
        with model.asking(2, 1):
            model.chat("t", "d", facts.SelfIdQuestions, 100)
        assert (spent.questions, spent.drafts) == (2, 1)


def test_the_profile_is_only_kept_if_more_pages_follow(openai_says, config):
    sent = openai_says(answer())
    for pages in (False, True):
        with model.spending(pages=pages):
            model.chat("t", "d", facts.SelfIdQuestions, 50, shared=("rules", "resume"))
    marks = ["prompt_cache_breakpoint" in json.dumps(request["input"]) for request in sent]
    assert marks == [False, True]


def test_no_call_can_go_over_the_limit(openai_says, config):
    config("[openai]\nflex = no\ncache = off\ncents_per_page = 0.01")
    sent = openai_says(answer())
    with model.spending(limited=True) as spent:
        with pytest.raises(model.LimitReached):
            model.chat("t", "long text " * 1000, facts.SelfIdQuestions, 100)
        assert not sent and spent.dollars == 0
        model.chat("t", "d", facts.SelfIdQuestions, 300)
    # The answer may only be as long as the money allows.
    allowed = sent[0]["max_output_tokens"]
    text = model.estimate("t", "d", facts.SelfIdQuestions, ())[0]
    assert allowed < 300 and text + allowed * 0.5 / 1e6 <= 0.0001


def test_a_cut_off_reply_is_used_up_to_the_cut(openai_says):
    openai_says(answer('{"opinion": [3], "work_permission": [], "demographic": [], '
                       '"consent": [4], "extra": [], "answers": ["1|R1|Jane", "2|R3|Toro', "incomplete"))
    reply = model.chat("t", "d", ff.ModelAnswers, 50)
    assert reply.answers == ["1|R1|Jane"] and reply.category("4") == "consent" and reply.extra == []
    assert not reply.cut_off  # all kinds of fields were complete
    openai_says(answer('{"opinion": [3], "consent": [4', "incomplete"))
    assert model.chat("t", "d", ff.ModelAnswers, 50).cut_off


def test_the_server_counts_what_a_form_cost_before(config, monkeypatch):
    limits = []
    monkeypatch.setattr(server, "answer_fields", lambda *_: limits.append(model._spending.get().left) or [])
    with TestClient(server.app, base_url="http://localhost") as client:
        for page in ({}, {"before": 0.0002}, {"before": 0.0002, "questions": 5, "drafts": 1}):
            reply = client.post("/answers", json={"profile": {"resume": {}}, "fields": [], "page": page},
                                headers={"Origin": "chrome-extension://x"})
            assert reply.json()["spent"]["before"] == page.get("before", 0)
    assert limits == pytest.approx([0.0005, 0.0003, 0.0006])


def test_only_the_named_extensions_and_hosts_may_use_the_server(config):
    config("[server]\nhosts = api.example\nextensions = abc, def")
    with TestClient(server.app, base_url="http://api.example") as client:
        def status(origin, **more):
            return client.post("/tidy", json={"facts": []}, headers={"Origin": origin, **more}).status_code
        assert status("chrome-extension://def") == 200
        assert status("chrome-extension://other") == status("https://def") == 403
        assert status("chrome-extension://def", Host="other.example") == 403
