"""Cues (spec §4.3): optional free text on a Line saying how to perform it.

A Cue belongs to a Day Line and is copied onto the Session Line at the Snapshot, so later edits never
change a Session. It is part of the plan; a Set's Note records how that Set went. Trimmed, with its
line breaks kept; blank means none.
"""

from fastapi import status
from pydantic import BaseModel
from sqlalchemy import Text
from sqlalchemy.orm import Mapped, mapped_column

from wolog.refusals import Refusal

MAX_CUE = 1000


class CueColumn:
    """On a Day Line and a Session Line: its Cue, or null for none."""

    cue: Mapped[str | None] = mapped_column(Text())


class CueIn(BaseModel):
    """The Cue as typed. Blank clears it."""

    text: str


def valid(raw: str) -> str | None:
    """The Cue to store: trimmed, line endings as \\n; None when blank. Refused when too long."""
    text = raw.replace("\r\n", "\n").replace("\r", "\n").strip()
    if len(text) > MAX_CUE:
        raise Refusal(
            status.HTTP_422_UNPROCESSABLE_CONTENT, "cue_too_long", f"A Cue can be at most {MAX_CUE} characters."
        )
    return text or None
