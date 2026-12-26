"""Interview Boss API. All scoring happens here, never in the browser."""
import logging
import os
import random
from contextlib import asynccontextmanager
from datetime import date, datetime, timedelta, timezone
from typing import Annotated, Literal
from urllib.parse import urlsplit

from fastapi import Depends, FastAPI, HTTPException, Query, Request
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from sqlalchemy import func, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session
from starlette.exceptions import HTTPException as StarletteHTTPException

from database import Base, SessionLocal, engine, get_db
from models import Answer, DailyChallenge, GameSession, Player, Question, utc_now
from schemas import (
    AnswerIn, AnswerOut, DailyOut, Difficulty, FinishOut, LeaderboardOut, LeaderboardRow,
    PlayerIn, PlayerOut, QuestionOut, SessionIn, SessionOut, StatsOut, Track,
)
from seed import seed_questions

log = logging.getLogger("interview_boss")

# ---------- Game rules ----------
QUESTIONS_PER_LEVEL = 5
LEVELS = (1, 2, 3, 4)
TECH_LEVEL = 2
TIME_LIMIT_MS = 20_000
TIME_GRACE_MS = 1_000  # slow phones can fire the timer slightly late
START_CONFIDENCE = 70
CORRECT_CONFIDENCE, WRONG_CONFIDENCE, TIMEOUT_CONFIDENCE = 8, -12, -15
CORRECT_POINTS, MAX_TIME_BONUS = 100, 50
NORMAL_QUESTIONS = QUESTIONS_PER_LEVEL * len(LEVELS)
DAILY_QUESTIONS = 5
IST = timezone(timedelta(hours=5, minutes=30))  # the daily challenge changes at midnight IST

# (score, offer in LPA). Offers between two points are worked out in proportion.
OFFER_POINTS = [(0, 6.0), (800, 8.0), (1400, 12.0), (2000, 17.0), (2500, 22.0), (2800, 25.0)]
TITLES = [(2500, "Offer Magnet"), (2000, "Team Lead"), (1400, "Senior"), (800, "Associate"), (0, "Intern")]


def offer_for(score: int, mode: str) -> tuple[float, str]:
    """Turn a score into (offer in LPA, title). Daily games are scaled up to a full game."""
    if mode == "daily":
        score = score * NORMAL_QUESTIONS // DAILY_QUESTIONS
    title = next(name for minimum, name in TITLES if score >= minimum)
    for (low, pay_low), (high, pay_high) in zip(OFFER_POINTS, OFFER_POINTS[1:]):
        if score < high:
            return round(pay_low + (pay_high - pay_low) * (score - low) / (high - low), 1), title
    return OFFER_POINTS[-1][1], title


def points_for(is_correct: bool, time_taken_ms: int) -> int:
    if not is_correct:
        return 0
    left = max(0, TIME_LIMIT_MS - time_taken_ms)
    return CORRECT_POINTS + round(MAX_TIME_BONUS * left / TIME_LIMIT_MS)


# ---------- App setup ----------
@asynccontextmanager
async def lifespan(_app: FastAPI):
    Base.metadata.create_all(engine)
    if os.getenv("SEED_ON_START", "true").lower() in ("1", "true", "yes"):
        with SessionLocal() as db:
            seed_questions(db)
    yield


app = FastAPI(title="Interview Boss API", version="1.0.0", lifespan=lifespan)


def allowed_origins() -> list[str]:
    """Read FRONTEND_ORIGIN. A pasted page URL is trimmed to scheme and host."""
    origins = []
    for item in os.getenv("FRONTEND_ORIGIN", "*").split(","):
        item = item.strip()
        if item == "*":
            return ["*"]
        parts = urlsplit(item)
        if parts.scheme and parts.netloc:
            origins.append(f"{parts.scheme}://{parts.netloc}")
    return origins or ["*"]


