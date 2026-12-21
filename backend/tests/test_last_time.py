"""Spec §4.8 Last-time and prefill: LOG-7, and LOG-2's prefill source."""

from typing import Any

from fastapi.testclient import TestClient

from tests.test_sessions import (
    TODAY,
    Routine,
    a_set,
    days_ago,
    ok,
    on,
    post_state,
    refused,
    started,
    up_next,
    write,
)


def last_time(client: TestClient, before: str | None = None, **by: Any) -> dict[str, Any]:
    """Last-time on `day_id`; by default the Day Up next suggests, where `logged` puts Sessions."""
    day = by.pop("day_id", None) or up_next(client)["suggestion"]["day_id"]
    params = {"before": before or TODAY.isoformat(), "day_id": day, **by}
    body: dict[str, Any] = ok(client.get("/api/last-time", params=params))
    return body


def exercise_id(client: TestClient, name: str) -> int:
    found = [e["id"] for e in ok(client.get("/api/exercises")) if e["name"] == name]
    assert found, name
    return int(found[0])


def logged(client: TestClient, date: str, **lines: list[dict[str, Any]]) -> dict[str, Any]:
    """A Session on `date` of extra Lines by Exercise name (repeat a name with a trailing _n)."""
    return started(client, date, lines=[{"name": name.split("_")[0], "sets": sets} for name, sets in lines.items()])


def shown(answer: dict[str, Any]) -> tuple[str, list[list[str]]] | None:
    """Last-time's date and its Sets per Line as "weight×reps" (w for Warmup, +note)."""
    last = answer["last_time"]
    if last is None:
        return None

    def one(s: dict[str, Any]) -> str:
        return f"{s['weight']}×{s['reps']}{'w' if s['warmup'] else ''}{'+' + s['note'] if s['note'] else ''}"

    return last["date"], [[one(s) for s in line["sets"]] for line in last["lines"]]


def test_last_time_is_the_latest_earlier_session_with_a_set_of_the_exercise(client: TestClient) -> None:
    Routine(client, A=[]).engage()
    logged(client, days_ago(9), Squat=[a_set(5, "200")])
    logged(client, days_ago(5), Squat=[a_set(5, "225")])
    logged(client, days_ago(1), Squat=[a_set(5, "245")])
    squat = exercise_id(client, "Squat")

    assert shown(last_time(client, exercise_id=squat)) == (days_ago(1), [["245×5"]])
    # Strictly before the Session being logged: not that date's own Session, nor any later one.
    assert shown(last_time(client, days_ago(1), exercise_id=squat)) == (days_ago(5), [["225×5"]])
    assert shown(last_time(client, days_ago(4), exercise_id=squat)) == (days_ago(5), [["225×5"]])


def test_sessions_with_no_set_of_the_exercise_are_walked_past(client: TestClient) -> None:
    Routine(client, A=[]).engage()
    logged(client, days_ago(6), Squat=[a_set(5, "200")])
    logged(client, days_ago(4), Bench=[a_set(5, "135")])  # no Line of it
    logged(client, days_ago(2), Bench=[a_set(5, "140")], Squat=[])  # only an empty Line of it

    assert shown(last_time(client, exercise_id=exercise_id(client, "Squat"))) == (days_ago(6), [["200×5"]])


def on_day(client: TestClient, routine: Routine, day: str, date: str, **lines: list[dict[str, Any]]) -> None:
    """A Session on `date` on this Day of the Routine, with extra Lines by Exercise name."""
    routine.engage()
    started(
        client,
        date,
        day_id=routine.day[day],
        lines=[{"name": name, "sets": sets} for name, sets in lines.items()],
    )


def test_only_earlier_sessions_on_the_same_day_count(client: TestClient) -> None:
    naturals = Routine(client, "Naturals", **{"Day 2": [], "Day 4": []})
    on_day(client, naturals, "Day 4", days_ago(9), Raise=[a_set(12, "15")])
    on_day(client, naturals, "Day 2", days_ago(5), Raise=[a_set(12, "25")])
    on_day(client, naturals, "Day 4", days_ago(4), Raise=[a_set(12, "20")])
    on_day(client, naturals, "Day 2", days_ago(1), Raise=[a_set(12, "30")])
    raise_ = exercise_id(client, "Raise")

    # Day 2 is more recent, but Day 4 compares with Day 4.
    day4 = last_time(client, day_id=naturals.day["Day 4"], exercise_id=raise_)
    assert shown(day4) == (days_ago(4), [["20×12"]])
    assert day4["prefill"] == {"reps": 12, "weight": "20"}
    assert set(day4["last_time"]) == {"date", "lines"}
    assert shown(last_time(client, day_id=naturals.day["Day 2"], exercise_id=raise_)) == (days_ago(1), [["30×12"]])
    # Walking back within the Day.
    assert shown(last_time(client, days_ago(4), day_id=naturals.day["Day 4"], exercise_id=raise_)) == (
        days_ago(9),
        [["15×12"]],
    )


