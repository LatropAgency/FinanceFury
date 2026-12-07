"""add user credentials table

Revision ID: 3f8a2b1c4d5e
Revises: 8d97a135c5ae
Create Date: 2026-12-07

"""
from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op

# revision identifiers, used by Alembic.
revision: str = "3f8a2b1c4d5e"
down_revision: Union[str, None] = "8d97a135c5ae"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.create_table(
        "user_credentials",
        sa.Column("id", sa.UUID(as_uuid=False), nullable=False),
        sa.Column(
            "provider",
            sa.Enum("google_drive", name="user_credentials_type"),
            nullable=False,
        ),
        sa.Column("user_id", sa.String(length=255), nullable=True),
        sa.Column("access_token_enc", sa.Text(), nullable=True),
        sa.Column("refresh_token_enc", sa.Text(), nullable=True),
        sa.Column(
            "expires_at", sa.DateTime(timezone=True), nullable=True
        ),
        sa.Column("scope", sa.String(length=500), nullable=True),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.func.now(),
            nullable=False,
        ),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=True),
        sa.PrimaryKeyConstraint("id", name=None),
    )


def downgrade() -> None:
    op.drop_table("user_credentials")
    op.execute("DROP TYPE IF EXISTS user_credentials_type")
