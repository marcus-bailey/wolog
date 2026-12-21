"""Copy from (#65): a Day Line takes copies of another Line's Target and Cue, from any Day of its Routine."""

import datetime as dt
from typing import Any

import httpx2
from fastapi.testclient import TestClient

TODAY = dt.datetime.now(dt.UTC).date()
STEPS = [
    {"sets": 2, "reps_min": 12, "reps_max": 12, "weight": "30"},
    {"sets": 1, "reps_min": 6, "reps_max": 8, "weight": "50"},
]
CUE = "Last set: 6–8, rest 3s, 3–4"


def ok(res: httpx2.Response, code: int = 200) -> Any:
    assert res.status_code == code, res.json()
    return res.json()


def refused(res: httpx2.Response, status: int, code: str) -> str:
    assert res.status_code == status, res.json()
    assert res.json()["code"] == code
    message: str = res.json()["message"]
    return message


def add_day(client: TestClient, routine_id: int, name: str, *lines: str) -> tuple[int, list[int]]:
    """A Day of these Lines in the Routine: (day id, line ids)."""
    day_id: int = ok(client.post(f"/api/routines/{routine_id}/days", json={"name": name}), 201)["id"]
    for line in lines:
        ok(client.post(f"/api/days/{day_id}/lines", json={"name": line}), 201)
    return day_id, [line["id"] for line in ok(client.get(f"/api/days/{day_id}"))["lines"]]


def new_routine(client: TestClient, name: str) -> int:
    routine_id: int = ok(client.post("/api/routines", json={"name": name}), 201)["id"]
    return routine_id


def plan(client: TestClient, day_id: int, line_id: int, steps: list[dict[str, Any]] | None, cue: str | None) -> None:
    if steps is not None:
        ok(client.put(f"/api/days/{day_id}/lines/{line_id}/target", json={"steps": steps}))
    if cue is not None:
        ok(client.put(f"/api/days/{day_id}/lines/{line_id}/cue", json={"text": cue}))


def copy(client: TestClient, day_id: int, line_id: int, source: int) -> httpx2.Response:
    return client.put(f"/api/days/{day_id}/lines/{line_id}/copy-from", json={"line_id": source})


def planned(body: dict[str, Any]) -> list[tuple[Any, Any]]:
    """Each Line's (Target steps or None, Cue)."""
    return [(line["target"] and line["target"]["steps"], line["cue"]) for line in body["lines"]]


def test_copies_a_stepped_target_and_cue_from_another_day(client: TestClient) -> None:
    routine_id = new_routine(client, "Naturals")
    day1, [lat1] = add_day(client, routine_id, "Day 1", "Lat Raise")
    day4, [curl, lat4] = add_day(client, routine_id, "Day 4", "Curl", "Lat Raise")
    plan(client, day1, lat1, STEPS, CUE)
    body = ok(copy(client, day4, lat4, lat1))
    assert planned(body) == [(None, None), (STEPS, CUE)]
    assert body["id"] == day4
    assert planned(ok(client.get(f"/api/days/{day1}"))) == [(STEPS, CUE)]
    assert curl != lat4


def test_copies_from_a_line_of_the_same_day(client: TestClient) -> None:
    routine_id = new_routine(client, "Naturals")
    day_id, [a, b] = add_day(client, routine_id, "Day 1", "Lat Raise", "Rear Delt Fly")
    plan(client, day_id, a, STEPS, CUE)
    assert planned(ok(copy(client, day_id, b, a))) == [(STEPS, CUE), (STEPS, CUE)]


def test_what_the_source_lacks_is_cleared(client: TestClient) -> None:
    routine_id = new_routine(client, "Naturals")
    day_id, [only_target, only_cue, dest] = add_day(client, routine_id, "Day 1", "A", "B", "C")
    plan(client, day_id, only_target, STEPS, None)
    plan(client, day_id, only_cue, None, CUE)
    plan(client, day_id, dest, [{"sets": 3, "reps_min": 10}], "Old cue")
    assert planned(ok(copy(client, day_id, dest, only_target)))[2] == (STEPS, None)
    plan(client, day_id, dest, None, "Old cue")
    assert planned(ok(copy(client, day_id, dest, only_cue)))[2] == (None, CUE)


