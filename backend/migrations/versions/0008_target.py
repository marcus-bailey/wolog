"""Targets: an optional plan on a Day Line of Sets, Reps (a minimum and a maximum) and Weight, copied
onto the Session Line at the Snapshot.

Reps make the Target: with no Reps there are no Sets or Weight either. Sets ≥ 1, 1 ≤ min ≤ max, and a
Weight ≥ 0 stored as typed, like a Set's.

Revision ID: 0008
Revises: 0007
"""

import sqlalchemy as sa
from alembic import op

revision = "0008"
down_revision = "0007"
branch_labels = None
depends_on = None

TABLES = ("day_line", "session_line")


def upgrade() -> None:
    for table in TABLES:
        op.add_column(table, sa.Column("target_sets", sa.Integer(), nullable=True))
        op.add_column(table, sa.Column("target_reps_min", sa.Integer(), nullable=True))
        op.add_column(table, sa.Column("target_reps_max", sa.Integer(), nullable=True))
        op.add_column(table, sa.Column("target_weight", sa.Numeric(), nullable=True))
        op.create_check_constraint(
            f"{table}_target_shape",
            table,
            "(target_reps_min is null) = (target_reps_max is null)"
            " and (target_reps_min is not null or (target_sets is null and target_weight is null))",
        )
        op.create_check_constraint(
            f"{table}_target_values",
            table,
            "target_sets >= 1 and target_reps_min >= 1 and target_reps_max >= target_reps_min and target_weight >= 0",
        )


def downgrade() -> None:
    for table in TABLES:
        op.drop_constraint(f"{table}_target_values", table)
        op.drop_constraint(f"{table}_target_shape", table)
        for column in ("target_weight", "target_reps_max", "target_reps_min", "target_sets"):
            op.drop_column(table, column)
