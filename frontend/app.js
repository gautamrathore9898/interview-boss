"use strict";

/* ---------- Config: paste your deployed backend URL in LIVE_API ---------- */
const LIVE_API = "https://interview-boss-api.onrender.com";
const IS_LOCAL = ["", "localhost", "127.0.0.1"].includes(location.hostname);
const CONFIG = {
  API_BASE: (IS_LOCAL ? "http://localhost:8000" : LIVE_API).replace(/\/+$/, ""),
  QUESTION_MS: 20000,
  REQUEST_TIMEOUT_MS: 30000,
  WAKE_LIMIT_MS: 120000, // Render free can take about a minute to wake up
};

/* ---------- Game text ---------- */
const ROLES = { python: "Python Developer", hr: "HR / General", dsa: "DSA Basics", sales: "Sales & Marketing" };
const LEVELS_OF_EXPERIENCE = { fresher: "Fresher", mid: "2-4 Years", senior: "Senior" };
const TOTAL_LEVELS = 4;
const PER_LEVEL = 5;

const BOSSES = [
  {
    id: "hr", round: "HR", name: "Neha ma'am", title: "HR Boss",
    info: "Friendly, but she notices everything. 5 questions, 20 seconds each.",
    intro: "Aaiye, aaiye! Pani lenge? Relax, we are just going to have a small chat.",
    ask: ["Toh, bataiye…", "Take a breath and answer.", "Beta, resume to bada hai. Let us see…", "Be yourself, but the best version."],
    happy: ["Wah, very well said!", "Bahut badhiya! Noting this down.", "I like this confidence."],
    angry: ["Hmm. That sounded rehearsed.", "Arre, yeh kya bol diya?", "My pen just stopped writing."],
    late: ["Hello? Network issue hai kya?", "Time ho gaya, beta."],
  },
  {
    id: "tech", round: "Technical", name: "Iyer sir", title: "Technical Boss",
    info: "Strict. He wants clear basics, not big words.",
    intro: "Resume mein sab likha hai. Ab dekhte hain, aata kitna hai.",
    ask: ["Basics clear hone chahiye.", "No googling, please.", "Think first, then speak.", "Simple question hai."],
    happy: ["Correct. Next.", "Good. Fundamentals strong hain.", "Hmm, not bad at all."],
    angry: ["Yeh to basic tha!", "Tutorial dekha tha, ya sirf like kiya tha?", "Wrong. Revise this tonight."],
    late: ["Buffering ho rahi hai kya?", "In production, this is a timeout."],
  },
  {
    id: "manager", round: "Manager", name: "Khanna sir", title: "Manager Boss",
    info: "Tricky. Every option sounds fine until you think about it.",
    intro: "Theory chhodo. Tell me what you will do when things go wrong.",
    ask: ["Situation samjho pehle.", "Sach batana, okay?", "I have seen this happen twice.", "What will you actually do?"],
    happy: ["Yeh hui na baat!", "Mature answer. I like it.", "You can handle my team."],
    angry: ["Aise team nahi chalti.", "My last hire said the same thing. Last hire.", "Socho, phir bolo."],
    late: ["The client has left the call.", "Decision lena padta hai, boss."],
  },
  {
    id: "salary", round: "Salary", name: "Kapoor ma'am", title: "Salary Negotiation",
    info: "Final boss. Each good answer pushes your offer up.",
    intro: "Budget thoda tight hai… but let us talk numbers.",
    ask: ["Budget dekhna padega.", "Number bataiye.", "Hmm, let me check with finance.", "We are like a family here…"],
    happy: ["Okay okay, you know your worth.", "Fair point. Let me revise it.", "Smart. Finance will cry today."],
    angry: ["Great, that saves our budget!", "Itna easy? Thank you ji.", "You just left money on my table."],
    late: ["Silence means yes, right?", "Offer expires faster than milk."],
  },
];

/* ---------- Small helpers ---------- */
const $ = (id) => document.getElementById(id);
const pick = (list) => list[Math.floor(Math.random() * list.length)];
const sleep = (ms) => new Promise((done) => setTimeout(done, ms));
const plural = (n, word) => `${n.toLocaleString("en-IN")} ${word}${n === 1 ? "" : "s"}`;
const lpa = (n) => `₹${Number(n).toFixed(1)}`;
const calm = () => matchMedia("(prefers-reduced-motion: reduce)").matches;
const istDate = (daysAgo = 0) => new Date(Date.now() + 5.5 * 3600e3 - daysAgo * 864e5).toISOString().slice(0, 10);

function el(tag, props = {}, ...children) {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children);
  return node;
}

