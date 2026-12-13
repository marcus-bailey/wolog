"""Targets in steps (#60): several steps of Sets, Reps and Weight within one Line (§4.3)."""

import datetime as dt
import json
from typing import Any

import httpx2
import pytest
from alembic import command
from alembic.config import Config
from fastapi.testclient import TestClient
from sqlalchemy import Engine, create_engine, text

from tests.conftest import BACKEND, URL

TODAY = dt.datetime.now(dt.UTC).date()
LIGHT = {"sets": 2, "reps_min": 12, "reps_max": 12, "weight": "30"}
HEAVY = {"sets": 1, "reps_min": 6, "reps_max": 8, "weight": "50"}


def ok(res: httpx2.Response, code: int = 200) -> Any:
    assert res.status_code == code, res.json()
    return res.json()


def refused(res: httpx2.Response, status: int, code: str) -> str:
    assert res.status_code == status, res.json()
    assert res.json()["code"] == code
    message: str = res.json()["message"]
    return message


def setup(client: TestClient, *lines: str) -> tuple[int, int, list[int]]:
    routine_id: int = ok(client.post("/api/routines", json={"name": "Upper"}), 201)["id"]
    day_id: int = ok(client.post(f"/api/routines/{routine_id}/days", json={"name": "Arms"}), 201)["id"]
    for name in lines:
        ok(client.post(f"/api/days/{day_id}/lines", json={"name": name}), 201)
    return routine_id, day_id, [line["id"] for line in ok(client.get(f"/api/days/{day_id}"))["lines"]]


def set_steps(client: TestClient, day_id: int, line_id: int, *steps: dict[str, Any]) -> httpx2.Response:
    return client.put(f"/api/days/{day_id}/lines/{line_id}/target", json={"steps": list(steps)})


def test_a_target_in_steps(client: TestClient) -> None:
    _, day_id, [line] = setup(client, "Pushdown")
    body = ok(set_steps(client, day_id, line, LIGHT, HEAVY))
    assert body["lines"][0]["target"] == {"steps": [LIGHT, HEAVY]}


def test_a_ramp_is_one_set_steps_and_the_last_step_may_leave_sets_out(client: TestClient) -> None:
    _, day_id, [line] = setup(client, "Curl")
    ramp = [{"sets": 1, "reps_min": 10, "weight": w} for w in ("20", "30")] + [{"reps_min": 10, "weight": "40"}]
    body = ok(set_steps(client, day_id, line, *ramp))
    assert [(s["sets"], s["weight"]) for s in body["lines"][0]["target"]["steps"]] == [
        (1, "20"),
        (1, "30"),
        (None, "40"),
    ]


def test_every_step_but_the_last_needs_a_sets_count(client: TestClient) -> None:
    _, day_id, [line] = setup(client, "Pushdown")
    message = refused(set_steps(client, day_id, line, {"reps_min": 12}, HEAVY), 422, "sets_invalid")
    assert message.startswith("Step 1: Sets")
    assert ok(client.get(f"/api/days/{day_id}"))["lines"][0]["target"] is None


@pytest.mark.parametrize(
    ("second", "code", "words"),
    [
        ({"sets": 1, "reps_min": 0}, "reps_invalid", "Step 2: Reps"),
        ({"sets": 1, "reps_min": 8, "reps_max": 6}, "reps_invalid", "Step 2: The most Reps"),
        ({"sets": 0, "reps_min": 8}, "sets_invalid", "Step 2: Sets"),
        ({"sets": 1, "reps_min": 8, "weight": "heavy"}, "weight_invalid", "Step 2: Weight"),
    ],
)
def test_refusals_name_the_step_and_the_field(
    client: TestClient, second: dict[str, Any], code: str, words: str
) -> None:
    _, day_id, [line] = setup(client, "Pushdown")
    assert refused(set_steps(client, day_id, line, LIGHT, second), 422, code).startswith(words)


def test_one_step_refusals_name_no_step(client: TestClient) -> None:
    _, day_id, [line] = setup(client, "Pushdown")
    assert refused(set_steps(client, day_id, line, {"reps_min": 0}), 422, "reps_invalid").startswith("Reps")


