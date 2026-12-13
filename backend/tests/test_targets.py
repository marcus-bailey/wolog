"""Spec §4.3 Targets, and the Target's copy at the Snapshot (§4.5) and on Duplicate."""

import datetime as dt
from typing import Any

import httpx2
import pytest
from fastapi.testclient import TestClient
from sqlalchemy import Engine, text
from sqlalchemy.exc import IntegrityError

TODAY = dt.datetime.now(dt.UTC).date()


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
    routine_id: int = ok(client.post("/api/routines", json={"name": "PPL"}), 201)["id"]
    day_id: int = ok(client.post(f"/api/routines/{routine_id}/days", json={"name": "Push"}), 201)["id"]
    for name in lines:
        ok(client.post(f"/api/days/{day_id}/lines", json={"name": name}), 201)
    return routine_id, day_id, [line["id"] for line in ok(client.get(f"/api/days/{day_id}"))["lines"]]


def set_target(client: TestClient, day_id: int, line_id: int, **step: Any) -> httpx2.Response:
    """A one-step Target."""
    return client.put(f"/api/days/{day_id}/lines/{line_id}/target", json={"steps": [step]})


def targets_of(body: dict[str, Any]) -> list[Any]:
    return [line["target"] for line in body["lines"]]


# Setting, changing, clearing


def test_a_new_line_has_no_target(client: TestClient) -> None:
    _, day_id, _ = setup(client, "Bench")
    assert targets_of(ok(client.get(f"/api/days/{day_id}"))) == [None]


def test_a_full_target(client: TestClient) -> None:
    _, day_id, [line] = setup(client, "Bench")
    body = ok(set_target(client, day_id, line, sets=3, reps_min=8, reps_max=10, weight="135"))
    assert targets_of(body) == [{"steps": [{"sets": 3, "reps_min": 8, "reps_max": 10, "weight": "135"}]}]


def test_reps_alone_make_a_target_and_one_number_is_min_and_max(client: TestClient) -> None:
    _, day_id, [line] = setup(client, "Pull-up")
    body = ok(set_target(client, day_id, line, reps_min=8))
    assert targets_of(body) == [{"steps": [{"sets": None, "reps_min": 8, "reps_max": 8, "weight": None}]}]


def test_weight_is_kept_as_typed_and_blank_means_none(client: TestClient) -> None:
    _, day_id, [a, b] = setup(client, "Curl", "Dip")
    ok(set_target(client, day_id, a, reps_min=10, weight=" 22.50 "))
    body = ok(set_target(client, day_id, b, reps_min=10, weight="  "))
    assert [t["steps"][0]["weight"] for t in targets_of(body)] == ["22.50", None]


def test_change_replaces_the_whole_target(client: TestClient) -> None:
    _, day_id, [line] = setup(client, "Bench")
    ok(set_target(client, day_id, line, sets=3, reps_min=8, reps_max=10, weight="135"))
    body = ok(set_target(client, day_id, line, reps_min=5))
    assert targets_of(body) == [{"steps": [{"sets": None, "reps_min": 5, "reps_max": 5, "weight": None}]}]


def test_clear(client: TestClient) -> None:
    _, day_id, [line] = setup(client, "Bench")
    ok(set_target(client, day_id, line, sets=3, reps_min=8))
    body = ok(client.delete(f"/api/days/{day_id}/lines/{line}/target"))
    assert targets_of(body) == [None]


def test_targets_are_per_line_even_for_one_exercise(client: TestClient) -> None:
    routine_id, day_id, [heavy, light] = setup(client, "Squat", "Squat")
    ok(set_target(client, day_id, heavy, sets=3, reps_min=5, weight="225"))
    ok(set_target(client, day_id, light, sets=2, reps_min=10, weight="155"))
    detail = ok(client.get(f"/api/routines/{routine_id}"))
    assert [t["steps"][0]["weight"] for t in targets_of(detail["days"][0])] == ["225", "155"]


def test_target_follows_its_line_through_a_reorder(client: TestClient) -> None:
    _, day_id, [a, b] = setup(client, "Bench", "Row")
    ok(set_target(client, day_id, b, reps_min=12))
    body = ok(client.put(f"/api/days/{day_id}/lines", json={"line_ids": [b, a]}))
    assert targets_of(body) == [{"steps": [{"sets": None, "reps_min": 12, "reps_max": 12, "weight": None}]}, None]


@pytest.mark.parametrize(
    ("target", "code", "words"),
    [
        ({"reps_min": 0}, "reps_invalid", "Reps"),
        ({"reps_min": 8, "reps_max": 0}, "reps_invalid", "Reps"),
        ({"reps_min": 10, "reps_max": 8}, "reps_invalid", "fewest"),
        ({"reps_min": 8, "sets": 0}, "sets_invalid", "Sets"),
        ({"reps_min": 8, "sets": 2**31}, "sets_invalid", "Sets"),
        ({"reps_min": 8, "weight": "-5"}, "weight_invalid", "Weight"),
        ({"reps_min": 8, "weight": "heavy"}, "weight_invalid", "Weight"),
    ],
)
def test_invalid_values_are_refused_naming_the_field(
    client: TestClient, target: dict[str, Any], code: str, words: str
) -> None:
    _, day_id, [line] = setup(client, "Bench")
    assert words in refused(set_target(client, day_id, line, **target), 422, code)
    assert targets_of(ok(client.get(f"/api/days/{day_id}"))) == [None]


