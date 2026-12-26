"""Database tables."""
import uuid
from datetime import date, datetime, timezone

from sqlalchemy import (
    JSON, Boolean, Date, DateTime, Float, ForeignKey, Index, Integer, String, Text, UniqueConstraint,
)
from sqlalchemy.orm import Mapped, mapped_column

from database import Base


def new_id() -> str:
    return str(uuid.uuid4())


def utc_now() -> datetime:
    return datetime.now(timezone.utc)


class Player(Base):
    __tablename__ = "players"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_id)
    display_name: Mapped[str] = mapped_column(String(24))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utc_now)


class Question(Base):
    __tablename__ = "questions"
    __table_args__ = (Index("ix_questions_pick", "track", "level", "difficulty"),)

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    track: Mapped[str] = mapped_column(String(16))  # python, hr, dsa, sales, or common
    level: Mapped[int] = mapped_column(Integer)  # 1 HR, 2 Technical, 3 Manager, 4 Salary
    difficulty: Mapped[str] = mapped_column(String(16))  # fresher, mid, senior, or any
    question: Mapped[str] = mapped_column(Text, unique=True)  # makes seeding idempotent
    options: Mapped[list[str]] = mapped_column(JSON)
    correct_index: Mapped[int] = mapped_column(Integer)
    tip: Mapped[str] = mapped_column(Text)
    active: Mapped[bool] = mapped_column(Boolean, default=True)


class GameSession(Base):
    __tablename__ = "game_sessions"
    __table_args__ = (
        # One Daily Challenge attempt per player per day. NULLs never clash,
        # so normal games are not limited.
        UniqueConstraint("player_id", "daily_date", name="uq_one_daily_per_player"),
        Index("ix_sessions_board", "mode", "daily_date", "score"),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=new_id)
    player_id: Mapped[str] = mapped_column(ForeignKey("players.id"), index=True)
    track: Mapped[str] = mapped_column(String(16))
    difficulty: Mapped[str] = mapped_column(String(16))
    mode: Mapped[str] = mapped_column(String(8))
    score: Mapped[int] = mapped_column(Integer, default=0)
    confidence: Mapped[int] = mapped_column(Integer, default=70)
    correct_count: Mapped[int] = mapped_column(Integer, default=0)
    total_count: Mapped[int] = mapped_column(Integer, default=0)  # questions answered so far
    offer_lpa: Mapped[float | None] = mapped_column(Float)
    title: Mapped[str | None] = mapped_column(String(24))
    started_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utc_now)
    finished_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    # The fixed question order for this game, plus the day for daily games.
    question_ids: Mapped[list[int]] = mapped_column(JSON)
    daily_date: Mapped[date | None] = mapped_column(Date)


class Answer(Base):
    __tablename__ = "answers"
    __table_args__ = (UniqueConstraint("session_id", "question_id", name="uq_one_answer"),)

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    session_id: Mapped[str] = mapped_column(ForeignKey("game_sessions.id"), index=True)
    question_id: Mapped[int] = mapped_column(ForeignKey("questions.id"))
    selected_index: Mapped[int | None] = mapped_column(Integer)  # NULL means time ran out
    is_correct: Mapped[bool] = mapped_column(Boolean)
    time_taken_ms: Mapped[int] = mapped_column(Integer)


class DailyChallenge(Base):
    __tablename__ = "daily_challenges"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    date: Mapped[date] = mapped_column(Date, unique=True)
    question_ids: Mapped[list[int]] = mapped_column(JSON)
