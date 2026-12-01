// tutorwise.ca/comprehensions/teacher: the tutor's side.
//
// Sign in with Google. Firestore rules (isTeacher) decide who is a teacher;
// this page only shows what the rules allow. Readings are uploaded with the
// admin tool (node tw.mjs upload ...); everything else happens here.

import { initializeApp } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js";
import { getAuth, GoogleAuthProvider, signInWithPopup, signInWithRedirect, signOut, onAuthStateChanged } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js";
import {
  getFirestore, collection, doc, getDoc, getDocs, setDoc, updateDoc, onSnapshot, serverTimestamp, writeBatch,
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";
import { getFunctions, httpsCallable } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-functions.js";
import { gradeSubmission, applyWrittenScore } from "./grade.js?v=1";
import { loadCatalog, coverUrl, skillStats, levelOf, familyOf, recommend, workingGrade, MIN_MARKS } from "../skills.js?v=1";

const STUDENT_URL = "https://tutorwise.ca/comprehensions/";
const app = document.getElementById("app");
const topMeta = document.getElementById("topbar-meta");
const tabsEl = document.getElementById("tabs");
app.classList.add("teacher");
// Loaded by ../app.js (the one sign-in page): going back to sign-in means reloading it.
const backToSignIn = (message) => { try { if (message) sessionStorage.setItem("tw-signin-msg", message); } catch { /* ignore */ } location.reload(); };

// ---------- DOM helper (text only, never innerHTML) ------------------------
function h(tag, attrs = {}, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v == null || v === false) continue;
    if (k === "class") el.className = v;
    else if (k.startsWith("on")) el.addEventListener(k.slice(2), v);
    else if (k === "value") el.value = v;
    else if (k === "checked") el.checked = !!v;
    else el.setAttribute(k, v === true ? "" : v);
  }
  for (const kid of kids.flat(Infinity)) {
    if (kid == null || kid === false) continue;
    el.append(kid instanceof Node ? kid : document.createTextNode(String(kid)));
  }
  return el;
}

