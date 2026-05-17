/**
 * 词汇库：`words-data.js` 全书（书中顺序）。
 * 每天一组 100 个词；总天数 = ceil(全书词数 / 100)。
 * 从第 2 天起：先复习昨天筛出的弱项，再学当天新的一组。
 */

const STORAGE = {
  flow: "gaokao_book_flow_v3",
  session: "gaokao_book_session_v3",
  streak: "gaokao_word_streak_v2",
  wordbook: "gaokao_wordbook_v1",
};

const SESSION_VER = 3;

const allWords = (window.WORDS_DATA || [])
  .map((item) => ({
    id: item.word,
    rank: item.rank,
    word: item.word,
    meanings: item.meanings || [],
    forms: item.forms || "",
  }))
  .sort((a, b) => a.rank - b.rank);

const PER_DAY = 100;
const ALL_WORD_IDS = allWords.map((w) => w.id);
const BOOK_TOTAL = ALL_WORD_IDS.length;
const TOTAL_PLAN_DAYS = Math.max(1, Math.ceil(BOOK_TOTAL / PER_DAY));

const state = {
  streakDays: 0,
  flow: getDefaultFlow(),
  session: null,
  ui: {
    tab: "learn",
    wbFlow: null,
    /** 生词本列表：all | vague | unknown */
    wbFilter: "all",
    /** 按日期分组折叠状态：dayKey -> boolean（true 为展开） */
    wbExpandedDays: {},
    /** 列表里「不稳」词是否已展开中文，仅影响列表展示 */
    wbRevealedMeans: {},
    mcqFeedbackBusy: false,
  },
};

/** 四选一反馈文案（干净克制，随机轮换） */
const MCQ_FEEDBACK_MSG = {
  correct: ["对了", "记下了", "很好"],
  wrong: ["正确答案已标出", "差一点点，记下来就好", "看释义巩固一下"],
  neutral: ["已标记，稍后会重点练"],
};

let mcqFeedbackToken = 0;

const els = {};

document.addEventListener("DOMContentLoaded", init);

function getDefaultFlow() {
  return {
    completedDay: 0,
    nextReviewPool: null,
  };
}

function init() {
  bindElements();
  bindEvents();
  wireSpeechSynthesisVoices();
  loadStreak();
  loadFlow();
  resumeOrStartSession();
  setTab("learn");
  bootCloudSync();
  render();
}

function bootCloudSync() {
  if (!window.GaokaoCloud || typeof window.GaokaoCloud.boot !== "function") return;
  window.GaokaoCloud.boot({
    getSnapshot: buildCloudSnapshot,
    applySnapshot: applyCloudSnapshot,
  });
}

function bindElements() {
  els.learnSection = document.querySelector("#learnSection");
  els.wordbookSection = document.querySelector("#wordbookSection");
  els.wordbookRoot = document.querySelector("#wordbookRoot");
  els.taskCard = document.querySelector("#taskCard");
  els.wbBadge = document.querySelector("#wbBadge");
  els.exportBtn = document.querySelector("#exportBtn");
  els.importBtn = document.querySelector("#importBtn");
  els.importFileInput = document.querySelector("#importFileInput");
  els.nextDayBtn = document.querySelector("#simulateDay2Btn");
  els.resetTestBtn = document.querySelector("#resetTestBtn");
}

function bindEvents() {
  document.querySelectorAll(".tab-bar__btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      const tab = btn.dataset.tab;
      if (!tab || tab === state.ui.tab) return;
      setTab(tab);
      render();
    });
  });
  els.exportBtn?.addEventListener("click", exportData);
  els.importBtn?.addEventListener("click", () => els.importFileInput?.click());
  els.importFileInput?.addEventListener("change", importData);
  els.nextDayBtn?.addEventListener("click", () => startNextDayFromButton());
  els.resetTestBtn?.addEventListener("click", () => {
    if (!confirm("确定清空学习进度和生词本，并从头开始？")) return;
    resetAllTestData();
    loadFlow();
    resumeOrStartSession();
    setTab("learn");
    queueCloudSync("reset");
    render();
  });
}

function loadStreak() {
  const d = loadJson(STORAGE.streak, { streakDays: 0, lastStudyStamp: "" });
  state.streakDays = Number(d.streakDays || 0);
}

function loadFlow() {
  const raw = loadJson(STORAGE.flow, {});
  const merged = { ...getDefaultFlow(), ...raw };
  if (!merged.nextReviewPool && merged.poolAfterDay1) {
    merged.nextReviewPool = merged.poolAfterDay1;
  }
  delete merged.poolAfterDay1;
  delete merged.poolAfterDay2;
  state.flow = merged;
}

function saveFlow() {
  saveJson(STORAGE.flow, state.flow);
  queueCloudSync("flow");
}

function loadSession() {
  return loadJson(STORAGE.session, null);
}

function saveSession(sess) {
  state.session = sess;
  saveJson(STORAGE.session, sess);
  queueCloudSync("session");
}

function resetAllTestData() {
  localStorage.removeItem(STORAGE.flow);
  localStorage.removeItem(STORAGE.session);
  localStorage.removeItem(STORAGE.wordbook);
  state.flow = getDefaultFlow();
  state.session = null;
  state.ui.wbFlow = null;
  state.ui.wbFilter = "all";
  state.ui.wbExpandedDays = {};
  state.ui.wbRevealedMeans = {};
}

function setTab(tab) {
  state.ui.tab = tab;
  if (els.learnSection) els.learnSection.hidden = tab !== "learn";
  if (els.wordbookSection) els.wordbookSection.hidden = tab !== "wordbook";
  document.querySelectorAll(".tab-bar__btn").forEach((btn) => {
    const on = btn.dataset.tab === tab;
    btn.classList.toggle("is-active", on);
    btn.setAttribute("aria-selected", on ? "true" : "false");
  });
}

function loadWordbook() {
  return loadJson(STORAGE.wordbook, { entries: {} });
}

function saveWordbook(data) {
  saveJson(STORAGE.wordbook, data);
  queueCloudSync("wordbook");
}

function syncWordbookFromScreening(wordId, tag) {
  const wb = loadWordbook();
  if (!wb.entries) wb.entries = {};
  if (tag === "known") {
    delete wb.entries[wordId];
    if (state.ui.wbRevealedMeans) delete state.ui.wbRevealedMeans[wordId];
  } else {
    wb.entries[wordId] = { tag, at: Date.now() };
  }
  saveWordbook(wb);
}

function removeWordFromBook(wordId) {
  const wb = loadWordbook();
  if (wb.entries[wordId]) {
    delete wb.entries[wordId];
    saveWordbook(wb);
  }
  if (state.ui.wbRevealedMeans) delete state.ui.wbRevealedMeans[wordId];
}

function getWordbookIdGroups() {
  const wb = loadWordbook();
  const entries = wb.entries || {};
  const unknown = Object.entries(entries)
    .filter(([, v]) => v.tag === "unknown")
    .map(([id]) => id);
  const vague = Object.entries(entries)
    .filter(([, v]) => v.tag === "vague")
    .map(([id]) => id);
  return {
    vague: sortIdsByWbTime(vague, entries),
    unknown: sortIdsByWbTime(unknown, entries),
  };
}

function getSortedWordbookIds() {
  const { vague, unknown } = getWordbookIdGroups();
  const filter = state.ui.wbFilter || "all";
  if (filter === "vague") return vague;
  if (filter === "unknown") return unknown;
  return [...vague, ...unknown];
}

function updateWbBadge() {
  const wb = loadWordbook();
  const n = Object.keys(wb.entries || {}).length;
  if (els.wbBadge) els.wbBadge.textContent = String(n);
}

