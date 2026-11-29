import { units, questions, questionById } from "./questions.js";

const app = document.getElementById("app");
const announcement = document.getElementById("announcement");
const storageNotice = document.getElementById("storage-notice");
const navCount = document.getElementById("review-count");
const navigation = [...document.querySelectorAll("[data-route]")];
const unitById = new Map(units.map((unit) => [unit.id, unit]));
const importantQuestions = questions.filter((question) => question.important);
const prefix = "sekaishi-study.v1.";
const attemptPrefix = prefix + "attempt.";
const sessionKeys = { study: prefix + "study-session", review: prefix + "review-session" };
const sessions = { study: null, review: null };
const attempts = new Map();
const sectionRoutes = ["study", "review", "record", "quiz", "review-quiz"];
const monthAndDay = new Intl.DateTimeFormat("ja-JP", { month: "numeric", day: "numeric" });

let visibleAnswerKey = null;
let storage;

try {
  storage = window.localStorage;
  for (const mode of Object.keys(sessionKeys)) {
    sessions[mode] = readSession(storage.getItem(sessionKeys[mode]));
  }
  for (let index = 0; index < storage.length; index++) {
    const key = storage.key(index);
    if (key?.startsWith(attemptPrefix)) {
      restoreAttempt(key, storage.getItem(key));
    }
  }
} catch {
  storage = undefined;
  storageNotice.hidden = false;
}

