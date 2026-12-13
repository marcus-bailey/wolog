"""Circuits: a run of adjacent Lines done in rounds. A Line's `joined` puts it in the same Circuit as
the Line before it, so a Circuit is always adjacent and at least two Lines long. The first Line of a
Day or Session joins nothing.

Revision ID: 0009
Revises: 0008
"""

import sqlalchemy as sa
from alembic import op

revision = "0009"
down_revision = "0008"
branch_labels = None
depends_on = None

TABLES = ("day_line", "session_line")


def upgrade() -> None:
    for table in TABLES:
        op.add_column(table, sa.Column("joined", sa.Boolean(), server_default=sa.false(), nullable=False))
        op.create_check_constraint(f"{table}_first_not_joined", table, "position > 0 or not joined")


def downgrade() -> None:
    for table in TABLES:
        op.drop_constraint(f"{table}_first_not_joined", table)
        op.drop_column(table, "joined")
