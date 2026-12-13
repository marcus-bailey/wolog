"""Cues (#59): how to perform a Line, on a Day (§4.3), copied at the Snapshot (§4.5) and by Duplicate."""

import datetime as dt
from typing import Any

import httpx2
import pytest
from fastapi.testclient import TestClient
from sqlalchemy import Engine, text
from sqlalchemy.exc import IntegrityError

TODAY = dt.datetime.now(dt.UTC).date()
REST_PAUSE = "6–8 reps, rest 3s, 3–4 reps, rest 3s, 1–2 reps"


def ok(res: httpx2.Response, code: int = 200) -> Any:
    assert res.status_code == code, res.json()
    return res.json()


def refused(res: httpx2.Response, status: int, code: str) -> str:
    assert res.status_code == status, res.json()
    assert res.json()["code"] == code
    message: str = res.json()["message"]
    return message


def setup(client: TestClient, *lines: str) -> tuple[int, int, list[int]]:
    """A Routine with one Day of these Lines: (routine id, day id, line ids)."""
    routine_id: int = ok(client.post("/api/routines", json={"name": "Upper"}), 201)["id"]
    day_id: int = ok(client.post(f"/api/routines/{routine_id}/days", json={"name": "Arms"}), 201)["id"]
    for name in lines:
        ok(client.post(f"/api/days/{day_id}/lines", json={"name": name}), 201)
    return routine_id, day_id, [line["id"] for line in ok(client.get(f"/api/days/{day_id}"))["lines"]]


def set_cue(client: TestClient, day_id: int, line_id: int, cue: str) -> httpx2.Response:
    return client.put(f"/api/days/{day_id}/lines/{line_id}/cue", json={"text": cue})


def cues_of(body: dict[str, Any]) -> list[str | None]:
    return [line["cue"] for line in body["lines"]]


# Setting, changing, clearing


def test_a_new_line_has_no_cue(client: TestClient) -> None:
    _, day_id, _ = setup(client, "Pushdown")
    assert cues_of(ok(client.get(f"/api/days/{day_id}"))) == [None]


def test_set_change_and_clear(client: TestClient) -> None:
    _, day_id, [line] = setup(client, "Pushdown")
    assert cues_of(ok(set_cue(client, day_id, line, REST_PAUSE))) == [REST_PAUSE]
    assert cues_of(ok(set_cue(client, day_id, line, "Elbows tucked"))) == ["Elbows tucked"]
    assert cues_of(ok(client.delete(f"/api/days/{day_id}/lines/{line}/cue"))) == [None]


def test_trimmed_with_line_breaks_kept_and_blank_means_none(client: TestClient) -> None:
    _, day_id, [a, b] = setup(client, "Pushdown", "Curl")
    ok(set_cue(client, day_id, a, "  Last set:\r\n6–8, rest 3s\n  "))
    body = ok(set_cue(client, day_id, b, " \n "))
    assert cues_of(body) == ["Last set:\n6–8, rest 3s", None]


def test_too_long_is_refused(client: TestClient) -> None:
    _, day_id, [line] = setup(client, "Pushdown")
    ok(set_cue(client, day_id, line, "x" * 1000))
    assert "1000" in refused(set_cue(client, day_id, line, "x" * 1001), 422, "cue_too_long")
    assert cues_of(ok(client.get(f"/api/days/{day_id}"))) == ["x" * 1000]


def test_cues_are_per_line_and_follow_a_reorder(client: TestClient) -> None:
    routine_id, day_id, [a, b] = setup(client, "Curl", "Curl")
    ok(set_cue(client, day_id, b, "Slow negatives"))
    body = ok(client.put(f"/api/days/{day_id}/lines", json={"line_ids": [b, a]}))
    assert cues_of(body) == ["Slow negatives", None]
    assert cues_of(ok(client.get(f"/api/routines/{routine_id}"))["days"][0]) == ["Slow negatives", None]