def error_body(code: str, message: str, details: list | None = None) -> dict:
    body: dict = {"error": {"code": code, "message": message}}
    if details:
        body["error"]["details"] = details
    return body


def fail(status: int, code: str, message: str) -> HTTPException:
    return HTTPException(status, detail={"code": code, "message": message})


@app.middleware("http")
async def catch_unexpected_errors(request: Request, call_next):
    # Runs inside the CORS layer, so the browser can still read a 500 response.
    try:
        return await call_next(request)
    except Exception:
        log.exception("Unhandled error on %s %s", request.method, request.url.path)
        return JSONResponse(error_body("server_error", "Something went wrong. Please try again."), 500)


app.add_middleware(
    CORSMiddleware,
    allow_origins=allowed_origins(),
    allow_methods=["GET", "POST"],
    allow_headers=["Content-Type"],
    max_age=86_400,
)


@app.exception_handler(StarletteHTTPException)
async def http_error(_request: Request, exc: StarletteHTTPException):
    if isinstance(exc.detail, dict):
        body = error_body(exc.detail["code"], exc.detail["message"])
    else:
        body = error_body("http_error", str(exc.detail))
    return JSONResponse(body, exc.status_code, headers=getattr(exc, "headers", None))


@app.exception_handler(RequestValidationError)
async def validation_error(_request: Request, exc: RequestValidationError):
    details = [{"field": ".".join(str(p) for p in e["loc"][1:]), "message": e["msg"]} for e in exc.errors()]
    return JSONResponse(error_body("invalid_input", "Some values are not valid.", details), 422)


Db = Annotated[Session, Depends(get_db)]


# ---------- Helpers ----------
def today_ist() -> date:
    return datetime.now(IST).date()


def load_questions(db: Session, ids: list[int]) -> list[Question]:
    """Fetch questions and keep the order of ids."""
    found = {q.id: q for q in db.scalars(select(Question).where(Question.id.in_(ids)))}
    return [found[i] for i in ids if i in found]


def public(questions: list[Question]) -> list[QuestionOut]:
    return [QuestionOut.model_validate(q) for q in questions]


def question_ids_for(db: Session, track: str, level: int) -> list[tuple[int, str]]:
    """Active (id, difficulty) pairs. Only the technical level depends on the role."""
    wanted = track if level == TECH_LEVEL else "common"
    query = (
        select(Question.id, Question.difficulty)
        .where(Question.active, Question.track == wanted, Question.level == level)
        .order_by(Question.id)
    )
    return [(row.id, row.difficulty) for row in db.execute(query)]


def pick_normal_questions(db: Session, player_id: str, track: str, difficulty: str) -> list[int]:
    """Pick 5 per level, avoiding this player's previous game where possible."""
    last = db.scalar(
        select(GameSession.question_ids)
        .where(GameSession.player_id == player_id, GameSession.mode == "normal")
        .order_by(GameSession.started_at.desc())
        .limit(1)
    )
    seen = set(last or [])
    order = ["fresher", "mid", "senior"]
    chosen: list[int] = []
    for level in LEVELS:
        pool = question_ids_for(db, track, level)
        random.shuffle(pool)
        pool.sort(key=lambda item: item[0] in seen)  # stable: unseen questions first
        if level == TECH_LEVEL:
            # 3 at the chosen difficulty, 2 from a neighbouring one, easiest first.
            target = order.index(difficulty)
            own = [p for p in pool if p[1] == difficulty]
            near = [p for p in pool if p[1] in order and abs(order.index(p[1]) - target) == 1]
            picked = own[:3] + near[:2]
            picked += [p for p in pool if p not in picked][: QUESTIONS_PER_LEVEL - len(picked)]
            picked.sort(key=lambda item: order.index(item[1]))
        else:
            picked = pool[:QUESTIONS_PER_LEVEL]
        if len(picked) < QUESTIONS_PER_LEVEL:
            raise fail(503, "not_enough_questions", "The question bank is empty. Run seed.py first.")
        chosen += [item[0] for item in picked]
    return chosen