def test_a_target_needs_reps(client: TestClient) -> None:
    _, day_id, [line] = setup(client, "Bench")
    refused(set_target(client, day_id, line, sets=3, weight="135"), 422, "invalid_request")


def test_a_line_of_another_day_is_not_found(client: TestClient) -> None:
    routine_id, push, [line] = setup(client, "Bench")
    pull = ok(client.post(f"/api/routines/{routine_id}/days", json={"name": "Pull"}), 201)["id"]
    refused(set_target(client, pull, line, reps_min=5), 404, "not_found")
    refused(client.delete(f"/api/days/{pull}/lines/{line}/target"), 404, "not_found")
    refused(set_target(client, push, 2**31, reps_min=5), 404, "not_found")


def test_the_database_refuses_a_target_of_no_steps(client: TestClient, engine: Engine) -> None:
    _, _, [line] = setup(client, "Bench")
    with pytest.raises(IntegrityError), engine.begin() as conn:
        conn.execute(text("update day_line set target = '[]' where id = :id"), {"id": line})
    with pytest.raises(IntegrityError), engine.begin() as conn:
        conn.execute(text("""update day_line set target = '{"reps_min": 8}' where id = :id"""), {"id": line})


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


def test_the_snapshot_copies_targets_and_extra_lines_have_none(client: TestClient) -> None:
    routine_id, day_id, [bench, row] = setup(client, "Bench", "Row")
    ok(set_target(client, day_id, bench, sets=3, reps_min=8, reps_max=10, weight="135"))
    a_set = {"reps": 8, "weight": "135"}
    session = start(
        client,
        routine_id,
        day_id,
        [{"day_line_id": row, "sets": []}, {"day_line_id": bench, "sets": [a_set]}, {"name": "Dip", "sets": []}],
    )
    assert targets_of(session) == [None, {"steps": [{"sets": 3, "reps_min": 8, "reps_max": 10, "weight": "135"}]}, None]


def test_later_target_edits_do_not_change_a_session(client: TestClient) -> None:
    routine_id, day_id, [bench] = setup(client, "Bench")
    ok(set_target(client, day_id, bench, sets=3, reps_min=8))
    session = start(client, routine_id, day_id, [{"day_line_id": bench, "sets": [{"reps": 8, "weight": "135"}]}])
    ok(set_target(client, day_id, bench, sets=5, reps_min=5))
    ok(client.delete(f"/api/days/{day_id}/lines/{bench}/target"))
    again = ok(client.get(f"/api/sessions/on/{TODAY.isoformat()}"))
    want = [{"steps": [{"sets": 3, "reps_min": 8, "reps_max": 8, "weight": None}]}]
    assert targets_of(again) == targets_of(session) == want


def test_session_writes_keep_the_target(client: TestClient) -> None:
    routine_id, day_id, [bench] = setup(client, "Bench")
    ok(set_target(client, day_id, bench, reps_min=8))
    session = start(client, routine_id, day_id, [{"day_line_id": bench, "sets": [{"reps": 8, "weight": "135"}]}])
    line = session["lines"][0]
    written = ok(
        client.put(
            f"/api/sessions/{session['id']}",
            json={
                "version": session["version"],
                "lines": [{"id": line["id"], "sets": [*line["sets"], line["sets"][0] | {"id": None}]}],
            },
        )
    )
    assert targets_of(written) == targets_of(session)


# Duplicate


def test_duplicate_day_and_routine_copy_targets(client: TestClient) -> None:
    routine_id, day_id, [bench, row] = setup(client, "Bench", "Row")
    ok(set_target(client, day_id, bench, sets=3, reps_min=8, reps_max=10, weight="135"))
    want = [{"steps": [{"sets": 3, "reps_min": 8, "reps_max": 10, "weight": "135"}]}, None]

    day_copy = ok(client.post(f"/api/days/{day_id}/duplicate", json={"routine_id": routine_id, "name": "Push B"}), 201)
    assert [targets_of(d) for d in day_copy["days"]] == [want, want]

    routine_copy = ok(client.post(f"/api/routines/{routine_id}/duplicate", json={"name": "PPL 2"}), 201)
    assert [targets_of(d) for d in routine_copy["days"]] == [want, want]

    # No link back: changing the original leaves the copies alone.
    ok(client.delete(f"/api/days/{day_id}/lines/{bench}/target"))
    assert targets_of(ok(client.get(f"/api/routines/{routine_copy['id']}"))["days"][0]) == want
