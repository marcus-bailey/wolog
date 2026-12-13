"""Circuits (#57): adjacent Lines done in rounds, on a Day (§4.3), copied at the Snapshot and kept on
a Session (§4.5), and copied by Duplicate."""

import datetime as dt
from typing import Any

import httpx2
import pytest
from fastapi.testclient import TestClient
from sqlalchemy import Engine, text
from sqlalchemy.exc import IntegrityError

TODAY = dt.datetime.now(dt.UTC).date()
SET = {"reps": 10, "weight": "50"}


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


def order(client: TestClient, day_id: int, ids: list[int], joined: list[bool] | None = None) -> httpx2.Response:
    body: dict[str, Any] = {"line_ids": ids}
    if joined is not None:
        body["joined"] = joined
    return client.put(f"/api/days/{day_id}/lines", json=body)


def joined_of(body: dict[str, Any]) -> list[bool]:
    return [line["joined"] for line in body["lines"]]


def names_of(body: dict[str, Any]) -> list[str]:
    return [line["exercise"]["name"] for line in body["lines"]]


# On a Day


def test_lines_start_in_no_circuit(client: TestClient) -> None:
    _, day_id, _ = setup(client, "Squat", "Pushdown")
    assert joined_of(ok(client.get(f"/api/days/{day_id}"))) == [False, False]


def test_make_and_split_a_circuit(client: TestClient) -> None:
    _, day_id, ids = setup(client, "Squat", "Pushdown", "Curl", "Lateral raise")
    body = ok(order(client, day_id, ids, [False, False, True, True]))
    assert joined_of(body) == [False, False, True, True]
    body = ok(order(client, day_id, ids, [False, False, False, False]))
    assert joined_of(body) == [False, False, False, False]


def test_the_first_line_cannot_join(client: TestClient) -> None:
    _, day_id, ids = setup(client, "Pushdown", "Curl")
    refused(order(client, day_id, ids, [True, True]), 422, "circuit_invalid")
    assert joined_of(ok(client.get(f"/api/days/{day_id}"))) == [False, False]


def test_joined_must_cover_every_line(client: TestClient) -> None:
    _, day_id, ids = setup(client, "Pushdown", "Curl")
    refused(order(client, day_id, ids, [False]), 409, "lines_changed")


def test_a_reorder_without_joined_keeps_circuits_where_lines_stay_together(client: TestClient) -> None:
    _, day_id, [squat, push, curl, raise_] = setup(client, "Squat", "Pushdown", "Curl", "Lateral raise")
    ok(order(client, day_id, [squat, push, curl, raise_], [False, False, True, True]))
    # Swap two Lines inside the Circuit: it stays whole.
    body = ok(order(client, day_id, [squat, curl, push, raise_]))
    assert names_of(body) == ["Squat", "Curl", "Pushdown", "Lateral raise"]
    assert joined_of(body) == [False, False, True, True]
    # Move the Circuit's first Line to the top: Squat now sits between it and the rest.
    body = ok(order(client, day_id, [curl, squat, push, raise_]))
    assert joined_of(body) == [False, False, False, True]


def test_the_client_says_who_joins_on_a_move(client: TestClient) -> None:
    """One swap reads the same whether a Line moved in or out, so the screen says which."""
    _, day_id, [push, curl, raise_, squat] = setup(client, "Pushdown", "Curl", "Lateral raise", "Squat")
    ok(order(client, day_id, [push, curl, raise_, squat], [False, True, True, False]))
    # Squat moves up into the Circuit.
    body = ok(order(client, day_id, [push, curl, squat, raise_], [False, True, True, True]))
    assert joined_of(body) == [False, True, True, True]


def test_removing_a_line_closes_the_gap_and_a_lone_line_is_no_circuit(client: TestClient) -> None:
    _, day_id, [push, curl, raise_] = setup(client, "Pushdown", "Curl", "Lateral raise")
    ok(order(client, day_id, [push, curl, raise_], [False, True, True]))
    body = ok(client.delete(f"/api/days/{day_id}/lines/{curl}"))
    assert joined_of(body) == [False, True]
    body = ok(client.delete(f"/api/days/{day_id}/lines/{push}"))
    assert joined_of(body) == [False]


def test_a_new_line_joins_no_circuit(client: TestClient) -> None:
    _, day_id, ids = setup(client, "Pushdown", "Curl")
    ok(order(client, day_id, ids, [False, True]))
    body = ok(client.post(f"/api/days/{day_id}/lines", json={"name": "Lateral raise"}), 201)
    assert joined_of(body) == [False, True, False]


def test_routine_detail_shows_circuits(client: TestClient) -> None:
    routine_id, day_id, ids = setup(client, "Pushdown", "Curl")
    ok(order(client, day_id, ids, [False, True]))
    assert joined_of(ok(client.get(f"/api/routines/{routine_id}"))["days"][0]) == [False, True]


def test_the_database_refuses_a_joined_first_line(client: TestClient, engine: Engine) -> None:
    _, _, [first, _] = setup(client, "Pushdown", "Curl")
    with pytest.raises(IntegrityError), engine.begin() as conn:
        conn.execute(text("update day_line set joined = true where id = :id"), {"id": first})


# The Snapshot and Sessions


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


def write(client: TestClient, session: dict[str, Any], lines: list[dict[str, Any]]) -> httpx2.Response:
    return client.put(f"/api/sessions/{session['id']}", json={"version": session["version"], "lines": lines})


def circuit_day(client: TestClient) -> tuple[int, int, list[int]]:
    """Squat, then a Circuit of Pushdown, Curl and Lateral raise."""
    routine_id, day_id, ids = setup(client, "Squat", "Pushdown", "Curl", "Lateral raise")
    ok(order(client, day_id, ids, [False, False, True, True]))
    return routine_id, day_id, ids


