"""Logins and the list of applications, with the real database: what is possible, and what is not."""
from uuid import uuid4

import httpx
import jwt
import pytest
from portal.conftest import JOB, KEY, PASSWORD, URL, Client, ask, mailed_token, new_user


def test_an_account_needs_a_confirmed_email():
    email = f"{uuid4().hex}@example.com"
    login = {"email": email, "password": PASSWORD}
    assert "access_token" not in ask("signup", login).json()
    assert ask("token?grant_type=password", login).json()["error_code"] == "email_not_confirmed"
    token = mailed_token(email, "Confirm")
    assert ask("verify", {"type": "email", "token_hash": token}).is_success
    assert ask("verify", {"type": "email", "token_hash": token}).json()["error_code"] == "otp_expired"  # once only
    assert ask("token?grant_type=password", login).is_success


def test_the_portal_cannot_tell_who_has_an_account(users):
    known, unknown = users[0][0], f"{uuid4().hex}@example.com"
    replies = [ask("signup", {"email": e, "password": PASSWORD}) for e in (known, unknown)]
    assert [r.status_code for r in replies] == [200, 200]  # the portal shows the same page for both
    assert not any("access_token" in r.json() for r in replies)
    replies = [ask("recover", {"email": e}) for e in (known, f"{uuid4().hex}@example.com")]
    assert replies[0].status_code == replies[1].status_code == 200 and replies[0].text == replies[1].text


def test_a_new_password_ends_other_sessions():
    email, old = new_user()
    ask("recover", {"email": email})
    now = ask("verify", {"type": "recovery", "token_hash": mailed_token(email, "password")}).json()
    assert ask("user", {"password": "another long password"}, now["access_token"]).is_success
    assert ask("logout?scope=others", {}, now["access_token"]).is_success
    assert not ask("token?grant_type=refresh_token", {"refresh_token": old["refresh_token"]}).is_success
    assert ask("token?grant_type=refresh_token", {"refresh_token": now["refresh_token"]}).is_success
    assert not ask("token?grant_type=password", {"email": email, "password": PASSWORD}).is_success


def test_false_tokens_are_refused(users, server_port):
    real = users[0][1]["access_token"]
    content = jwt.decode(real, options={"verify_signature": False})
    head = jwt.get_unverified_header(real)
    forged = jwt.encode(content, "x" * 32, algorithm="HS256", headers={"kid": head["kid"]})
    unsigned = jwt.encode(content, None, algorithm="none", headers={"kid": head["kid"]})
    changed = real[:-6] + ("aaaaaa" if real[-6:] != "aaaaaa" else "bbbbbb")
    for token in (None, "nonsense", forged, unsigned, changed, KEY["apikey"]):
        assert Client(server_port, token)("GET", "/applications").status_code == 401
    assert Client(server_port, real)("GET", "/applications").status_code == 200


def test_applications_and_their_history(clients):
    me, _ = clients
    added = me("POST", "/applications", JOB).json()["added"]
    assert added["status"] == "applied" and added["source"] == "manual" and added["link"] == JOB["link"]
    path = f"/applications/{added['id']}"
    assert me("PATCH", path, {"status": "interviewing"}).json()["status"] == "interviewing"
    assert me("PATCH", path, {"status": "interviewing", "title": "Tram driver"}).json()["title"] == "Tram driver"
    assert [h["status"] for h in me("GET", f"{path}/history").json()] == ["interviewing", "applied"]
    assert me("PATCH", path, {"link": None}).json()["link"] is None
    assert me("PATCH", path, {}).status_code == 422
    assert me("DELETE", path).status_code == 204 and me("GET", "/applications").json() == []
    assert me("GET", f"{path}/history").json() == []


def test_the_same_job_gives_a_warning_not_a_block(clients):
    me, other = clients
    me("POST", "/applications", JOB)
    again = JOB | {"link": "https://JOBS.example.com/1?utm_source=x&id=7#apply"}
    assert me("POST", "/applications", again).json()["same_link"]["company"] == "Example Ltd"
    assert me("POST", "/applications", JOB | {"link": "https://jobs.example.com/1?id=8"}).json()["added"]
    assert me("POST", "/applications", again | {"again": True}).json()["added"]
    assert other("POST", "/applications", JOB).json()["added"]  # others' applications are not looked at


@pytest.mark.parametrize("wrong", [{"company": "  "}, {"title": "x" * 201}, {"link": "javascript:alert(1)"},
                                   {"applied_on": "yesterday"}, {"status": "hired"}, {"company": None}])
def test_wrong_values_are_refused(clients, wrong):
    assert clients[0]("POST", "/applications", JOB | wrong).status_code == 422


def test_users_cannot_reach_each_other(clients, users):
    me, other = clients
    row = me("POST", "/applications", JOB).json()["added"]
    path = f"/applications/{row['id']}"
    assert other("GET", "/applications").json() == [] and other("GET", f"{path}/history").json() == []
    assert other("PATCH", path, {"status": "offer"}).status_code == 404
    assert other("DELETE", path).status_code == 404
    # Nor if they go around our server, straight to the database.
    theirs = KEY | {"Authorization": f"Bearer {users[1][1]['access_token']}", "Prefer": "return=representation"}
    rest = f"{URL}/rest/v1"
    assert httpx.get(f"{rest}/applications", headers=theirs).json() == []
    assert httpx.get(f"{rest}/status_changes", headers=theirs).json() == []
    mine = jwt.decode(users[0][1]["access_token"], options={"verify_signature": False})["sub"]
    for method, table, body in (("POST", "applications", JOB | {"user_id": mine}),
                                ("POST", "applications", JOB | {"link": "javascript:alert(1)"}),
                                ("POST", "status_changes", {"application_id": row["id"], "user_id": mine, "status": "offer", "source": "manual"}),
                                ("PATCH", f"applications?id=eq.{row['id']}", {"user_id": mine})):
        assert httpx.request(method, f"{rest}/{table}", headers=theirs, json=body).status_code >= 400
    for table in ("applications", "status_changes"):  # and visitors without a login reach nothing
        assert httpx.get(f"{rest}/{table}", headers=KEY).status_code in (401, 403)
    assert me("GET", "/applications").json() == [row]


def test_export(clients):
    me, _ = clients
    me("POST", "/applications", JOB | {"company": "=1+1", "title": "Zoë, driver", "link": None})
    reply = me("GET", "/applications.csv")
    assert reply.headers["content-type"].startswith("text/csv") and reply.text.startswith("\ufeffCompany,")
    assert reply.text.splitlines()[1] == "'=1+1,\"Zoë, driver\",applied,2031-03-02,"


def test_deleting_an_account_deletes_everything(server_port):
    email, session = new_user()
    me = Client(server_port, session["access_token"])
    assert me("POST", "/applications", JOB).json()["added"]
    assert me("DELETE", "/account").status_code == 204
    assert me("GET", "/applications").json() == []
    assert not ask("token?grant_type=password", {"email": email, "password": PASSWORD}).is_success


def test_other_websites_are_refused(users, server_port):
    client = Client(server_port, users[0][1]["access_token"], origin="https://evil.example")
    assert client("POST", "/applications", JOB).status_code == 403


def test_nothing_entered_is_logged(clients, caplog):
    me, _ = clients
    me("POST", "/applications", JOB | {"company": "private-text"})
    me("POST", "/applications", JOB | {"company": "private-text", "status": "private-text"})
    assert "private-text" not in caplog.text and "Bearer" not in caplog.text
