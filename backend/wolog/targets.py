"""Targets (spec §4.3): an optional plan on a Line of its Working Sets, in one or more steps.

Each step has Sets, Reps (a minimum and a maximum, equal for one number) and an optional Weight, in
lb as typed under the same rule as a Set's. Every step but the last needs a Sets count, so it is
clear where each step ends; the last may leave it out. A one-step Target is the plain Target, shown
as `3 × 8–10 @ 135`; steps read `2 × 12 @ 30, 1 × 6–8 @ 50`.

A Target belongs to a Day Line and is copied onto the Session Line at the Snapshot, so later edits
never change a Session. It is stored whole, as a JSON array of steps.
"""

import re
from decimal import Decimal
from typing import Any

from fastapi import status
from pydantic import BaseModel
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Mapped, mapped_column

from wolog.db import MAX_ID
from wolog.refusals import Refusal

WEIGHT = re.compile(r"\d{1,6}(\.\d{1,3})?")
MAX_STEPS = 20


def parse_weight(raw: str) -> Decimal:
    """The Weight as typed ("135", "22.5"), or a refusal."""
    typed = raw.strip()
    if not WEIGHT.fullmatch(typed):
        raise Refusal(
            status.HTTP_422_UNPROCESSABLE_CONTENT,
            "weight_invalid",
            "Weight must be a number of pounds, 0 or more, like 135 or 22.5.",
        )
    return Decimal(typed)


class TargetColumns:
    """The Target, on a Day Line and a Session Line: its steps, as stored; null for no Target."""

    target: Mapped[list[dict[str, Any]] | None] = mapped_column(JSONB(none_as_null=True))


class StepIn(BaseModel):
    """`reps_max` defaults to `reps_min`. `weight` is a decimal string in lb, as typed; blank is none."""

    sets: int | None = None
    reps_min: int
    reps_max: int | None = None
    weight: str | None = None


class TargetIn(BaseModel):
    """The Target's steps, in order: at least one."""

    steps: list[StepIn]


class StepOut(BaseModel):
    sets: int | None
    reps_min: int
    reps_max: int
    weight: str | None


class TargetOut(BaseModel):
    steps: list[StepOut]


def _refuse(code: str, message: str, step: int, steps: int) -> Refusal:
    """A refusal naming the field, and the step when there are several."""
    where = f"Step {step}: " if steps > 1 else ""
    return Refusal(status.HTTP_422_UNPROCESSABLE_CONTENT, code, where + message)


def _step(step: StepIn, n: int, steps: int) -> dict[str, Any]:
    """The step to store, or a refusal naming the step and the field."""

    def whole(value: int, field: str, code: str) -> None:
        if not 1 <= value <= MAX_ID:
            raise _refuse(code, f"{field} must be a whole number above 0.", n, steps)

    reps_max = step.reps_min if step.reps_max is None else step.reps_max
    if step.sets is not None:
        whole(step.sets, "Sets", "sets_invalid")
    elif n < steps:
        raise _refuse("sets_invalid", "Sets needs a number: only the last step may leave it out.", n, steps)
    whole(step.reps_min, "Reps", "reps_invalid")
    whole(reps_max, "Reps", "reps_invalid")
    if reps_max < step.reps_min:
        raise _refuse("reps_invalid", "The most Reps can’t be fewer than the fewest, like 8–10.", n, steps)
    try:
        weight = None if step.weight is None or not step.weight.strip() else str(parse_weight(step.weight))
    except Refusal as refusal:
        raise _refuse(refusal.code, refusal.message, n, steps) from None
    return {"sets": step.sets, "reps_min": step.reps_min, "reps_max": reps_max, "weight": weight}


def write(row: TargetColumns, target: TargetIn | None) -> None:
    """Set the row's Target to this one (None clears it), or refuse naming the step and field."""
    if target is None:
        row.target = None
        return
    if not 1 <= len(target.steps) <= MAX_STEPS:
        raise Refusal(
            status.HTTP_422_UNPROCESSABLE_CONTENT,
            "steps_invalid",
            f"A Target has 1 to {MAX_STEPS} steps.",
        )
    row.target = [_step(step, n, len(target.steps)) for n, step in enumerate(target.steps, start=1)]


def copy(source: TargetColumns, to: TargetColumns) -> None:
    to.target = None if source.target is None else [dict(step) for step in source.target]


def out(row: TargetColumns) -> TargetOut | None:
    if row.target is None:
        return None
    return TargetOut(steps=[StepOut(**step) for step in row.target])
