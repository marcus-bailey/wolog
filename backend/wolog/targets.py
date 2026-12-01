"""Targets (spec §4.3): an optional plan on a Line of Sets, Reps and Weight.

A Target belongs to a Day Line and is copied onto the Session Line at the Snapshot, so later edits
never change a Session. Reps make the Target, as a minimum and a maximum (equal for one number);
Sets and Weight are optional. Weight is lb as typed, under the same rule as a Set's.
"""

import re
from decimal import Decimal

from fastapi import status
from pydantic import BaseModel
from sqlalchemy import Numeric
from sqlalchemy.orm import Mapped, mapped_column

from wolog.db import MAX_ID
from wolog.refusals import Refusal

WEIGHT = re.compile(r"\d{1,6}(\.\d{1,3})?")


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
    """The Target's columns, on a Day Line and a Session Line. All null: no Target."""

    target_sets: Mapped[int | None]
    target_reps_min: Mapped[int | None]
    target_reps_max: Mapped[int | None]
    target_weight: Mapped[Decimal | None] = mapped_column(Numeric())


class TargetIn(BaseModel):
    """`reps_max` defaults to `reps_min`. `weight` is a decimal string in lb, as typed."""

    sets: int | None = None
    reps_min: int
    reps_max: int | None = None
    weight: str | None = None


class TargetOut(BaseModel):
    sets: int | None
    reps_min: int
    reps_max: int
    weight: str | None


def _whole(value: int, field: str, code: str) -> None:
    if not 1 <= value <= MAX_ID:
        raise Refusal(status.HTTP_422_UNPROCESSABLE_CONTENT, code, f"{field} must be a whole number above 0.")


def write(row: TargetColumns, target: TargetIn | None) -> None:
    """Set the row's Target to this one (None clears it), or refuse naming the field that is wrong."""
    if target is None:
        row.target_sets = row.target_reps_min = row.target_reps_max = None
        row.target_weight = None
        return
    reps_max = target.reps_min if target.reps_max is None else target.reps_max
    if target.sets is not None:
        _whole(target.sets, "Sets", "sets_invalid")
    _whole(target.reps_min, "Reps", "reps_invalid")
    _whole(reps_max, "Reps", "reps_invalid")
    if reps_max < target.reps_min:
        raise Refusal(
            status.HTTP_422_UNPROCESSABLE_CONTENT,
            "reps_invalid",
            "The most Reps can’t be fewer than the fewest, like 8–10.",
        )
    weight = None if target.weight is None or not target.weight.strip() else parse_weight(target.weight)
    row.target_sets, row.target_reps_min, row.target_reps_max = target.sets, target.reps_min, reps_max
    row.target_weight = weight


def copy(source: TargetColumns, to: TargetColumns) -> None:
    to.target_sets, to.target_reps_min, to.target_reps_max = (
        source.target_sets,
        source.target_reps_min,
        source.target_reps_max,
    )
    to.target_weight = source.target_weight


def out(row: TargetColumns) -> TargetOut | None:
    if row.target_reps_min is None or row.target_reps_max is None:
        return None
    return TargetOut(
        sets=row.target_sets,
        reps_min=row.target_reps_min,
        reps_max=row.target_reps_max,
        weight=None if row.target_weight is None else str(row.target_weight),
    )