def test_a_target_has_one_to_twenty_steps(client: TestClient) -> None:
    _, day_id, [line] = setup(client, "Pushdown")
    refused(set_steps(client, day_id, line), 422, "steps_invalid")
    step = {"sets": 1, "reps_min": 5}
    ok(set_steps(client, day_id, line, *[step] * 20))
    refused(set_steps(client, day_id, line, *[step] * 21), 422, "steps_invalid")


def test_the_snapshot_and_duplicate_copy_every_step(client: TestClient) -> None:
    routine_id, day_id, [line] = setup(client, "Pushdown")
    ok(set_steps(client, day_id, line, LIGHT, HEAVY))
    up = ok(client.get("/api/up-next"))
    session = ok(
        client.post(
            "/api/sessions",
            json={
                "date": TODAY.isoformat(),
                "today": TODAY.isoformat(),
                "routine_id": routine_id,
                "turn_id": up["suggestion"]["turn_id"],
                "day_lines": [line],
                "lines": [{"day_line_id": line, "sets": [{"reps": 12, "weight": "30"}]}],
            },
        ),
        201,
    )
    assert session["lines"][0]["target"] == {"steps": [LIGHT, HEAVY]}
    ok(set_steps(client, day_id, line, HEAVY))
    assert ok(client.get(f"/api/sessions/on/{TODAY.isoformat()}"))["lines"][0]["target"] == {"steps": [LIGHT, HEAVY]}

    ok(set_steps(client, day_id, line, LIGHT, HEAVY))
    copy = ok(client.post(f"/api/routines/{routine_id}/duplicate", json={"name": "Upper 2"}), 201)
    assert copy["days"][0]["lines"][0]["target"] == {"steps": [LIGHT, HEAVY]}


def test_the_migration_makes_each_old_target_one_step_and_back(engine: Engine) -> None:
    """0011 turns the four Target columns into one-step Targets; its downgrade keeps the first step."""
    db = URL.set(database=f"{URL.database}_steps")
    admin = create_engine(URL.set(database="postgres"), isolation_level="AUTOCOMMIT")
    with admin.connect() as conn:
        conn.execute(text(f'drop database if exists "{db.database}" with (force)'))
        conn.execute(text(f'create database "{db.database}"'))
    config = Config(f"{BACKEND}/alembic.ini")
    config.attributes["url"] = db.render_as_string(hide_password=False)
    config.attributes["configure_logger"] = False
    eng = create_engine(db)
    try:
        command.upgrade(config, "0010")
        with eng.begin() as conn:
            conn.execute(text("insert into exercise (name) values ('Bench')"))
            conn.execute(text("insert into routine (name, engaged) values ('PPL', true)"))
            conn.execute(text("insert into day (routine_id, name) values (1, 'Push')"))
            conn.execute(
                text(
                    "insert into day_line (day_id, exercise_id, position, target_sets, target_reps_min,"
                    " target_reps_max, target_weight)"
                    " values (1, 1, 0, 3, 8, 10, 22.50), (1, 1, 1, null, null, null, null)"
                )
            )
        command.upgrade(config, "0011")
        with eng.connect() as conn:
            rows = conn.execute(text("select target from day_line order by position")).scalars().all()
        assert rows == [[{"sets": 3, "reps_min": 8, "reps_max": 10, "weight": "22.50"}], None]
        with eng.begin() as conn:
            conn.execute(
                text("update day_line set target = cast(:t as jsonb) where position = 0"),
                {"t": json.dumps([LIGHT, HEAVY | {"weight": None}])},
            )
        command.downgrade(config, "0010")
        with eng.connect() as conn:
            back = conn.execute(
                text(
                    "select target_sets, target_reps_min, target_reps_max, target_weight"
                    " from day_line order by position"
                )
            ).all()
        assert [tuple(r) for r in back] == [(2, 12, 12, 30), (None, None, None, None)]
    finally:
        eng.dispose()
        with admin.connect() as conn:
            conn.execute(text(f'drop database if exists "{db.database}" with (force)'))
        admin.dispose()
