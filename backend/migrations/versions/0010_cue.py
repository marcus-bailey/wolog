"""Cues: optional free text on a Day Line saying how to perform it, copied onto the Session Line at
the Snapshot. Trimmed; blank means none; at most 1000 characters.

Revision ID: 0010
Revises: 0009
"""

import sqlalchemy as sa
from alembic import op

revision = "0010"
down_revision = "0009"
branch_labels = None
depends_on = None

TABLES = ("day_line", "session_line")


def upgrade() -> None:
    for table in TABLES:
        op.add_column(table, sa.Column("cue", sa.Text(), nullable=True))
        op.create_check_constraint(f"{table}_cue_shape", table, "cue <> '' and char_length(cue) <= 1000")


def downgrade() -> None:
    for table in TABLES:
        op.drop_constraint(f"{table}_cue_shape", table)
        op.drop_column(table, "cue")
