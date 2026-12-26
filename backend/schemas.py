"""Request and response shapes."""
import unicodedata
from datetime import date, datetime
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

Track = Literal["python", "hr", "dsa", "sales"]
Difficulty = Literal["fresher", "mid", "senior"]
Mode = Literal["normal", "daily"]


class PlayerIn(BaseModel):
    display_name: str | None = Field(default=None, max_length=60)
    player_id: str | None = Field(default=None, max_length=36)  # send it to rename yourself

    @field_validator("display_name")
    @classmethod
    def clean_name(cls, value: str | None) -> str | None:
        if value is None:
            return None
        # Drop control and invisible formatting characters, then squeeze spaces.
        visible = "".join(" " if c.isspace() else c for c in value
                          if c.isspace() or unicodedata.category(c) not in ("Cc", "Cf", "Cs", "Co"))
        name = " ".join(visible.split())
        if len(name) > 24:
            raise ValueError("Name can have at most 24 characters")
        return name or None


class PlayerOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: str
    display_name: str
    created_at: datetime


class QuestionOut(BaseModel):
    """What the player may see. The correct index and tip are left out on purpose."""
    model_config = ConfigDict(from_attributes=True)
    id: int
    track: str
    level: int
    difficulty: str
    question: str
    options: list[str]


class SessionIn(BaseModel):
    player_id: str = Field(min_length=1, max_length=36)
    track: Track | None = None
    difficulty: Difficulty | None = None
    mode: Mode = "normal"

    @model_validator(mode="after")
    def normal_needs_role(self):
        if self.mode == "normal" and (self.track is None or self.difficulty is None):
            raise ValueError("track and difficulty are required for a normal game")
        return self


class SessionOut(BaseModel):
    id: str
    mode: Mode
    track: str
    difficulty: str
    score: int
    confidence: int
    level: int
    total_questions: int
    answered_count: int
    correct_count: int
    question_ids: list[int]  # the current question set
    questions: list[QuestionOut]


class AnswerIn(BaseModel):
    question_id: int
    selected_index: int | None = Field(default=None, ge=0, le=3)  # null means timeout
    time_taken_ms: int = Field(ge=0, le=3_600_000)


class AnswerOut(BaseModel):
    is_correct: bool
    timed_out: bool
    correct_index: int
    tip: str
    points: int
    score: int
    confidence: int
    status: Literal["playing", "rejected", "completed"]
    projected_offer_lpa: float
    next_questions: list[QuestionOut]  # filled when the next level opens


class FinishOut(BaseModel):
    score: int
    accuracy: int
    correct_count: int
    total_count: int
    offer_lpa: float
    title: str
    rejected: bool
    rank: int
    total_ranked: int


class LeaderboardRow(BaseModel):
    rank: int
    display_name: str
    score: int
    title: str
    offer_lpa: float
    track: str
    is_you: bool


class LeaderboardOut(BaseModel):
    scope: Literal["daily", "alltime"]
    date: date
    entries: list[LeaderboardRow]


class DailyOut(BaseModel):
    date: date
    question_ids: list[int]
    questions: list[QuestionOut]


class StatsOut(BaseModel):
    total_players: int
    games_played: int
    average_score: int
