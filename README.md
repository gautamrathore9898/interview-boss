# Interview Boss

A mobile-first interview practice game. The player faces four bosses, answers 20 questions, keeps a Confidence meter alive and wins an offer letter.

## Architecture

```
Phone or laptop browser
  frontend/ (plain HTML, CSS, JS on Vercel or GitHub Pages)
        |
        |  HTTPS + JSON
        v
  backend/ (FastAPI on Render free)
    main.py      endpoints, scoring, leaderboard
    schemas.py   input and output validation
    models.py    tables
    seed.py      96 questions
        |
        |  DATABASE_URL (SQLAlchemy + psycopg)
        v
  PostgreSQL (Neon or Supabase free), or SQLite on your laptop
```

```
interview-boss/
  README.md
  .gitignore
  .github/workflows/pages.yml
  backend/   main.py  models.py  schemas.py  database.py  seed.py
             requirements.txt  .env.example  render.yaml
  frontend/  index.html  style.css  app.js
```

## Run locally

Needs Python 3.11 or newer.

```bash
cd backend
python -m venv .venv
source .venv/bin/activate        # Windows: .venv\Scripts\activate
pip install -r requirements.txt
python seed.py                   # optional, the server also seeds at start
uvicorn main:app --reload        # http://localhost:8000/docs
```

In a second terminal:

```bash
cd frontend
python -m http.server 5500       # open http://localhost:5500
```

With no `DATABASE_URL`, data goes to `backend/interview_boss.db`. The frontend uses `http://localhost:8000` when opened from localhost.

## Deploy

### 1. Database

**Neon:** create a project, click **Connect**, and copy the connection string.

**Supabase:** create a project, click **Connect**, and copy the **Session pooler** string. Do not use the direct connection: it is IPv6 only on the free plan and will not work from Render. Put your database password in the string. If the password has characters such as `@` or `#`, URL-encode them.

Seeding is automatic when the server starts. Render's free plan has no shell, so to seed by hand, run it from your laptop:

```bash
cd backend
DATABASE_URL="your-connection-string" python seed.py
# Windows PowerShell: $env:DATABASE_URL="your-connection-string"; python seed.py
```

### 2. Backend on Render

Push this project to GitHub, then use one of these.

**Option A, manual:** New > Web Service, select the repo and enter:

| Setting | Value |
| --- | --- |
| Root Directory | `backend` |
| Build Command | `pip install -r requirements.txt` |
| Start Command | `uvicorn main:app --host 0.0.0.0 --port $PORT` |
| Instance Type | Free |
| Health Check Path | `/health` |

**Option B, Blueprint:** New > Blueprint, select the repo and set the Blueprint path to `backend/render.yaml`.

Environment variables:

| Name | Value |
| --- | --- |
| `DATABASE_URL` | The Neon or Supabase string |
| `FRONTEND_ORIGIN` | Your frontend address, such as `https://interview-boss.vercel.app`. Separate several with commas. Use `*` until you know it. |
| `PYTHON_VERSION` | `3.13.5` |
| `SEED_ON_START` | `true` |

Open `https://YOUR-SERVICE.onrender.com/health`. It should show `{"status":"ok"}`.

### 3. Connect the frontend

In `frontend/app.js`, set `LIVE_API` on the first lines to your Render URL. Commit and push.

### 4. Frontend

**Vercel:** Add New > Project, import the repo, set Root Directory to `frontend`, Framework Preset to **Other**, leave the build command empty, and deploy.

**GitHub Pages:** in the repo, open Settings > Pages and set Source to **GitHub Actions**. The included workflow publishes `frontend/` on each push to `main`. For `FRONTEND_ORIGIN`, use `https://YOURNAME.github.io`.

### Checklist

- [ ] `/health` returns ok
- [ ] `/api/stats` returns JSON, so the database works
- [ ] `LIVE_API` is your Render URL
- [ ] `FRONTEND_ORIGIN` matches the frontend address
- [ ] A full game on your phone ends with an offer letter and a leaderboard entry
- [ ] `.env` is not in Git

## API

| Method and path | Purpose |
| --- | --- |
| `GET /health` | Server check |
| `POST /api/players` | Create a guest. Send `player_id` too to rename. |
| `GET /api/questions?track=&level=&difficulty=&limit=` | Random practice questions, without answers |
| `POST /api/sessions` | Start a game and get the first question set |
| `POST /api/sessions/{id}/answer` | Check one answer. Includes the next set when a level ends. |
| `POST /api/sessions/{id}/finish` | Final score, offer, title and rank |
| `GET /api/leaderboard?scope=daily\|alltime&limit=20` | Best score per player |
| `GET /api/daily` | Today's 5 questions |
| `GET /api/stats` | Totals for the start screen |

Tracks: `python`, `hr`, `dsa`, `sales`. Difficulties: `fresher`, `mid`, `senior`. Interactive docs: `/docs`.

Errors always look like this: `{"error": {"code": "not_finished", "message": "..."}}`

## Rules

| Event | Confidence (starts at 70) | Score |
| --- | --- | --- |
| Correct | +8 | 100, plus up to 50 for speed |
| Wrong | -12 | 0 |
| Timeout | -15 | 0 |

Offers: 0 = 6 LPA, 800 = 8, 1400 = 12, 2000 = 17, 2500 = 22, 2800 or more = 25, and in proportion between these. Titles: Intern, Associate (800), Senior (1400), Team Lead (2000), Offer Magnet (2500).

Technical questions (15 per role) depend on the role. HR, Manager and Salary questions (12 each) are shared, so each role can draw from 51. The Daily Challenge changes at midnight IST and allows one attempt per player. The daily leaderboard ranks that challenge, and the all-time one ranks full interviews.

## Known limits

- The browser measures answer time, so a determined cheater can claim faster answers. Correct answers are never sent early, and all scoring is on the server.
- A guest can clear the browser data and play as someone new. Preventing that needs a login.
- Tables are created automatically, but changed columns are not migrated. Add Alembic if you change `models.py` after launch.
