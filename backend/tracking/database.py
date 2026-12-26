"""Reaches the database as the user who asks, so that the database itself keeps users apart.

The rules for this are in supabase/migrations/. There is no key here that can go around them.
"""
from contextlib import contextmanager

import httpx
from postgrest import APIError, SyncPostgrestClient

from backend.accounts.login import supabase
from backend.settings import UNAVAILABLE, AppError

MOST_ROWS = 1000  # what Supabase returns at a time
REFUSED = {"22001", "22007", "22008", "22P02", "23502", "23514"}  # Postgres: a value is not allowed


@contextmanager
def database(user):
    """A connection with the rights of this user only. Never share one between users."""
    headers = {"apikey": supabase("SUPABASE_PUBLISHABLE_KEY"), "Authorization": f"Bearer {user.token}"}
    try:
        with httpx.Client(timeout=15) as http:
            yield SyncPostgrestClient(f"{supabase('SUPABASE_URL')}/rest/v1", headers=headers, http_client=http)
    except APIError as err:  # its text can hold what the user wrote, so it goes no further
        if err.code in REFUSED:
            raise AppError("Please check what you entered.", f"The database refused a value ({err.code}).") from None
        raise AppError(UNAVAILABLE, f"The database gave error {err.code}.", 503) from None
    except httpx.HTTPError as err:
        raise AppError(UNAVAILABLE, f"The database cannot be reached ({type(err).__name__}).", 503) from None


def all_rows(query):
    """Every row of a query, also if there are more than fit in one reply."""
    rows = []
    while True:
        found = query.range(len(rows), len(rows) + MOST_ROWS - 1).execute().data
        rows += found
        if len(found) < MOST_ROWS:
            return rows