def test_a_line_of_another_day_is_not_found(client: TestClient) -> None:
    routine_id, arms, [line] = setup(client, "Pushdown")
    legs = ok(client.post(f"/api/routines/{routine_id}/days", json={"name": "Legs"}), 201)["id"]
    refused(set_cue(client, legs, line, "x"), 404, "not_found")
    refused(client.delete(f"/api/days/{legs}/lines/{line}/cue"), 404, "not_found")
    refused(set_cue(client, arms, 2**31, "x"), 404, "not_found")


def test_the_database_refuses_an_empty_or_long_cue(client: TestClient, engine: Engine) -> None:
    _, _, [line] = setup(client, "Pushdown")
    with pytest.raises(IntegrityError), engine.begin() as conn:
        conn.execute(text("update day_line set cue = '' where id = :id"), {"id": line})
    with pytest.raises(IntegrityError), engine.begin() as conn:
        conn.execute(text("update day_line set cue = repeat('x', 1001) where id = :id"), {"id": line})


# The Snapshot


def start(client: TestClient, routine_id: int, day_id: int, lines: list[dict[str, Any]]) -> dict[str, Any]:
    up = ok(client.get("/api/up-next"))
    seen = [line["id"] for line in ok(client.get(f"/api/days/{day_id}"))["lines"]]
    body: dict[str, Any] = ok(
        client.post(
            "/api/sessions",
            json={
                "date": TODAY.isoformat(),
                "today": TODAY.isoformat(),
                "routine_id": routine_id,
                "turn_id": up["suggestion"]["turn_id"],
                "day_lines": seen,
                "lines": lines,
            },
        ),
        201,
    )
    return body


def test_the_snapshot_copies_cues_and_extra_lines_have_none(client: TestClient) -> None:
    routine_id, day_id, [push, curl] = setup(client, "Pushdown", "Curl")
    ok(set_cue(client, day_id, push, REST_PAUSE))
    a_set = {"reps": 10, "weight": "50"}
    session = start(
        client,
        routine_id,
        day_id,
        [{"day_line_id": curl, "sets": []}, {"day_line_id": push, "sets": [a_set]}, {"name": "Dip", "sets": []}],
    )
    assert cues_of(session) == [None, REST_PAUSE, None]


def test_later_cue_edits_do_not_change_a_session_and_writes_keep_it(client: TestClient) -> None:
    routine_id, day_id, [push] = setup(client, "Pushdown")
    ok(set_cue(client, day_id, push, REST_PAUSE))
    session = start(client, routine_id, day_id, [{"day_line_id": push, "sets": [{"reps": 10, "weight": "50"}]}])
    ok(client.delete(f"/api/days/{day_id}/lines/{push}/cue"))
    line = session["lines"][0]
    written = ok(
        client.put(
            f"/api/sessions/{session['id']}",
            json={"version": session["version"], "lines": [{"id": line["id"], "sets": line["sets"]}]},
        )
    )
    assert cues_of(written) == [REST_PAUSE]
    assert cues_of(ok(client.get(f"/api/sessions/on/{TODAY.isoformat()}"))) == [REST_PAUSE]


# Duplicate


def test_duplicate_day_and_routine_copy_cues(client: TestClient) -> None:
    routine_id, day_id, [push, _] = setup(client, "Pushdown", "Curl")
    ok(set_cue(client, day_id, push, REST_PAUSE))
    want = [REST_PAUSE, None]
    day_copy = ok(client.post(f"/api/days/{day_id}/duplicate", json={"routine_id": routine_id, "name": "Arms B"}), 201)
    assert [cues_of(d) for d in day_copy["days"]] == [want, want]
    routine_copy = ok(client.post(f"/api/routines/{routine_id}/duplicate", json={"name": "Upper 2"}), 201)
    assert [cues_of(d) for d in routine_copy["days"]] == [want, want]
    ok(client.delete(f"/api/days/{day_id}/lines/{push}/cue"))
    assert cues_of(ok(client.get(f"/api/routines/{routine_copy['id']}"))["days"][0]) == want