def test_the_copy_keeps_no_link(client: TestClient) -> None:
    routine_id = new_routine(client, "Naturals")
    day_id, [a, b] = add_day(client, routine_id, "Day 1", "A", "B")
    plan(client, day_id, a, STEPS, CUE)
    ok(copy(client, day_id, b, a))
    plan(client, day_id, a, [{"sets": 5, "reps_min": 5}], "Changed")
    assert planned(ok(client.get(f"/api/days/{day_id}")))[1] == (STEPS, CUE)
    ok(client.delete(f"/api/days/{day_id}/lines/{b}/cue"))
    assert planned(ok(client.get(f"/api/days/{day_id}")))[0][1] == "Changed"


def test_only_the_target_and_cue_change(client: TestClient) -> None:
    routine_id = new_routine(client, "Naturals")
    day_id, [a, b, c] = add_day(client, routine_id, "Day 1", "A", "B", "C")
    ok(client.put(f"/api/days/{day_id}/lines", json={"line_ids": [a, b, c], "joined": [False, True, False]}))
    plan(client, day_id, c, STEPS, CUE)
    body = ok(copy(client, day_id, b, c))
    assert [(line["id"], line["exercise"]["name"], line["joined"]) for line in body["lines"]] == [
        (a, "A", False),
        (b, "B", True),
        (c, "C", False),
    ]


def test_a_source_outside_the_routine_is_refused(client: TestClient) -> None:
    mine = new_routine(client, "Naturals")
    other = new_routine(client, "Other")
    day_id, [dest] = add_day(client, mine, "Day 1", "A")
    other_day, [elsewhere] = add_day(client, other, "Day 1", "A")
    plan(client, other_day, elsewhere, STEPS, CUE)
    plan(client, day_id, dest, None, "Mine")
    assert "this Routine" in refused(copy(client, day_id, dest, elsewhere), 422, "line_not_in_routine")
    assert planned(ok(client.get(f"/api/days/{day_id}"))) == [(None, "Mine")]


def test_missing_lines_and_the_line_itself_are_refused(client: TestClient) -> None:
    routine_id = new_routine(client, "Naturals")
    day_id, [a] = add_day(client, routine_id, "Day 1", "A")
    other_day, [b] = add_day(client, routine_id, "Day 2", "B")
    refused(copy(client, day_id, a, 2**31), 404, "not_found")
    refused(copy(client, day_id, a, 0), 404, "not_found")
    refused(copy(client, other_day, a, b), 404, "not_found")  # a is not on Day 2
    refused(copy(client, day_id, a, a), 422, "same_line")


def test_past_sessions_keep_their_snapshot(client: TestClient) -> None:
    routine_id = new_routine(client, "Naturals")
    day_id, [a, b] = add_day(client, routine_id, "Day 1", "A", "B")
    plan(client, day_id, a, STEPS, CUE)
    plan(client, day_id, b, [{"sets": 3, "reps_min": 10}], "Before")
    up = ok(client.get("/api/up-next"))
    session = ok(
        client.post(
            "/api/sessions",
            json={
                "date": TODAY.isoformat(),
                "today": TODAY.isoformat(),
                "routine_id": routine_id,
                "turn_id": up["suggestion"]["turn_id"],
                "day_lines": [a, b],
                "lines": [{"day_line_id": b, "sets": [{"reps": 10, "weight": "50"}]}],
            },
        ),
        201,
    )
    before = planned(session)
    ok(copy(client, day_id, b, a))
    assert planned(ok(client.get(f"/api/sessions/on/{TODAY.isoformat()}"))) == before
    assert before[0][1] == "Before"