function shuffled(list) {
  const copy = [...list];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

// localStorage can be blocked in private mode, so the game must work without it.
const store = {
  get(key, fallback = null) {
    try { return JSON.parse(localStorage.getItem(`ib.${key}`)) ?? fallback; } catch { return fallback; }
  },
  set(key, value) {
    try { localStorage.setItem(`ib.${key}`, JSON.stringify(value)); } catch { /* play on without saving */ }
  },
};

let toastTimer;
function toast(text) {
  $("toast").textContent = text;
  $("toast").classList.add("on");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => $("toast").classList.remove("on"), 3200);
}

/* ---------- API ---------- */
class ApiError extends Error {
  constructor(code, message) { super(message); this.code = code; }
}
let serverAwake = false;

/** Call the API. Network failures and gateway pages are retried until WAKE_LIMIT_MS. */
async function api(path, body) {
  const giveUpAt = Date.now() + CONFIG.WAKE_LIMIT_MS;
  for (;;) {
    const abort = new AbortController();
    const timer = setTimeout(() => abort.abort(), CONFIG.REQUEST_TIMEOUT_MS);
    try {
      const response = await fetch(CONFIG.API_BASE + path, {
        method: body ? "POST" : "GET",
        headers: body ? { "Content-Type": "application/json" } : undefined,
        body: body ? JSON.stringify(body) : undefined,
        signal: abort.signal,
      });
      const data = await response.json(); // a sleeping server sends HTML, which throws here
      serverAwake = true;
      if (response.ok) return data;
      throw new ApiError(data.error?.code ?? "http_error", data.error?.message ?? "Something went wrong.");
    } catch (error) {
      if (error instanceof ApiError) throw error;
      if (Date.now() > giveUpAt) {
        throw new ApiError("offline", "We could not reach the server. Check your internet and try again.");
      }
      await sleep(2500);
    } finally {
      clearTimeout(timer);
    }
  }
}

function showWaking(on) {
  $("waking").hidden = !on;
  if (!on) return;
  $("wake-title").textContent = serverAwake ? "One moment…" : "Waking up the boss...";
  $("wake-note").textContent = serverAwake
    ? "The boss is checking your file."
    : "He dozed off after lunch. The first game can take about a minute.";
}

/** Run a request behind the waiting screen. Resolves to null if the player goes home instead. */
async function busy(work) {
  for (;;) {
    const timer = setTimeout(showWaking, 900, true);
    let problem;
    try {
      return await work();
    } catch (error) {
      if (!(error instanceof ApiError)) throw error;
      if (error.code === "daily_already_played") throw error;
      problem = error;
    } finally {
      clearTimeout(timer);
      showWaking(false);
    }
    $("error-text").textContent = problem.message;
    $("error-dialog").returnValue = "";
    $("error-dialog").showModal();
    const choice = await new Promise((done) => {
      $("error-dialog").addEventListener("close", () => done($("error-dialog").returnValue), { once: true });
    });
    if (choice !== "retry") {
      goHome();
      return null;
    }
  }
}

/** Create the guest player, or rename it when the name box has changed. */
async function savePlayer() {
  const name = $("name-input").value.trim();
  const id = store.get("player_id");
  if (id && name === store.get("name", "")) return id;
  const player = await api("/api/players", { player_id: id, display_name: name || null });
  store.set("player_id", player.id);
  store.set("name", name);
  return player.id;
}

async function createSession(mode) {
  const request = async () => api("/api/sessions", {
    player_id: await savePlayer(), mode,
    track: mode === "normal" ? setup.track : null,
    difficulty: mode === "normal" ? setup.difficulty : null,
  });
  try {
    return await request();
  } catch (error) {
    if (error.code !== "player_not_found") throw error;
    store.set("player_id", null); // the database was reset, so register again
    return request();
  }
}

/* ---------- Boss drawings ---------- */
const LOOKS = {
  hr: { skin: "#c98d62", hair: "#2a1a1a", coat: "#1fa594", shirt: "#fff4dc" },
  tech: { skin: "#9a6240", hair: "#17171f", coat: "#3a4260", shirt: "#dfe6f7" },
  manager: { skin: "#d39c70", hair: "#4b4b55", coat: "#7a2f3d", shirt: "#ffffff" },
  salary: { skin: "#b97e55", hair: "#b9bcc9", coat: "#d98f12", shirt: "#fff4dc" },
};