function resumeOrStartSession() {
  const saved = loadSession();
  const today = getTodayStamp();

  if (state.flow.completedDay >= TOTAL_PLAN_DAYS) {
    mkAllDoneSession(today);
    return;
  }

  if (
    saved &&
    saved.sessionVersion === SESSION_VER &&
    saved.todayStamp === today &&
    saved.phase &&
    [
      "reviewVague",
      "reviewUnknown",
      "screening",
      "learnVague",
      "learnUnknown",
      "landing",
      "dayDone",
    ].includes(saved.phase)
  ) {
    state.session = saved;
    return;
  }

  if (state.flow.completedDay === 0) {
    startDayN(1, today);
    return;
  }

  mkLandingSession(state.flow.completedDay + 1, today);
}

function mkAllDoneSession(today) {
  state.session = {
    sessionVersion: SESSION_VER,
    todayStamp: today,
    activeDay: 0,
    phase: "allDone",
    batchWords: [],
    screenIndex: 0,
    tags: {},
    reviewVagueQueue: [],
    reviewVagueIndex: 0,
    reviewUnknownQueue: [],
    reviewUnknownIndex: 0,
    learnVagueQueue: [],
    learnVagueIndex: 0,
    learnUnknownQueue: [],
    learnUnknownIndex: 0,
    remedialWordId: null,
    remedialPhase: null,
    remedialMode: null,
    screeningClassify: null,
  };
  saveSession(state.session);
}

function mkLandingSession(day, today) {
  state.session = {
    sessionVersion: SESSION_VER,
    todayStamp: today,
    activeDay: day,
    phase: "landing",
    landingForDay: day,
    batchWords: [],
    screenIndex: 0,
    tags: {},
    reviewVagueQueue: [],
    reviewVagueIndex: 0,
    reviewUnknownQueue: [],
    reviewUnknownIndex: 0,
    learnVagueQueue: [],
    learnVagueIndex: 0,
    learnUnknownQueue: [],
    learnUnknownIndex: 0,
    remedialWordId: null,
    remedialPhase: null,
    remedialMode: null,
    screeningClassify: null,
  };
  saveSession(state.session);
}

function startDayN(n, today) {
  const startIdx = (n - 1) * PER_DAY;
  const endIdx = Math.min(startIdx + PER_DAY, BOOK_TOTAL);
  const batch = ALL_WORD_IDS.slice(startIdx, endIdx);
  let phase = "screening";
  let reviewVague = [];
  let reviewUnknown = [];

  if (n > 1 && state.flow.nextReviewPool) {
    reviewVague = [...(state.flow.nextReviewPool.vague || [])].sort(sortIdsByRank);
    reviewUnknown = [...(state.flow.nextReviewPool.unknown || [])].sort(sortIdsByRank);
    if (reviewVague.length + reviewUnknown.length > 0) {
      phase = reviewVague.length > 0 ? "reviewVague" : "reviewUnknown";
    }
  }

  state.session = {
    sessionVersion: SESSION_VER,
    todayStamp: today,
    activeDay: n,
    phase,
    batchWords: batch,
    screenIndex: 0,
    tags: {},
    reviewVagueQueue: reviewVague,
    reviewVagueIndex: 0,
    reviewUnknownQueue: reviewUnknown,
    reviewUnknownIndex: 0,
    learnVagueQueue: [],
    learnVagueIndex: 0,
    learnUnknownQueue: [],
    learnUnknownIndex: 0,
    remedialWordId: null,
    remedialPhase: null,
    remedialMode: null,
    screeningClassify: null,
  };
  saveSession(state.session);
}

function startNextDayFromButton() {
  const f = state.flow;
  if (f.completedDay === 0) return;
  if (f.completedDay >= TOTAL_PLAN_DAYS) return;
  const next = f.completedDay + 1;
  registerStudyActivity();
  startDayN(next, getTodayStamp());
  render();
}

function sortIdsByRank(a, b) {
  return getWord(a).rank - getWord(b).rank;
}

function pad2(n) {
  return String(n).padStart(2, "0");
}

/** 本地日历日 YYYY-MM-DD */
function formatLocalYMD(d) {
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
}

function localTodayYMD() {
  return formatLocalYMD(new Date());
}

function localYesterdayYMD() {
  const d = new Date();
  d.setDate(d.getDate() - 1);
  return formatLocalYMD(d);
}

/** 生词本条目加入日；无时间则 legacy，排在最后 */
function wordbookDayKey(meta) {
  const ts = meta?.at;
  if (!ts || typeof ts !== "number") return "legacy";
  const d = new Date(ts);
  if (Number.isNaN(d.getTime())) return "legacy";
  return formatLocalYMD(d);
}

function sortIdsByWbTime(ids, entries) {
  return [...ids].sort((a, b) => {
    const ta = entries[a]?.at || 0;
    const tb = entries[b]?.at || 0;
    if (tb !== ta) return tb - ta;
    return sortIdsByRank(a, b);
  });
}

/** 日区块标题：今天 / 昨天 / M月D日 */
function wordbookDayHeadLabels(dayKey) {
  if (dayKey === "legacy") return { main: "更早", sub: "无添加时间，按书中顺序" };
  const today = localTodayYMD();
  const yest = localYesterdayYMD();
  const [y, m, d] = dayKey.split("-").map(Number);
  const sub = `${m}月${d}日`;
  if (dayKey === today) return { main: "今天", sub };
  if (dayKey === yest) return { main: "昨天", sub };
  return { main: sub, sub: `${y}年` };
}

function sortWordbookDayKeysDesc(keys) {
  const real = keys.filter((k) => k !== "legacy").sort((a, b) => b.localeCompare(a));
  if (keys.includes("legacy")) real.push("legacy");
  return real;
}

/** 按日聚合：每天内不稳在前、不会在后，各按加入时间倒序 */
function buildWordbookDayPlan(entries, filter, vagueIdsAll, unknownIdsAll) {
  const dayMap = new Map();
  const ensure = (dk) => {
    if (!dayMap.has(dk)) dayMap.set(dk, { vague: [], unknown: [] });
    return dayMap.get(dk);
  };
  const push = (id) => {
    const meta = entries[id];
    if (!meta) return;
    const dk = wordbookDayKey(meta);
    const b = ensure(dk);
    if (meta.tag === "vague") b.vague.push(id);
    else b.unknown.push(id);
  };

  if (filter === "all") {
    vagueIdsAll.forEach(push);
    unknownIdsAll.forEach(push);
  } else if (filter === "vague") {
    vagueIdsAll.forEach(push);
  } else {
    unknownIdsAll.forEach(push);
  }

  return sortWordbookDayKeysDesc([...dayMap.keys()]).map((dayKey) => {
    const b = dayMap.get(dayKey);
    return {
      dayKey,
      vague: sortIdsByWbTime(b.vague, entries),
      unknown: sortIdsByWbTime(b.unknown, entries),
    };
  });
}

// ——— 记忆提示（用户能读得懂，不讲技术） ———

function buildMemoryHelp(w) {
  const meanings = w.meanings.join("；") || "（暂无中文）";
  const pieces = [meanings];
  if (w.forms && w.forms.trim()) {
    const bits = w.forms
      .split(/[,，]/)
      .map((s) => s.trim())
      .filter(Boolean)
      .slice(0, 8);
    if (bits.length) pieces.push(`变形：${bits.join("、")}`);
  }
  return pieces;
}

// ——— 文案与渲染 ———

