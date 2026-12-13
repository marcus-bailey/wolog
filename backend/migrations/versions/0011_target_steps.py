"""Targets in steps: a Target plans a Line's Working Sets as an ordered list of steps, each with its
own Sets, Reps and Weight. One `target` column (a JSON array of steps) replaces the four Target
columns; every existing Target becomes a one-step Target, unchanged.

The API validates each step (spec §4.3); the database checks the shape: an array of 1 to 20 steps.

Revision ID: 0011
Revises: 0010
"""

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision = "0011"
down_revision = "0010"
branch_labels = None
depends_on = None

TABLES = ("day_line", "session_line")
OLD = ("target_sets", "target_reps_min", "target_reps_max", "target_weight")


def upgrade() -> None:
    for table in TABLES:
        op.add_column(table, sa.Column("target", postgresql.JSONB(), nullable=True))
        op.execute(
            f"""
            update {table} set target = jsonb_build_array(jsonb_build_object(
                'sets', target_sets, 'reps_min', target_reps_min, 'reps_max', target_reps_max,
                'weight', target_weight::text))
            where target_reps_min is not null
            """
        )
        op.create_check_constraint(
            f"{table}_target_steps",
            table,
            "jsonb_typeof(target) = 'array' and jsonb_array_length(target) between 1 and 20",
        )
        op.drop_constraint(f"{table}_target_values", table)
        op.drop_constraint(f"{table}_target_shape", table)
        for column in OLD:
            op.drop_column(table, column)


def downgrade() -> None:
    """Back to one Target per Line: a stepped Target keeps only its first step."""
    for table in TABLES:
        op.add_column(table, sa.Column("target_sets", sa.Integer(), nullable=True))
        op.add_column(table, sa.Column("target_reps_min", sa.Integer(), nullable=True))
        op.add_column(table, sa.Column("target_reps_max", sa.Integer(), nullable=True))
        op.add_column(table, sa.Column("target_weight", sa.Numeric(), nullable=True))
        op.execute(
            f"""
            update {table} set
                target_sets = (target->0->>'sets')::int,
                target_reps_min = (target->0->>'reps_min')::int,
                target_reps_max = (target->0->>'reps_max')::int,
                target_weight = (target->0->>'weight')::numeric
            where target is not null
            """
        )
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
        op.drop_constraint(f"{table}_target_steps", table)
        op.drop_column(table, "target")