function bossSvg(id, mood = "think") {
  const { skin, hair, coat, shirt } = LOOKS[id];
  const ink = "#20182a";
  const back = {
    hr: `<path d="M56 84Q50 26 100 24t44 60q2 40 10 56H46q9-18 10-56" fill="${hair}"/>`,
    salary: `<circle cx="100" cy="24" r="17" fill="${hair}"/>`,
  }[id] ?? "";
  const top = {
    hr: `<path d="M62 78Q58 34 100 33t38 45Q128 52 92 50 72 56 62 78" fill="${hair}"/>`,
    tech: `<path d="M61 76Q56 32 100 32t39 44l-7-18q-32 7-62-1z" fill="${hair}"/><path d="M64 92q2 40 36 40t36-40q-6 12-16 11-20-6-40 0-10 1-16-11" fill="${hair}"/>`,
    manager: `<path d="M61 86q-7-22 5-34 0 18-1 34zM139 86q7-22-5-34 0 18 1 34z" fill="${hair}"/><path d="M78 100q11-9 22-2 11-7 22 2-10 9-22 4-12 5-22-4" fill="${hair}"/>`,
    salary: `<path d="M61 80Q56 34 100 34t39 46q-8-26-39-28-31 2-39 28" fill="${hair}"/>`,
  }[id];
  const glasses = {
    tech: `<g fill="rgba(255,255,255,.18)" stroke="${ink}" stroke-width="3"><rect x="70" y="72" width="25" height="19" rx="4"/><rect x="105" y="72" width="25" height="19" rx="4"/><path d="M95 79h10"/></g>`,
    salary: `<g fill="rgba(255,255,255,.2)" stroke="#7b2348" stroke-width="3"><circle cx="83" cy="82" r="12"/><circle cx="117" cy="82" r="12"/><path d="M95 81h10"/></g>`,
  }[id] ?? "";
  const extra = {
    hr: `<circle cx="61" cy="99" r="4" fill="#ffb52e"/><circle cx="139" cy="99" r="4" fill="#ffb52e"/>`,
    salary: `<path d="M80 136q20 18 40 0" fill="none" stroke="#fff" stroke-width="5" stroke-linecap="round" stroke-dasharray="1 7"/>`,
    tech: `<path d="M84 142l16 26 16-26" fill="none" stroke="#2bd4bd" stroke-width="5"/>`,
    manager: `<path d="M94 142h12l-3 9 5 21h-16l5-21z" fill="#ffb52e"/>`,
  }[id];
  const brows = {
    think: "M74 68q9-6 18-2M108 62q9-5 18 2",
    happy: "M74 66q9-8 18-2M108 64q9-6 18 2",
    angry: "M73 61l20 8M127 61l-20 8",
    sleep: "M74 69q9-4 18 0M108 69q9-4 18 0",
  }[mood];
  const eyes = {
    think: `<g fill="${ink}"><circle cx="86" cy="80" r="4"/><circle cx="120" cy="80" r="4"/></g>`,
    happy: `<path d="M77 83q6-9 12 0M111 83q6-9 12 0" fill="none" stroke="${ink}" stroke-width="4" stroke-linecap="round"/>`,
    angry: `<g fill="${ink}"><circle cx="85" cy="82" r="4.5"/><circle cx="115" cy="82" r="4.5"/></g>`,
    sleep: `<path d="M77 82q6 6 12 0M111 82q6 6 12 0" fill="none" stroke="${ink}" stroke-width="4" stroke-linecap="round"/>`,
  }[mood];
  const lip = id === "tech" ? "#e8b79c" : ink; // stays visible on his beard
  const mouth = {
    think: `<path d="M91 114q10-4 18 1" fill="none" stroke="${lip}" stroke-width="4" stroke-linecap="round"/>`,
    happy: `<path d="M84 107h32q-3 18-16 18t-16-18" fill="#fff" stroke="${ink}" stroke-width="3" stroke-linejoin="round"/>`,
    angry: `<path d="M86 118q14-12 28 0" fill="none" stroke="${lip}" stroke-width="5" stroke-linecap="round"/>`,
    sleep: `<ellipse cx="100" cy="115" rx="7" ry="6" fill="${ink}"/>`,
  }[mood];
  const flush = mood === "angry" ? `<g fill="#ff4d4d" opacity=".4"><circle cx="72" cy="98" r="9"/><circle cx="128" cy="98" r="9"/></g>` : "";
  return `<svg viewBox="20 4 160 176" class="mood-${mood}"><g class="face">${back}
    <path d="M24 184q2-42 50-48l26 10 26-10q48 6 50 48z" fill="${coat}"/>
    <path d="M78 137l22 45 22-45-22-6z" fill="${shirt}"/>
    <path d="M86 118h28v20q-14 13-28 0z" fill="${skin}"/><path d="M86 126q14 12 28 0v5q-14 12-28 0z" fill="rgba(0,0,0,.16)"/>
    <ellipse cx="61" cy="88" rx="7" ry="10" fill="${skin}"/><ellipse cx="139" cy="88" rx="7" ry="10" fill="${skin}"/>
    <path d="M62 76q0-40 38-40t38 40q0 56-38 56T62 76" fill="${skin}"/>
    ${flush}${top}<path d="${brows}" fill="none" stroke="${id === "salary" ? "#6f7180" : hair}" stroke-width="5" stroke-linecap="round"/>
    <g class="eyes">${eyes}</g>${glasses}<path d="M99 86q-5 10 2 11" fill="none" stroke="rgba(0,0,0,.3)" stroke-width="3" stroke-linecap="round"/>
    ${mouth}${extra}</g></svg>`;
}