function escapeHtml(text) {
  return String(text || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function guide(title, body) {
  const t = String(title || "").trim();
  const b = String(body || "").trim();
  const tip = b ? `<p class="study-tip">${escapeHtml(b)}</p>` : "";
  return `
    <div class="study-guide">
      <div class="study-phase">${escapeHtml(t)}</div>
      ${tip}
    </div>
  `;
}

function pickMcqFeedbackMessage(kind) {
  const list = MCQ_FEEDBACK_MSG[kind] || MCQ_FEEDBACK_MSG.correct;
  return list[Math.floor(Math.random() * list.length)];
}

function ensureMcqFeedbackEl(root) {
  if (!root) return null;
  let el = root.querySelector(".mcq-feedback");
  if (!el) {
    el = document.createElement("div");
    el.className = "mcq-feedback";
    el.setAttribute("role", "status");
    el.setAttribute("aria-live", "polite");
    el.innerHTML = '<span class="mcq-feedback-text"></span>';
    root.appendChild(el);
  }
  return el;
}

function showMcqFeedback(root, kind, text) {
  const el = ensureMcqFeedbackEl(root);
  if (!el) return;
  el.className = `mcq-feedback mcq-feedback--${kind} is-visible`;
  const span = el.querySelector(".mcq-feedback-text");
  if (span) span.textContent = text;
}

function hideMcqFeedback(root) {
  root?.querySelector(".mcq-feedback")?.classList.remove("is-visible");
}

function setMcqOptionStates(root, idPrefix, optionCount, pickedIndex, correctIndex) {
  for (let i = 0; i < optionCount; i++) {
    const btn = root.querySelector(`#${idPrefix}${i}`);
    if (!btn) continue;
    btn.disabled = true;
    btn.classList.remove("is-correct", "is-wrong");
    if (i === correctIndex) btn.classList.add("is-correct");
    if (i === pickedIndex && pickedIndex !== correctIndex) btn.classList.add("is-wrong");
  }
}

function disableMcqControls(root) {
  if (!root) return;
  root.querySelectorAll(".option-btn, .screening-unknown-btn").forEach((btn) => {
    btn.disabled = true;
  });
}

/** 四选一反馈：标出对错 + 短文案，结束后回调 */
function runMcqChoiceFeedback(root, q, pickedIndex, idPrefix, { onDone, kind }) {
  if (!root || state.ui.mcqFeedbackBusy) return;
  state.ui.mcqFeedbackBusy = true;
  const token = ++mcqFeedbackToken;

  const isCorrect = pickedIndex === q.correctIndex;
  const feedbackKind = kind || (isCorrect ? "correct" : "wrong");

  disableMcqControls(root);
  setMcqOptionStates(root, idPrefix, q.options.length, pickedIndex, q.correctIndex);
  showMcqFeedback(root, feedbackKind, pickMcqFeedbackMessage(feedbackKind));

  const delay = isCorrect ? 520 : 680;
  window.setTimeout(() => {
    if (token !== mcqFeedbackToken) return;
    state.ui.mcqFeedbackBusy = false;
    hideMcqFeedback(root);
    onDone?.();
  }, delay);
}

function bindMcqOptions(root, q, idPrefix, handlers) {
  q.options.forEach((_, i) => {
    root.querySelector(`#${idPrefix}${i}`)?.addEventListener("click", () => {
      runMcqChoiceFeedback(root, q, i, idPrefix, {
        onDone: () => {
          if (i === q.correctIndex) handlers.onCorrect?.();
          else handlers.onWrong?.();
        },
      });
    });
  });
}

function runMcqNeutralFeedback(root, message, onDone, delayMs = 480) {
  if (!root || state.ui.mcqFeedbackBusy) return;
  state.ui.mcqFeedbackBusy = true;
  const token = ++mcqFeedbackToken;
  disableMcqControls(root);
  showMcqFeedback(root, "neutral", message || pickMcqFeedbackMessage("neutral"));
  window.setTimeout(() => {
    if (token !== mcqFeedbackToken) return;
    state.ui.mcqFeedbackBusy = false;
    hideMcqFeedback(root);
    onDone?.();
  }, delayMs);
}

/** ========== 单词读音：优先词典真人 MP3，无网/无词条时回退系统 TTS ========== */

const ENABLE_REMOTE_DICTIONARY_AUDIO = false;
const DICTIONARY_API_BASE = "https://api.dictionaryapi.dev/api/v2/entries/en/";

let wordAudioEl = null;
const dictAudioCache = new Map();
const dictAudioInflight = new Map();

function stopWordPronunciation() {
  if (wordAudioEl) {
    try {
      wordAudioEl.pause();
      wordAudioEl.removeAttribute("src");
      wordAudioEl.load();
    } catch {
      /* ignore */
    }
    wordAudioEl = null;
  }
  if (typeof window !== "undefined" && window.speechSynthesis) {
    try {
      window.speechSynthesis.cancel();
    } catch {
      /* ignore */
    }
  }
}

/** 多条读音里优先美式（与常见教材一致），否则取第一条有效 mp3 */
function pickBestDictionaryAudio(phonetics) {
  if (!Array.isArray(phonetics)) return null;
  const urls = phonetics
    .map((p) => (p && p.audio ? String(p.audio).trim() : ""))
    .filter((u) => /^https?:\/\//i.test(u));
  if (!urls.length) return null;
  const us = urls.find((u) => /-us\.mp3|american|en-us|\/us\//i.test(u));
  return us || urls[0];
}

async function fetchDictionaryAudioFromApi(wordKey) {
  if (!ENABLE_REMOTE_DICTIONARY_AUDIO) return null;
  const q = encodeURIComponent(String(wordKey || "").trim());
  if (!q) return null;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 5000);
  try {
    const res = await fetch(`${DICTIONARY_API_BASE}${q}`, { signal: ctrl.signal });
    if (!res.ok) return null;
    const data = await res.json();
    if (!Array.isArray(data) || !data[0]) return null;
    return pickBestDictionaryAudio(data[0].phonetics);
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

function resolveDictionaryAudioUrl(key) {
  const k = String(key || "").trim().toLowerCase();
  if (!k) return Promise.resolve(null);
  if (dictAudioCache.has(k)) return Promise.resolve(dictAudioCache.get(k));
  if (dictAudioInflight.has(k)) return dictAudioInflight.get(k);
  const p = fetchDictionaryAudioFromApi(k)
    .then((url) => {
      const u = url && /^https?:\/\//i.test(String(url)) ? url : null;
      dictAudioCache.set(k, u);
      return u;
    })
    .catch(() => {
      dictAudioCache.set(k, null);
      return null;
    })
    .finally(() => {
      dictAudioInflight.delete(k);
    });
  dictAudioInflight.set(k, p);
  return p;
}

function prefetchDictionaryAudio(rawWord) {
  if (!ENABLE_REMOTE_DICTIONARY_AUDIO) return;
  const k = String(rawWord || "").trim().toLowerCase();
  if (!k || dictAudioCache.has(k) || dictAudioInflight.has(k)) return;
  void resolveDictionaryAudioUrl(k);
}

function playWordAudioUrl(url, fallbackText) {
  try {
    const a = new Audio();
    a.preload = "auto";
    a.src = url;
    wordAudioEl = a;
    const done = () => {
      if (wordAudioEl === a) wordAudioEl = null;
    };
    a.addEventListener("ended", done);
    a.addEventListener("error", () => {
      done();
      if (fallbackText) speakEnglishWordSynth(fallbackText);
    });
    void a.play().catch(() => {
      done();
      if (fallbackText) speakEnglishWordSynth(fallbackText);
    });
  } catch {
    if (fallbackText) speakEnglishWordSynth(fallbackText);
  }
}

/** 当前首选英文音色（voices 异步加载后会通过 voiceschanged 清空重选） */
let preferredEnglishVoiceMemo = undefined;

function invalidatePreferredEnglishVoice() {
  preferredEnglishVoiceMemo = undefined;
}

function wireSpeechSynthesisVoices() {
  if (typeof window === "undefined" || !window.speechSynthesis) return;
  window.speechSynthesis.addEventListener("voiceschanged", invalidatePreferredEnglishVoice);
}

/** 为英文朗读挑选相对自然、柔和的系统音色（各系统命名不同，按启发式择优） */
function scoreEnglishVoiceNaturalSoft(v) {
  const n = `${v.name || ""} ${v.lang || ""}`.toLowerCase();
  let s = 0;
  if (/^en-us/i.test(v.lang || "")) s += 42;
  else if (/^en-gb/i.test(v.lang || "")) s += 24;
  else if (/^en-au/i.test(v.lang || "")) s += 18;
  else if (/^en/i.test(v.lang || "")) s += 6;
  if (/neural|enhanced|premium|natural|wavenet|\.premium|\(natural\)|online\s*\(natural\)/i.test(n)) s += 105;
  if (/google|microsoft|apple\s/.test(n)) s += 30;
  if (
    /samantha|karen|moira|tessa|victoria|serena|martha|allison|joanna|ivy|salli|kimberly|kendra|nicole|flo|emma|zoey|ava|aria|jenny|michelle|sonya|amy|olivia|siri/i.test(
      n
    )
  )
    s += 45;
  if (/compact|croak|pipe\sorgan|bad\snews|whisper|albert|fred|rocko|bruce/i.test(n)) s -= 95;
  return s;
}

function pickPreferredEnglishVoice() {
  if (typeof window === "undefined" || !window.speechSynthesis) return null;
  const all = window.speechSynthesis.getVoices();
  if (!all.length) return null;
  const en = all.filter((v) => /^en/i.test(v.lang || ""));
  if (!en.length) return null;
  return [...en].sort(
    (a, b) => scoreEnglishVoiceNaturalSoft(b) - scoreEnglishVoiceNaturalSoft(a)
  )[0];
}

function getPreferredEnglishVoice() {
  if (preferredEnglishVoiceMemo !== undefined) return preferredEnglishVoiceMemo;
  const v = pickPreferredEnglishVoice();
  if (v) preferredEnglishVoiceMemo = v;
  return v || null;
}

/** 系统 TTS 回退（需联网词典失败或无音频条目时使用） */
function speakEnglishWordSynth(text) {
  const t = String(text || "").trim();
  if (!t || typeof window === "undefined" || !window.speechSynthesis) return;
  try {
    window.speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance(t);
    const voice = getPreferredEnglishVoice();
    if (voice) {
      u.voice = voice;
      u.lang = voice.lang || "en-US";
    } else {
      u.lang = "en-US";
    }
    u.rate = 0.84;
    u.pitch = 0.95;
    u.volume = 1;
    window.speechSynthesis.speak(u);
  } catch {
    /* ignore */
  }
}

async function speakEnglishWordAsync(text) {
  const t = String(text || "").trim();
  if (!t) return;
  stopWordPronunciation();
  let audioUrl = null;
  try {
    audioUrl = await resolveDictionaryAudioUrl(t.toLowerCase());
  } catch {
    audioUrl = null;
  }
  if (audioUrl) {
    playWordAudioUrl(audioUrl, t);
    return;
  }
  speakEnglishWordSynth(t);
}

/** 朗读入口：优先真人 MP3，否则柔和 TTS */
function speakEnglishWord(text) {
  void speakEnglishWordAsync(text);
}

/** 弹层先绘制再朗读，释义与声音几乎同时出现；仍挂在点击事件的后续帧上，利于系统判定为用户手势 */
function speakEnglishWordAfterReveal(text) {
  requestAnimationFrame(() => {
    requestAnimationFrame(() => speakEnglishWord(text));
  });
}

/** 筛查页大号单词（可点击朗读） */
function screeningWordBlockHtml(w) {
  return `
    <div class="screening-word-wrap">
      <button type="button" class="screening-word" id="screeningWordSpeak" aria-label="点击朗读英文">
        ${escapeHtml(w.word)}
      </button>
      <p class="screening-word-hint">轻触单词朗读</p>
    </div>
  `;
}

/** 筛查答错后：展示释义并请学生归入「不稳」或「不会」 */
function screeningClassifyBlockHtml(w) {
  const mean = (w.meanings || []).join("；") || "（暂无中文）";
  const formsLine =
    w.forms && w.forms.trim()
      ? `<p class="screening-classify-forms">变形：${escapeHtml(
          w.forms
            .split(/[,，]/)
            .map((s) => s.trim())
            .filter(Boolean)
            .slice(0, 6)
            .join("、")
        )}</p>`
      : "";
  return `
    <div class="screening-classify">
      <p class="study-tip screening-classify-hint">没选对 · 这个词对你算？</p>
      <div class="answer-card">
        <div class="answer-title">正确释义</div>
        <div class="answer-main">${escapeHtml(mean)}</div>
      </div>
      ${formsLine}
      <button type="button" class="screening-replay-btn" id="screeningReplayBtn">再听一遍</button>
      <div class="actions actions-wordtwo">
        <button type="button" class="option-btn" id="scrV">不稳</button>
        <button type="button" class="option-btn dont-know" id="scrU">不会</button>
      </div>
    </div>
  `;
}

/** 环节进度 + 书中序号（rank） */
function wordOrdinalLine(w, progressLabel) {
  if (!w || typeof w.rank !== "number") return "";
  const book = `第 ${w.rank} 词`;
  const text = progressLabel ? `${progressLabel} · ${book}` : book;
  return `<p class="word-ordinal">${escapeHtml(text)}</p>`;
}

function render() {
  mcqFeedbackToken += 1;
  state.ui.mcqFeedbackBusy = false;
  updateWbBadge();
  updateFooterButtons();
  if (state.ui.tab === "wordbook") {
    renderWordbook();
    return;
  }

  const s = state.session;
  if (!s) {
    els.taskCard.innerHTML = `<p class="study-tip">请稍候…</p>`;
    return;
  }

  switch (s.phase) {
    case "allDone":
      renderAllDone();
      return;
    case "landing":
      renderLanding();
      return;
    case "reviewVague":
      renderReviewVague();
      return;
    case "reviewUnknown":
      renderReviewUnknown();
      return;
    case "screening":
      renderScreening();
      return;
    case "learnVague":
      renderLearnVague();
      return;
    case "learnUnknown":
      renderLearnUnknown();
      return;
    case "dayDone":
      renderDayDone();
      return;
    default:
      els.taskCard.innerHTML = `<p>出了一点问题，请点页面底部「重置」后重试。</p>`;
  }
}

function dayTitle(day) {
  const start = (day - 1) * PER_DAY + 1;
  const end = Math.min(day * PER_DAY, BOOK_TOTAL);
  return `第 ${day} 天 · 书中第 ${start}～${end} 词`;
}

function renderLanding() {
  const s = state.session;
  const d = s.landingForDay || 2;
  els.taskCard.innerHTML = `
    <div class="empty empty-top">
      <h2>${escapeHtml(dayTitle(d))}</h2>
    </div>
    <button type="button" class="primary-btn" id="enterDayBtn">开始</button>
  `;
  document.querySelector("#enterDayBtn")?.addEventListener("click", () => {
    registerStudyActivity();
    startDayN(d, getTodayStamp());
    render();
  });
}

function renderScreening() {
  const s = state.session;
  const id = s.batchWords[s.screenIndex];
  if (!id) {
    goScreeningToLearn();
    return;
  }

  if (s.screeningReveal?.wordId === id && !s.screeningClassify) {
    s.screeningClassify = id;
    s.screeningReveal = null;
    saveSession(s);
  }

  const w = getWord(id);
  const total = s.batchWords.length;
  const inClassify = s.screeningClassify === id;

  if (inClassify) {
    els.taskCard.innerHTML = `
      ${guide(`第 ${s.activeDay} 天`, "答错后请归入「不稳」或「不会」")}
      ${wordOrdinalLine(w, `筛查 ${s.screenIndex + 1}/${total}`)}
      <div class="screening-stage">
        ${screeningWordBlockHtml(w)}
        ${screeningClassifyBlockHtml(w)}
      </div>
    `;
    bindScreeningClassifyHandlers(id, w);
    prefetchDictionaryAudio(w.word);
    return;
  }

  const q = buildQuestion(id);
  els.taskCard.innerHTML = `
    ${guide(`第 ${s.activeDay} 天`, "选出正确中文 · 答对记为「熟」")}
    ${wordOrdinalLine(w, `筛查 ${s.screenIndex + 1}/${total}`)}
    <div class="screening-stage">
      ${screeningWordBlockHtml(w)}
      <div class="screening-mcq">
        <div class="screening-mcq-grid">
          ${q.options
            .map(
              (opt, i) =>
                `<button type="button" class="option-btn screening-mcq-opt" id="scrOpt${i}">${escapeHtml(opt)}</button>`
            )
            .join("")}
        </div>
        <button type="button" class="screening-unknown-btn" id="scrDontKnow">不会</button>
      </div>
    </div>
  `;

  document.querySelector("#screeningWordSpeak")?.addEventListener("click", () => speakEnglishWord(w.word));

  const card = els.taskCard;
  bindMcqOptions(card, q, "scrOpt", {
    onCorrect: () => tagScreen(id, "known"),
    onWrong: () => beginScreeningClassify(id, w),
  });

  card.querySelector("#scrDontKnow")?.addEventListener("click", () => {
    runMcqNeutralFeedback(card, null, () => tagScreen(id, "unknown"));
  });

  prefetchDictionaryAudio(w.word);
}

function beginScreeningClassify(wordId, w) {
  const s = state.session;
  s.screeningClassify = wordId;
  s.screeningReveal = null;
  saveSession(s);
  speakEnglishWordAfterReveal(w.word);
  render();
}

function bindScreeningClassifyHandlers(id, w) {
  document.querySelector("#screeningWordSpeak")?.addEventListener("click", () => speakEnglishWord(w.word));
  document.querySelector("#screeningReplayBtn")?.addEventListener("click", () => speakEnglishWord(w.word));
  document.querySelector("#scrV")?.addEventListener("click", () => tagScreen(id, "vague"));
  document.querySelector("#scrU")?.addEventListener("click", () => tagScreen(id, "unknown"));
}

function tagScreen(id, tag) {
  registerStudyActivity();
  const s = state.session;
  stopWordPronunciation();
  s.tags[id] = tag;
  s.screenIndex += 1;
  s.screeningClassify = null;
  s.screeningReveal = null;
  syncWordbookFromScreening(id, tag);
  saveSession(s);
  render();
}

function goScreeningToLearn() {
  const s = state.session;
  const vague = s.batchWords.filter((x) => s.tags[x] === "vague").sort(sortIdsByRank);
  const unk = s.batchWords.filter((x) => s.tags[x] === "unknown").sort(sortIdsByRank);
  s.learnVagueQueue = vague;
  s.learnUnknownQueue = unk;
  s.learnVagueIndex = 0;
  s.learnUnknownIndex = 0;
  s.remedialWordId = null;
  s.remedialPhase = null;
  s.remedialMode = null;
  s.screeningClassify = null;
  s.screeningReveal = null;

  if (vague.length > 0) {
    s.phase = "learnVague";
    saveSession(s);
    render();
    return;
  }
  if (unk.length > 0) {
    s.phase = "learnUnknown";
    saveSession(s);
    render();
    return;
  }
  completeCurrentDay();
}

// ——— 复习：有点印象 → 四选一 ———

function renderReviewVague() {
  const s = state.session;
  const id = s.reviewVagueQueue[s.reviewVagueIndex];
  if (!id) {
    s.phase = s.reviewUnknownQueue.length > 0 ? "reviewUnknown" : "screening";
    s.screenIndex = 0;
    s.tags = {};
    saveSession(s);
    render();
    return;
  }

  if (s.remedialWordId === id && s.remedialPhase === "reveal" && s.remedialMode === "reviewVague") {
    renderMcqReveal(id, () => {
      s.remedialPhase = "retry";
      saveSession(s);
      render();
    });
    return;
  }

  const q = buildQuestion(id);
  const total = s.reviewVagueQueue.length;
  els.taskCard.innerHTML = `
    ${wordOrdinalLine(q.word, `复习 ${s.reviewVagueIndex + 1}/${total}`)}
    <div class="word">${escapeHtml(q.word.word)}</div>
    <div class="actions">
      ${q.options
        .map((opt, i) => `<button type="button" class="option-btn" id="rv${i}">${escapeHtml(opt)}</button>`)
        .join("")}
    </div>
  `;

  const card = els.taskCard;
  bindMcqOptions(card, q, "rv", {
    onCorrect: () => {
      s.reviewVagueIndex += 1;
      s.remedialWordId = null;
      s.remedialPhase = null;
      s.remedialMode = null;
      saveSession(s);
      render();
    },
    onWrong: () => {
      s.remedialWordId = id;
      s.remedialPhase = "reveal";
      s.remedialMode = "reviewVague";
      saveSession(s);
      render();
    },
  });
}

// ——— 复习：完全不会 → 学习页 ———

function renderReviewUnknown() {
  const s = state.session;
  const id = s.reviewUnknownQueue[s.reviewUnknownIndex];
  if (!id) {
    s.phase = "screening";
    s.screenIndex = 0;
    s.tags = {};
    saveSession(s);
    render();
    return;
  }

  renderStudyCard(getWord(id), {
    title: "",
    subtitle: "",
    ordinalProgress: `复习 ${s.reviewUnknownIndex + 1}/${s.reviewUnknownQueue.length}`,
    onNext: () => {
      s.reviewUnknownIndex += 1;
      saveSession(s);
      render();
    },
  });
}

// ——— 当天学习：模糊 → 四选一 ———

function renderLearnVague() {
  const s = state.session;
  const id = s.learnVagueQueue[s.learnVagueIndex];
  if (!id) {
    if (s.learnUnknownQueue.length > 0) {
      s.phase = "learnUnknown";
      saveSession(s);
      render();
      return;
    }
    completeCurrentDay();
    return;
  }

  if (s.remedialWordId === id && s.remedialPhase === "reveal" && s.remedialMode === "learnVague") {
    renderMcqReveal(id, () => {
      s.remedialPhase = "retry";
      saveSession(s);
      render();
    });
    return;
  }

  const q = buildQuestion(id);
  const total = s.learnVagueQueue.length;
  els.taskCard.innerHTML = `
    ${wordOrdinalLine(q.word, `巩固 ${s.learnVagueIndex + 1}/${total}`)}
    <div class="word">${escapeHtml(q.word.word)}</div>
    <div class="actions">
      ${q.options
        .map((opt, i) => `<button type="button" class="option-btn" id="lv${i}">${escapeHtml(opt)}</button>`)
        .join("")}
    </div>
  `;

  const card = els.taskCard;
  bindMcqOptions(card, q, "lv", {
    onCorrect: () => {
      s.learnVagueIndex += 1;
      s.remedialWordId = null;
      s.remedialPhase = null;
      s.remedialMode = null;
      saveSession(s);
      render();
    },
    onWrong: () => {
      s.remedialWordId = id;
      s.remedialPhase = "reveal";
      s.remedialMode = "learnVague";
      saveSession(s);
      render();
    },
  });
}

// ——— 当天学习：完全不会 → 学习页 ———

function renderLearnUnknown() {
  const s = state.session;
  const id = s.learnUnknownQueue[s.learnUnknownIndex];
  if (!id) {
    completeCurrentDay();
    return;
  }

  renderStudyCard(getWord(id), {
    title: "",
    subtitle: "",
    ordinalProgress: `巩固 ${s.learnUnknownIndex + 1}/${s.learnUnknownQueue.length}`,
    onNext: () => {
      s.learnUnknownIndex += 1;
      saveSession(s);
      render();
    },
  });
}

function renderStudyCard(w, opts, mountEl) {
  const root = mountEl || els.taskCard;
  const lines = buildMemoryHelp(w);
  const btnLabel = opts.nextLabel || "下一个";
  const head =
    String(opts.title || "").trim() || String(opts.subtitle || "").trim()
      ? guide(opts.title || "释义", opts.subtitle || "")
      : "";
  root.innerHTML = `
    ${head}
    ${wordOrdinalLine(w, opts.ordinalProgress || null)}
    <div class="word">${escapeHtml(w.word)}</div>
    <div class="study-card">
      <ul class="study-card-list">
        ${lines.map((t) => `<li>${escapeHtml(t)}</li>`).join("")}
      </ul>
    </div>
    <button type="button" class="primary-btn" id="studyNextBtn">${escapeHtml(btnLabel)}</button>
  `;
  root.querySelector("#studyNextBtn")?.addEventListener("click", opts.onNext);
}

function renderMcqReveal(wordId, onContinue, mountEl) {
  const root = mountEl || els.taskCard;
  const w = getWord(wordId);
  const meaning = w.meanings.join(" / ");
  root.innerHTML = `
    ${wordOrdinalLine(w, null)}
    <div class="word">${escapeHtml(w.word)}</div>
    <div class="answer-card">
      <div class="answer-title">中文</div>
      <div class="answer-main">${escapeHtml(meaning)}</div>
    </div>
    <button type="button" class="primary-btn" id="mcqRevealBtn">再选</button>
  `;
  root.querySelector("#mcqRevealBtn")?.addEventListener("click", onContinue);
}

function completeCurrentDay() {
  const s = state.session;
  const d = s.activeDay;
  const vague = s.batchWords.filter((x) => s.tags[x] === "vague");
  const unk = s.batchWords.filter((x) => s.tags[x] === "unknown");

  state.flow.nextReviewPool = { vague, unknown: unk };
  state.flow.completedDay = d;
  saveFlow();

  if (window.GaokaoCloud?.noteDayCompleted) {
    window.GaokaoCloud.noteDayCompleted(buildDayCompletionSummary(s));
  }

  s.phase = "dayDone";
  s.dayDoneWhich = d;
  saveSession(s);
  render();
}

function renderDayDone() {
  const s = state.session;
  const d = s.dayDoneWhich || 1;

  const kn = s.batchWords.filter((x) => s.tags[x] === "known").length;
  const v = s.batchWords.filter((x) => s.tags[x] === "vague").length;
  const u = s.batchWords.filter((x) => s.tags[x] === "unknown").length;

  els.taskCard.innerHTML = `
    ${guide(d < TOTAL_PLAN_DAYS ? `第 ${d} 天完成` : "全书练完", "")}
    <div class="empty empty-top">
      <p>熟 ${kn} · 不稳 ${v} · 不会 ${u}</p>
    </div>
    ${
      d < TOTAL_PLAN_DAYS
        ? `<button type="button" class="primary-btn" id="fakeNextDayBtn">进入第 ${d + 1} 天</button>`
        : ""
    }
  `;

  document.querySelector("#fakeNextDayBtn")?.addEventListener("click", () => {
    if (state.flow.completedDay < TOTAL_PLAN_DAYS) {
      mkLandingSession(state.flow.completedDay + 1, getTodayStamp());
      render();
    }
  });
}

function renderAllDone() {
  els.taskCard.innerHTML = `
    <div class="empty empty-top">
      <h2>全书完成</h2>
      <p class="study-tip">共 ${BOOK_TOTAL} 词 · 底部「重置」「导出」「导入」</p>
    </div>
  `;
}

function buildQuestion(wordId) {
  const word = getWord(wordId);
  const answer = normalizeMeaning(word.meanings.join(" / "));
  const wrongPool = allWords
    .filter((w) => w.id !== wordId)
    .sort((a, b) => Math.abs(a.rank - word.rank) - Math.abs(b.rank - word.rank))
    .slice(0, 50)
    .map((w) => normalizeMeaning((w.meanings || []).join(" / ")))
    .filter(Boolean);
  const sampled = shuffle([...new Set(wrongPool)]).slice(0, 3);
  const options = shuffle([answer, ...sampled]);
  const correctIndex = options.findIndex((opt) => opt === answer);
  return { word, options, correctIndex };
}

function normalizeMeaning(input) {
  return String(input || "").replace(/\s+/g, " ").trim() || "（暂无释义）";
}

function queueCloudSync(reason) {
  if (!window.GaokaoCloud || typeof window.GaokaoCloud.scheduleSync !== "function") return;
  window.GaokaoCloud.scheduleSync(reason || "progress");
}

function countWordbookTags(entries) {
  const counts = { vague: 0, unknown: 0 };
  Object.values(entries || {}).forEach((item) => {
    if (item?.tag === "vague") counts.vague += 1;
    if (item?.tag === "unknown") counts.unknown += 1;
  });
  return counts;
}

function buildCloudSnapshot() {
  const wordbook = loadWordbook();
  const entries = wordbook.entries || {};
  const session = state.session;
  return {
    app: {
      name: "gaokao-core-words",
      sessionVersion: SESSION_VER,
      totalWords: BOOK_TOTAL,
      totalPlanDays: TOTAL_PLAN_DAYS,
    },
    progress: {
      completedDay: Number(state.flow.completedDay || 0),
      streakDays: Number(state.streakDays || 0),
      currentPhase: session?.phase || "",
      activeDay: Number(session?.activeDay || 0),
      wordbookCounts: countWordbookTags(entries),
      nextReviewPoolCounts: {
        vague: state.flow.nextReviewPool?.vague?.length || 0,
        unknown: state.flow.nextReviewPool?.unknown?.length || 0,
      },
      syncedAt: new Date().toISOString(),
    },
    flow: state.flow,
    session: state.session,
    wordbook,
    streak: loadJson(STORAGE.streak, {}),
  };
}

function buildDayCompletionSummary(session) {
  const day = Number(session?.activeDay || session?.dayDoneWhich || 0);
  const known = session?.batchWords?.filter((x) => session.tags[x] === "known") || [];
  const vague = session?.batchWords?.filter((x) => session.tags[x] === "vague") || [];
  const unknown = session?.batchWords?.filter((x) => session.tags[x] === "unknown") || [];
  return {
    sessionKey: `${session?.todayStamp || getTodayStamp()}-day-${day}`,
    todayStamp: session?.todayStamp || getTodayStamp(),
    day,
    knownCount: known.length,
    vagueCount: vague.length,
    unknownCount: unknown.length,
    weakWords: [...vague, ...unknown].slice(0, 40),
    completedAt: new Date().toISOString(),
  };
}

function applyCloudSnapshot(snapshot) {
  if (!snapshot || typeof snapshot !== "object") return;

  if (snapshot.flow) {
    state.flow = { ...getDefaultFlow(), ...snapshot.flow };
    saveJson(STORAGE.flow, state.flow);
  }

  if (snapshot.session) {
    state.session = snapshot.session;
    saveJson(STORAGE.session, state.session);
  }

  if (snapshot.wordbook) {
    saveJson(STORAGE.wordbook, snapshot.wordbook);
  }

  if (snapshot.streak) {
    saveJson(STORAGE.streak, snapshot.streak);
  }

  loadStreak();
  loadFlow();
  resumeOrStartSession();
  render();
}

function getWord(wordId) {
  return allWords.find((w) => w.id === wordId);
}

function loadJson(key, fallback) {
  try {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : fallback;
  } catch {
    return fallback;
  }
}

function saveJson(key, value) {
  localStorage.setItem(key, JSON.stringify(value));
}

function getTodayStamp() {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
}

function registerStudyActivity() {
  const todayStamp = getTodayStamp();
  const streakData = loadJson(STORAGE.streak, { streakDays: 0, lastStudyStamp: "" });
  if (streakData.lastStudyStamp === todayStamp) {
    state.streakDays = Number(streakData.streakDays || 0);
    return;
  }
  const yesterday = getRelativeDayStamp(-1);
  const next = streakData.lastStudyStamp === yesterday ? Number(streakData.streakDays || 0) + 1 : 1;
  saveJson(STORAGE.streak, { streakDays: next, lastStudyStamp: todayStamp });
  state.streakDays = next;
}

function getRelativeDayStamp(off) {
  const d = new Date();
  d.setDate(d.getDate() + off);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

function shuffle(list) {
  const arr = [...list];
  for (let i = arr.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

function exportData() {
  const blob = new Blob(
    [
      JSON.stringify(
        {
          version: 4,
          flow: state.flow,
          session: state.session,
          wordbook: loadWordbook(),
          streak: loadJson(STORAGE.streak, {}),
        },
        null,
        2
      ),
    ],
    { type: "application/json" }
  );
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `gaokao-book-words-${getTodayStamp()}.json`;
  a.click();
  URL.revokeObjectURL(url);
}

function importData(e) {
  const file = e.target.files?.[0];
  if (!file) return;
  const reader = new FileReader();
  reader.onload = () => {
    try {
      const p = JSON.parse(String(reader.result || "{}"));
      if (p.flow) {
        state.flow = { ...getDefaultFlow(), ...p.flow };
        if (!state.flow.nextReviewPool && state.flow.poolAfterDay1) {
          state.flow.nextReviewPool = state.flow.poolAfterDay1;
        }
        delete state.flow.poolAfterDay1;
        delete state.flow.poolAfterDay2;
        saveFlow();
      }
      if (p.session) saveSession(p.session);
      if (p.wordbook) saveWordbook(p.wordbook);
      if (p.streak) saveJson(STORAGE.streak, p.streak);
      resumeOrStartSession();
      render();
      alert("已导入。");
    } catch {
      alert("导入失败。");
    } finally {
      e.target.value = "";
    }
  };
  reader.readAsText(file);
}

function wbBackBar() {
  return `
    <div class="wb-review-top">
      <button type="button" class="wb-back" id="wbBackBtn">← 返回</button>
    </div>
  `;
}

function renderWordbook() {
  const root = els.wordbookRoot;
  if (!root) return;

  if (state.ui.wbFlow) {
    renderWordbookFlow(root);
    return;
  }

  const entries = loadWordbook().entries || {};
  const nu = Object.values(entries).filter((x) => x.tag === "unknown").length;
  const nv = Object.values(entries).filter((x) => x.tag === "vague").length;
  const ids = getSortedWordbookIds();
  const filter = state.ui.wbFilter || "all";

  if (nu + nv === 0) {
    root.innerHTML = `
      <div class="wb-inner">
        <div class="wb-empty">
          <div class="wb-empty-icon" aria-hidden="true">◇</div>
          <h3>暂无词条</h3>
          <p>学习里标「不稳」「不会」会进本。</p>
        </div>
      </div>
    `;
    return;
  }

  if (ids.length === 0) {
    const hint = filter === "vague" ? "不稳" : filter === "unknown" ? "不会" : "该分类";
    root.innerHTML = `
      <div class="wb-inner">
        <div class="wb-head">
          <h2 class="wb-head-title">生词本</h2>
          <p class="wb-head-lead">不稳练「认义」，不会先「建义」再测验。下面按<strong>加入生词本的日期</strong>分组，同一天的新词在上，方便按日复习。</p>
          ${wbFilterRowHtml(filter, nv, nu)}
        </div>
        <div class="wb-empty">
          <p>暂无「${escapeHtml(hint)}」词条。</p>
          <p class="wb-empty-tip">点「全部」可回到完整列表。</p>
        </div>
      </div>
    `;
    bindWbFilterRow(root);
    return;
  }

  const { vague: vagueIds, unknown: unknownIds } = getWordbookIdGroups();
  const dayPlan = buildWordbookDayPlan(entries, filter, vagueIds, unknownIds);
  let bodyList = "";
  if (filter === "all") {
    bodyList = dayPlan
      .map((d) => wbDayTimeSection(d.dayKey, d.vague, d.unknown, entries, filter))
      .join("");
  } else {
    bodyList = dayPlan
      .map((d) => {
        const rowIds = filter === "vague" ? d.vague : d.unknown;
        if (!rowIds.length) return "";
        return wbDayTimeSection(d.dayKey, filter === "vague" ? rowIds : [], filter === "unknown" ? rowIds : [], entries, filter);
      })
      .join("");
  }

  root.innerHTML = `
    <div class="wb-inner">
      <div class="wb-head">
        <h2 class="wb-head-title">生词本</h2>
        <p class="wb-head-lead">不稳练「认义」，不会先「建义」再测验。下面按<strong>加入生词本的日期</strong>分组，同一天的新词在上，方便按日复习。</p>
        ${wbFilterRowHtml(filter, nv, nu)}
      </div>
      ${wbCoachHtml(filter, nv, nu)}
      ${bodyList}
    </div>
  `;

  bindWbFilterRow(root);
  bindWbDayToggle(root);

  root.querySelectorAll(".wb-remove-btn").forEach((btn) => {
    btn.addEventListener("click", (e) => {
      e.stopPropagation();
      const id = btn.getAttribute("data-wb-remove-id");
      if (!id) return;
      removeWordFromBook(id);
      render();
    });
  });

  root.querySelectorAll(".wb-item").forEach((li) => {
    const id = li.getAttribute("data-wb-id");
    if (!id) return;
    const onActivate = () => {
      const meta = entries[id];
      if (meta?.tag === "vague" && !state.ui.wbRevealedMeans?.[id]) {
        if (!state.ui.wbRevealedMeans) state.ui.wbRevealedMeans = {};
        state.ui.wbRevealedMeans[id] = true;
        render();
        return;
      }
      openWordbookReview(id);
    };
    li.addEventListener("click", onActivate);
    li.addEventListener("keydown", (e) => {
      if (e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        onActivate();
      }
    });
  });
}

function wbFilterRowHtml(filter, nv, nu) {
  const a = filter === "all" ? "true" : "false";
  const v = filter === "vague" ? "true" : "false";
  const u = filter === "unknown" ? "true" : "false";
  return `
    <div class="wb-filter-row" role="tablist" aria-label="生词分类">
      <button type="button" role="tab" class="wb-filter-btn ${filter === "all" ? "is-on" : ""}" data-wb-filter="all" aria-selected="${a}">全部</button>
      <button type="button" role="tab" class="wb-filter-btn ${filter === "vague" ? "is-on" : ""}" data-wb-filter="vague" aria-selected="${v}">不稳 ${nv}</button>
      <button type="button" role="tab" class="wb-filter-btn ${filter === "unknown" ? "is-on" : ""}" data-wb-filter="unknown" aria-selected="${u}">不会 ${nu}</button>
    </div>
  `;
}

function wbCoachHtml(filter, nv, nu) {
  const lineV =
    nv > 0
      ? `<p class="wb-coach-line"><span class="wb-coach-tag">不稳</span> 先别看列表里的中文；<strong>第一次点这一行</strong>展开释义，<strong>再点一次</strong>进入选择题。</p>`
      : "";
  const lineU =
    nu > 0
      ? `<p class="wb-coach-line"><span class="wb-coach-tag wb-coach-tag--hard">不会</span> 列表里直接显示中文；点行进入「看释义 → 小题」。</p>`
      : "";
  if (filter === "all") {
    if (!lineV && !lineU) return "";
    return `<div class="wb-coach" role="note">${lineV}${lineU}</div>`;
  }
  if (filter === "vague" && lineV) return `<div class="wb-coach" role="note">${lineV}</div>`;
  if (filter === "unknown" && lineU) return `<div class="wb-coach" role="note">${lineU}</div>`;
  return "";
}

function wbGroupBlock(title, subtitle, ids, entries) {
  if (!ids.length) return "";
  return `
    <section class="wb-group" aria-label="${escapeHtml(title)}">
      <header class="wb-group-head">
        <h3 class="wb-group-title">${escapeHtml(title)}</h3>
        <span class="wb-group-sub">${escapeHtml(subtitle)}</span>
        <span class="wb-group-count">${ids.length}</span>
      </header>
      <ul class="wb-list wb-list--flat">
        ${ids.map((id) => wbRowHtml(id, entries[id])).join("")}
      </ul>
    </section>
  `;
}

function wbDayTimeSection(dayKey, vagueIds, unknownIds, entries, filter) {
  const v = vagueIds || [];
  const u = unknownIds || [];
  if (!v.length && !u.length) return "";
  const { main, sub } = wordbookDayHeadLabels(dayKey);
  const total = v.length + u.length;
  const expanded = !!(state.ui.wbExpandedDays && state.ui.wbExpandedDays[dayKey]);
  const expandedAttr = expanded ? "true" : "false";
  const collapseClass = expanded ? "" : " is-collapsed";
  let inner = "";
  if (filter === "all") {
    inner = [
      wbGroupBlock("不稳", "认义优先 · 先回忆再展开", v, entries),
      wbGroupBlock("不会", "词义优先 · 再进小题", u, entries),
    ].join("");
  } else {
    const rowIds = filter === "vague" ? v : u;
    inner = `<div class="wb-group"><ul class="wb-list wb-list--flat">${rowIds.map((id) => wbRowHtml(id, entries[id])).join("")}</ul></div>`;
  }
  return `
    <section class="wb-day-block" aria-label="${escapeHtml(main)}">
      <button type="button" class="wb-day-head" data-wb-day-toggle="${escapeHtml(dayKey)}" aria-expanded="${expandedAttr}">
        <div class="wb-day-title-row">
          <h3 class="wb-day-title">${escapeHtml(main)}</h3>
          <div class="wb-day-meta">
            <span class="wb-day-count">${total}</span>
            <span class="wb-day-arrow" aria-hidden="true">${expanded ? "▾" : "▸"}</span>
          </div>
        </div>
        <p class="wb-day-sub">${escapeHtml(sub)}</p>
      </button>
      <div class="wb-day-body${collapseClass}">
        ${inner}
      </div>
    </section>
  `;
}

function bindWbFilterRow(root) {
  root.querySelectorAll("[data-wb-filter]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const next = btn.getAttribute("data-wb-filter");
      if (next !== "vague" && next !== "unknown" && next !== "all") return;
      state.ui.wbFilter = next;
      render();
    });
  });
}

function bindWbDayToggle(root) {
  root.querySelectorAll("[data-wb-day-toggle]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const dayKey = btn.getAttribute("data-wb-day-toggle");
      if (!dayKey) return;
      if (!state.ui.wbExpandedDays) state.ui.wbExpandedDays = {};
      state.ui.wbExpandedDays[dayKey] = !state.ui.wbExpandedDays[dayKey];
      render();
    });
  });
}

function wbRowHtml(id, meta) {
  const w = getWord(id);
  const mean = (w.meanings || []).join("；");
  const short = mean.length > 72 ? `${mean.slice(0, 72)}…` : mean;
  const isHard = meta.tag === "unknown";
  const tierClass = isHard ? "wb-item--hard" : "wb-item--soft";
  const pill = isHard
    ? `<span class="wb-pill wb-pill--hard">不会</span>`
    : `<span class="wb-pill wb-pill--soft">不稳</span>`;
  const revealed = !!(state.ui.wbRevealedMeans && state.ui.wbRevealedMeans[id]);
  const meanHtml = isHard
    ? `<div class="wb-item-mean">${escapeHtml(short)}</div>`
    : revealed
      ? `<div class="wb-item-mean">${escapeHtml(short)}</div><div class="wb-item-foot">再点本行 · 练一道</div>`
      : `<div class="wb-item-mean wb-item-mean--pending" aria-label="中文已隐藏，点按展开"><span class="wb-mean-dots">···</span></div>`;
  const rank = typeof w.rank === "number" ? `<span class="wb-item-rank">#${w.rank}</span>` : "";
  const rowAria =
    !isHard && !revealed ? ` aria-label="先回忆词义，点按展开中文"` : "";
  return `
    <li class="wb-item ${tierClass}" data-wb-id="${escapeHtml(id)}" tabindex="0"${rowAria}>
      <div class="wb-item-core">
        <div class="wb-item-top">
          <span class="wb-item-en">${escapeHtml(w.word)}</span>
          ${rank}
        </div>
        ${meanHtml}
      </div>
      <div class="wb-item-actions">
        ${pill}
        <button type="button" class="wb-remove-btn" data-wb-remove-id="${escapeHtml(id)}" aria-label="从生词本移除 ${escapeHtml(w.word)}">移除</button>
      </div>
    </li>
  `;
}

function openWordbookReview(wordId) {
  const wb = loadWordbook();
  const meta = wb.entries[wordId];
  if (!meta) return;
  if (meta.tag === "unknown") {
    state.ui.wbFlow = { wordId, step: "study", tag: "unknown" };
  } else {
    state.ui.wbFlow = { wordId, step: "quiz", tag: "vague" };
  }
  render();
}

function closeWordbookReview() {
  state.ui.wbFlow = null;
  render();
}

function renderWordbookFlow(root) {
  const flow = state.ui.wbFlow;
  if (!flow) return;
  const w = getWord(flow.wordId);
  if (!w) {
    closeWordbookReview();
    return;
  }

  if (flow.step === "study" && flow.tag === "unknown") {
    root.innerHTML = `<div class="wb-review">${wbBackBar()}<div id="wbMount"></div></div>`;
    root.querySelector("#wbBackBtn")?.addEventListener("click", closeWordbookReview);
    const mount = root.querySelector("#wbMount");
    renderStudyCard(
      w,
      {
        title: "",
        subtitle: "",
        ordinalProgress: "生词本",
        nextLabel: "做选择题",
        onNext: () => {
          state.ui.wbFlow = { wordId: flow.wordId, step: "quiz", tag: "unknown" };
          render();
        },
      },
      mount
    );
    return;
  }

  if (flow.step === "reveal") {
    root.innerHTML = `
      <div class="wb-review">
        ${wbBackBar()}
        <div id="wbRevealMount"></div>
      </div>`;
    root.querySelector("#wbBackBtn")?.addEventListener("click", closeWordbookReview);
    renderMcqReveal(
      flow.wordId,
      () => {
        state.ui.wbFlow = { wordId: flow.wordId, step: "quiz", tag: flow.tag };
        render();
      },
      root.querySelector("#wbRevealMount")
    );
    return;
  }

  if (flow.step === "quiz") {
    const q = buildQuestion(flow.wordId);
    root.innerHTML = `
      <div class="wb-review">
        ${wbBackBar()}
        ${wordOrdinalLine(q.word, "生词本")}
        <div class="word">${escapeHtml(q.word.word)}</div>
        <div class="actions">
          ${q.options
            .map((opt, i) => `<button type="button" class="option-btn" id="wbq${i}">${escapeHtml(opt)}</button>`)
            .join("")}
        </div>
        <div class="wb-actions-row" id="wbAfterOk" hidden>
          <button type="button" class="btn-secondary btn-ghost-danger" id="wbRemoveBtn">移出生词本</button>
          <button type="button" class="btn-secondary" id="wbBackListBtn">返回</button>
        </div>
      </div>
    `;
    root.querySelector("#wbBackBtn")?.addEventListener("click", closeWordbookReview);
    bindMcqOptions(root, q, "wbq", {
      onCorrect: () => {
        root.querySelector("#wbAfterOk").hidden = false;
      },
      onWrong: () => {
        state.ui.wbFlow = { ...flow, step: "reveal" };
        render();
      },
    });
    root.querySelector("#wbRemoveBtn")?.addEventListener("click", () => {
      removeWordFromBook(flow.wordId);
      closeWordbookReview();
    });
    root.querySelector("#wbBackListBtn")?.addEventListener("click", closeWordbookReview);
  }
}

function updateFooterButtons() {
  const btn = els.nextDayBtn;
  if (!btn) return;
  const c = state.flow.completedDay || 0;
  const ph = state.session?.phase;
  const can =
    c >= 1 &&
    c < TOTAL_PLAN_DAYS &&
    (ph === "landing" || ph === "dayDone");
  btn.disabled = !can;
  btn.textContent =
    c >= 1 && c < TOTAL_PLAN_DAYS ? `进入第 ${c + 1} 天` : "下一天";
}
