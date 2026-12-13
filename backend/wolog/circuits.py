"""Circuits (spec §4.3, §4.5): a run of adjacent Lines done in rounds, one Set of each in turn.

A Line's `joined` puts it in the same Circuit as the Line before it. So a Circuit is always a run of
adjacent Lines, at least two long, and a Line is in at most one. The first Line joins nothing.

Writes give `joined` for each Line as the screen has it. A Line written without it keeps its Circuit
where it still sits right after another Line of that Circuit, and is otherwise in none: so removing a
Line closes the gap, and a Circuit left with one Line is no Circuit.
"""

from collections.abc import Sequence

from fastapi import status
from sqlalchemy import false
from sqlalchemy.orm import Mapped, mapped_column

from wolog.refusals import Refusal


class CircuitColumn:
    """On a Day Line and a Session Line: in the same Circuit as the Line before it."""

    joined: Mapped[bool] = mapped_column(server_default=false(), default=False)


def keys(lines: Sequence[CircuitColumn]) -> list[int | None]:
    """Which Circuit each Line (in order) is in, as the index of its first Line; None for none."""
    found: list[int | None] = []
    for i, line in enumerate(lines):
        if i + 1 < len(lines) and lines[i + 1].joined and not line.joined:
            found.append(i)
        elif line.joined and i > 0:
            found.append(found[i - 1])
        else:
            found.append(None)
    return found


def resolve(wanted: Sequence[bool | None], kept: Sequence[object | None]) -> list[bool]:
    """The `joined` of each Line in its new order. `wanted` is what the write says (None: not said);
    `kept` is the Circuit each Line was in before (any key; None for none, and for a new Line).
    Refused if the first Line is said to join."""
    if wanted and wanted[0]:
        raise Refusal(
            status.HTTP_422_UNPROCESSABLE_CONTENT,
            "circuit_invalid",
            "The first Line has no Line before it to join in a Circuit.",
        )
    return [
        w if w is not None else (i > 0 and kept[i] is not None and kept[i] == kept[i - 1]) for i, w in enumerate(wanted)
    ]