/** Draw a boss inside a stage. Only fixed strings from this file go into innerHTML. */
function drawBoss(stage, boss, mood) {
  $(stage).innerHTML = `${bossSvg(boss.id, mood)}<span class="plate">${boss.name}</span>`;
}

/* ---------- Screens (state machine) ----------
   start -> levelup -> question <-> tip -> levelup ... -> offer or rejected -> start
   leaderboard opens from start and from the results. */
let screen = "";
let game = null;
const setup = {
  track: store.get("track", "python") in ROLES ? store.get("track", "python") : "python",
  difficulty: store.get("difficulty", "fresher") in LEVELS_OF_EXPERIENCE ? store.get("difficulty", "fresher") : "fresher",
};

function show(name) {
  screen = name;
  if (name !== "tip") stopTimer();
  const visible = name === "tip" ? "question" : name;
  for (const section of document.querySelectorAll(".screen")) section.hidden = section.id !== `screen-${visible}`;
  $("tip-sheet").hidden = name !== "tip";
  $("q-main").inert = name === "tip";
  if (name !== "offer") stopConfetti();
  if (name !== "tip") {
    scrollTo(0, 0);
    $(`screen-${visible}`).querySelector("h1").focus({ preventScroll: true });
  }
}

/** Fill a group with toggle buttons. */
function toggles(id, options, current, onPick) {
  $(id).replaceChildren(...Object.entries(options).map(([value, label]) => {
    const button = el("button", { type: "button", textContent: label });
    button.setAttribute("aria-pressed", String(value === current));
    button.onclick = () => {
      for (const other of $(id).children) other.setAttribute("aria-pressed", String(other === button));
      onPick(value);
    };
    return button;
  }));
}

/* ---------- Start screen ---------- */
function goHome() {
  game = null;
  const best = store.get("best", 0);
  $("best-line").textContent = best ? `Best: ${best.toLocaleString("en-IN")}` : "Four bosses. 20 questions. One offer letter.";
  const played = store.get("daily");
  const streak = dailyStreak();
  const streakText = streak ? ` Streak: ${plural(streak, "day")}.` : "";
  const day = new Date().toLocaleDateString("en-IN", { day: "numeric", month: "long", timeZone: "Asia/Kolkata" });
  const doneToday = played?.date === istDate();
  $("daily-line").textContent = doneToday
    ? `${day}: you scored ${played.score}.${streakText} New questions at midnight.`
    : `${day}. Same 5 questions for everyone, one attempt.${streakText}`;
  $("daily-btn").textContent = doneToday ? "See today's ranking" : "Play today's 5";
  show("start");
  refreshStart();
}

function dailyStreak() {
  const daily = store.get("daily");
  return daily && [istDate(), istDate(1)].includes(daily.date) ? daily.streak : 0;
}

/** Fill the live numbers. This also wakes the server while the player picks a role. */
async function refreshStart() {
  try {
    const [stats, board] = await Promise.all([api("/api/stats"), loadBoard("alltime", 3)]);
    $("stats-line").textContent = stats.games_played
      ? `${plural(stats.total_players, "candidate")}, ${plural(stats.games_played, "interview")}, average score ${stats.average_score.toLocaleString("en-IN")}`
      : "The boss is in. Be the first candidate!";
    drawBoard("board-preview", board, "No offers yet. The top spot is free.");
  } catch {
    $("stats-line").textContent = "The boss is not reachable right now.";
    $("board-preview").replaceChildren(el("li", { className: "empty", textContent: "The leaderboard could not load." }));
  }
}

async function startGame(mode) {
  if ($("start-btn").disabled) return;
  if (mode === "daily" && store.get("daily")?.date === istDate()) return openBoard("daily");
  $("start-btn").disabled = $("daily-btn").disabled = true;
  try {
    const session = await busy(() => createSession(mode));
    if (!session) return;
    game = {
      id: session.id, mode, track: session.track, difficulty: session.difficulty,
      score: session.score, confidence: session.confidence, level: session.level,
      queue: session.questions, answered: session.answered_count, total: session.total_questions,
      offer: 6, marks: Array(session.answered_count % PER_LEVEL).fill("done"),
      streak: 0, bestStreak: 0, timeMs: 0, missed: [], locked: false, left: 0,
    };
    // A finished answer set without a result: the phone closed before the offer screen.
    if (!game.queue.length || game.confidence <= 0) await finishGame();
    else showLevel();
  } catch (error) {
    if (error.code !== "daily_already_played") throw error;
    toast(error.message);
    openBoard("daily");
  } finally {
    $("start-btn").disabled = $("daily-btn").disabled = false;
  }
}

/* ---------- Level intro ---------- */
/** In a normal game the level decides the boss. In the daily, the question does. */
const bossFor = (question) => BOSSES[question.level - 1];