def test_other_routines_do_not_count_and_a_day_not_yet_logged_has_nothing(client: TestClient) -> None:
    other = Routine(client, "Other", Full=[])
    on_day(client, other, "Full", days_ago(3), Raise=[a_set(10, "40")])
    naturals = Routine(client, "Naturals", **{"Day 4": []})
    raise_ = exercise_id(client, "Raise")

    answer = last_time(client, day_id=naturals.day["Day 4"], exercise_id=raise_)
    assert answer == {"exercise_id": raise_, "last_time": None, "prefill": None}
    assert shown(last_time(client, day_id=other.day["Full"], exercise_id=raise_)) == (days_ago(3), [["40×10"]])


def test_a_duplicated_day_starts_with_no_last_time(client: TestClient) -> None:
    naturals = Routine(client, "Naturals", **{"Day 4": []})
    on_day(client, naturals, "Day 4", days_ago(3), Raise=[a_set()])
    copy = ok(
        client.post(f"/api/days/{naturals.day['Day 4']}/duplicate", json={"routine_id": naturals.id, "name": "Day 5"}),
        201,
    )["days"][-1]["id"]
    assert last_time(client, day_id=copy, exercise_id=exercise_id(client, "Raise"))["last_time"] is None


def test_the_day_is_followed_through_rename_and_change_day(client: TestClient) -> None:
    naturals = Routine(client, "Naturals", **{"Day 2": [], "Day 4": []})
    on_day(client, naturals, "Day 2", days_ago(3), Raise=[a_set(12, "25")])
    raise_ = exercise_id(client, "Raise")
    day2, day4 = naturals.day["Day 2"], naturals.day["Day 4"]

    ok(client.patch(f"/api/days/{day2}", json={"name": "Shoulders"}))
    assert shown(last_time(client, day_id=day2, exercise_id=raise_)) == (days_ago(3), [["25×12"]])

    # Change-Day: the earlier Session now counts under its new Day, and no longer under its old one.
    session = on(client, days_ago(3))
    assert session is not None
    ok(
        client.put(
            f"/api/sessions/{session['id']}",
            json={"version": session["version"], "day_id": day4, "lines": post_state(session)},
        )
    )
    assert shown(last_time(client, day_id=day4, exercise_id=raise_)) == (days_ago(3), [["25×12"]])
    assert last_time(client, day_id=day2, exercise_id=raise_)["last_time"] is None


def test_the_day_must_be_named_and_exist(client: TestClient) -> None:
    Routine(client, A=[]).engage()
    logged(client, days_ago(2), Squat=[a_set()])
    params: dict[str, str | int] = {"before": TODAY.isoformat(), "exercise_id": exercise_id(client, "Squat")}
    refused(client.get("/api/last-time", params=params), 422, "invalid_request")
    refused(client.get("/api/last-time", params={**params, "day_id": 999}), 404, "not_found")
    refused(client.get("/api/last-time", params={**params, "day_id": 2**40}), 404, "not_found")


def test_every_set_in_recorded_order_grouped_by_line_with_warmups_and_notes(client: TestClient) -> None:
    Routine(client, A=[]).engage()
    session = logged(
        client,
        days_ago(3),
        Squat=[a_set(8, "135", warmup=True), a_set(5, "225", note="grindy")],
        Bench=[a_set(5, "135")],
        Squat_2=[a_set(10, "185"), a_set(10, "185", note="paused")],
    )
    # Reorder within a Line after the fact: the recorded order is the Line's order now.
    lines = post_state(session)
    lines[0]["sets"].reverse()
    ok(write(client, session, lines))

    answer = last_time(client, exercise_id=exercise_id(client, "Squat"))
    assert shown(answer) == (days_ago(3), [["225×5+grindy", "135×8w"], ["185×10", "185×10+paused"]])
    assert set(answer["last_time"]["lines"][0]["sets"][0]) == {"id", "reps", "weight", "warmup", "note"}


def test_nothing_earlier_answers_null_with_no_prefill(client: TestClient) -> None:
    Routine(client, A=[]).engage()
    logged(client, TODAY.isoformat(), Squat=[a_set()])

    assert last_time(client, exercise_id=exercise_id(client, "Squat")) == {
        "exercise_id": exercise_id(client, "Squat"),
        "last_time": None,
        "prefill": None,
    }


