"""The user's applications: list, add, change, delete and export. docs/api.md has the addresses.

Only the company, job title, link, date and status are kept, with the dates on which the status
changed. The database writes that history itself.
"""
import csv
import io
from datetime import date, datetime
from typing import Annotated, Literal
from uuid import UUID

from fastapi import APIRouter, Depends, Response
from pydantic import AfterValidator, BaseModel, HttpUrl, StringConstraints, TypeAdapter
from w3lib.url import canonicalize_url, url_query_cleaner

from backend.accounts.login import User, signed_in
from backend.settings import AppError
from backend.tracking.database import all_rows, database

router = APIRouter()
SignedIn = Annotated[User, Depends(signed_in)]

Status = Literal["applied", "interviewing", "offer", "rejected", "withdrawn"]
Source = Literal["manual", "extension", "gmail"]
Name = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=200)]
Link = Annotated[str, StringConstraints(strip_whitespace=True, max_length=2000),
                 AfterValidator(lambda link: str(TypeAdapter(HttpUrl).validate_python(link)))]  # http or https only

# Parts of a link that say where the visitor came from, not which job it is.
VISITOR = ("utm_source", "utm_medium", "utm_campaign", "utm_term", "utm_content", "gclid", "fbclid", "gh_src",
           "lever-source", "ref", "src", "source")


class NewApplication(BaseModel):
    """An application to add."""
    company: Name
    title: Name
    link: Link | None = None
    applied_on: date
    status: Status = "applied"
    source: Source = "manual"
    again: bool = False  # add it even if there is one with the same link


class ApplicationChange(BaseModel):
    """What to change. Parts that are not sent stay as they are."""
    company: Name | None = None
    title: Name | None = None
    link: Link | None = None
    applied_on: date | None = None
    status: Status | None = None


class Application(BaseModel):
    """An application as it is stored."""
    id: UUID
    company: str
    title: str
    link: str | None
    applied_on: date
    status: Status
    source: Source
    status_source: Source
    created_at: datetime


class StatusChange(BaseModel):
    """A moment at which the status changed."""
    status: Status
    source: Source
    changed_at: datetime


class Added(BaseModel):
    """What happened to a new application: it was added, or there is one with the same link."""
    added: Application | None = None
    same_link: Application | None = None


COLUMNS = ",".join(Application.model_fields)


def same_job(link):
    """A form of the link that is equal for two links to the same job."""
    return canonicalize_url(url_query_cleaner(link, VISITOR, remove=True)).rstrip("/")


def newest_first(client):
    """The user's applications, the latest first."""
    return all_rows(client.from_("applications").select(COLUMNS).order("applied_on", desc=True)
                    .order("created_at", desc=True).order("id"))


def only(rows):
    """The one row that was changed. There is none if it is gone or belongs to someone else."""
    if not rows:
        raise AppError("This application does not exist any more.", status=404)
    return rows[0]


@router.get("/applications")
def list_applications(user: SignedIn) -> list[Application]:
    """All applications of the user."""
    with database(user) as client:
        return newest_first(client)


@router.post("/applications")
def add_application(new: NewApplication, user: SignedIn) -> Added:
    """Add an application, unless there is one with the same link. The user can still insist."""
    with database(user) as client:
        if new.link and not new.again:
            wanted = same_job(new.link)
            for old in newest_first(client):
                if old["link"] and same_job(old["link"]) == wanted:
                    return Added(same_link=old)
        row = new.model_dump(mode="json", exclude={"again"}) | {"status_source": new.source}
        return Added(added=only(client.from_("applications").insert(row).execute().data))


@router.patch("/applications/{number}")
def change_application(number: UUID, change: ApplicationChange, user: SignedIn) -> Application:
    """Change parts of an application. Only the link may be emptied."""
    row = {name: value for name, value in change.model_dump(mode="json", exclude_unset=True).items()
           if value is not None or name == "link"}
    if not row:
        raise AppError("There is nothing to change.")
    if "status" in row:
        row["status_source"] = "manual"
    with database(user) as client:
        return only(client.from_("applications").update(row).eq("id", str(number)).execute().data)


@router.delete("/applications/{number}", status_code=204)
def delete_application(number: UUID, user: SignedIn) -> None:
    """Delete an application and its history."""
    with database(user) as client:
        only(client.from_("applications").delete().eq("id", str(number)).execute().data)


@router.get("/applications/{number}/history")
def history(number: UUID, user: SignedIn) -> list[StatusChange]:
    """When the status changed, the latest first."""
    with database(user) as client:
        return all_rows(client.from_("status_changes").select("status,source,changed_at")
                        .eq("application_id", str(number)).order("id", desc=True))


@router.get("/applications.csv")
def export(user: SignedIn) -> Response:
    """All applications as a file for Excel and the like."""
    with database(user) as client:
        rows = newest_first(client)
    file = io.StringIO()
    writer = csv.writer(file)
    writer.writerow(["Company", "Job title", "Status", "Date applied", "Link"])
    for row in rows:
        writer.writerow([harmless(row[name] or "") for name in ("company", "title", "status", "applied_on", "link")])
    # The mark at the start tells Excel that names may have letters of any language.
    return Response("\ufeff" + file.getvalue(), media_type="text/csv; charset=utf-8",
                    headers={"Content-Disposition": 'attachment; filename="applications.csv"'})


def harmless(text):
    """A text that a spreadsheet does not run as a formula, as names can come from a web page."""
    return f"'{text}" if text.startswith(("=", "+", "-", "@", "\t", "\r")) else text


@router.delete("/account", status_code=204)
def delete_account(user: SignedIn) -> None:
    """Delete the user's account and all applications."""
    with database(user) as client:
        client.rpc("delete_account", {}).execute()