function showLevel() {
  const daily = game.mode === "daily";
  const boss = bossFor(game.queue[0]);
  $("lv-cleared").textContent = game.level > 1 ? `${BOSSES[game.level - 2].round} round cleared!` : "";
  $("lv-title").textContent = daily ? "Daily Challenge" : boss.title;
  drawBoss("lv-stage", boss, "happy");
  $("lv-line").textContent = daily ? "Aaj ka panel ready hai. All four of us will ask you something." : boss.intro;
  $("lv-info").textContent = daily
    ? `${plural(game.queue.length, "question")}, 20 seconds each. You get one attempt today.`
    : boss.info;
  $("lv-route").hidden = daily;
  $("lv-route").replaceChildren(...BOSSES.map((b, i) => el("li", {
    textContent: b.round,
    className: i + 1 < game.level ? "done" : i + 1 === game.level ? "now" : "",
  })));
  show("levelup");
}

/* ---------- Question ---------- */
function nextQuestion() {
  const question = game.queue[0];
  const boss = bossFor(question);
  // The daily keeps one fixed order for everyone. Normal games mix the options.
  const order = game.mode === "daily" ? [0, 1, 2, 3] : shuffled([0, 1, 2, 3]);
  game.current = { question, order };
  game.locked = false;
  game.left = CONFIG.QUESTION_MS;

  $("q-level").textContent = game.mode === "daily" ? "Daily Challenge" : `Round ${game.level}: ${boss.round}`;
  $("q-text").textContent = question.question;
  $("q-options").replaceChildren(...order.map((original, place) => {
    const button = el("button", { type: "button" },
      el("kbd", { textContent: "ABCD"[place] }), el("span", { textContent: question.options[original] }));
    button.onclick = () => answer(original);
    return button;
  }));
  setMood(boss, "think", pick(boss.ask));
  $("pause-btn").disabled = false;
  drawHud();
  drawTimer();
  show("question");
  startTimer();
}

function setMood(boss, mood, line) {
  drawBoss("q-stage", boss, mood);
  $("q-line").textContent = line;
}

function drawHud() {
  $("q-score").textContent = game.score.toLocaleString("en-IN");
  $("conf-num").textContent = `${game.confidence}%`;
  $("conf-bar").style.width = `${game.confidence}%`;
  $("conf").setAttribute("aria-valuenow", game.confidence);
  $("conf").className = `meter ${game.confidence <= 30 ? "low" : game.confidence <= 55 ? "mid" : ""}`;
  $("q-pips").setAttribute("aria-label", `Question ${Math.min(game.marks.length + (game.locked ? 0 : 1), PER_LEVEL)} of ${PER_LEVEL}`);
  $("q-pips").replaceChildren(...Array.from({ length: PER_LEVEL }, (_, i) => el("i", {
    className: game.marks[i] ?? (i === game.marks.length ? "now" : ""),
  })));
  $("q-offer").hidden = game.mode === "daily" || game.level !== TOTAL_LEVELS || !game.answered;
  $("q-offer").textContent = `Offer on the table: ${lpa(game.offer)} LPA`;
}

/* The timer counts only while the question is on screen: not on the tip card,
   not in the pause box, and not when the browser tab is hidden. */
let frame = 0;
let lastTick = 0;

function startTimer() {
  stopTimer();
  lastTick = performance.now();
  frame = requestAnimationFrame(tick);
}
function stopTimer() {
  cancelAnimationFrame(frame);
  frame = 0;
}
function tick(now) {
  game.left -= Math.min(Math.max(now - lastTick, 0), 250); // a long gap means the tab was hidden
  lastTick = now;
  drawTimer();
  if (game.left <= 0) answer(null);
  else frame = requestAnimationFrame(tick);
}
function drawTimer() {
  const left = Math.max(0, game.left);
  const seconds = `${Math.ceil(left / 1000)}s`;
  $("timer-bar").style.transform = `scaleX(${left / CONFIG.QUESTION_MS})`;
  if ($("timer-num").textContent !== seconds) $("timer-num").textContent = seconds;
  $("timer").classList.toggle("hurry", left <= 5000);
}