def test_the_snapshot_copies_circuits(client: TestClient) -> None:
    routine_id, day_id, ids = circuit_day(client)
    session = start(client, routine_id, day_id, [{"day_line_id": i, "sets": [SET] if i == ids[0] else []} for i in ids])
    assert joined_of(session) == [False, False, True, True]


def test_the_snapshot_keeps_a_circuit_only_where_its_copies_still_follow_each_other(client: TestClient) -> None:
    routine_id, day_id, [squat, push, curl, raise_] = circuit_day(client)
    # Pushdown omitted: Curl now follows Squat and leaves; Lateral raise still follows Curl.
    # An extra Line joins nothing.
    session = start(
        client,
        routine_id,
        day_id,
        [
            {"day_line_id": squat, "sets": [SET]},
            {"day_line_id": curl, "sets": []},
            {"day_line_id": raise_, "sets": []},
            {"name": "Dip", "sets": []},
        ],
    )
    assert joined_of(session) == [False, False, True, False]
    del push


def test_the_first_save_can_say_the_circuits(client: TestClient) -> None:
    routine_id, day_id, [squat, push, curl, raise_] = circuit_day(client)
    session = start(
        client,
        routine_id,
        day_id,
        [
            {"day_line_id": squat, "sets": [SET]},
            {"day_line_id": push, "sets": [], "joined": False},
            {"day_line_id": curl, "sets": [], "joined": False},
            {"day_line_id": raise_, "sets": []},
            {"name": "Dip", "sets": [], "joined": True},
        ],
    )
    assert joined_of(session) == [False, False, False, True, True]


def test_the_first_save_cannot_join_the_first_line(client: TestClient) -> None:
    routine_id, day_id, ids = circuit_day(client)
    lines = [{"day_line_id": i, "sets": [SET]} for i in ids]
    lines[0]["joined"] = True
    up = ok(client.get("/api/up-next"))
    res = client.post(
        "/api/sessions",
        json={
            "date": TODAY.isoformat(),
            "today": TODAY.isoformat(),
            "routine_id": routine_id,
            "turn_id": up["suggestion"]["turn_id"],
            "day_lines": ids,
            "lines": lines,
        },
    )
    refused(res, 422, "circuit_invalid")
    assert ok(client.get(f"/api/sessions/on/{TODAY.isoformat()}")) is None


def test_make_and_split_circuits_on_a_session_without_touching_the_day(client: TestClient) -> None:
    routine_id, day_id, ids = circuit_day(client)
    session = start(client, routine_id, day_id, [{"day_line_id": i, "sets": [SET] if i == ids[0] else []} for i in ids])
    lines = [{"id": line["id"], "sets": line["sets"]} for line in session["lines"]]
    # Split the Circuit after Pushdown, and make Squat and Pushdown one.
    for line, joined in zip(lines, [False, True, False, True], strict=True):
        line["joined"] = joined
    written = ok(write(client, session, lines))
    assert joined_of(written) == [False, True, False, True]
    assert joined_of(ok(client.get(f"/api/days/{day_id}"))) == [False, False, True, True]


def test_session_writes_without_joined_keep_circuits(client: TestClient) -> None:
    routine_id, day_id, ids = circuit_day(client)
    session = start(client, routine_id, day_id, [{"day_line_id": i, "sets": [SET] if i == ids[1] else []} for i in ids])
    lines: list[dict[str, Any]] = [{"id": line["id"], "sets": line["sets"]} for line in session["lines"]]
    session = ok(write(client, session, [*lines, {"name": "Dip", "sets": []}]))
    assert joined_of(session) == [False, False, True, True, False]
    # Remove Curl (no Sets): Pushdown and Lateral raise are still one Circuit.
    lines = [{"id": line["id"], "sets": line["sets"]} for line in session["lines"]]
    session = ok(write(client, session, [lines[0], lines[1], lines[3], lines[4]]))
    assert names_of(session) == ["Squat", "Pushdown", "Lateral raise", "Dip"]
    assert joined_of(session) == [False, False, True, False]


def test_a_session_write_cannot_join_the_first_line(client: TestClient) -> None:
    routine_id, day_id, ids = circuit_day(client)
    session = start(client, routine_id, day_id, [{"day_line_id": i, "sets": [SET]} for i in ids])
    lines = [{"id": line["id"], "sets": line["sets"], "joined": True} for line in session["lines"]]
    refused(write(client, session, lines), 422, "circuit_invalid")


def test_later_day_edits_do_not_change_a_session(client: TestClient) -> None:
    routine_id, day_id, ids = circuit_day(client)
    start(client, routine_id, day_id, [{"day_line_id": i, "sets": [SET]} for i in ids])
    ok(order(client, day_id, ids, [False, False, False, False]))
    assert joined_of(ok(client.get(f"/api/sessions/on/{TODAY.isoformat()}"))) == [False, False, True, True]


# Duplicate


def test_duplicate_day_and_routine_copy_circuits(client: TestClient) -> None:
    routine_id, day_id, _ = circuit_day(client)
    want = [False, False, True, True]
    day_copy = ok(client.post(f"/api/days/{day_id}/duplicate", json={"routine_id": routine_id, "name": "Arms B"}), 201)
    assert [joined_of(d) for d in day_copy["days"]] == [want, want]
    routine_copy = ok(client.post(f"/api/routines/{routine_id}/duplicate", json={"name": "Upper 2"}), 201)
    assert [joined_of(d) for d in routine_copy["days"]] == [want, want]