function parse(raw) {
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

function readSession(raw) {
  const saved = parse(raw);
  if (typeof saved?.id !== "string" || !Array.isArray(saved.ids)) return null;
  if (!["all", "important", "review"].includes(saved.source) && !unitById.has(saved.source)) return null;

  const ids = [...new Set(saved.ids)].filter((id) => questionById.has(id));
  return ids.length ? { id: saved.id, source: saved.source, ids } : null;
}

function restoreAttempt(key, raw) {
  const saved = parse(raw);
  if (saved && questionById.has(saved.questionId)
    && ["known", "missed"].includes(saved.result) && Number.isFinite(saved.at)) {
    attempts.set(key, saved);
  } else {
    attempts.delete(key);
  }
}

function persist(key, value) {
  if (!storage) return;
  try {
    if (value === null) storage.removeItem(key);
    else storage.setItem(key, JSON.stringify(value));
  } catch {
    storageNotice.hidden = false;
  }
}

function currentSession() {
  return route() === "review-quiz" ? sessions.review : sessions.study;
}

function keyFor(questionId, session = currentSession()) {
  return attemptPrefix + session.id + ":" + questionId;
}

function sessionProgress(session = currentSession()) {
  if (!session) return null;

  let ids = session.ids;
  if (session.source === "review") {
    const latest = getLatestAttempts();
    ids = ids.filter((id) => attempts.has(keyFor(id, session)) || latest.get(id)?.result === "missed");
  }
  const results = ids.map((id) => attempts.get(keyFor(id, session)));
  const next = results.findIndex((attempt) => !attempt);
  return {
    ids,
    total: results.length,
    cursor: next === -1 ? results.length : next,
    answered: results.filter(Boolean).length,
    known: results.filter((attempt) => attempt?.result === "known").length,
  };
}

function getLatestAttempts() {
  const latest = new Map();
  for (const attempt of attempts.values()) {
    const previous = latest.get(attempt.questionId);
    if (!previous || attempt.at >= previous.at) latest.set(attempt.questionId, attempt);
  }
  return latest;
}

function measure(items, latest) {
  let known = 0;
  let missed = 0;
  for (const question of items) {
    const result = latest.get(question.id)?.result;
    if (result === "known") known++;
    if (result === "missed") missed++;
  }
  return { answered: known + missed, known, missed };
}

function unresolved(items, latest) {
  return items.filter((question) => latest.get(question.id)?.result === "missed");
}

function route() {
  const current = window.location.hash.slice(1);
  return sectionRoutes.includes(current) ? current : "study";
}

function go(view) {
  if (route() === view && window.location.hash) {
    render(true);
  } else {
    window.location.hash = view;
  }
}

function sessionLabel(session = currentSession()) {
  return unitById.get(session.source)?.title ?? {
    all: "全範囲",
    important: "重要問題",
    review: "わからなかった問題",
  }[session.source];
}

function newSession(source, items) {
  if (items.length === 0) return;
  visibleAnswerKey = null;
  const mode = source === "review" ? "review" : "study";
  const session = {
    id: window.crypto.randomUUID?.() ?? (Date.now() + "-" + Math.random().toString(36).slice(2)),
    source,
    ids: items.map((question) => question.id),
  };
  sessions[mode] = session;
  persist(sessionKeys[mode], session);
  go(mode === "review" ? "review-quiz" : "quiz");
}

const escapedCharacters = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
function escapeHTML(value) {
  return value.replace(/[&<>"']/g, (character) => escapedCharacters[character]);
}

function progressBar(value, max, label) {
  return `<progress class="progress-bar" value="${value}" max="${max}" aria-label="${label}"></progress>`;
}

function intro(title, detail) {
  return `<div class="intro">
    <h1 class="focus-target" tabindex="-1" data-focus>${title}</h1>
    <p>${detail}</p>
  </div>`;
}

function metrics({ answered, known, missed }, total) {
  return `<dl class="metrics">
    <div class="metric"><dt>回答済み</dt><dd>${answered} <span>/ ${total}</span></dd></div>
    <div class="metric metric--known"><dt>わかった</dt><dd>${known}</dd></div>
    <div class="metric metric--miss"><dt>要復習</dt><dd>${missed}</dd></div>
  </dl>`;
}

function overview(summary) {
  const percent = Math.floor(100 * summary.answered / questions.length);
  return `<section class="panel progress-panel" aria-labelledby="overview-title">
    <div class="progress-head">
      <h2 id="overview-title">学習の進み具合</h2>
      <strong class="percent">${percent}<span>%</span></strong>
    </div>
    ${progressBar(summary.answered, questions.length, "回答済みの割合")}
    ${metrics(summary, questions.length)}
  </section>`;
}

function resumePanel(sourceIsReview) {
  const session = sourceIsReview ? sessions.review : sessions.study;
  const progress = sessionProgress(session);
  if (!progress || progress.cursor === progress.total) return "";
  const quizRoute = sourceIsReview ? "review-quiz" : "quiz";
  return `<div class="resume-panel">
    <div><strong>${escapeHTML(sessionLabel(session))}</strong><p>${progress.cursor + 1} / ${progress.total} 問目から再開</p></div>
    <a class="button button--secondary" href="#${quizRoute}">続きから</a>
  </div>`;
}

function unitButton(unit, subtitle, action) {
  return `<button class="unit-button" type="button" data-action="${action}" data-unit="${unit.id}">
    <span>
      <strong>${escapeHTML(unit.title)}</strong>
      <span class="unit-button-meta">${subtitle}</span>
    </span>
    <span class="chevron" aria-hidden="true"></span>
  </button>`;
}

function studyPage(latest, summary) {
  return `${intro("期末テスト対策", "ローマ文化から封建社会まで、全" + questions.length + "問。")}
    ${overview(summary)}
    <section class="block" aria-labelledby="start-title">
      <h2 class="section-title" id="start-title">問題を解く</h2>
      <div class="action-grid">
        <button class="button button--primary" type="button" data-action="all">全範囲<span class="button-count">${questions.length}問</span></button>
        <button class="button button--secondary" type="button" data-action="important">重要問題<span class="button-count">${importantQuestions.length}問</span></button>
      </div>
      ${resumePanel(false)}
    </section>
    <section class="block" aria-labelledby="units-title">
      <h2 class="section-title" id="units-title">単元別</h2>
      <div class="unit-grid">
        ${units.map((unit) => unitButton(unit,
          unit.scope + "　回答済み " + measure(unit.questions, latest).answered + " / " + unit.questions.length + "問",
          "unit")).join("")}
      </div>
    </section>`;
}

function reviewPage(latest, summary) {
  const header = intro("わからなかった問題", "自己採点で「わからなかった」と答えた問題を解き直せます。");

  if (!summary.missed) {
    return `${header}
      <section class="panel empty-state">
        <h2>復習する問題はありません</h2>
        <p>学習中に「わからなかった」を選ぶと、ここに追加されます。</p>
        <a href="#study" class="button button--primary">学習へ</a>
      </section>`;
  }

  const reviewUnits = units.flatMap((unit) => {
    const count = unresolved(unit.questions, latest).length;
    return count ? [unitButton(unit, count + "問を復習", "review-unit")] : [];
  });

  return `${header}
    <section class="panel review-start">
      <p><strong>${summary.missed}問</strong>が復習待ちです。「わかった」にすると復習待ちから外れます。</p>
      <button class="button button--primary" type="button" data-action="review-all">まとめて復習する<span class="button-count">${summary.missed}問</span></button>
    </section>
    ${resumePanel(true)}
    <section class="block" aria-labelledby="review-units">
      <h2 class="section-title" id="review-units">単元別に復習</h2>
      <div class="unit-grid">${reviewUnits.join("")}</div>
    </section>`;
}

function dayKey(date) {
  return [date.getFullYear(), date.getMonth(), date.getDate()].join("/");
}

function activityChart() {
  const counts = new Map();
  for (const attempt of attempts.values()) {
    const day = dayKey(new Date(attempt.at));
    counts.set(day, (counts.get(day) ?? 0) + 1);
  }

  const today = new Date();
  const days = Array.from({ length: 7 }, (_, index) => {
    const date = new Date(today.getFullYear(), today.getMonth(), today.getDate() - 6 + index);
    return { date, count: counts.get(dayKey(date)) ?? 0 };
  });
  const largest = Math.max(1, ...days.map((day) => day.count));
  return `<section class="panel" aria-labelledby="activity-title">
    <h2 id="activity-title">直近7日</h2>
    <p class="activity-totals"><span>今日 <strong>${days.at(-1).count}回</strong></span><span>累計 <strong>${attempts.size}回</strong></span></p>
    <dl class="activity-chart">
      ${days.map(({ date, count }) => `<div>
        <dt class="activity-date">${monthAndDay.format(date)}</dt>
        <dd class="activity-value">
          <span class="activity-count">${count}<span class="sr-only">回</span></span>
          <span class="activity-track" aria-hidden="true"><span class="activity-fill" style="--fill:${100 * count / largest}%"></span></span>
        </dd>
      </div>`).join("")}
    </dl>
  </section>`;
}

function recordPage(latest, summary) {
  return `${intro("学習記録", "解答と途中の進み具合を、このブラウザに自動保存します。")}
    ${overview(summary)}
    <div class="block record-grid">
      ${activityChart()}
      <section class="panel" aria-labelledby="unit-records">
        <h2 id="unit-records">単元別の回答数</h2>
        <ul class="record-units">
          ${units.map((unit) => {
            const count = measure(unit.questions, latest).answered;
            return `<li>
              <div class="unit-record-heading"><span>${escapeHTML(unit.title)}</span><span class="number">${count} / ${unit.questions.length}問</span></div>
              ${progressBar(count, unit.questions.length, escapeHTML(unit.title))}
            </li>`;
          }).join("")}
        </ul>
      </section>
    </div>`;
}

function resultsPage(progress, latest) {
  const session = currentSession();
  const toReview = unresolved(progress.ids.map((id) => questionById.get(id)), latest).length;
  const back = session.source === "review" ? "review" : "study";
  return `<div class="quiz">
    <div class="quiz-toolbar">
      <a class="text-button" href="#${back}">← ${back === "review" ? "復習" : "学習"}に戻る</a>
      <button class="text-button" type="button" data-action="undo">1問戻る</button>
    </div>
    <section class="panel result-panel" aria-labelledby="results-title">
      <h1 id="results-title" class="focus-target" tabindex="-1" data-focus>学習完了</h1>
      <p class="muted small">${escapeHTML(sessionLabel())}</p>
      ${metrics({ ...progress, missed: progress.total - progress.known }, progress.total)}
      <div class="action-grid result-actions">
        ${toReview > 0
          ? `<button class="button button--primary" type="button" data-action="review-session">この回の要復習を解く<span class="button-count">${toReview}問</span></button>`
          : ""}
        <a class="button ${toReview ? "button--secondary" : "button--primary"}" href="#record">学習記録を見る</a>
      </div>
    </section>
  </div>`;
}

function quizPage(latest) {
  const session = currentSession();
  const progress = sessionProgress(session);
  if (route() === "review-quiz" && !progress?.total) {
    return reviewPage(latest, measure(questions, latest));
  }
  if (!progress) {
    return `<section class="panel empty-state">
      <h1 class="focus-target" tabindex="-1" data-focus>問題を選ぶ</h1>
      <p>全範囲、重要問題、単元別から始められます。</p>
      <a class="button button--primary" href="#study">学習へ</a>
    </section>`;
  }
  if (progress.cursor === progress.total) return resultsPage(progress, latest);

  const question = questionById.get(progress.ids[progress.cursor]);
  const unit = unitById.get(question.unitId);
  const revealed = visibleAnswerKey === keyFor(question.id);
  const back = session.source === "review" ? "review" : "study";

  return `<div class="quiz">
    <div class="quiz-toolbar">
      <a class="text-button" href="#${back}">← ${back === "review" ? "復習" : "学習"}に戻る</a>
      ${progress.cursor ? '<button class="text-button" type="button" data-action="undo">1問戻る</button>' : ""}
    </div>
    <div class="quiz-progress-row">
      <span>${escapeHTML(sessionLabel())}</span>
      <span class="number">${progress.cursor + 1} / ${progress.total} 問</span>
    </div>
    ${progressBar(progress.answered, progress.total, "この回の回答済み問題")}
    <article class="panel quiz-card" aria-labelledby="question-heading">
      <div class="question-meta">
        <span>${escapeHTML(unit.title)}</span>
        ${question.important ? '<span class="important-label">重要</span>' : ""}
      </div>
      <h1 id="question-heading" class="question-heading focus-target" tabindex="-1" data-focus>${escapeHTML(question.prompt)}</h1>
      <div class="answer-area" id="answer-area" ${revealed ? "" : "hidden"}>
        <p class="answer-label">答え</p>
        <p class="answer-text focus-target" id="quiz-answer" tabindex="-1">${escapeHTML(question.answer)}</p>
        ${question.note ? `<p class="answer-note">${escapeHTML(question.note)}</p>` : ""}
      </div>
    </article>
    <div class="quiz-actions">
      ${revealed
        ? `<div class="action-grid">
          <button class="button button--review" type="button" data-action="missed">わからなかった</button>
          <button class="button button--primary" type="button" data-action="known">わかった</button>
        </div>
        <p class="shortcut">1 わからなかった　　2 わかった</p>`
        : `<button class="button button--primary button--full" type="button" data-action="reveal" aria-controls="answer-area" aria-expanded="false">答えを見る</button>
        <p class="shortcut">スペースキーで答えを見る</p>`}
    </div>
  </div>`;
}

function render(focus = false) {
  const latest = getLatestAttempts();
  const summary = measure(questions, latest);
  const current = route();
  const navRoute = { quiz: "study", "review-quiz": "review" }[current] ?? current;

  for (const link of navigation) {
    if (link.dataset.route === navRoute) link.setAttribute("aria-current", "page");
    else link.removeAttribute("aria-current");
  }
  navCount.textContent = summary.missed;
  navCount.hidden = !summary.missed;
  navCount.setAttribute("aria-label", "未復習 " + summary.missed + "問");

  switch (current) {
    case "quiz":
    case "review-quiz": app.innerHTML = quizPage(latest); break;
    case "review": app.innerHTML = reviewPage(latest, summary); break;
    case "record": app.innerHTML = recordPage(latest, summary); break;
    default: app.innerHTML = studyPage(latest, summary);
  }

  if (focus) {
    window.scrollTo(0, 0);
    app.querySelector("[data-focus]")?.focus({ preventScroll: true });
  }
}

function activeQuestion() {
  const progress = sessionProgress();
  return progress && progress.cursor < progress.total
    ? questionById.get(progress.ids[progress.cursor])
    : null;
}

function reveal() {
  const question = activeQuestion();
  if (!question || visibleAnswerKey === keyFor(question.id)) return;
  visibleAnswerKey = keyFor(question.id);
  render();

  const answer = document.getElementById("quiz-answer");
  const answerArea = document.getElementById("answer-area");
  answer?.focus({ preventScroll: true });
  if (answerArea && answerArea.getBoundingClientRect().bottom > window.innerHeight - 96) {
    answerArea.scrollIntoView({ block: "center" });
  }
}

function grade(result) {
  const question = activeQuestion();
  if (!question) return;
  const key = keyFor(question.id);
  if (visibleAnswerKey !== key || attempts.has(key)) return;

  const attempt = { questionId: question.id, result, at: Date.now() };
  attempts.set(key, attempt);
  persist(key, attempt);
  visibleAnswerKey = null;
  announcement.textContent = result === "known"
    ? "「わかった」と記録しました。"
    : "復習する問題に追加しました。";
  render(true);
}

function undo() {
  const progress = sessionProgress();
  if (!progress?.cursor) return;
  const key = keyFor(progress.ids[progress.cursor - 1]);
  attempts.delete(key);
  persist(key, null);
  visibleAnswerKey = key;
  announcement.textContent = "直前の判定を取り消しました。";
  render(true);
}

app.addEventListener("click", (event) => {
  const button = event.target.closest("[data-action]");
  if (!button) return;
  const unit = unitById.get(button.dataset.unit);

  switch (button.dataset.action) {
    case "all": newSession("all", questions); break;
    case "important": newSession("important", importantQuestions); break;
    case "unit": if (unit) newSession(unit.id, unit.questions); break;
    case "review-all": newSession("review", unresolved(questions, getLatestAttempts())); break;
    case "review-unit": if (unit) newSession("review", unresolved(unit.questions, getLatestAttempts())); break;
    case "review-session":
      newSession("review", unresolved(currentSession().ids.map((id) => questionById.get(id)), getLatestAttempts()));
      break;
    case "reveal": reveal(); break;
    case "known": grade("known"); break;
    case "missed": grade("missed"); break;
    case "undo": undo(); break;
  }
});

window.addEventListener("keydown", (event) => {
  if (!["quiz", "review-quiz"].includes(route()) || event.repeat || event.altKey || event.ctrlKey || event.metaKey
    || event.target.closest?.("button, a, input, textarea, select")) return;
  const question = activeQuestion();
  if (!question) return;
  const revealed = visibleAnswerKey === keyFor(question.id);

  if (!revealed && event.code === "Space") {
    event.preventDefault();
    reveal();
  } else if (revealed && (event.key === "1" || event.key === "2")) {
    event.preventDefault();
    grade(event.key === "2" ? "known" : "missed");
  }
});

window.addEventListener("hashchange", () => {
  visibleAnswerKey = null;
  render(true);
});
window.addEventListener("storage", (event) => {
  if (event.storageArea !== storage) return;
  if (event.key === sessionKeys.study || event.key === sessionKeys.review) {
    const mode = event.key === sessionKeys.review ? "review" : "study";
    sessions[mode] = readSession(event.newValue);
    visibleAnswerKey = null;
  } else if (event.key?.startsWith(attemptPrefix)) {
    restoreAttempt(event.key, event.newValue);
  } else if (event.key === null) {
    attempts.clear();
    sessions.study = null;
    sessions.review = null;
    visibleAnswerKey = null;
  } else {
    return;
  }
  render();
});

render();