/** Send the answer. `selected` is the original option index, or null when time is over. */
async function answer(selected) {
  if (screen !== "question" || game.locked) return; // ignores double taps
  game.locked = true;
  stopTimer();
  $("pause-btn").disabled = true;
  const { question, order } = game.current;
  const buttons = [...$("q-options").children];
  buttons.forEach((button, place) => {
    button.disabled = true;
    button.classList.toggle("picked", order[place] === selected);
  });
  const taken = Math.round(CONFIG.QUESTION_MS - Math.max(0, game.left));
  const result = await busy(() => api(`/api/sessions/${game.id}/answer`, {
    question_id: question.id, selected_index: selected, time_taken_ms: taken,
  }));
  if (!result) return;

  const boss = bossFor(question);
  const good = result.is_correct;
  Object.assign(game, {
    score: result.score, confidence: result.confidence, offer: result.projected_offer_lpa,
    answered: game.answered + 1, timeMs: game.timeMs + taken, streak: good ? game.streak + 1 : 0, last: result,
  });
  game.bestStreak = Math.max(game.bestStreak, game.streak);
  game.marks.push(good ? "good" : "bad");
  game.queue = game.queue.slice(1);
  const correctText = question.options[result.correct_index];
  if (!good) game.missed.push({ question: question.question, answer: correctText, tip: result.tip });

  buttons.forEach((button, place) => {
    if (order[place] === result.correct_index) button.classList.add("right");
    else if (order[place] === selected) button.classList.add("wrong");
  });
  setMood(boss, good ? "happy" : "angry", pick(good ? boss.happy : result.timed_out ? boss.late : boss.angry));
  drawHud();
  if (good) {
    $("q-gain").textContent = `+${result.points}`;
    replay("q-gain", "pop");
  } else {
    replay("q-main", "shake");
    navigator.vibrate?.(120);
  }

  await sleep(1000); // let the player see the boss react before the tip slides up
  $("tip-sheet").className = `sheet ${good ? "ok" : "no"}`;
  $("tip-verdict").textContent = good ? `Correct! +${result.points} points` : result.timed_out ? "Time over!" : "Not the best answer";
  $("tip-answer").textContent = good ? correctText : `Best answer: ${correctText}`;
  $("tip-text").textContent = result.tip;
  $("next-btn").textContent = result.status === "rejected" ? "See the result" : result.status === "completed" ? "Open your letter" : "Next";
  show("tip");
  $("next-btn").focus({ preventScroll: true });
}

function replay(id, className) {
  $(id).classList.remove(className);
  void $(id).offsetWidth; // restart the CSS animation
  $(id).classList.add(className);
}

function next() {
  if (screen !== "tip") return;
  $("q-main").classList.remove("shake");
  if (game.last.status !== "playing") return finishGame();
  if (game.last.next_questions.length) {
    game.level += 1;
    game.queue = game.last.next_questions;
    game.marks = [];
    return showLevel();
  }
  nextQuestion();
}

/* ---------- Results ---------- */
async function finishGame() {
  if (game.finishing) return;
  game.finishing = true;
  const result = await busy(() => api(`/api/sessions/${game.id}/finish`, {}));
  if (!result) return;
  game.result = result;
  saveProgress(result);
  if (result.rejected) showRejected(result);
  else showOffer(result);
}

function saveProgress(result) {
  if (game.mode === "normal") {
    store.set("best", Math.max(store.get("best", 0), result.score));
  } else if (store.get("daily")?.date !== istDate()) {
    store.set("daily", { date: istDate(), score: result.score, streak: dailyStreak() + 1 });
  }
}

function clock(ms) {
  const seconds = Math.round(ms / 1000);
  return seconds < 60 ? `${seconds}s` : `${Math.floor(seconds / 60)}m ${seconds % 60}s`;
}

function fillStats(id, result) {
  const rows = [
    ["Score", result.score.toLocaleString("en-IN")],
    ["Accuracy", `${result.accuracy}% (${result.correct_count}/${result.total_count})`],
    ["Answer time", clock(game.timeMs)],
    ["Best streak", String(game.bestStreak)],
    [game.mode === "daily" ? "Rank today" : "Your best rank", `#${result.rank} of ${result.total_ranked}`],
  ];
  if (game.mode === "daily") rows.push(["Daily streak", plural(dailyStreak(), "day")]);
  $(id).replaceChildren(...rows.map(([name, value]) =>
    el("div", {}, el("dt", { textContent: name }), el("dd", { textContent: value }))));
}

function fillActions(id, retryLabel) {
  const daily = game.mode === "daily";
  const button = (label, style, onclick) => el("button", { type: "button", className: `btn ${style}`, textContent: label, onclick });
  $(id).replaceChildren(
    daily ? button("See today's ranking", "primary", () => openBoard("daily"))
      : button(retryLabel, "primary", () => startGame("normal")),
    button("Share score", "teal", shareScore),
    button("Challenge a friend", "ghost", challengeFriend),
    button("Back to start", "ghost", goHome),
  );
}

function fillReview(id) {
  const box = $(id);
  box.hidden = !game.missed.length;
  box.open = false;
  box.replaceChildren(
    el("summary", { textContent: `Revise ${plural(game.missed.length, "missed question")}` }),
    ...game.missed.map((m) => el("div", {},
      el("p", {}, el("strong", { textContent: m.question })),
      el("p", { textContent: `Best answer: ${m.answer}` }),
      el("p", { className: "muted", textContent: m.tip }))),
  );
}