def test_prefill_is_last_times_first_working_set(client: TestClient) -> None:
    Routine(client, A=[]).engage()
    logged(
        client,
        days_ago(2),
        Squat=[a_set(10, "45", warmup=True)],
        Squat_2=[a_set(8, "135", warmup=True), a_set(5, "225", note="top"), a_set(5, "205")],
    )

    assert last_time(client, exercise_id=exercise_id(client, "Squat"))["prefill"] == {"reps": 5, "weight": "225"}


def test_prefill_is_last_times_first_set_when_it_has_no_working_set(client: TestClient) -> None:
    Routine(client, A=[]).engage()
    logged(client, days_ago(2), Squat=[a_set(10, "45", warmup=True), a_set(8, "95", warmup=True)])

    assert last_time(client, exercise_id=exercise_id(client, "Squat"))["prefill"] == {"reps": 10, "weight": "45"}


def test_last_time_follows_the_exercise_through_rename_and_retire(client: TestClient) -> None:
    Routine(client, A=[]).engage()
    logged(client, days_ago(2), Squat=[a_set(5, "225")])
    squat = exercise_id(client, "Squat")
    ok(client.patch(f"/api/exercises/{squat}", json={"name": "Back Squat", "retired": True}))

    assert shown(last_time(client, exercise_id=squat)) == (days_ago(2), [["225×5"]])
    assert last_time(client, name="back  squat")["exercise_id"] == squat


def test_last_time_is_computed_live_from_current_data(client: TestClient) -> None:
    Routine(client, A=[]).engage()
    older = logged(client, days_ago(4), Squat=[a_set(5, "200")])
    newer = logged(client, days_ago(2), Squat=[a_set(5, "225")])
    squat = exercise_id(client, "Squat")

    lines = post_state(newer)
    lines[0]["sets"][0]["weight"] = "230"
    ok(write(client, newer, lines))
    assert shown(last_time(client, exercise_id=squat)) == (days_ago(2), [["230×5"]])

    assert client.delete(f"/api/sessions/{newer['id']}").status_code == 204
    assert shown(last_time(client, exercise_id=squat)) == (days_ago(4), [["200×5"]])

    ok(write(client, older, [{"id": older["lines"][0]["id"], "sets": []}, {"name": "Bench", "sets": [a_set()]}]))
    assert last_time(client, exercise_id=squat)["last_time"] is None


def test_skips_are_ignored(client: TestClient) -> None:
    ppl = Routine(client, A=[])
    ppl.engage()
    logged(client, days_ago(3), Squat=[a_set(5, "225")])
    now = ok(client.get("/api/up-next"))
    ok(
        client.post(
            "/api/skips",
            json={
                "routine_id": ppl.id,
                "turn_id": now["suggestion"]["turn_id"],
                "date": days_ago(1),
                "today": TODAY.isoformat(),
            },
        ),
        201,
    )

    assert shown(last_time(client, exercise_id=exercise_id(client, "Squat"))) == (days_ago(3), [["225×5"]])


def test_an_exercise_can_be_named_as_typed(client: TestClient) -> None:
    Routine(client, A=[]).engage()
    logged(client, days_ago(2), Squat=[a_set(5, "225")])

    answer = last_time(client, name="  squat ")
    assert answer["exercise_id"] == exercise_id(client, "Squat")
    assert shown(answer) == (days_ago(2), [["225×5"]])
    # A name no Exercise has yet has no history.
    assert last_time(client, name="Lunge") == {"exercise_id": None, "last_time": None, "prefill": None}
    assert on(client, days_ago(2)) is not None


def test_the_exercise_is_named_by_id_or_by_name_not_both(client: TestClient) -> None:
    Routine(client, A=[]).engage()
    logged(client, days_ago(2), Squat=[a_set()])
    squat = exercise_id(client, "Squat")
    day = up_next(client)["suggestion"]["day_id"]

    params: dict[str, str | int] = {"before": TODAY.isoformat(), "day_id": day}
    refused(client.get("/api/last-time", params=params), 422, "invalid_request")
    both: dict[str, str | int] = {**params, "exercise_id": squat, "name": "Squat"}
    refused(client.get("/api/last-time", params=both), 422, "invalid_request")
    refused(client.get("/api/last-time", params={**params, "exercise_id": 999}), 404, "not_found")
    refused(client.get("/api/last-time", params={**params, "exercise_id": 2**40}), 404, "not_found")
    refused(client.get("/api/last-time", params={"exercise_id": squat, "day_id": day}), 422, "invalid_request")