def get_daily(db: Session) -> DailyChallenge:
    """Return today's challenge, creating it on the first request of the day."""
    day = today_ist()
    row = db.scalar(select(DailyChallenge).where(DailyChallenge.date == day))
    if row:
        return row
    rng = random.Random(f"interview-boss-{day.isoformat()}")
    wildcard = rng.choice(["python", "dsa", "sales"])
    ids: list[int] = []
    for track, level in (("common", 1), ("hr", 2), (wildcard, 2), ("common", 3), ("common", 4)):
        pool = question_ids_for(db, track, level)
        if not pool:
            raise fail(503, "not_enough_questions", "The question bank is empty. Run seed.py first.")
        ids.append(rng.choice(pool)[0])
    row = DailyChallenge(date=day, question_ids=ids)
    db.add(row)
    try:
        db.commit()
    except IntegrityError:  # another request created it a moment ago
        db.rollback()
        row = db.scalar(select(DailyChallenge).where(DailyChallenge.date == day))
    return row


def current_set(game: GameSession) -> list[int]:
    """Unanswered questions of the level the player is on."""
    start = game.total_count
    end = (start // QUESTIONS_PER_LEVEL + 1) * QUESTIONS_PER_LEVEL
    return game.question_ids[start:end]


def status_of(game: GameSession) -> Literal["playing", "rejected", "completed"]:
    if game.confidence <= 0:
        return "rejected"
    return "completed" if game.total_count >= len(game.question_ids) else "playing"


def session_out(db: Session, game: GameSession) -> SessionOut:
    ids = current_set(game)
    return SessionOut(
        id=game.id, mode=game.mode, track=game.track, difficulty=game.difficulty,
        score=game.score, confidence=game.confidence,
        level=min(game.total_count // QUESTIONS_PER_LEVEL + 1, len(LEVELS)),
        total_questions=len(game.question_ids), answered_count=game.total_count,
        correct_count=game.correct_count, question_ids=ids, questions=public(load_questions(db, ids)),
    )


def answer_out(db: Session, game: GameSession, question: Question, answer: Answer) -> AnswerOut:
    status = status_of(game)
    opens_level = status == "playing" and game.total_count % QUESTIONS_PER_LEVEL == 0
    return AnswerOut(
        is_correct=answer.is_correct, timed_out=answer.selected_index is None,
        correct_index=question.correct_index, tip=question.tip,
        points=points_for(answer.is_correct, answer.time_taken_ms),
        score=game.score, confidence=game.confidence, status=status,
        projected_offer_lpa=offer_for(game.score, game.mode)[0],
        next_questions=public(load_questions(db, current_set(game))) if opens_level else [],
    )


def get_game(db: Session, session_id: str) -> GameSession:
    # The row lock makes two quick taps wait for each other on PostgreSQL.
    game = db.scalar(select(GameSession).where(GameSession.id == session_id).with_for_update())
    if game is None:
        raise fail(404, "session_not_found", "This interview session was not found.")
    return game


def best_scores(mode: str, day: date | None):
    """Subquery: each player's best finished game, numbered 1 in column "pick"."""
    query = select(
        GameSession.player_id, GameSession.score, GameSession.title, GameSession.offer_lpa,
        GameSession.track, GameSession.finished_at,
        func.row_number().over(
            partition_by=GameSession.player_id,
            order_by=(GameSession.score.desc(), GameSession.finished_at.asc()),
        ).label("pick"),
    ).where(GameSession.finished_at.is_not(None), GameSession.mode == mode)
    if day is not None:
        query = query.where(GameSession.daily_date == day)
    return query.subquery()


# ---------- Endpoints ----------
@app.get("/health")
def health():
    return {"status": "ok"}


@app.post("/api/players", response_model=PlayerOut)
def save_player(body: PlayerIn, db: Db):
    """Create a guest, or rename an existing one when player_id is sent."""
    player = db.get(Player, body.player_id) if body.player_id else None
    if player is None:
        player = Player(display_name=body.display_name or f"Guest {random.randint(1000, 9999)}")
        db.add(player)
    elif body.display_name:
        player.display_name = body.display_name
    db.commit()
    return player


@app.get("/api/questions", response_model=list[QuestionOut])
def list_questions(
    db: Db,
    track: Track,
    level: Annotated[int, Query(ge=1, le=4)] = 2,
    difficulty: Difficulty | None = None,
    limit: Annotated[int, Query(ge=1, le=20)] = 5,
):
    """Random practice questions, without answers. Levels 1, 3 and 4 are shared by all roles."""
    pool = question_ids_for(db, track, level)
    if difficulty:
        pool = [p for p in pool if p[1] in (difficulty, "any")]
    picked = random.sample(pool, min(limit, len(pool)))
    return public(load_questions(db, [item[0] for item in picked]))


@app.get("/api/daily", response_model=DailyOut)
def daily(db: Db):
    row = get_daily(db)
    return DailyOut(date=row.date, question_ids=row.question_ids,
                    questions=public(load_questions(db, row.question_ids)))


@app.post("/api/sessions", response_model=SessionOut)
def start_session(body: SessionIn, db: Db):
    if db.get(Player, body.player_id) is None:
        raise fail(404, "player_not_found", "Player not found. Create a player first.")

    if body.mode == "normal":
        ids = pick_normal_questions(db, body.player_id, body.track, body.difficulty)
        game = GameSession(player_id=body.player_id, track=body.track, difficulty=body.difficulty,
                           mode="normal", question_ids=ids)
        db.add(game)
        db.commit()
        return session_out(db, game)

    # Daily: one attempt per day. An unfinished attempt continues where it stopped.
    challenge = get_daily(db)
    mine = select(GameSession).where(GameSession.player_id == body.player_id,
                                     GameSession.daily_date == challenge.date)
    game = db.scalar(mine)
    if game is None:
        game = GameSession(player_id=body.player_id, track="daily", difficulty="any", mode="daily",
                           question_ids=challenge.question_ids, daily_date=challenge.date)
        db.add(game)
        try:
            db.commit()
        except IntegrityError:  # double tap on Start
            db.rollback()
            game = db.scalar(mine)
    if game.finished_at is not None:
        raise fail(409, "daily_already_played", "You have already played today's challenge. Come back tomorrow!")
    return session_out(db, game)


@app.post("/api/sessions/{session_id}/answer", response_model=AnswerOut)
def submit_answer(session_id: str, body: AnswerIn, db: Db):
    game = get_game(db, session_id)
    if body.question_id not in game.question_ids:
        raise fail(400, "wrong_question", "This question is not part of your interview.")
    question = db.get(Question, body.question_id)

    # Late answers count as a timeout, whatever was selected.
    on_time = body.time_taken_ms <= TIME_LIMIT_MS + TIME_GRACE_MS
    selected = body.selected_index if on_time else None

    earlier = db.scalar(select(Answer).where(Answer.session_id == game.id, Answer.question_id == question.id))
    if earlier:
        # The same answer again is a network retry, so repeat the saved result.
        if earlier.selected_index == selected:
            return answer_out(db, game, question, earlier)
        raise fail(409, "already_answered", "You have already answered this question.")
    if status_of(game) != "playing" or game.finished_at is not None:
        raise fail(409, "session_over", "This interview is already over.")
    if game.question_ids[game.total_count] != question.id:
        raise fail(409, "out_of_order", "Please answer the questions in order.")

    is_correct = selected is not None and selected == question.correct_index
    answer = Answer(session_id=game.id, question_id=question.id, selected_index=selected,
                    is_correct=is_correct, time_taken_ms=min(body.time_taken_ms, TIME_LIMIT_MS))
    db.add(answer)
    if is_correct:
        change = CORRECT_CONFIDENCE
    else:
        change = TIMEOUT_CONFIDENCE if selected is None else WRONG_CONFIDENCE
    game.confidence = max(0, min(100, game.confidence + change))
    game.score += points_for(is_correct, answer.time_taken_ms)
    game.correct_count += int(is_correct)
    game.total_count += 1
    try:
        db.commit()
    except IntegrityError:  # the same answer arrived twice at once
        db.rollback()
        raise fail(409, "already_answered", "You have already answered this question.") from None
    return answer_out(db, game, question, answer)


@app.post("/api/sessions/{session_id}/finish", response_model=FinishOut)
def finish_session(session_id: str, db: Db):
    game = get_game(db, session_id)
    status = status_of(game)
    if status == "playing":
        raise fail(409, "not_finished", "Answer the remaining questions first.")

    if game.finished_at is None:
        # Recompute everything from the saved answers instead of trusting running totals.
        answers = db.scalars(select(Answer).where(Answer.session_id == game.id)).all()
        game.score = sum(points_for(a.is_correct, a.time_taken_ms) for a in answers)
        game.correct_count = sum(a.is_correct for a in answers)
        game.total_count = len(answers)
        offer, title = offer_for(game.score, game.mode)
        game.offer_lpa, game.title = (0.0, "Rejected") if status == "rejected" else (offer, title)
        game.finished_at = utc_now()
        db.commit()

    board = best_scores(game.mode, game.daily_date)
    # Rank is the player's place on the leaderboard, which uses their best game.
    own_best = db.scalar(select(board.c.score).where(board.c.pick == 1, board.c.player_id == game.player_id))
    better = db.scalar(select(func.count()).select_from(board).where(board.c.pick == 1, board.c.score > own_best))
    ranked = db.scalar(select(func.count()).select_from(board).where(board.c.pick == 1))
    return FinishOut(
        score=game.score, accuracy=round(100 * game.correct_count / game.total_count),
        correct_count=game.correct_count, total_count=game.total_count,
        offer_lpa=game.offer_lpa, title=game.title, rejected=status == "rejected",
        rank=better + 1, total_ranked=ranked,
    )


@app.get("/api/leaderboard", response_model=LeaderboardOut)
def leaderboard(
    db: Db,
    scope: Literal["daily", "alltime"] = "alltime",
    limit: Annotated[int, Query(ge=1, le=100)] = 20,
    player_id: Annotated[str | None, Query(max_length=36)] = None,
):
    """daily = today's Daily Challenge. alltime = best full interview."""
    day = today_ist()
    board = best_scores("daily", day) if scope == "daily" else best_scores("normal", None)
    rows = db.execute(
        select(board, Player.display_name)
        .join(Player, Player.id == board.c.player_id)
        .where(board.c.pick == 1)
        .order_by(board.c.score.desc(), board.c.finished_at.asc())
        .limit(limit)
    ).all()
    entries: list[LeaderboardRow] = []
    for position, row in enumerate(rows, start=1):
        tied = entries and entries[-1].score == row.score
        entries.append(LeaderboardRow(
            rank=entries[-1].rank if tied else position, display_name=row.display_name,
            score=row.score, title=row.title, offer_lpa=row.offer_lpa, track=row.track,
            is_you=row.player_id == player_id,
        ))
    return LeaderboardOut(scope=scope, date=day, entries=entries)


@app.get("/api/stats", response_model=StatsOut)
def stats(db: Db):
    done = GameSession.finished_at.is_not(None)
    return StatsOut(
        total_players=db.scalar(select(func.count(Player.id))),
        games_played=db.scalar(select(func.count(GameSession.id)).where(done)),
        average_score=round(db.scalar(
            select(func.avg(GameSession.score)).where(done, GameSession.mode == "normal")) or 0),
    )