function showOffer(result) {
  const daily = game.mode === "daily";
  $("offer-date").textContent = new Date().toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" });
  $("offer-heading").textContent = daily ? "Today's Offer" : "Offer Letter";
  const name = store.get("name", "") || "Candidate";
  $("offer-intro").textContent = daily
    ? `Dear ${name}, the daily panel has discussed your 5 answers. If this were a full interview, we would offer you:`
    : `Dear ${name}, you survived all four rounds for ${ROLES[game.track]}. We are pleased to offer you:`;
  $("offer-title").textContent = result.title;
  fillStats("offer-stats", result);
  fillActions("offer-actions", "Play again");
  fillReview("offer-review");
  show("offer");
  countUp(result.offer_lpa);
  startConfetti();
}

function countUp(target) {
  if (calm()) { $("offer-amount").textContent = lpa(target); return; }
  const begin = performance.now();
  const step = (now) => {
    const progress = Math.min(1, Math.max(0, (now - begin) / 1100));
    $("offer-amount").textContent = lpa(target * (1 - (1 - progress) ** 3));
    if (progress < 1 && screen === "offer") requestAnimationFrame(step);
  };
  step(begin);
}

function showRejected(result) {
  drawBoss("rej-stage", BOSSES[Math.min(game.level, TOTAL_LEVELS) - 1], "angry");
  fillStats("rej-stats", result);
  fillActions("rej-actions", "Try again");
  fillReview("rej-review");
  show("rejected");
}

/* ---------- Sharing ---------- */
function gameLink() {
  if (!location.protocol.startsWith("http")) return "";
  const hash = game.mode === "normal" ? `#beat=${game.result.score}&track=${game.track}&difficulty=${game.difficulty}` : "";
  return location.origin + location.pathname + hash;
}

function summary() {
  const { score, offer_lpa, title, rejected } = game.result;
  if (game.mode === "daily") return `I scored ${score} in today's Interview Boss Daily Challenge.`;
  const role = `${ROLES[game.track]}, ${LEVELS_OF_EXPERIENCE[game.difficulty]}`;
  return rejected
    ? `Interview Boss rejected me with ${score} points (${role}).`
    : `I cracked Interview Boss! Offer: ${lpa(offer_lpa)} LPA as "${title}" (${role}). Score: ${score}.`;
}

async function shareScore() {
  const text = `${summary()} Can you crack the interview? ${gameLink()}`.trim();
  const whatsapp = `https://wa.me/?text=${encodeURIComponent(text)}`;
  if (!navigator.share) { window.open(whatsapp, "_blank", "noopener"); return; }
  try {
    await navigator.share({ text });
  } catch (error) {
    if (error.name !== "AbortError") window.open(whatsapp, "_blank", "noopener");
  }
}

async function challengeFriend() {
  const dare = game.mode === "daily"
    ? "Same 5 questions for you today. Beat me if you can!"
    : `I dare you to beat ${game.result.score}. Himmat hai?`;
  const text = `${summary()} ${dare} ${gameLink()}`.trim();
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    const box = el("textarea", { value: text, readOnly: true });
    box.style.cssText = "position:fixed;opacity:0";
    document.body.append(box);
    box.select();
    const copied = document.execCommand("copy");
    box.remove();
    if (!copied) { toast("Could not copy. Please use Share score instead."); return; }
  }
  toast("Challenge copied. Paste it to your friend!");
}

/** A shared link carries the friend's score, role and experience after the #. */
function readChallenge() {
  const params = new URLSearchParams(location.hash.slice(1));
  const target = Number(params.get("beat"));
  if (!Number.isInteger(target) || target <= 0 || target > 3000) return;
  if (params.get("track") in ROLES) setup.track = params.get("track");
  if (params.get("difficulty") in LEVELS_OF_EXPERIENCE) setup.difficulty = params.get("difficulty");
  $("challenge-banner").textContent = `Your friend scored ${target.toLocaleString("en-IN")}. Can you beat it?`;
  $("challenge-banner").hidden = false;
}

/* ---------- Leaderboard ---------- */
async function loadBoard(scope, limit) {
  const me = store.get("player_id");
  const data = await api(`/api/leaderboard?scope=${scope}&limit=${limit}${me ? `&player_id=${encodeURIComponent(me)}` : ""}`);
  return data.entries;
}

function drawBoard(id, entries, emptyText) {
  $(id).replaceChildren(...(entries.length ? entries.map((entry) => {
    const role = ROLES[entry.track] ? `, ${ROLES[entry.track]}` : "";
    const pay = entry.offer_lpa ? ` (${lpa(entry.offer_lpa)} LPA)` : "";
    return el("li", { className: entry.is_you ? "you" : "" },
      el("span", { className: "pos", textContent: entry.rank }),
      el("span", { className: "who", textContent: entry.display_name + (entry.is_you ? " (you)" : "") },
        el("small", { textContent: entry.title + pay + role })),
      el("span", { className: "pts", textContent: entry.score.toLocaleString("en-IN") }));
  }) : [el("li", { className: "empty", textContent: emptyText })]));
}

