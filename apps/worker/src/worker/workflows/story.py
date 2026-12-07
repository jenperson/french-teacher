"""Workflow worker for French Teacher.

Runs the `french-teacher-story` workflow: generate a story with the story
agent (which must verify >=50% word-bank coverage via a tool call), then save
the result as a reading. The API module starts executions and reads status
from the shared Postgres database.

Run locally:  uv run mistral workflows worker   (or the CLI equivalent)
Deploy:       mistral deploy
"""

import os
from datetime import datetime, timedelta, timezone

import mistralai.workflows as workflows
from sqlalchemy import create_engine, select
from sqlalchemy.orm import Session

from ..story_agent import AgentError, StoryAgentRunner

DATABASE_URL = os.environ.get(
    "DATABASE_URL",
    "postgresql+psycopg://postgres:postgres@localhost:5432/french_teacher",
).replace("postgresql+asyncpg://", "postgresql+psycopg://")


@workflows.activity(start_to_close_timeout=timedelta(minutes=10), retry_policy_max_attempts=3)
async def generate_story_activity(payload: dict) -> dict:
    runner = StoryAgentRunner(os.environ.get("MISTRAL_API_KEY"))
    result = runner.generate(
        bank=payload["bank"],
        selected_words=payload.get("selectedWords", []),
        selected_categories=payload.get("selectedCategories", []),
        theme=payload.get("theme"),
        target=int(payload.get("targetPercent") or 50),
        length=payload.get("length") or "medium",
    )
    if not result.get("story"):
        raise AgentError("Story agent returned an empty story")
    return result


@workflows.activity(start_to_close_timeout=timedelta(minutes=2), retry_policy_max_attempts=3)
async def save_story_activity(story_id: str, name: str, result: dict) -> dict:
    from sqlalchemy.orm import DeclarativeBase, Mapped, mapped_column
    from sqlalchemy import String, Text, Integer, DateTime

    engine = create_engine(DATABASE_URL, pool_pre_ping=True)

    class Base(DeclarativeBase):
        pass

    class Story(Base):
        __tablename__ = "stories"
        id: Mapped[str] = mapped_column(String(36), primary_key=True)
        status: Mapped[str] = mapped_column(String(32))
        title: Mapped[str | None] = mapped_column(String(512), nullable=True)
        text: Mapped[str | None] = mapped_column(Text, nullable=True)
        bank_coverage_percent: Mapped[int | None] = mapped_column(Integer, nullable=True)
        reading_id: Mapped[str | None] = mapped_column(String(36), nullable=True)
        error: Mapped[str | None] = mapped_column(Text, nullable=True)
        finished_at: Mapped[datetime | None] = mapped_column(DateTime, nullable=True)

    class Reading(Base):
        __tablename__ = "readings"
        id: Mapped[str] = mapped_column(String(36), primary_key=True)
        name: Mapped[str] = mapped_column(String(512))
        text: Mapped[str] = mapped_column(Text)
        created_at: Mapped[datetime] = mapped_column(DateTime, default=lambda: datetime.now(timezone.utc))
        updated_at: Mapped[datetime] = mapped_column(DateTime, default=lambda: datetime.now(timezone.utc))

    import uuid

    text = f"{result.get('title') or name}\n\n{result['story']}".strip()
    with Session(engine) as session:
        story = session.get(Story, story_id)
        if story is None:
            # Deleted while it was being written: don't leave an orphan reading behind.
            return {"readingId": None, "bankCoveragePercent": result.get("bankCoveragePercent"), "deleted": True}
        reading = Reading(id=str(uuid.uuid4()), name=name, text=text)
        session.add(reading)
        story.status = "completed"
        story.title = result.get("title")
        story.text = text
        story.bank_coverage_percent = result.get("bankCoveragePercent")
        story.reading_id = reading.id
        story.finished_at = datetime.now(timezone.utc)
        session.commit()
        return {"readingId": reading.id, "bankCoveragePercent": story.bank_coverage_percent}


@workflows.activity(start_to_close_timeout=timedelta(minutes=2), retry_policy_max_attempts=3)
async def fail_story_activity(story_id: str, error: str) -> None:
    from sqlalchemy import String, Text, DateTime, create_engine
    from sqlalchemy.orm import DeclarativeBase, Mapped, Session, mapped_column

    engine = create_engine(DATABASE_URL, pool_pre_ping=True)

    class Base(DeclarativeBase):
        pass

    class Story(Base):
        __tablename__ = "stories"
        id: Mapped[str] = mapped_column(String(36), primary_key=True)
        status: Mapped[str] = mapped_column(String(32))
        error: Mapped[str | None] = mapped_column(Text, nullable=True)
        finished_at: Mapped[datetime | None] = mapped_column(DateTime, nullable=True)

    with Session(engine) as session:
        story = session.get(Story, story_id)
        if story is not None:
            story.status = "failed"
            story.error = error[:2000]
            story.finished_at = datetime.now(timezone.utc)
            session.commit()


@workflows.workflow.define(name="french-teacher-story", execution_timeout=timedelta(minutes=30))
class FrenchTeacherStoryWorkflow:
    @workflows.workflow.entrypoint
    async def run(
        self,
        storyId: str,
        name: str,
        bank: list,
        selectedWords: list | None = None,
        selectedCategories: list | None = None,
        theme: str | None = None,
        targetPercent: int = 50,
        length: str = "medium",
    ) -> dict:
        payload = {
            "bank": bank,
            "selectedWords": selectedWords or [],
            "selectedCategories": selectedCategories or [],
            "theme": theme,
            "targetPercent": targetPercent,
            "length": length,
        }
        try:
            result = await generate_story_activity(payload)
            saved = await save_story_activity(storyId, name, result)
            return {"status": "completed", **saved}
        except Exception as exc:
            # Activity failures arrive wrapped ("Activity task failed"); record the underlying reason.
            root = exc
            while getattr(root, "cause", None) is not None:
                root = root.cause
            await fail_story_activity(storyId, str(root) or str(exc))
            raise