const fmtDate = (iso) => {
  if (!iso) return "";
  const d = typeof iso === "string" ? new Date(iso) : iso.toDate ? iso.toDate() : iso;
  return d.toLocaleString("en-CA", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
};
const plural = (n, w) => `${n} ${w}${n === 1 ? "" : "s"}`;
const cap = (s) => (s ? s[0].toUpperCase() + s.slice(1) : "");

async function copy(text, statusEl) {
  try { await navigator.clipboard.writeText(text); if (statusEl) statusEl.textContent = "Copied"; }
  catch { if (statusEl) statusEl.textContent = "Couldn't copy. Select the text and press Ctrl+C."; }
  if (statusEl) setTimeout(() => { statusEl.textContent = ""; }, 2500);
}

// ---------- Firebase -------------------------------------------------------
const fb = window.TUTORWISE_FIREBASE || {};
const fbApp = initializeApp(fb);
const auth = getAuth(fbApp);
const db = getFirestore(fbApp);
// AI marking help (Cloud Function in the Comprehensions repo, firebase/functions).
const suggestMarks = httpsCallable(getFunctions(fbApp, "northamerica-northeast2"), "suggestComprehensionMarks", { timeout: 200000 });

// ---------- state ----------------------------------------------------------
const S = {
  user: null,
  keys: new Map(),        // key id -> data
  modules: new Map(),     // module_id -> student view
  answerKeys: new Map(),  // module_id -> key (loaded when marking)
  subs: [],               // submissions, newest first
  grades: new Map(),      // submission_id -> grade result
  catalog: null,
  full: new Map(),        // module_id -> full reading, loaded on demand
  student: null,          // key id of the open student profile
  assign: null,           // "Add readings" filters for the open profile
  libGrade: null,
  progress: new Map(),   // progress doc id -> live progress
  liveOpen: null,         // progress doc id expanded on the Live now tab
  tab: "live",
  filter: "tomark",
  open: null,             // submission_id being marked
  markView: null,         // submission_id whose marking view is on screen
  editing: null,          // key id being edited
  created: null,          // {key, name} just created, shown once
  loaded: { keys: false, subs: false, grades: false, modules: false },
};
let unsubs = [];

// ---------- sign-in --------------------------------------------------------
function renderSignIn(message = "") {
  tabsEl.hidden = true;
  topMeta.replaceChildren(h("span", {}, "Teacher"));
  const err = h("p", { class: "key-error", role: "alert" }, message);
  const btn = h("button", { type: "button", class: "btn-primary", onclick: async () => {
    btn.disabled = true; err.textContent = "";
    try {
      const provider = new GoogleAuthProvider();
      provider.setCustomParameters({ hd: "tutorwise.ca", prompt: "select_account" });
      try { await signInWithPopup(auth, provider); }
      catch (e) {
        // Some browsers and in-app views block pop-ups; sign in on a full page instead.
        if (e.code === "auth/popup-blocked" || e.code === "auth/operation-not-supported-in-this-environment") return signInWithRedirect(auth, provider);
        throw e;
      }
    } catch (e) {
      console.error(e);
      btn.disabled = false;
      err.textContent = e.code === "auth/popup-closed-by-user" ? "" :
        e.code === "auth/unauthorized-domain" ? "Google sign-in isn't allowed on this web address yet. Add it under Firebase → Authentication → Settings → Authorized domains." :
        e.code === "auth/operation-not-allowed" ? "Google sign-in is switched off. Turn it on under Firebase → Authentication → Sign-in method." :
        "Sign-in didn't work. Try again.";
    }
  } }, "Sign in with Google");
  app.replaceChildren(h("section", { class: "key-wrap" },
    h("div", { class: "key-card" },
      h("h1", {}, "Teacher sign-in"),
      h("p", { class: "muted" }, "Use your TutorWise Google account to manage students, keys and hand-ins."),
      btn, err)));
}

// Layout preview on this computer only (see ../app.js): made-up students and marks.
if (window.TW_DEMO) {
  S.user = { email: "preview (not signed in)" };
  tabsEl.hidden = false;
  S.catalog = await loadCatalog();
  const g5 = S.catalog.modules.filter((m) => m.grade === 5).map((m) => m.id);
  const g8 = S.catalog.modules.filter((m) => m.grade === 8).map((m) => m.id);
  S.keys = new Map([
    ["AAAA", { studentId: "s1", studentName: "Demo Student", username: "demo", modules: g5.slice(0, 14), active: true, mode: "regular" }],
    ["BBBB", { studentId: "s2", studentName: "Sample Guided", username: "sample", modules: g5.slice(0, 3), active: true, mode: "guided" }],
    ["CCCC", { studentId: "s3", studentName: "New Learner", username: "newl", modules: g8.slice(0, 5), active: true, mode: "regular" }],
  ]);
  const grades = window.TW_DEMO.demoGrades(S.catalog, g5.slice(0, 6), "s1");
  S.grades = new Map(grades.map((g) => [g.submission_id, g]));
  S.subs = [...grades.map((g) => ({ submission_id: g.submission_id, module_id: g.module_id, student_id: "s1", student_name: "Demo Student", submitted_at: g.graded_at })),
    { submission_id: "demo-x", module_id: g5[6], student_id: "s1", student_name: "Demo Student", submitted_at: "2026-11-20T10:00:00Z" }];
  S.loaded = { keys: true, subs: true, grades: true, modules: false };
  S.tab = "students";
  loadModules();
}
else onAuthStateChanged(auth, (user) => {
  unsubs.forEach((u) => u()); unsubs = [];
  // A student session (anonymous) on this browser doesn't count.
  if (!user || user.isAnonymous) { S.user = null; return window.TW_PORTAL ? backToSignIn() : renderSignIn(); }
  S.user = user;
  startData();
});

function denied(e) {
  console.error(e);
  if (e.code === "permission-denied") {
    unsubs.forEach((u) => u()); unsubs = [];
    const m = `${S.user?.email || "That account"} isn't set up as a teacher. Sign in with your TutorWise account.`;
    if (window.TW_PORTAL) { try { sessionStorage.setItem("tw-signin-msg", m); } catch { /* ignore */ } signOut(auth); return; }
    signOut(auth);
    renderSignIn(m);
  }
}

function startData() {
  tabsEl.hidden = false;
  topMeta.replaceChildren(
    h("span", { class: "who" }, S.user.email),
    h("button", { type: "button", class: "btn-signout", onclick: () => signOut(auth) }, "Sign out"));
  app.replaceChildren(h("p", { class: "loading" }, "Loading…"));

  unsubs.push(onSnapshot(collection(db, "accessKeys"), (snap) => {
    S.keys = new Map(snap.docs.map((d) => [d.id, d.data()])); S.loaded.keys = true; render("keys");
  }, denied));
  unsubs.push(onSnapshot(collection(db, "submissions"), (snap) => {
    S.subs = snap.docs.map((d) => d.data()).sort((a, b) => (b.submitted_at || "").localeCompare(a.submitted_at || ""));
    S.loaded.subs = true; render("subs");
  }, denied));
  unsubs.push(onSnapshot(collection(db, "progress"), (snap) => {
    S.progress = new Map(snap.docs.map((d) => [d.id, d.data()])); render("progress");
  }, (e) => console.warn("live progress", e.code || e)));
  unsubs.push(onSnapshot(collection(db, "grades"), (snap) => {
    S.grades = new Map(snap.docs.map((d) => [d.id, d.data()])); S.loaded.grades = true; render("grades");
  }, denied));
  loadModules();
}

async function loadModules() {
  try {
    S.catalog = await loadCatalog();
    S.modules = new Map(S.catalog.modules.map((m) => [m.id, { module_id: m.id, resource_id: m.rid, title: m.title, grade: m.grade, genre: m.genre, text_type: m.type, total_marks: m.marks }]));
    S.loaded.modules = true; render();
  } catch (e) { console.error(e); app.replaceChildren(h("p", { class: "error-box" }, "The list of readings couldn't be loaded. Check your connection and reload.")); }
}

// The full reading (passage and question text), fetched the first time it is needed.
function fullModule(id) {
  if (S.full.has(id)) return S.full.get(id);
  S.full.set(id, null);
  getDoc(doc(db, "modules", id)).then((d) => { if (d.exists()) { S.full.set(id, d.data()); if (S.tab === "live") render(); } }).catch((e) => console.warn(e));
  return null;
}

// ---------- shell ----------------------------------------------------------
function statusOf(sub) {
  const g = S.grades.get(sub.submission_id);
  if (!g) return { label: "Not marked", cls: "st-new", todo: true };
  if (g.status !== "complete") return { label: `${g.marks_awarded}/${g.total_marks} · ${g.marks_pending} to mark`, cls: "st-part", todo: true };
  return { label: `${g.marks_awarded}/${g.total_marks} · ${g.percent}%`, cls: "st-done", todo: false };
}

function renderTabs() {
  const toMark = S.subs.filter((s) => statusOf(s).todo).length;
  const current = [...S.keys.values()].filter((k) => !k.replacedBy);
  const tab = (id, label, badge) => h("button", { type: "button", class: "tab", "aria-current": S.tab === id ? "page" : null,
    onclick: () => { S.tab = id; S.open = null; S.editing = null; S.student = null; S.assign = null; render(); } },
    label, badge ? h("span", { class: "badge" }, badge) : null);
  tabsEl.replaceChildren(h("div", { class: "tabs-inner" },
    tab("live", "Live now", activeNow() || null),
    tab("handins", "Hand-ins", toMark || null),
    tab("students", `Students (${current.length})`),
    tab("readings", "Readings")));
}

// `cause` is the data that changed. Live updates only redraw the views that
// show that data, so unsaved marks or a half-typed name are never wiped.
//   (none) user action: redraw whatever is showing
function render(cause = null) {
  if (!S.user) return;
  if (!Object.values(S.loaded).every(Boolean)) return;
  renderTabs();
  if (S.tab === "live") return renderLive();
  if (cause === "progress") return;
  if (S.tab === "handins") {
    if (S.open) {
      if (cause && S.markView === S.open) return; // marking in progress: leave it alone
      S.markView = S.open;
      return renderMarking(S.open);
    }
    S.markView = null;
    if (cause === "keys") return;
    return renderHandins();
  }
  S.markView = null;
  if (S.tab === "students") {
    if (cause && S.student) return; // a profile is open: don't redraw under the tutor's hands
    return renderStudents();
  }
  return renderReadings();
}

// ---------- live now ---------------------------------------------------------
// Students' pages write progress/{uid}__{reading} every few seconds while they
// work (answers, where they are, first-try results in guided mode).
const ACTIVE_MS = 2 * 60 * 1000;
const msAgo = (p) => (p.updated_at?.toMillis ? Date.now() - p.updated_at.toMillis() : 0);
function agoText(ms) {
  const s = Math.max(0, Math.round(ms / 1000));
  if (s < 60) return `${s} s ago`;
  const m = Math.round(s / 60);
  if (m < 60) return `${m} min ago`;
  const hr = Math.round(m / 60);
  return hr < 24 ? `${hr} h ago` : fmtDate(new Date(Date.now() - ms));
}
const activeNow = () => [...S.progress.values()].filter((p) => !p.done && msAgo(p) < ACTIVE_MS).length;
// Keep the "20 s ago" times fresh, but never redraw over an open card.
setInterval(() => {
  if (!S.user || !Object.values(S.loaded).every(Boolean)) return;
  if (S.tab === "live" && !S.liveOpen) render("progress"); else renderTabs();
}, 10000);

function liveStatus(p) {
  if (p.done) return { label: "Finished", cls: "st-done" };
  const ms = msAgo(p);
  if (ms < ACTIVE_MS) return { label: `Active · ${agoText(ms)}`, cls: "st-live" };
  return { label: `Idle · last ${agoText(ms)}`, cls: "st-new" };
}

function renderLive() {
  const rows = [...S.progress.entries()]
    .filter(([, p]) => msAgo(p) < 7 * 24 * 3600 * 1000)
    .sort((a, b) => msAgo(a[1]) - msAgo(b[1]));
  app.replaceChildren(h("section", { class: "panel" },
    h("div", { class: "panel-head" }, h("h1", {}, "Live now"),
      h("p", { class: "muted" }, "Updates by itself. Active means the student did something in the last 2 minutes. Tap a student to see their answers.")),
    rows.length
      ? h("div", { class: "live-list" }, rows.map(([id, p]) => liveCard(id, p)))
      : h("p", { class: "empty" }, "Nobody has worked in the last week. When a student opens a reading, they appear here.")));
}

function liveCard(id, p) {
  const st = liveStatus(p);
  const open = S.liveOpen === id;
  const pct = p.total ? Math.round((100 * (p.answered || 0)) / p.total) : 0;
  const ev = p.events || [];
  const first = ev.filter((e) => e.first).length;
  const toggle = () => { S.liveOpen = open ? null : id; render(); };
  return h("article", { class: `live-card${open ? " open" : ""}` },
    h("button", { type: "button", class: "live-head", "aria-expanded": String(open), onclick: toggle },
      h("span", { class: "live-name" }, p.student_name, p.kind === "guided" ? h("span", { class: "pill-guided" }, "Guided") : null),
      h("span", { class: `status ${st.cls}` }, st.label),
      h("span", { class: "live-title" }, p.title || moduleTitle(p.module_id)),
      h("span", { class: "live-where" }, p.kind === "guided"
        ? `Now: ${p.where || "?"}${ev.length ? ` · right on the first try: ${first} of ${ev.length}` : ""}`
        : `${p.answered || 0} of ${p.total || "?"} questions answered`),
      h("span", { class: "live-bar", "aria-hidden": "true" }, h("span", { style: `width:${pct}%` }))),
    open ? liveDetail(p) : null);
}

function liveDetail(p) {
  const mod = p.kind === "guided" ? null : fullModule(p.module_id);
  const findQ = (qid) => mod?.questions?.find((x) => x.question_id === qid);
  const label = (qid) => { const q = findQ(qid); return q ? `${q.number}. ${q.text}` : qid; };
  const shown = (qid, a) => { const o = findQ(qid)?.options?.find((x) => x.key === a); return o ? `${a}. ${o.text}` : a; };
  const ans = Object.entries(p.answers || {});
  const ev = p.events || [];
  return h("div", { class: "live-detail" },
    h("h2", {}, p.kind === "guided" ? "Written answers so far" : "Answers so far"),
    ans.length
      ? ans.map(([k, a]) => h("div", { class: "live-answer" },
          h("p", {}, h("strong", {}, p.kind === "guided" ? k : label(k))),
          h("p", { class: "answer" }, p.kind === "guided" ? a : shown(k, a))))
      : h("p", { class: "muted" }, "Nothing written yet."),
    p.kind === "guided" && ev.length ? [
      h("h2", {}, "Each step so far"),
      h("div", { class: "table-wrap" }, h("table", { class: "list" },
        h("thead", {}, h("tr", {}, h("th", {}, "Step"), h("th", {}, "First try"), h("th", {}, "Tries"), h("th", {}, "Help level"), h("th", {}, "Seconds"))),
        h("tbody", {}, ev.map((e) => h("tr", {},
          h("td", {}, e.where), h("td", {}, e.first ? "Yes" : "No", e.fast ? " (fast, may be a guess)" : ""),
          h("td", {}, String(e.tries)), h("td", {}, String(e.hint)), h("td", {}, String(e.secs))))))),
      p.report ? h("details", {}, h("summary", {}, "Full guided report (text)"), h("pre", { class: "live-report" }, p.report)) : null,
    ] : null);
}

// ---------- hand-ins list --------------------------------------------------
function moduleTitle(id) { return S.modules.get(id)?.title || id; }

function renderHandins() {
  const rows = S.subs.filter((s) => S.filter === "all" || statusOf(s).todo);
  const chip = (id, label) => h("button", { type: "button", class: "chip", "aria-pressed": String(S.filter === id),
    onclick: () => { S.filter = id; render(); } }, label);
  app.replaceChildren(h("section", { class: "panel" },
    h("div", { class: "panel-head" },
      h("h1", {}, "Hand-ins"),
      h("div", { class: "chips" }, chip("tomark", "To mark"), chip("all", `All (${S.subs.length})`))),
    rows.length
      ? h("div", { class: "table-wrap" }, h("table", { class: "list" },
          h("thead", {}, h("tr", {}, h("th", {}, "Handed in"), h("th", {}, "Student"), h("th", {}, "Reading"), h("th", {}, "Mark"))),
          h("tbody", {}, rows.map((s) => {
            const st = statusOf(s);
            return h("tr", { class: "clickable", tabindex: "0",
              onclick: () => { S.open = s.submission_id; render(); },
              onkeydown: (e) => { if (e.key === "Enter") { S.open = s.submission_id; render(); } } },
              h("td", { class: "nowrap" }, fmtDate(s.submitted_at)),
              h("td", {}, s.student_name),
              h("td", {}, moduleTitle(s.module_id)),
              h("td", {}, h("span", { class: `status ${st.cls}` }, st.label)));
          }))))
      : h("p", { class: "empty" }, S.filter === "all"
          ? "No hand-ins yet. They appear here as soon as a student hands in."
          : "Nothing to mark. New hand-ins appear here automatically.")));
}

// ---------- marking one hand-in ---------------------------------------------
async function renderMarking(id) {
  const sub = S.subs.find((s) => s.submission_id === id);
  if (!sub) { S.open = null; return render(); }
  const mod = null; // the answer key carries the passage
  let key = S.answerKeys.get(sub.module_id);
  if (!key) {
    app.replaceChildren(h("p", { class: "loading" }, "Loading answer key…"));
    try {
      const k = await getDoc(doc(db, "answerKeys", sub.module_id));
      if (!k.exists()) { app.replaceChildren(h("p", { class: "error-box" }, `There's no answer key uploaded for ${sub.module_id}. Upload it with: node tw.mjs upload ${sub.resource_id}`)); return; }
      key = k.data(); S.answerKeys.set(sub.module_id, key);
    } catch (e) { return denied(e); }
    if (S.open !== id) return; // moved on while loading
  }

  // Start from saved marks, or auto-mark fresh (multiple choice + blanks).
  const saved = S.grades.get(id);
  const base = saved || gradeSubmission(key, sub);
  const byQ = new Map(base.questions.map((q) => [q.question_id, q]));
  const picks = new Map();   // question_id -> {score, note} chosen in this view
  for (const q of base.questions) {
    if (q.type !== "multiple_choice" && q.status === "graded" && q.method !== "blank") picks.set(q.question_id, { score: q.score, note: q.reasoning || "" });
  }

  const totalTop = h("strong", {});
  const totalBottom = h("strong", {});
  const saveMsg = h("span", { class: "save-msg", role: "status" });
  function tally() {
    let got = 0, open = 0;
    for (const q of key.questions) {
      const g = byQ.get(q.question_id);
      const p = picks.get(q.question_id);
      if (p) got += p.score;
      else if (q.type === "multiple_choice" || g.method === "blank") got += g.score ?? 0;
      else open += q.marks;
    }
    const text = open
      ? `${got} / ${key.total_marks} so far · ${plural(open, "mark")} left to mark`
      : `${got} / ${key.total_marks} · ${Math.round((got / key.total_marks) * 1000) / 10}%`;
    totalTop.textContent = text;
    totalBottom.textContent = text;
  }

  const minutes = sub.started_at && sub.submitted_at ? Math.round((new Date(sub.submitted_at) - new Date(sub.started_at)) / 60000) : null;
  const passage = h("details", { class: "passage-ref" },
    h("summary", {}, "Show the passage"),
    (mod?.passage_paragraphs || key.passage_paragraphs).map((p) => h("p", {}, h("strong", {}, `[${p.n}] `), p.text)));

  const aiHooks = new Map(); // question_id -> (suggestion) => void
  const cards = key.questions.map((q) => {
    const g = byQ.get(q.question_id);
    const answer = g.answer;
    const head = h("div", { class: "mq-head" },
      h("span", { class: "q-num" }, `${q.number}.`),
      h("p", { class: "q-text" }, q.text),
      h("span", { class: "q-marks" }, `[${q.marks}]`));

    if (q.type === "multiple_choice") {
      const chosen = q.options.find((o) => o.key === answer);
      const right = answer === q.correct_option;
      const correct = q.options.find((o) => o.key === q.correct_option);
      return h("section", { class: `mq ${right ? "ok" : "bad"}` }, head,
        h("p", { class: "mq-answer" }, chosen ? `(${chosen.key}) ${chosen.text}` : "No answer"),
        h("p", { class: "mq-auto" }, right ? `Correct · ${q.marks}/${q.marks}` : `Marked automatically · 0/${q.marks} · answer is (${correct.key}) ${correct.text}`),
        !right && answer && q.distractor_notes?.[answer] && h("p", { class: "muted small" }, q.distractor_notes[answer]));
    }

    // Written answer: score buttons + rubric.
    const note = h("input", { type: "text", class: "mq-note", placeholder: "Comment (optional; the student sees it with their mark)", "aria-label": `Note for question ${q.number}`,
      value: picks.get(q.question_id)?.note || "",
      oninput: (e) => { const p = picks.get(q.question_id); if (p) p.note = e.target.value; } });
    const scoreBtns = h("div", { class: "scores", role: "radiogroup", "aria-label": `Mark for question ${q.number}` });
    const card = h("section", { class: "mq" });
    const aiLine = h("p", { class: "mq-ai", hidden: true });
    aiHooks.set(q.question_id, (sg) => {
      aiLine.hidden = false;
      aiLine.replaceChildren(h("strong", {}, `AI suggests ${sg.score}/${q.marks}: `), sg.reason,
        picks.get(q.question_id)?.score !== sg.score
          ? h("button", { type: "button", class: "btn-mini", onclick: () => {
              picks.set(q.question_id, { score: sg.score, note: note.value || `AI: ${sg.reason}` });
              note.value = picks.get(q.question_id).note; paint(); tally(); aiHooks.get(q.question_id)(sg);
            } }, "Use this")
          : h("span", { class: "muted small" }, " (filled in; press Save marks to keep it)"));
    });
    function paint() {
      const p = picks.get(q.question_id);
      scoreBtns.querySelectorAll("button").forEach((b) => b.setAttribute("aria-checked", String(p?.score === Number(b.dataset.s))));
      card.classList.toggle("pending", !p && g.method !== "blank");
    }
    for (let s = 0; s <= q.marks; s++) {
      scoreBtns.append(h("button", { type: "button", role: "radio", "data-s": String(s), "aria-checked": "false",
        onclick: () => { picks.set(q.question_id, { score: s, note: note.value }); paint(); tally(); } }, String(s)));
    }
    const blank = !String(answer ?? "").trim();
    const rubric = h("details", { class: "rubric", open: true },
      h("summary", {}, "Marking guide"),
      q.marking_criteria?.length && h("ul", {}, q.marking_criteria.map((c) => h("li", {}, `${c.criterion} `, h("span", { class: "muted" }, `(${plural(c.marks, "mark")})`)))),
      q.rubric_levels?.length && h("ul", { class: "levels" }, [...q.rubric_levels].sort((a, b) => b.score - a.score).map((l) => h("li", {}, h("strong", {}, `${l.score}: `), l.descriptor))),
      q.grading_notes && h("p", { class: "small" }, h("strong", {}, "Notes: "), q.grading_notes),
      q.model_answer && h("p", { class: "small" }, h("strong", {}, "Model answer: "), q.model_answer),
      q.evidence_paragraphs?.length && h("p", { class: "small muted" }, `Evidence in paragraph ${q.evidence_paragraphs.join(", ")}`));
    card.append(head,
      h("p", { class: `mq-answer${blank ? " blank" : ""}` }, blank ? "No answer (0 marks unless you change it)" : answer),
      aiLine,
      h("div", { class: "mq-mark" }, h("span", { class: "small muted" }, "Mark:"), scoreBtns, note),
      rubric);
    card.addEventListener("ai-refresh", paint);
    paint();
    return card;
  });

  const aiMsg = h("span", { class: "save-msg", role: "status" });
  const hasWritten = key.questions.some((q) => q.type !== "multiple_choice" && String(byQ.get(q.question_id)?.answer ?? "").trim());
  const aiBtn = h("button", { type: "button", class: "btn-secondary", onclick: async () => {
    aiBtn.disabled = true; aiMsg.textContent = "Asking the AI… (up to a minute)";
    try {
      const { data } = await suggestMarks({ submission_id: id });
      let filled = 0;
      for (const sg of data.suggestions || []) {
        if (!aiHooks.has(sg.question_id)) continue;
        if (!picks.has(sg.question_id)) { picks.set(sg.question_id, { score: sg.score, note: `AI: ${sg.reason}` }); filled++; }
        aiHooks.get(sg.question_id)(sg);
      }
      cards.forEach((c) => c.dispatchEvent(new Event("ai-refresh")));
      tally();
      aiMsg.textContent = filled
        ? `Filled in ${plural(filled, "suggestion")}. Check each one, change any you disagree with, then press Save marks.`
        : "Suggestions are shown under each answer. Nothing was saved.";
    } catch (e) {
      console.error(e);
      const m = String(e.message || "");
      aiMsg.textContent = m === "setup" ? "AI marking isn't set up yet (the Anthropic key is missing or wrong)."
        : m === "busy" || e.code === "functions/resource-exhausted" ? "The AI is busy or today's limit is used up. Try again later."
        : m === "nothing" ? "There are no written answers to mark."
        : m === "declined" ? "The AI declined to mark this one. Please mark it yourself."
        : e.code === "functions/not-found" || e.code === "functions/internal" && /not found/i.test(m) ? "AI marking isn't switched on yet."
        : "The AI couldn't make suggestions this time. Please mark it yourself or try again.";
    }
    aiBtn.disabled = false;
  } }, "Suggest marks with AI");

  const saveBtn = h("button", { type: "button", class: "btn-primary", onclick: async () => {
    saveBtn.disabled = true; saveMsg.textContent = "Saving…";
    try {
      let result = gradeSubmission(key, sub); // fresh base, then apply every written mark
      for (const [qid, p] of picks) result = applyWrittenScore(result, key, qid, p.score, { method: "teacher", reasoning: p.note || null });
      await setDoc(doc(db, "grades", id), {
        ...result, student_name: sub.student_name, student_id: sub.student_id,
        released: result.status === "complete", // the student sees marks only when marking is finished
        marked_by: S.user.email, marked_at: serverTimestamp(),
      });
      saveMsg.textContent = result.status === "complete" ? "Saved. The student can now see this mark." : "Saved. Some answers still need a mark.";
    } catch (e) { console.error(e); saveMsg.textContent = "Couldn't save. Check your connection and try again."; }
    saveBtn.disabled = false;
  } }, "Save marks");

  app.replaceChildren(h("section", { class: "panel marking" },
    h("button", { type: "button", class: "btn-link back", onclick: () => { S.open = null; render(); } }, "← All hand-ins"),
    h("div", { class: "mark-head" },
      h("div", {},
        h("h1", {}, sub.student_name),
        h("p", { class: "muted" }, `${moduleTitle(sub.module_id)} · handed in ${fmtDate(sub.submitted_at)}${minutes != null ? ` · took ${plural(minutes, "minute")}` : ""}`)),
      h("p", { class: "total-line" }, totalTop)),
    passage,
    hasWritten ? h("div", { class: "ai-bar" }, aiBtn, aiMsg,
      h("p", { class: "small muted" }, "The AI only suggests. Nothing counts until you press Save marks. Only the answers and the marking guide are sent, never the student's name.")) : null,
    cards,
    h("div", { class: "save-bar" }, totalBottom, saveMsg, saveBtn)));
  tally();
}

// ---------- students -------------------------------------------------------
// One row per student; open one for their profile: skills, recommended next
// readings, history, and assigning or removing readings.

const currentKeys = () => [...S.keys.entries()].filter(([, k]) => !k.replacedBy);

// Everything we know about one student, worked out from hand-ins and marks.
function studentData(k) {
  const subs = S.subs.filter((s) => s.student_id === k.studentId);
  const latest = new Map(); // module_id -> newest grade
  for (const s of subs) {
    const g = S.grades.get(s.submission_id);
    if (!g) continue;
    const old = latest.get(s.module_id);
    if (!old || String(g.graded_at || "") > String(old.graded_at || "")) latest.set(s.module_id, g);
  }
  const grades = [...latest.values()];
  const stats = skillStats(grades, S.catalog);
  const handed = new Set(subs.map((s) => s.module_id));
  const toMark = subs.filter((s) => statusOf(s).todo).length;
  const live = [...S.progress.values()].filter((p) => p.student_id === k.studentId).sort((a, b) => msAgo(a) - msAgo(b))[0];
  const grade = workingGrade(S.catalog, k.modules || []);
  return { subs, grades, latest, stats, handed, toMark, live, grade };
}

function weakest(stats, n = 2) {
  return [...stats.skills.entries()].filter(([, s]) => s.enough).sort((a, b) => a[1].pct - b[1].pct).slice(0, n);
}
function strongest(stats, n = 2) {
  return [...stats.skills.entries()].filter(([, s]) => s.enough && s.pct >= 80).sort((a, b) => b[1].pct - a[1].pct).slice(0, n);
}
const skillName = (code) => S.catalog.skills[code]?.name || code;
const lvPill = (pct, text) => h("span", { class: `pill lv-${levelOf(pct).key}` }, text ?? `${pct}%`);

function renderStudents() {
  if (S.student && S.keys.has(S.student)) return renderProfile(S.student);
  S.student = null;
  const rows = currentKeys().sort((a, b) => Number(b[1].active) - Number(a[1].active) || a[1].studentName.localeCompare(b[1].studentName));
  app.replaceChildren(h("section", { class: "panel" },
    h("div", { class: "panel-head" }, h("h1", {}, "Students"),
      h("p", { class: "muted" }, "Open a student to see their skills, what to give them next, and to add or remove readings.")),
    rows.length
      ? h("div", { class: "stu-grid" }, rows.map(([id, k]) => {
          const d = studentData(k);
          const done = d.handed.size, total = (k.modules || []).length;
          const weak = weakest(d.stats, 1)[0];
          return h("button", { type: "button", class: `stu-card${k.active ? "" : " off"}`, onclick: () => { S.student = id; S.assign = null; render(); } },
            h("span", { class: "stu-top" },
              h("span", { class: "avatar", "aria-hidden": "true" }, k.studentName.slice(0, 1).toUpperCase()),
              h("span", { class: "stu-name" }, k.studentName,
                h("span", { class: "muted small" }, k.username ? `@${k.username}` : "no login yet", d.grade ? ` · Grade ${d.grade}` : "")),
              k.mode === "guided" ? h("span", { class: "pill-guided" }, "Guided") : null,
              !k.active ? h("span", { class: "status st-off" }, "Off") : null),
            h("span", { class: "stu-nums" },
              h("span", {}, h("strong", {}, `${done}/${total}`), " readings done"),
              h("span", {}, h("strong", {}, d.stats.overall.pct == null ? "–" : `${d.stats.overall.pct}%`), " average"),
              d.toMark ? h("span", { class: "status st-new" }, `${d.toMark} to mark`) : null),
            h("span", { class: "live-bar", "aria-hidden": "true" }, h("span", { style: `width:${total ? Math.round((100 * done) / total) : 0}%` })),
            h("span", { class: "stu-foot muted small" },
              weak ? ["Work on: ", h("strong", {}, skillName(weak[0])), ` (${weak[1].pct}%)`] : "Not enough marked work for skills yet",
              d.live ? ` · last active ${agoText(msAgo(d.live))}` : ""));
        }))
      : h("p", { class: "empty" }, "No students yet."),
    h("p", { class: "muted small" }, "To add a new student, tell Claude their name and readings (you type their password yourself). Adding students from this page comes with the Firebase upgrade.")));
}

async function saveModules(id, modules, msgEl) {
  try { await updateDoc(doc(db, "accessKeys", id), { modules, updatedAt: serverTimestamp() }); }
  catch (e) { console.error(e); if (msgEl) msgEl.textContent = "Couldn't save. Check your connection and try again."; }
}

function renderProfile(id) {
  const k = S.keys.get(id);
  const d = studentData(k);
  const cat = S.catalog;
  const assigned = (k.modules || []).map((mid) => cat.byId.get(mid) || { id: mid, title: mid, grade: 0, q: [], marks: 0 });
  const done = d.handed.size;
  const msg = h("span", { class: "save-msg", role: "status" });
  S.assign = S.assign || { grade: d.grade || 5, skill: "", text: "", picked: new Set() };
  const A = S.assign;

  // --- header
  const head = h("div", { class: "prof-head" },
    h("span", { class: "avatar big", "aria-hidden": "true" }, k.studentName.slice(0, 1).toUpperCase()),
    h("div", { class: "prof-id" },
      h("h1", {}, k.studentName),
      h("p", { class: "muted" }, k.username ? `Signs in as ${k.username}` : "No login yet", d.grade ? ` · working at Grade ${d.grade}` : "",
        d.live ? ` · last active ${agoText(msAgo(d.live))}` : "")),
    h("div", { class: "prof-stats" },
      h("div", { class: "pstat" }, h("strong", {}, `${done}/${assigned.length}`), h("span", {}, "readings done")),
      h("div", { class: "pstat" }, h("strong", {}, d.stats.overall.pct == null ? "–" : `${d.stats.overall.pct}%`), h("span", {}, "average")),
      h("div", { class: "pstat" }, h("strong", {}, String(d.toMark)), h("span", {}, "to mark"))));

  const controls = h("div", { class: "row" },
    h("label", { class: "pick" }, h("input", { type: "checkbox", checked: k.mode === "guided", onchange: async (e) => {
      try { await updateDoc(doc(db, "accessKeys", id), { mode: e.target.checked ? "guided" : "regular", updatedAt: serverTimestamp() }); }
      catch (err) { console.error(err); msg.textContent = "Couldn't change the mode."; }
    } }), h("span", {}, "Guided mode (step-by-step page)")),
    h("label", { class: "pick" }, h("input", { type: "checkbox", checked: !!k.active, onchange: async (e) => {
      try { await updateDoc(doc(db, "accessKeys", id), { active: e.target.checked, updatedAt: serverTimestamp() }); }
      catch (err) { console.error(err); msg.textContent = "Couldn't change access."; }
    } }), h("span", {}, "Can sign in")), msg);

  // --- strengths / needs work
  const strong = strongest(d.stats, 3), weak = weakest(d.stats, 3).filter(([, s]) => s.pct < 80);
  const summary = h("div", { class: "two-col" },
    h("section", { class: "card tint-ok" }, h("h2", {}, "Strengths"),
      strong.length ? h("ul", { class: "plain" }, strong.map(([c, s]) => h("li", {}, lvPill(s.pct), " ", skillName(c))))
        : h("p", { class: "muted" }, d.stats.readings ? "No skill at 80% or above yet." : "Shows after the first marked reading.")),
    h("section", { class: "card tint-warn" }, h("h2", {}, "Work on next"),
      weak.length ? h("ul", { class: "plain" }, weak.map(([c, s]) => h("li", {}, lvPill(s.pct), " ", skillName(c), h("span", { class: "muted small" }, ` · ${cat.skills[c]?.what || ""}`))))
        : h("p", { class: "muted" }, d.stats.readings ? "Nothing below 80% with enough evidence." : "Shows after the first marked reading.")));

  // --- every skill, with the evidence
  const fams = Object.keys(cat.families);
  const skillsCard = h("section", { class: "card" },
    h("h2", {}, "Skills"),
    h("p", { class: "muted small" }, `Each question is tagged with one skill. A skill's score is marks earned out of marks possible on its questions, across ${plural(d.stats.readings, "marked reading")}. A level shows once ${MIN_MARKS} marks have been attempted.`),
    d.stats.readings ? h("div", { class: "table-wrap" }, h("table", { class: "list skills-table" },
      h("thead", {}, h("tr", {}, ["Skill", "Score", "", "Evidence"].map((t) => h("th", {}, t)))),
      h("tbody", {}, fams.flatMap((fam) => {
        const codes = Object.keys(cat.skills).filter((c) => familyOf(c) === fam && d.stats.skills.has(c));
        if (!codes.length) return [];
        const f = d.stats.families.get(fam);
        return [h("tr", { class: "fam-row" }, h("td", {}, h("strong", {}, cat.families[fam])), h("td", {}, f.enough ? lvPill(f.pct) : ""), h("td", {}), h("td", { class: "muted small" }, `${f.earned}/${f.possible} marks`)),
          ...codes.map((c) => {
            const s = d.stats.skills.get(c);
            return h("tr", {}, h("td", { title: cat.skills[c].what }, skillName(c), h("span", { class: "muted small" }, ` ${c.replace("ENG-RC-", "")}`)),
              h("td", {}, s.enough ? `${s.pct}%` : h("span", { class: "muted" }, "–")),
              h("td", { class: "bar-cell" }, h("span", { class: "bar" }, h("span", { class: s.enough ? `lv-${levelOf(s.pct).key}` : "lv-none", style: `width:${s.enough ? s.pct : 0}%` }))),
              h("td", { class: "muted small" }, `${s.earned}/${s.possible} marks · ${plural(s.n, "question")}${s.enough ? "" : " · not enough yet"}`));
          })];
      })))) : h("p", { class: "muted" }, "No marked readings yet."));

  // --- recommended next
  const recs = d.grade ? recommend(cat, { grade: d.grade, doneIds: [...d.handed], stats: d.stats, limit: 4 }) : [];
  const isAssigned = new Set(k.modules || []);
  const recCard = h("section", { class: "card" },
    h("h2", {}, "Recommended next"),
    h("p", { class: "muted small" }, weak.length
      ? `Grade ${d.grade} readings not done yet, with the most marks on the skills to work on.`
      : `Grade ${d.grade || "?"} readings not done yet. Recommendations sharpen once some work is marked.`),
    recs.length ? h("div", { class: "rec-grid" }, recs.map(({ m, why }) => h("div", { class: "rec" },
      coverUrl(m) ? h("img", { src: coverUrl(m), alt: "", loading: "lazy" }) : h("div", { class: "rec-blank" }),
      h("div", { class: "rec-body" },
        h("strong", {}, m.title),
        h("span", { class: "muted small" }, `${cap(m.genre || m.type)} · ${m.marks} marks`),
        why.length ? h("span", { class: "small" }, "Practises: ", why.map(skillName).join(", ")) : null,
        isAssigned.has(m.id)
          ? h("span", { class: "status st-done" }, "Already assigned")
          : h("button", { type: "button", class: "btn-mini", onclick: () => saveModules(id, [...(k.modules || []), m.id], msg) }, "Assign")))))
      : h("p", { class: "muted" }, d.grade ? "No readings left at this grade." : "Assign a first reading to set the grade."));

  // --- assigned readings + add more
  const stOf = (mid) => (d.latest.has(mid) && d.latest.get(mid).status === "complete" ? "marked" : d.handed.has(mid) ? "handed" : "todo");
  const assignedCard = h("section", { class: "card" },
    h("div", { class: "panel-head" }, h("h2", {}, `Assigned readings (${assigned.length})`),
      assigned.some((m) => stOf(m.id) === "todo") ? h("button", { type: "button", class: "btn-mini", onclick: () => {
        if (confirm(`Remove every reading ${k.studentName} has not started? Finished work stays.`)) saveModules(id, (k.modules || []).filter((mid) => stOf(mid) !== "todo"), msg);
      } }, "Remove all not done") : null),
    assigned.length ? h("div", { class: "table-wrap tall" }, h("table", { class: "list" },
      h("thead", {}, h("tr", {}, ["Reading", "Grade", "Status", ""].map((t) => h("th", {}, t)))),
      h("tbody", {}, assigned.map((m) => {
        const st = stOf(m.id), g = d.latest.get(m.id);
        const sub = d.subs.find((s) => s.module_id === m.id);
        return h("tr", {},
          h("td", {}, m.title),
          h("td", {}, m.grade ? String(m.grade) : ""),
          h("td", {}, st === "marked" ? lvPill(Math.round((100 * g.marks_awarded) / g.total_marks), `${g.marks_awarded}/${g.total_marks}`)
            : st === "handed" ? h("span", { class: "status st-new" }, "To mark") : h("span", { class: "muted" }, "Not done")),
          h("td", { class: "nowrap" },
            sub ? h("button", { type: "button", class: "btn-mini", onclick: () => { S.tab = "handins"; S.open = sub.submission_id; render(); } }, st === "marked" ? "View" : "Mark") : null,
            st === "todo" ? h("button", { type: "button", class: "btn-mini", onclick: () => saveModules(id, (k.modules || []).filter((x) => x !== m.id), msg) }, "Remove") : null));
      })))) : h("p", { class: "muted" }, "Nothing assigned yet."));

  const grades = [...new Set(cat.modules.map((m) => m.grade))].sort((a, b) => a - b);
  const text = A.text.trim().toLowerCase();
  const pool = cat.modules.filter((m) => m.grade === A.grade && !isAssigned.has(m.id)
    && (!A.skill || m.q.some((q) => q[4] === A.skill))
    && (!text || `${m.title} ${m.topic || ""} ${m.genre || ""}`.toLowerCase().includes(text)));
  const redo = () => render();
  const addCard = h("section", { class: "card" },
    h("h2", {}, "Add readings"),
    h("div", { class: "row filters" },
      h("label", {}, "Grade ", h("select", { onchange: (e) => { A.grade = Number(e.target.value); A.picked.clear(); redo(); } },
        grades.map((g) => h("option", { value: String(g), selected: g === A.grade }, `Grade ${g}`)))),
      h("label", {}, "Skill ", h("select", { onchange: (e) => { A.skill = e.target.value; redo(); } },
        h("option", { value: "" }, "Any skill"),
        Object.keys(cat.skills).map((c) => h("option", { value: c, selected: c === A.skill }, skillName(c))))),
      h("input", { type: "search", placeholder: "Search title or topic", value: A.text, "aria-label": "Search readings",
        onchange: (e) => { A.text = e.target.value; redo(); } }),
      h("button", { type: "button", class: "btn-mini", disabled: !pool.length, onclick: () => saveModules(id, [...(k.modules || []), ...pool.map((m) => m.id)], msg) },
        `Assign all ${pool.length} shown`)),
    pool.length ? h("div", { class: "pick-grid" }, pool.map((m) => h("label", { class: "pick-card" },
      h("input", { type: "checkbox", checked: A.picked.has(m.id), onchange: (e) => { e.target.checked ? A.picked.add(m.id) : A.picked.delete(m.id); addBtn.textContent = `Assign selected (${A.picked.size})`; addBtn.disabled = !A.picked.size; } }),
      coverUrl(m) ? h("img", { src: coverUrl(m), alt: "", loading: "lazy" }) : h("span", { class: "rec-blank" }),
      h("span", { class: "pick-text" }, h("strong", {}, m.title), h("span", { class: "muted small" }, `${cap(m.genre || m.type)} · ${m.marks} marks`)))))
      : h("p", { class: "muted" }, "No unassigned readings match."));
  const addBtn = h("button", { type: "button", class: "btn-primary", disabled: !A.picked.size, onclick: () => {
    const add = [...A.picked]; A.picked.clear();
    saveModules(id, [...(k.modules || []), ...add], msg);
  } }, `Assign selected (${A.picked.size})`);
  addCard.append(h("div", { class: "row-end" }, addBtn));

  app.replaceChildren(h("section", { class: "panel profile" },
    h("button", { type: "button", class: "btn-link back", onclick: () => { S.student = null; S.assign = null; render(); } }, "← All students"),
    head, controls, summary, recCard, skillsCard, assignedCard, addCard));
}

// ---------- readings -------------------------------------------------------
function renderReadings() {
  const cat = S.catalog;
  const assigned = new Map();
  for (const [, k] of currentKeys()) if (k.active) for (const m of k.modules || []) assigned.set(m, (assigned.get(m) || 0) + 1);
  const handed = new Map();
  for (const s of S.subs) handed.set(s.module_id, (handed.get(s.module_id) || 0) + 1);
  const grades = [...new Set(cat.modules.map((m) => m.grade))].sort((a, b) => a - b);
  S.libGrade = S.libGrade ?? grades[0];
  const mods = cat.modules.filter((m) => m.grade === S.libGrade);
  const top = (m) => {
    const c = new Map();
    for (const q of m.q) c.set(q[4], (c.get(q[4]) || 0) + q[3]);
    return [...c].sort((a, b) => b[1] - a[1]).slice(0, 3).map(([code]) => skillName(code)).join(", ");
  };
  app.replaceChildren(h("section", { class: "panel" },
    h("div", { class: "panel-head" }, h("h1", {}, `Readings (${cat.modules.length})`),
      h("div", { class: "chips" }, grades.map((g) => h("button", { type: "button", class: "chip", "aria-pressed": String(g === S.libGrade),
        onclick: () => { S.libGrade = g; render(); } }, `G${g}`)))),
    h("div", { class: "lib-grid" }, mods.map((m) => h("div", { class: "lib-card" },
      coverUrl(m) ? h("img", { src: coverUrl(m), alt: "", loading: "lazy" }) : h("div", { class: "rec-blank" }),
      h("div", { class: "rec-body" },
        h("strong", {}, m.title),
        h("span", { class: "muted small" }, `${cap(m.genre || m.type)} · ${m.q.length} questions · ${m.marks} marks`),
        h("span", { class: "small" }, "Main skills: ", top(m)),
        h("span", { class: "muted small" }, `${assigned.get(m.id) ? plural(assigned.get(m.id), "student") : "Nobody"} assigned · ${plural(handed.get(m.id) || 0, "hand-in")}`)))))));
}