let boardRequest = 0;
async function openBoard(scope) {
  if (screen !== "leaderboard") show("leaderboard");
  toggles("board-tabs", { daily: "Today's challenge", alltime: "All-time" }, scope, openBoard);
  $("board-note").textContent = scope === "daily"
    ? "Everyone answers the same 5 questions. Resets at midnight IST."
    : "Each candidate's best full interview.";
  $("board-full").replaceChildren(el("li", { className: "empty", textContent: "Loading…" }));
  const request = ++boardRequest;
  try {
    const entries = await loadBoard(scope, 20);
    if (request === boardRequest) drawBoard("board-full", entries, "Nobody here yet. Be the first!");
  } catch (error) {
    if (request === boardRequest) $("board-full").replaceChildren(el("li", { className: "empty", textContent: error.message }));
  }
}

/* ---------- Confetti ---------- */
let confettiFrame = 0;
function startConfetti() {
  if (calm()) return;
  stopConfetti();
  const canvas = $("confetti");
  const ratio = Math.min(devicePixelRatio || 1, 2);
  canvas.width = innerWidth * ratio;
  canvas.height = innerHeight * ratio;
  const ctx = canvas.getContext("2d");
  const colours = ["#ffb52e", "#2bd4bd", "#ff6b6b", "#f1f4ff", "#7f9cff"];
  const pieces = Array.from({ length: 130 }, () => ({
    x: Math.random() * innerWidth, y: -20 - Math.random() * innerHeight * .9,
    speed: 130 + Math.random() * 170, sway: Math.random() * 6, size: 6 + Math.random() * 7, colour: pick(colours),
  }));
  const begin = performance.now();
  const draw = (now) => {
    const time = Math.max(0, now - begin) / 1000;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    for (const p of pieces) {
      ctx.save();
      ctx.translate(p.x + Math.sin(time * 2 + p.sway) * 24, p.y + p.speed * time);
      ctx.rotate(time * 3 + p.sway);
      ctx.fillStyle = p.colour;
      ctx.fillRect(-p.size / 2, -p.size / 4, p.size, p.size / 2);
      ctx.restore();
    }
    if (time < 9) confettiFrame = requestAnimationFrame(draw);
    else stopConfetti();
  };
  confettiFrame = requestAnimationFrame(draw);
}
function stopConfetti() {
  cancelAnimationFrame(confettiFrame);
  const canvas = $("confetti");
  canvas.width = canvas.height = 0; // also clears it and frees memory
}

/* ---------- Pause and keyboard ---------- */
function pause() {
  if (screen !== "question" || game.locked || $("pause-dialog").open) return;
  stopTimer();
  $("pause-dialog").returnValue = "";
  $("pause-dialog").showModal();
}
$("pause-dialog").addEventListener("close", () => {
  if ($("pause-dialog").returnValue === "quit") goHome();
  else if (screen === "question" && !game.locked) startTimer();
});

document.addEventListener("keydown", (event) => {
  if (screen !== "question" || document.querySelector("dialog[open]") || event.repeat) return;
  if (event.ctrlKey || event.metaKey || event.altKey) return;
  const place = "1234".includes(event.key) ? Number(event.key) - 1 : "abcd".indexOf(event.key.toLowerCase());
  if (event.key.length === 1 && place >= 0) $("q-options").children[place]?.click();
  if (event.key === "Escape") { event.preventDefault(); pause(); }
});

/* ---------- Wire up and begin ---------- */
$("start-btn").onclick = () => startGame("normal");
$("daily-btn").onclick = () => startGame("daily");
$("board-btn").onclick = () => openBoard("alltime");
$("board-back").onclick = goHome;
$("lv-btn").onclick = () => { if (screen === "levelup") nextQuestion(); };
$("next-btn").onclick = next;
$("pause-btn").onclick = pause;
$("resume-btn").onclick = () => $("pause-dialog").close("resume");
$("quit-btn").onclick = () => $("pause-dialog").close("quit");
$("retry-btn").onclick = () => $("error-dialog").close("retry");
$("error-home-btn").onclick = () => $("error-dialog").close("home");

readChallenge();
toggles("role-choices", ROLES, setup.track, (value) => { setup.track = value; store.set("track", value); });
toggles("diff-choices", LEVELS_OF_EXPERIENCE, setup.difficulty, (value) => { setup.difficulty = value; store.set("difficulty", value); });
$("name-input").value = store.get("name", "");
$("lineup").innerHTML = BOSSES.map((boss) => bossSvg(boss.id, "think")).join("");
drawBoss("wake-stage", BOSSES[2], "sleep");
goHome();
