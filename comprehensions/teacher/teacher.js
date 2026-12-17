// tutorwise.ca/comprehensions/teacher: the tutor's side.
//
// Sign in with Google. Firestore rules (isTeacher) decide who is a teacher;
// this page only shows what the rules allow. Readings are uploaded with the
// admin tool (node tw.mjs upload ...); everything else happens here.

import { initializeApp, deleteApp } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js";
import { getAuth, GoogleAuthProvider, signInWithPopup, signInWithRedirect, signOut, onAuthStateChanged,
  initializeAuth, inMemoryPersistence, createUserWithEmailAndPassword, signInWithEmailAndPassword } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js";
import {
  getFirestore, collection, doc, getDoc, getDocs, setDoc, addDoc, updateDoc, onSnapshot, serverTimestamp,
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";
import { getFunctions, httpsCallable } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-functions.js";
import { gradeSubmission, applyWrittenScore, RESULT_SCHEMA } from "./grade.js?v=1";
import { addStudent, addStudentError } from "./add-student.js?v=1";
import {
  loadCatalog, coverUrl, skillStats, levelOf, familyOf, recommend, workingGrade, gradeAdvice, startingCheck,
  pointKind, passageGrams, copiedShare, num, HABITS, COPIED_AT, MIN_MARKS, SOLID_MARKS, WINDOW_MARKS,
  readingNo, numbered,
} from "../skills.js?v=3";
import { SKILL_MODULES } from "../modules/list.js?v=1";
import { MARK_KINDS, WORD_KINDS, PHRASE_KINDS, words, cleanMarks, pieces, addMark, savedMarks, tagsOf, markText } from "../marking-core.js?v=2";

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
const setStudentPassword = httpsCallable(getFunctions(fbApp, "northamerica-northeast2"), "setStudentPassword", { timeout: 30000 });

// ---------- state ----------------------------------------------------------
const S = {
  user: null,
  keys: new Map(),        // key id -> data
  modules: new Map(),     // module_id -> student view
  aiMarks: new Map(),     // submission_id -> the AI reply kept for that hand-in
  answerKeys: new Map(),  // module_id -> key (loaded when marking)
  subs: [],               // submissions, newest first
  grades: new Map(),      // submission_id -> grade result
  catalog: null,
  full: new Map(),        // module_id -> full reading, loaded on demand
  student: null,          // key id of the open student profile
  assign: null,           // "Add readings" filters for the open profile
  libGrade: null,
  stuView: "cards",       // Students tab: "cards" or "matrix"
  mxOpen: new Set(),      // skill groups opened in a student's matrix
  startGrade: null,       // grade picked in the starting-check card
  adding: null,           // the "Add a student" form while it is open: {name, username, grade, guided, start}
  jump: null,             // part of the profile to scroll to after a redraw
  profileSig: "",         // the open student's readings and switches, as last drawn
  progress: new Map(),   // progress doc id -> live progress
  work: new Map(),        // moduleWork doc id -> a student's work in a skill module
  modMarks: [],           // moduleMarks: the tutor's marks on module work, newest first
  modMark: null,          // the module Mark panel while it is open: {id: moduleWork id, note}
  liveOpen: null,         // progress doc id expanded on the Live now tab
  liveNotes: true,        // show the answer notes in the open Live card
  liveKept: new Set(),    // which notes are unfolded in the open Live card
  keyWait: new Map(),     // module_id -> null (loading) | false (no key), for the Live tab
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
    ["AAAA", { studentId: "s1", studentName: "Demo Student", studentNumber: "S-0001", username: "demo", modules: g5.slice(0, 14), active: true, mode: "regular" }],
    ["BBBB", { studentId: "s2", studentName: "Sample Guided", username: "sample", modules: g5.slice(0, 3), active: true, mode: "guided" }],
    ["CCCC", { studentId: "s3", studentName: "New Learner", username: "newl", modules: g8.slice(0, 5), active: true, mode: "regular" }],
  ]);
  const grades = [...window.TW_DEMO.demoGrades(S.catalog, g5.slice(0, 10), "s1"), ...window.TW_DEMO.demoGrades(S.catalog, g8.slice(0, 4), "s3", "n")];
  S.grades = new Map(grades.map((g) => [g.submission_id, g]));
  const who = { s1: "Demo Student", s3: "New Learner" };
  S.subs = [...grades.map((g) => ({ submission_id: g.submission_id, module_id: g.module_id, student_id: g.student_id, student_name: who[g.student_id], submitted_at: g.graded_at })),
    { submission_id: "demo-x", module_id: g5[10], student_id: "s1", student_name: "Demo Student", submitted_at: "2026-11-25T10:00:00Z" }];
  const dm = S.catalog.byId.get(g5[10]);
  const point = (n) => ({ id: `c${n + 1}`, marks: 1, criterion: n === 0 ? "States the idea (accept: any wording that shows it)" : "Gives one detail from the passage that supports it" });
  S.answerKeys.set(dm.id, { module_id: dm.id, resource_id: dm.rid, total_marks: dm.marks,
    passage_paragraphs: [{ n: 1, text: "This is a made-up passage for the preview. The fox waited by the frozen river until the moon came up over the hill." }, { n: 2, text: "Nothing on this page comes from a real reading or a real student." }],
    questions: dm.q.map((q) => (q[2] === "mc"
      ? { question_id: q[0], number: q[1], type: "multiple_choice", marks: q[3], text: "A made-up multiple-choice question.", correct_option: "b", options: ["a", "b", "c", "d"].map((o) => ({ key: o, text: `Choice ${o}` })) }
      : { question_id: q[0], number: q[1], type: "short_answer", marks: q[3], text: "A made-up written question.", model_answer: "A made-up model answer.",
          ...(q[3] <= 3 ? { marking_criteria: Array.from({ length: q[3] }, (_, n) => point(n)) } : { rubric_levels: Array.from({ length: q[3] + 1 }, (_, n) => ({ score: n, descriptor: `What an answer worth ${n} looks like.` })) }) })) });
  Object.assign(S.subs.find((x) => x.submission_id === "demo-x"), { schema: "tutorwise.submission/1", resource_id: dm.rid,
    answers: dm.q.map((q, j) => ({ question_id: q[0], answer: q[2] === "mc" ? "b" : j % 2 ? "The fox waited by the frozen river until the moon came up over the hill." : "It shows the animal was patient, because it stayed in one place for a long time." })) });
  S.progress = new Map([["demo__" + g5[12], { student_id: "s1", student_name: "Demo Student", kind: "regular", module_id: g5[12], title: S.catalog.byId.get(g5[12]).title,
    answered: 3, total: S.catalog.byId.get(g5[12]).q.length, done: false, updated_at: { toMillis: () => Date.now() - 26 * 3600 * 1000 },
    answers: Object.fromEntries(S.catalog.byId.get(g5[12]).q.slice(0, 4).map((q, j) => [q[0], j === 3 ? "" : q[2] === "mc" ? "c" : "A made-up unfinished answer."])) }]]);
  // The reading open on the Live tab: made-up questions and a made-up key, so
  // the preview shows the tutor's answer notes.
  const lm = S.catalog.byId.get(g5[12]);
  S.full.set(lm.id, { module_id: lm.id, passage_paragraphs: [{ n: 1, text: "This is a made-up passage for the preview." }, { n: 2, text: "Nothing on this page comes from a real reading." }], questions: lm.q.map((q) => (q[2] === "mc"
    ? { question_id: q[0], number: q[1], type: "multiple_choice", text: "A made-up multiple-choice question.", options: ["a", "b", "c", "d"].map((o) => ({ key: o, text: `Choice ${o}` })) }
    : { question_id: q[0], number: q[1], type: "short_answer", text: "A made-up written question." })) });
  S.answerKeys.set(lm.id, { module_id: lm.id, questions: lm.q.map((q) => (q[2] === "mc"
    ? { question_id: q[0], number: q[1], type: "multiple_choice", marks: q[3], correct_option: "b", options: ["a", "b", "c", "d"].map((o) => ({ key: o, text: `Choice ${o}` })), evidence_paragraphs: [2] }
    : { question_id: q[0], number: q[1], type: "short_answer", marks: q[3], model_answer: "A made-up model answer.", evidence_paragraphs: [1],
        marking_criteria: Array.from({ length: Math.min(q[3], 3) }, (_, n) => point(n)), grading_notes: "Made-up marking notes." })) });
  S.keys.get("AAAA").skillModules = ["mainidea"];
  S.work = new Map([["demo__mainidea", { student_id: "s1", student_name: "Demo Student", module: "mainidea", progress: 33, label: "3 of 9 story rounds finished", uid: "demo", updated_at: { toMillis: () => Date.now() - 3 * 3600 * 1000 } }]]);
  S.modMarks = [{ uid: "demo", student_id: "s1", module: "mainidea", status: "feedback", note: "Good start on the story rounds. Use the topic sentence in round 3.", progress: 20, at: new Date(Date.now() - 2 * 86400000).toISOString() }];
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
  unsubs.push(onSnapshot(collection(db, "moduleWork"), (snap) => {
    S.work = new Map(snap.docs.map((d) => [d.id, d.data()])); render("work");
  }, (e) => console.warn("module work", e.code || e)));
  unsubs.push(onSnapshot(collection(db, "moduleMarks"), (snap) => {
    S.modMarks = snap.docs.map((d) => d.data()).sort((a, b) => String(b.at || "").localeCompare(String(a.at || ""))); render("work");
  }, (e) => console.warn("module marks", e.code || e)));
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
  if (!g) return fixedFrom(sub) ? { label: "Fixed: check it", cls: "st-new", todo: true } : { label: "Not marked", cls: "st-new", todo: true };
  if (g.status === "returned") return { label: "Sent back", cls: "st-off", todo: false };
  if (g.draft) return { label: `Marking started · ${g.marks_awarded}/${g.total_marks} so far`, cls: "st-part", todo: true };
  if (g.fix) return { label: `${g.marks_awarded}/${g.total_marks} · sent back to fix`, cls: "st-off", todo: false };
  if (g.status !== "complete") return { label: `${g.marks_awarded}/${g.total_marks} · ${g.marks_pending} to mark`, cls: "st-part", todo: true };
  return { label: `${g.marks_awarded}/${g.total_marks} · ${g.percent}%`, cls: "st-done", todo: false };
}

function renderTabs() {
  const toMark = S.subs.filter((s) => statusOf(s).todo).length;
  const current = [...S.keys.values()].filter((k) => !k.replacedBy);
  const tab = (id, label, badge) => h("button", { type: "button", class: "tab", "aria-current": S.tab === id ? "page" : null,
    onclick: () => { S.tab = id; S.open = null; S.editing = null; S.student = null; S.assign = null; S.startGrade = null; render(); } },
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
  if (cause === "progress" || cause === "work") return;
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
    // The "Add a student" form is open on the list: a live update must not
    // redraw it. A redraw empties the password boxes and loses the form's own
    // message, and the form's first save is itself a live update.
    if (cause && S.adding && !S.student) return;
    // A profile is open: live updates don't redraw it under the tutor's hands,
    // unless this student's own record changed (a reading was assigned or
    // removed, or a switch was flipped). Without that, Assign and Remove saved
    // but the page kept showing the old list.
    if (cause && S.student && !(cause === "keys" && profileSig(S.student) !== S.profileSig)) return;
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

// The newest thing this student is working on (not handed in), as [progress id, doc].
function liveFor(studentId) {
  let best = null;
  for (const [pid, p] of S.progress) {
    if (p.student_id !== studentId || p.done) continue;
    if (!best || msAgo(p) < msAgo(best[1])) best = [pid, p];
  }
  return best;
}
function openLive(pid) { S.tab = "live"; S.liveOpen = pid; S.liveKept.clear(); S.student = null; render(); window.scrollTo(0, 0); }

function liveStatus(p) {
  if (p.done) return { label: "Finished", cls: "st-done" };
  const ms = msAgo(p);
  if (ms < ACTIVE_MS) return { label: `Active · ${agoText(ms)}`, cls: "st-live" };
  return { label: `Idle · last ${agoText(ms)}`, cls: "st-new" };
}

function renderLive() {
  const rows = [...S.progress.entries()]
    .filter(([id, p]) => msAgo(p) < 7 * 24 * 3600 * 1000 || id === S.liveOpen)
    .sort((a, b) => msAgo(a[1]) - msAgo(b[1]));
  app.replaceChildren(h("section", { class: "panel" },
    h("div", { class: "panel-head" }, h("h1", {}, "Live now"),
      h("p", { class: "muted" }, "Updates by itself. Active means the student did something in the last 2 minutes. Tap a student to see their page as they write, with your answer notes under each question.")),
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
  const toggle = () => { S.liveOpen = open ? null : id; S.liveKept.clear(); render(); };
  return h("article", { class: `live-card${open ? " open" : ""}` },
    h("button", { type: "button", class: "live-head", "aria-expanded": String(open), onclick: toggle },
      h("span", { class: "live-name" }, p.student_name, p.kind === "guided" ? h("span", { class: "pill-guided" }, "Guided") : null),
      h("span", { class: `status ${st.cls}` }, st.label),
      h("span", { class: "live-title" }, S.modules.has(p.module_id) ? moduleTitle(p.module_id) : p.title || moduleTitle(p.module_id)),
      h("span", { class: "live-where" }, p.kind === "guided"
        ? `Now: ${p.where || "?"}${ev.length ? ` · right on the first try: ${first} of ${ev.length}` : ""}`
        : `${p.answered || 0} of ${p.total || "?"} questions answered`),
      h("span", { class: "live-bar", "aria-hidden": "true" }, h("span", { style: `width:${pct}%` }))),
    open ? liveDetail(p) : null);
}

// The answer key for a reading, for the tutor's notes on the Live tab. Loads
// once, then redraws the Live tab. null while loading, false when there is none.
function liveKey(id) {
  if (S.answerKeys.has(id)) return S.answerKeys.get(id);
  if (S.keyWait.has(id)) return S.keyWait.get(id);
  S.keyWait.set(id, null);
  getDoc(doc(db, "answerKeys", id))
    .then((d) => { if (d.exists()) S.answerKeys.set(id, d.data()); else S.keyWait.set(id, false); if (S.tab === "live") render(); })
    .catch((e) => { console.warn(e); S.keyWait.set(id, false); if (S.tab === "live") render(); });
  return null;
}

// A <details> that stays open across the Live tab's redraws (the tab redraws
// every time the student types).
function keepOpen(id, summary, ...kids) {
  return h("details", { open: S.liveKept.has(id), ontoggle: (e) => { if (e.target.open) S.liveKept.add(id); else S.liveKept.delete(id); } },
    h("summary", {}, summary), kids);
}

// What a good answer has, for the tutor only: enough to guide the student's
// thinking without reading out the answer.
function liveNotes(kq) {
  if (!kq) return null;
  if (kq.type === "multiple_choice") {
    const o = (kq.options || []).find((x) => x.key === kq.correct_option);
    return h("div", { class: "live-notes" },
      h("p", { class: "live-notes-head" }, "Answer notes (only you see this)"),
      h("p", {}, h("strong", {}, "Right answer: "), o ? `${o.key}. ${o.text}` : String(kq.correct_option || "?")),
      kq.evidence_paragraphs?.length ? h("p", { class: "muted" }, `Look in paragraph ${kq.evidence_paragraphs.join(", ")}`) : null);
  }
  const pts = kq.marking_criteria || [];
  return h("div", { class: "live-notes" },
    h("p", { class: "live-notes-head" }, `Answer notes (only you see this) · ${kq.marks} mark${kq.marks === 1 ? "" : "s"}`),
    pts.length ? [h("p", {}, h("strong", {}, "A full answer has:")), h("ul", {}, pts.map((c) => h("li", {}, c.criterion)))] : null,
    kq.evidence_paragraphs?.length ? h("p", { class: "muted" }, `Look in paragraph ${kq.evidence_paragraphs.join(", ")}`) : null,
    kq.model_answer ? keepOpen(`${kq.question_id}:model`, "Model answer", h("p", {}, kq.model_answer)) : null,
    kq.grading_notes ? keepOpen(`${kq.question_id}:notes`, "Marking notes", h("p", {}, kq.grading_notes)) : null);
}

function liveDetail(p) {
  const guided = p.kind === "guided";
  const mod = guided ? null : fullModule(p.module_id);
  const key = guided ? null : liveKey(p.module_id);
  const answers = p.answers || {};
  const has = (a) => String(a ?? "").trim() !== ""; // cleared answers are stored as blank
  const ev = p.events || [];
  const notesOn = S.liveNotes !== false;
  const kq = (qid) => (key && key.questions ? key.questions.find((x) => x.question_id === qid) : null);
  let body;
  if (guided) {
    const ans = Object.entries(answers).filter(([, a]) => has(a));
    body = ans.length
      ? ans.map(([k, a]) => h("div", { class: "live-answer" }, h("p", {}, h("strong", {}, k)), h("p", { class: "answer" }, a)))
      : h("p", { class: "muted" }, "Nothing written yet.");
  } else if (!mod || !mod.questions) {
    // The reading has not loaded (or is gone): show what was written, by question id.
    const ans = Object.entries(answers).filter(([, a]) => has(a));
    body = ans.length
      ? ans.map(([k, a]) => h("div", { class: "live-answer" }, h("p", {}, h("strong", {}, k)), h("p", { class: "answer" }, a)))
      : h("p", { class: "muted" }, mod === null ? "Loading the reading…" : "Nothing written yet.");
  } else {
    // Every question in order, like the student's page: the question, what
    // they have written so far, then the tutor's notes.
    body = mod.questions.map((q) => {
      const a = answers[q.question_id];
      const o = (q.options || []).find((x) => x.key === a);
      return h("div", { class: `live-answer${has(a) ? "" : " live-blank"}` },
        h("p", {}, h("strong", {}, `${q.number}. ${q.text}`)),
        has(a) ? h("p", { class: "answer" }, o ? `${a}. ${o.text}` : a) : h("p", { class: "answer muted" }, "Not answered yet."),
        notesOn ? liveNotes(kq(q.question_id)) : null);
    });
  }
  const paras = guided ? [] : (mod && mod.passage_paragraphs) || (key && key.passage_paragraphs) || [];
  return h("div", { class: "live-detail" },
    h("div", { class: "live-detail-head" },
      h("h2", {}, guided ? "Written answers so far" : "Their page right now"),
      guided ? null : h("label", { class: "live-toggle" },
        h("input", { type: "checkbox", checked: notesOn, onchange: (e) => { S.liveNotes = e.target.checked; render(); } }),
        " Show answer notes")),
    !guided && notesOn && key === null ? h("p", { class: "muted" }, "Loading the answer notes…") : null,
    !guided && notesOn && key === false ? h("p", { class: "muted" }, "No answer key is uploaded for this reading, so there are no notes.") : null,
    // The passage, so the tutor can read along and point at a paragraph.
    paras.length ? h("div", { class: "passage-ref live-passage" }, keepOpen("passage:" + p.module_id, "Show the reading",
      paras.map((x) => h("p", {}, h("strong", { class: "pn" }, `[${x.n}] `), x.text)))) : null,
    body,
    guided && ev.length ? [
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
function moduleTitle(id) { const t = S.modules.get(id)?.title; return t ? `${readingNo(id)} · ${t}` : id; }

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
          h("thead", {}, h("tr", {}, h("th", {}, "Handed in"), h("th", {}, "Student"), h("th", {}, "Reading"), h("th", {}, "Mark"), h("th", {}, ""))),
          h("tbody", {}, rows.map((s) => {
            const st = statusOf(s);
            return h("tr", { class: `clickable hi-row hi-${st.cls}`, tabindex: "0",
              onclick: () => { S.open = s.submission_id; render(); },
              onkeydown: (e) => { if (e.key === "Enter") { S.open = s.submission_id; render(); } } },
              h("td", { class: "nowrap" }, fmtDate(s.submitted_at)),
              h("td", {}, s.student_name),
              h("td", {}, moduleTitle(s.module_id)),
              h("td", {}, h("span", { class: `status ${st.cls}` }, st.label)),
              h("td", { class: "nowrap" }, st.todo ? h("button", { type: "button", class: "btn-mini",
                onclick: (e) => { e.stopPropagation(); sendBackUnmarked(s); }, onkeydown: (e) => e.stopPropagation() }, "Send back") : null));
          }))))
      : h("p", { class: "empty" }, S.filter === "all"
          ? "No hand-ins yet. They appear here as soon as a student hands in."
          : "Nothing to mark. New hand-ins appear here automatically.")));
}

// ---------- marking one hand-in ---------------------------------------------
// Laid out like a marked page: each answer on the left in large type, where a
// click on a word draws a red circle and a drag across words draws a highlight;
// its marking panel on the right (points, score, writing level, next step).
// See ../marking-core.js for the marks themselves.

// The hand-in this one fixes, when the tutor marked an earlier one and sent it
// back to fix: the student's newest earlier hand-in of the same reading whose
// grade asked for a fix.
function fixedFrom(sub) {
  let best = null;
  for (const s of S.subs) {
    if (s.student_id !== sub.student_id || s.module_id !== sub.module_id || s.submission_id === sub.submission_id) continue;
    if (String(s.submitted_at || "") >= String(sub.submitted_at || "")) continue;
    if (!best || String(s.submitted_at || "") > String(best.submitted_at || "")) best = s;
  }
  const g = best && S.grades.get(best.submission_id);
  return g && g.fix ? { sub: best, grade: g } : null;
}

const NOT_CHECKED_NOTE = "Check your work before handing it in: fix your spelling, capitals and punctuation, then hand it in again.";
const FIX_NOTE = "Fix the circled and highlighted parts, then hand it in again.";

// Send a hand-in straight back from the Hand-ins list, without opening or
// marking it. The student gets the note, keeps their answers and hands it in
// again. Same record as "Send back without marking" on the marking page.
async function sendBackUnmarked(sub) {
  const note = prompt(`Send this back to ${sub.student_name} without marking it?\n\nNote to the student:`, NOT_CHECKED_NOTE);
  if (note === null) return; // cancelled
  const now = new Date().toISOString();
  // No questions are stored: the student can read this record, so it must not carry the marking guide.
  const rec = { schema: RESULT_SCHEMA, status: "returned", released: true, questions: [],
    module_id: sub.module_id, resource_id: sub.resource_id ?? null, submission_id: sub.submission_id, graded_at: now,
    returned: { note: note.trim() || NOT_CHECKED_NOTE, at: now }, student_name: sub.student_name, student_id: sub.student_id };
  try {
    if (window.TW_DEMO) S.grades.set(sub.submission_id, rec); // preview: nothing is saved
    else await setDoc(doc(db, "grades", sub.submission_id), { ...rec, marked_by: S.user.email, marked_at: serverTimestamp() });
    render();
  } catch (e) { console.error(e); alert("Couldn't send it back. Check your connection and try again."); }
}

// Layout preview only: a made-up AI reply in the same shape as the real one.
function demoAi(key, byQ) {
  const suggestions = key.questions.filter((q) => q.type !== "multiple_choice").map((q) => {
    const a = String(byQ.get(q.question_id)?.answer ?? "");
    const w = words(a);
    const marks = [];
    if (w[0]) marks.push({ start: w[0].core.start, end: w[0].core.end, kind: "capital", fix: "Start with a capital", tag: "capital-start" });
    if (w.length > 3) marks.push({ start: w[2].core.start, end: w[2].core.end, kind: "punctuation", fix: "Add a comma", tag: null });
    if (w.length > 4) marks.push({ start: w[3].core.start, end: w[3].core.end, kind: "grammar", fix: "Use the past tense", tag: null });
    if (w.length > 8) marks.push({ start: w[5].core.start, end: w[8].core.end, kind: "unclear", fix: "Say which detail you mean", tag: null });
    return { question_id: q.question_id, score: Math.max(0, q.marks - 1), points: null, reason: "PREVIEW: names the first reason but not the second one from paragraph 3.",
      did_well: "PREVIEW: You answered the question in your first sentence.", teacher_guide: "PREVIEW: 1: first reason. 1: second reason from paragraph 3.",
      model_answer: q.model_answer || "",
      marks, next_step: "Add one detail from the passage to prove it.", writing: { level: 2 } };
  });
  return { data: { suggestions, verdict: "self_check", verdict_reason: "PREVIEW: many careless slips across the answers.", summary: "PREVIEW summary." } };
}

let markMenu = null; // the one open word-mark menu
function closeMarkMenu() { if (markMenu) { markMenu.remove(); markMenu = null; } }
document.addEventListener("keydown", (e) => { if (e.key === "Escape") closeMarkMenu(); });
document.addEventListener("pointerdown", (e) => { if (markMenu && !markMenu.contains(e.target) && !e.target.closest(".paper-answer")) closeMarkMenu(); });

async function renderMarking(id) {
  closeMarkMenu();
  const sub = S.subs.find((s) => s.submission_id === id);
  if (!sub) { S.open = null; return render(); }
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

  const stored = S.grades.get(id);
  const sentBack = stored && stored.status === "returned" ? stored.returned || {} : null;
  const saved = sentBack ? null : stored; // a sent-back hand-in has no marks
  const base = saved || gradeSubmission(key, sub);
  const byQ = new Map(base.questions.map((q) => [q.question_id, q]));
  const from = fixedFrom(sub); // this hand-in is the student's fix of an earlier, marked one
  const firstQ = from ? new Map((from.grade.questions || []).map((q) => [q.question_id, q])) : null;

  // question_id -> { score, ticks, marks, level, next, ai } chosen in this view.
  // `ticks` is the set of marking points earned, or null when the mark was given without ticking.
  const picks = new Map();
  const pointsOf = (q) => q.marking_criteria || [];
  const ticksFor = (q, score) => (!pointsOf(q).length ? null : score === q.marks ? new Set(pointsOf(q).map((c) => c.id)) : score === 0 ? new Set() : null);
  const aiTicks = (q, sg) => (Array.isArray(sg.points) && pointsOf(q).length ? new Set(sg.points) : ticksFor(q, sg.score));
  const written = key.questions.filter((q) => q.type !== "multiple_choice");
  for (const q of written) {
    const g = byQ.get(q.question_id);
    if (!g || g.method === "blank") continue;
    const prior = firstQ && firstQ.get(q.question_id);
    if (prior && prior.status === "graded") {
      // A second attempt gets its own mark. An answer the student did not
      // change starts from the first attempt's score; a changed one is marked
      // fresh. A saved draft of this second mark (g.status graded) wins over both.
      const before = (from.sub.answers || []).find((a) => a.question_id === q.question_id)?.answer;
      if (g.status !== "graded" && String(before ?? "") === String(g.answer ?? "")) {
        picks.set(q.question_id, { score: prior.score, ticks: ticksFor(q, prior.score), marks: [], level: null, next: "" });
        continue;
      }
    }
    if (g.status !== "graded") continue;
    const ticks = q.marking_criteria && g.crit ? new Set(pointsOf(q).filter((c) => g.crit[c.id]).map((c) => c.id)) : ticksFor(q, g.score);
    picks.set(q.question_id, { score: g.score, ticks, marks: g.marks || [], level: g.writing?.level ?? null, next: g.reasoning || "" });
  }
  const pickOf = (qid) => { if (!picks.has(qid)) picks.set(qid, { score: null, ticks: null, marks: [], level: null, next: "" }); return picks.get(qid); };
  const grams = passageGrams(key.passage_paragraphs);
  const copied = new Map(); // question_id -> share of the answer lifted from the passage

  // ---- top bar
  const total = h("strong", { class: "mk-total" });
  const barMsg = h("span", { class: "save-msg", role: "status" });
  function tally() {
    let got = 0, open = 0;
    for (const q of key.questions) {
      const g = byQ.get(q.question_id);
      const p = picks.get(q.question_id);
      if (p && p.score != null) got += p.score;
      else if (q.type === "multiple_choice" || g.method === "blank") got += g.score ?? 0;
      else open += q.marks;
    }
    total.textContent = open ? `${got} / ${key.total_marks} · ${plural(open, "mark")} to go` : `${got} / ${key.total_marks} · ${Math.round((got / key.total_marks) * 100)}%`;
  }

  // ---- passage drawer
  const drawer = h("aside", { class: "mk-drawer", hidden: true, "aria-label": "Passage" },
    h("div", { class: "mk-drawer-head" }, h("strong", {}, key.title || "Passage"),
      h("button", { type: "button", class: "btn-mini", onclick: () => { drawer.hidden = true; } }, "Close")),
    (key.passage_paragraphs || []).map((p) => h("p", {}, h("strong", { class: "pn" }, `[${p.n}] `), p.text)));
  const passageBtn = h("button", { type: "button", class: "btn-secondary", onclick: () => { drawer.hidden = !drawer.hidden; } }, "Passage");

  // ---- one row per question
  const rows = new Map(); // question_id -> { paint }
  const rowEls = key.questions.map((q) => {
    const g = byQ.get(q.question_id);
    const answer = String(g.answer ?? "");
    const head = h("p", { class: "paper-q" }, h("span", { class: "q-num" }, `${q.number}.`), " ", q.text, h("span", { class: "q-marks" }, ` [${q.marks}]`));

    if (q.type === "multiple_choice") {
      const chosen = q.options.find((o) => o.key === answer);
      const right = answer === q.correct_option;
      const correct = q.options.find((o) => o.key === q.correct_option);
      return h("section", { class: "mk-row mc" },
        h("div", { class: "paper" }, head, h("p", { class: "paper-answer" }, chosen ? `(${chosen.key}) ${chosen.text}` : "No answer")),
        h("div", { class: "mk-panel" }, h("p", { class: `mk-auto ${right ? "ok" : "bad"}` }, right ? `Correct · ${q.marks}/${q.marks}` : `0/${q.marks} · answer is (${correct.key})`),
          !right && answer && q.distractor_notes?.[answer] ? h("p", { class: "muted small" }, q.distractor_notes[answer]) : null));
    }

    const blank = !answer.trim();
    const share = blank ? null : copiedShare(answer, grams);
    if (share != null) copied.set(q.question_id, share);
    const p0 = picks.get(q.question_id);
    const locked = !!(p0 && p0.locked);

    // The answer, drawn with its marks.
    const paperAnswer = h("div", { class: `paper-answer${blank ? " blank" : ""}`, lang: "en" });
    const markList = h("ol", { class: "mk-list" });
    function drawAnswer() {
      const p = picks.get(q.question_id);
      const marks = (p && p.marks) || [];
      if (blank) { paperAnswer.replaceChildren("No answer"); markList.replaceChildren(); return; }
      const nodes = [];
      for (const piece of pieces(answer, marks)) {
        if (piece.mark) {
          const m = piece.mark;
          nodes.push(h("span", { class: `mk mk-${MARK_KINDS[m.kind].shape}${m.by === "ai" ? " by-ai" : ""}`, "data-ms": String(m.start), title: markText(m), tabindex: "0",
            onclick: (e) => { e.stopPropagation(); openMenu(e.currentTarget, m.start, m.end, m); },
            onkeydown: (e) => { if (e.key === "Enter") openMenu(e.currentTarget, m.start, m.end, m); } },
            piece.text, h("sup", { class: "mk-n", "aria-hidden": "true" }, String(piece.n))));
          continue;
        }
        // Unmarked text: one span per word so a click can mark it.
        nodes.push(...wordNodes(piece.text, piece.start));
      }
      paperAnswer.replaceChildren(...nodes);
      markList.replaceChildren(...cleanMarks(answer, marks).map((m, i) => h("li", {},
        h("span", { class: `mk-chip mk-${MARK_KINDS[m.kind].shape}` }, String(i + 1)), " ", h("strong", {}, MARK_KINDS[m.kind].label),
        m.fix ? `: ${m.fix}` : "", m.by === "ai" ? h("span", { class: "muted small" }, " (AI)") : null,
        h("button", { type: "button", class: "btn-x", "aria-label": `Remove mark ${i + 1}`, onclick: () => { setMarks(cleanMarks(answer, marks).filter((x) => x !== m)); } }, "×"))));
    }
    // Word spans for a stretch of unmarked text starting at `from` in the answer.
    function wordNodes(text, from) {
      const out = [];
      let at = 0;
      for (const w of words(text)) {
        if (w.start > at) out.push(text.slice(at, w.start));
        const s = from + w.core.start, e = from + w.core.end;
        out.push(h("span", { class: "w", "data-s": String(s), "data-e": String(e), onclick: (ev) => {
          if (String(window.getSelection() || "").trim().length > w.text.length) return; // a drag, handled on pointerup
          openMenu(ev.currentTarget, s, e, null);
        } }, w.text));
        at = w.end;
      }
      if (at < text.length) out.push(text.slice(at));
      return out;
    }
    function setMarks(list) { pickOf(q.question_id).marks = savedMarks(answer, list); drawAnswer(); changed(); }
    // Drag across words: highlight the whole words touched.
    paperAnswer.addEventListener("pointerup", () => {
      const sel = window.getSelection();
      if (!sel || sel.isCollapsed || !paperAnswer.contains(sel.anchorNode)) return;
      const ends = [sel.anchorNode, sel.focusNode].map((n) => (n.nodeType === 3 ? n.parentElement : n)).map((el) => el && el.closest("[data-s],[data-ms]"));
      if (ends.some((x) => !x)) return;
      const pos = (el) => (el.dataset.s != null ? [Number(el.dataset.s), Number(el.dataset.e)] : (() => { const m = (picks.get(q.question_id).marks || []).find((x) => x.start === Number(el.dataset.ms)); return [m.start, m.end]; })());
      const [a, b] = ends.map(pos);
      const s = Math.min(a[0], b[0]), e = Math.max(a[1], b[1]);
      if (e - s < 2) return;
      openMenu(ends[1], s, e, null, true);
    });
    function openMenu(anchor, s, e, existing, phrase) {
      closeMarkMenu();
      const fix = h("input", { type: "text", maxlength: "60", placeholder: "Fix (optional), e.g. because", value: existing?.fix || "" });
      const kinds = phrase ? [...PHRASE_KINDS, ...WORD_KINDS] : [...WORD_KINDS, ...PHRASE_KINDS];
      const add = (kind) => {
        const list = (picks.get(q.question_id)?.marks || []).filter((m) => m !== existing);
        setMarks(addMark(answer, list, { start: s, end: e, kind, fix: fix.value.trim(), tag: null, by: "tutor" }));
        window.getSelection()?.removeAllRanges(); closeMarkMenu();
      };
      markMenu = h("div", { class: "mk-menu", role: "dialog", "aria-label": `Mark "${answer.slice(s, e)}"` },
        h("p", { class: "mk-menu-word" }, `“${answer.slice(s, e).slice(0, 60)}”`),
        h("div", { class: "mk-kinds" }, kinds.map((k) => h("button", { type: "button", class: `mk-kind mk-${MARK_KINDS[k].shape}${existing?.kind === k ? " on" : ""}`, onclick: () => add(k) }, MARK_KINDS[k].label))),
        fix,
        existing ? h("button", { type: "button", class: "btn-mini danger", onclick: () => { setMarks((picks.get(q.question_id).marks || []).filter((m) => m !== existing)); closeMarkMenu(); } }, "Remove mark") : null);
      document.body.append(markMenu);
      const r = anchor.getBoundingClientRect();
      const w = Math.min(340, window.innerWidth - 16);
      markMenu.style.width = `${w}px`;
      markMenu.style.left = `${Math.max(8, Math.min(r.left + window.scrollX, window.scrollX + window.innerWidth - w - 8))}px`;
      markMenu.style.top = `${r.bottom + window.scrollY + 6}px`;
      fix.addEventListener("keydown", (ev) => { if (ev.key === "Enter" && existing) add(existing.kind); });
      markMenu.querySelector("button")?.focus();
    }

    // ---- the marking panel
    const penScore = h("span", { class: "pen-score", "aria-hidden": "true" }); // the score, written in red in the margin
    const panel = h("div", { class: "mk-panel" });
    const scoreBtns = h("div", { class: "scores", role: "radiogroup", "aria-label": `Mark for question ${q.number}` });
    for (let s = 0; s <= q.marks; s++) scoreBtns.append(h("button", { type: "button", role: "radio", "data-s": String(s), "aria-checked": "false", disabled: locked,
      onclick: () => { const p = pickOf(q.question_id); p.score = s; p.ticks = ticksFor(q, s); paint(); tally(); changed(); } }, String(s)));
    const points = pointsOf(q);
    const boxes = new Map();
    const tickList = points.length && !locked ? h("ul", { class: "ticks" }, points.map((c) => {
      const box = h("input", { type: "checkbox", onchange: () => {
        const t = new Set([...boxes].filter(([, b]) => b.checked).map(([pid]) => pid));
        const p = pickOf(q.question_id); p.ticks = t; p.score = points.filter((x) => t.has(x.id)).reduce((a, x) => a + x.marks, 0);
        paint(); tally(); changed();
      } });
      boxes.set(c.id, box);
      return h("li", {}, h("label", { class: "tick" }, box, h("span", {}, c.criterion)));
    })) : null;
    const levelBtns = h("div", { class: "levels-pick", role: "radiogroup", "aria-label": `Writing level for question ${q.number}` },
      [1, 2, 3, 4].map((l) => h("button", { type: "button", role: "radio", "data-l": String(l), "aria-checked": "false",
        onclick: () => { const p = pickOf(q.question_id); p.level = p.level === l ? null : l; paint(); changed(); } }, String(l))));
    const next = h("textarea", { class: "mk-next", rows: "2", maxlength: "140", placeholder: "One next step for the student",
      value: p0?.next || "", oninput: (e) => { pickOf(q.question_id).next = e.target.value; changed(); } });
    const aiLine = h("div", { class: "mk-ai", hidden: true });
    // The short guide is the tick list itself (one line per mark). The model
    // answer sits under it; the full guide the AI uses is one more click away.
    const guide = h("details", { class: "rubric" }, h("summary", {}, "Model answer"),
      q.model_answer ? h("p", { class: "small" }, q.model_answer) : h("p", { class: "small muted" }, "No model answer in the key."),
      q.evidence_paragraphs?.length ? h("p", { class: "small muted" }, `Evidence in paragraph ${q.evidence_paragraphs.join(", ")}`) : null,
      q.rubric_levels?.length || q.grading_notes ? h("details", { class: "rubric-full" }, h("summary", {}, "Full marking guide"),
        q.rubric_levels?.length ? h("ul", { class: "levels" }, [...q.rubric_levels].sort((a, b) => b.score - a.score).map((l) => h("li", {}, h("strong", {}, `${l.score}: `), l.descriptor))) : null,
        q.grading_notes ? h("p", { class: "small" }, h("strong", {}, "Notes: "), q.grading_notes) : null) : null);
    panel.append(...[
      firstQ && firstQ.get(q.question_id)?.status === "graded" ? h("p", { class: "mk-locked" }, `First attempt: ${firstQ.get(q.question_id).score}/${q.marks}. Give this second attempt its own score.`) : null,
      h("div", { class: "mk-field" }, h("span", { class: "mk-label" }, "Score"), scoreBtns),
      tickList ? h("div", { class: "mk-field" }, h("span", { class: "mk-label" }, "What earns the marks"), tickList) : null,
      h("div", { class: "mk-field" }, h("span", { class: "mk-label" }, "Writing"), levelBtns),
      aiLine, next, guide].filter(Boolean));
    let aiSg = null; // what the AI suggested for this answer, kept even when the tutor changes it
    function paintAi() {
      if (!aiSg) { aiLine.hidden = true; return; }
      const p = picks.get(q.question_id);
      const differs = p && p.score != null && p.score !== aiSg.score;
      const aiMarks = (aiSg.marks || []).filter((m) => MARK_KINDS[m.kind]);
      aiLine.hidden = false;
      aiLine.replaceChildren(...[
        h("p", {}, h("strong", {}, `AI suggested ${aiSg.score}/${q.marks}`), differs ? h("span", { class: "muted" }, ` · you gave ${p.score}`) : null),
        aiSg.reason ? h("p", { class: "small" }, aiSg.reason) : null,
        (aiSg.did_well || aiSg.strengths) ? h("p", { class: "small" }, h("strong", {}, "Did well: "), aiSg.did_well || aiSg.strengths) : null,
        aiMarks.length ? h("p", { class: "small muted" }, "AI marks: ", aiMarks.map((m) => `${MARK_KINDS[m.kind].label} “${answer.slice(m.start, m.end)}”${m.fix ? ` → ${m.fix}` : ""}`).join(" · ")) : null,
        // teacher_guide: the AI's 20-word cut of the marking guide. The model
        // answer it returns is the key's own, already shown under "Model answer".
        aiSg.teacher_guide ? h("p", { class: "small muted" }, h("strong", {}, "Quick guide: "), aiSg.teacher_guide) : null].filter(Boolean));
    }
    function paint() {
      const p = picks.get(q.question_id);
      paintAi();
      penScore.textContent = p && p.score != null ? `${p.score}/${q.marks}` : "";
      scoreBtns.querySelectorAll("button").forEach((b) => b.setAttribute("aria-checked", String(p?.score === Number(b.dataset.s))));
      levelBtns.querySelectorAll("button").forEach((b) => b.setAttribute("aria-checked", String(p?.level === Number(b.dataset.l))));
      for (const [pid, b] of boxes) b.checked = !!(p && p.ticks && p.ticks.has(pid));
      next.value = p?.next || "";
      row.classList.toggle("pending", !(p && p.score != null) && g.method !== "blank");
    }
    const firstTry = from && !blank ? (() => {
      const before = (from.sub.answers || []).find((a) => a.question_id === q.question_id)?.answer;
      const pq = firstQ.get(q.question_id);
      return before && before !== answer ? h("details", { class: "mk-first" }, h("summary", {}, "First try"),
        h("div", { class: "paper-answer small" }, ...pieces(before, pq?.marks || []).map((x) => (x.mark ? h("span", { class: `mk mk-${MARK_KINDS[x.mark.kind].shape}` }, x.text) : x.text)))) : before === answer ? h("p", { class: "mk-locked" }, "Not changed in the fix.") : null;
    })() : null;
    const row = h("section", { class: "mk-row" },
      h("div", { class: "paper" }, penScore, head, paperAnswer,
        share != null && share >= COPIED_AT ? h("p", { class: "mq-copied" }, `Mostly copied from the passage (${Math.round(share * 100)}% of the words).`) : null,
        markList, firstTry),
      panel);
    rows.set(q.question_id, {
      paint, drawAnswer,
      // `fill` puts the AI's suggestions into the empty parts of the marking;
      // without it (a stored AI reply on a hand-in already being marked) the
      // suggestion is only shown beside the tutor's own marking.
      ai: (sg, fill) => {
        aiSg = sg;
        if (fill) {
          const p = pickOf(q.question_id);
          if (!p.locked && p.score == null) { p.score = sg.score; p.ticks = aiTicks(q, sg); }
          if (!(p.marks || []).length && sg.marks?.length) p.marks = savedMarks(answer, sg.marks.map((m) => ({ ...m, by: "ai" })));
          if (!p.next && sg.next_step) p.next = sg.next_step;
          if (p.level == null && sg.writing?.level) p.level = sg.writing.level;
        }
        drawAnswer(); paint();
      },
    });
    drawAnswer(); paint();
    return row;
  });
  tally();

  // ---- AI
  // The AI's reply is kept (aiMarks/{id}, tutor-only), so reopening a hand-in
  // shows what it suggested without asking it again.
  const verdictBox = h("div", { class: "mk-verdict", hidden: true });
  const hasWritten = written.some((q) => String(byQ.get(q.question_id)?.answer ?? "").trim());
  function showAi(data, fill) {
    for (const sg of data.suggestions || []) rows.get(sg.question_id)?.ai(sg, fill);
    tally();
    verdictBox.hidden = false;
    const notChk = data.verdict === "self_check";
    verdictBox.className = `mk-verdict ${notChk ? "warn" : ""}`;
    verdictBox.replaceChildren(
      h("strong", {}, notChk ? "AI: looks like it wasn't checked. " : "AI: "),
      notChk ? (data.verdict_reason || "") : (data.summary || data.verdict_reason || ""),
      data.strengths ? h("span", {}, h("strong", {}, " Did well: "), data.strengths) : "",
      notChk ? h("button", { type: "button", class: "btn-mini", onclick: () => openSendBack("redo") }, "Send back to check it") : "");
    aiBtn.textContent = "Ask the AI again";
  }
  const aiError = (e) => {
    const m = String(e.message || "");
    const c = String(e.code || "").replace(/^functions\//, "");
    return m === "setup" ? "AI marking isn't set up (the OpenRouter key is missing or wrong)."
      : m === "credits" ? "The OpenRouter account is out of credit. Add credit at openrouter.ai, then try again."
      : m === "busy" ? "The AI service is busy. Try again in a minute."
      : c === "resource-exhausted" ? "Today's limit for AI marking is used up. It resets tomorrow."
      : m === "nothing" ? "There are no written answers to mark."
      : m === "declined" ? "The AI declined to mark this one. Please mark it yourself."
      : m === "bad-output" ? "The AI's reply came back in the wrong form. Try again."
      : c === "deadline-exceeded" ? "The AI took too long to answer. Try again."
      : c === "unavailable" ? "The AI service didn't answer. Try again in a minute."
      : c === "permission-denied" ? "The server wasn't allowed to do that (a permission is missing). Tell Claude: \"AI marking: permission denied\"."
      : c === "unauthenticated" ? "You're signed out. Sign in again, then try."
      : c === "not-found" && /hand-in/i.test(m) ? "That hand-in wasn't found on the server."
      : c === "not-found" ? "AI marking isn't switched on."
      : c === "failed-precondition" && m ? m
      : `The AI couldn't mark this one${m ? ` (${m})` : ""}. Please mark it yourself or try again.`;
  };
  const aiBtn = h("button", { type: "button", class: "btn-secondary", onclick: async () => {
    aiBtn.disabled = true; barMsg.textContent = "Asking the AI… (up to a minute)";
    try {
      const { data } = window.TW_DEMO ? demoAi(key, byQ) : await suggestMarks({ submission_id: id });
      showAi(data, true);
      barMsg.textContent = "AI marks are filled in. Change anything you disagree with.";
      const keep = { ...data, submission_id: id, at: new Date().toISOString() };
      if (window.TW_DEMO) S.aiMarks.set(id, keep);
      else setDoc(doc(db, "aiMarks", id), { ...keep, by: S.user.email }).catch((e) => console.warn("AI copy not kept", e.code || e));
      changed();
    } catch (e) {
      console.error(e);
      barMsg.textContent = aiError(e);
    }
    aiBtn.disabled = false;
  } }, "Mark with AI");
  // A reply kept from an earlier visit.
  (async () => {
    let kept = S.aiMarks.get(id);
    if (!kept && !window.TW_DEMO) {
      try { const d = await getDoc(doc(db, "aiMarks", id)); if (d.exists()) { kept = d.data(); S.aiMarks.set(id, kept); } }
      catch (e) { console.warn("AI copy not read", e.code || e); }
    }
    if (kept && S.open === id) showAi(kept, !saved);
  })();

  // ---- saving
  // Until the student is sent the mark, every change is saved as a draft the
  // student cannot see (released: false). Once it has been sent, changes wait
  // for "Send to student" again.
  const wasSent = !!(saved && saved.released && !saved.draft);
  function record(fix, draft) {
    let result = gradeSubmission(key, sub); // fresh base, then apply every written mark
    for (const [qid, p] of picks) if (p.score != null) result = applyWrittenScore(result, key, qid, p.score, { method: "teacher", reasoning: p.next.trim() || null });
    result = { ...result, questions: result.questions.map((rq) => {
      const p = picks.get(rq.question_id), kq = key.questions.find((x) => x.question_id === rq.question_id);
      const extra = {};
      if (p && p.ticks && kq) extra.crit = Object.fromEntries(pointsOf(kq).map((c) => [c.id, p.ticks.has(c.id)]));
      if (copied.has(rq.question_id)) extra.copied = copied.get(rq.question_id);
      if (p && p.level) extra.writing = { level: p.level };
      if (p && p.marks && p.marks.length) {
        const ms = savedMarks(String(rq.answer ?? ""), p.marks);
        // A draft is the tutor's only; a sent mark says nothing about which marks the AI suggested.
        extra.marks = draft ? ms : ms.map(({ by, ...m }) => m);
        extra.tags = tagsOf(extra.marks);
      }
      return Object.keys(extra).length ? { ...rq, ...extra } : rq;
    }) };
    const out = { ...result, student_name: sub.student_name, student_id: sub.student_id, released: !draft && result.status === "complete" };
    if (draft) out.draft = true;
    if (from) {
      out.fix_of = from.sub.submission_id;
      // Both marks stay: the student and the tutor see the first and the second attempt.
      out.attempt = (from.grade.attempt || 1) + 1;
      out.first = { submission_id: from.sub.submission_id, marks_awarded: from.grade.marks_awarded, total_marks: from.grade.total_marks };
    }
    if (fix) out.fix = fix;
    return out;
  }
  async function write(rec) {
    if (window.TW_DEMO) { S.grades.set(id, rec); return; } // preview: nothing is saved
    await setDoc(doc(db, "grades", id), { ...rec, marked_by: S.user.email, marked_at: serverTimestamp() });
  }
  let timer = null, dirty = false;
  function changed() {
    dirty = true;
    if (wasSent || sentBack) { barMsg.textContent = "Changes not sent yet. Press Send to student when you're done."; return; }
    clearTimeout(timer);
    barMsg.textContent = "Saving…";
    timer = setTimeout(saveDraft, 1200);
  }
  async function saveDraft() {
    clearTimeout(timer);
    if (wasSent || sentBack || !dirty) return true;
    try {
      await write(record(null, true)); dirty = false;
      const t = new Date().toLocaleTimeString("en-CA", { hour: "numeric", minute: "2-digit" });
      barMsg.textContent = `Saved at ${t}${t.endsWith(".") ? "" : "."} Only you can see it until you send it.`;
      return true;
    } catch (e) { console.error(e); barMsg.textContent = saveFailText(e); return false; }
  }
  const leave = () => { closeMarkMenu(); S.open = null; render(); };
  async function send(fix) {
    clearTimeout(timer);
    if (sentBack && !confirm("This hand-in was sent back to the student. Sending marks now cancels that. Go on?")) return false;
    const rec = record(fix, false);
    if (rec.status !== "complete") { barMsg.textContent = "Give every answer a score first."; rowEls.find((r) => r.classList.contains("pending"))?.scrollIntoView({ behavior: "smooth", block: "center" }); return false; }
    barMsg.textContent = "Sending…";
    try { await write(rec); dirty = false; return true; }
    catch (e) { console.error(e); barMsg.textContent = saveFailText(e); return false; }
  }

  // Save for later: keep the draft, back to the list.
  const laterBtn = h("button", { type: "button", class: "btn-secondary", onclick: async () => {
    laterBtn.disabled = true;
    if (wasSent || sentBack) { if (!dirty || confirm("Your changes haven't been sent to the student. Leave without sending them?")) leave(); laterBtn.disabled = false; return; }
    dirty = true;
    if (await saveDraft()) { S.note = { id: sub.student_id, text: "Saved for later.", at: Date.now() }; leave(); }
    laterBtn.disabled = false;
  } }, wasSent ? "Close" : "Save for later");

  // Send to student: done. The student sees the mark and is asked to read the feedback.
  const sendBtn = h("button", { type: "button", class: "btn-primary", onclick: async () => {
    sendBtn.disabled = true;
    if (await send(null)) leave();
    sendBtn.disabled = false;
  } }, wasSent ? "Send changes to student" : "Marked: send feedback");

  // Send back: either "not checked, redo it" (no marks) or "fix these answers" (marked, then fixed).
  const backPanel = h("div", { class: "mk-fix", hidden: true });
  function openSendBack(mode = "fix") {
    // "Marked: needs corrections" only once every answer has a score.
    if (mode === "fix" && record(null, true).status !== "complete") {
      barMsg.textContent = "Give every answer a score first.";
      rowEls.find((r) => r.classList.contains("pending"))?.scrollIntoView({ behavior: "smooth", block: "center" });
      return;
    }
    backPanel.hidden = false;
    const boxesF = new Map();
    const list = written.filter((q) => String(byQ.get(q.question_id)?.answer ?? "").trim()).map((q) => {
      const p = picks.get(q.question_id);
      const pre = !!p && ((p.level != null && p.level < 3) || (p.marks || []).length > 0);
      const b = h("input", { type: "checkbox", checked: pre });
      boxesF.set(q.question_id, b);
      return h("label", { class: "tick" }, b, h("span", {}, `Question ${q.number}`, p?.level ? h("span", { class: "muted small" }, ` · writing level ${p.level}`) : null));
    });
    const note = h("input", { type: "text", class: "mk-next", maxlength: "200", value: mode === "redo" ? NOT_CHECKED_NOTE : FIX_NOTE, "aria-label": "Note to the student" });
    backPanel.replaceChildren(
      h("div", { class: "mk-fix-head" }, h("strong", {}, mode === "redo" ? "Send back without marking" : "Marked: needs corrections"),
        h("button", { type: "button", class: "btn-mini", onclick: () => { backPanel.hidden = true; } }, "Cancel")),
      h("p", { class: "muted small" }, mode === "redo"
        ? "No mark yet. The student checks the whole thing and hands it in again."
        : "The student sees the mark and the feedback, then corrects the answers you tick and hands it in again."),
      mode === "fix" ? h("div", { class: "mk-fix-qs" }, list) : "",
      note,
      h("button", { type: "button", class: "btn-primary", onclick: async (e) => {
        const btn = e.currentTarget;
        btn.disabled = true;
        if (mode === "redo") { await notChecked(note.value.trim() || NOT_CHECKED_NOTE); btn.disabled = false; return; }
        const qs = [...boxesF].filter(([, b]) => b.checked).map(([qid]) => qid);
        if (!qs.length) { barMsg.textContent = "Pick at least one answer to fix."; btn.disabled = false; return; }
        if (await send({ questions: qs, note: note.value.trim() || FIX_NOTE, at: new Date().toISOString() })) leave();
        else btn.disabled = false;
      } }, mode === "redo" ? "Send back" : "Send mark and corrections"));
    backPanel.scrollIntoView({ behavior: "smooth", block: "nearest" });
  }
  async function notChecked(note) {
    clearTimeout(timer);
    if (saved && !saved.draft && !confirm("This hand-in already has a mark the student can see. Sending it back removes it. Go on?")) return;
    barMsg.textContent = "Sending back…";
    const now = new Date().toISOString();
    // No questions are stored: the student can read this record, so it must not carry the marking guide.
    const rec = { schema: RESULT_SCHEMA, status: "returned", released: true, questions: [],
      module_id: sub.module_id, resource_id: sub.resource_id ?? null, submission_id: id, graded_at: now,
      returned: { note, at: now }, student_name: sub.student_name, student_id: sub.student_id };
    try { await write(rec); dirty = false; leave(); }
    catch (e) { console.error(e); barMsg.textContent = "Couldn't send it back. Check your connection and try again."; }
  }
  const backBtn = h("button", { type: "button", class: "btn-primary", onclick: () => openSendBack("fix") }, "Marked: needs corrections");
  const redoBtn = h("button", { type: "button", class: "btn-secondary", onclick: () => openSendBack("redo") }, "Send back without marking");

  const minutes = sub.started_at && sub.submitted_at ? Math.round((new Date(sub.submitted_at) - new Date(sub.started_at)) / 60000) : null;
  app.replaceChildren(h("section", { class: "panel marking2" },
    h("div", { class: "mk-bar" },
      h("div", { class: "mk-bar-top" },
        h("button", { type: "button", class: "btn-link back", onclick: async () => { if (dirty && !wasSent && !sentBack) await saveDraft(); leave(); } }, "← Hand-ins"),
        h("div", { class: "mk-who" }, h("strong", {}, sub.student_name), h("span", { class: "muted" }, ` · ${moduleTitle(sub.module_id)}`)),
        total),
      h("div", { class: "mk-actions" },
        h("div", { class: "mk-tools" }, passageBtn, hasWritten ? aiBtn : null, redoBtn),
        h("div", { class: "mk-finish" }, laterBtn, backBtn, sendBtn)),
      h("p", { class: "mk-status" }, barMsg)),
    h("p", { class: "mk-sub muted" }, `Handed in ${fmtDate(sub.submitted_at)}${minutes != null ? ` · took ${plural(minutes, "minute")}` : ""}`,
      from ? h("span", { class: "pill pill-wait" }, ` Second attempt · first attempt was ${from.grade.marks_awarded}/${from.grade.total_marks}`) : null,
      saved && saved.draft ? h("span", { class: "pill pill-wait" }, " Draft: not sent yet") : null,
      wasSent ? h("span", { class: "pill" }, saved.fix ? " Sent back to fix" : " Sent to student") : null),
    sentBack ? h("p", { class: "mq-copied" }, `Sent back to the student${sentBack.at ? ` on ${fmtDate(sentBack.at)}` : ""}${sentBack.note ? `: "${sentBack.note}"` : ""}. Waiting for them to hand in again.`) : null,
    backPanel, verdictBox,
    markLegend(true),
    rowEls, drawer));
}

// A small key to the pen marks (tutor: how to make them; student: what they mean).
function markLegend(tutor) {
  const item = (cls, word, label) => h("li", {}, h("span", { class: `mk ${cls}` }, word), ` ${label}`);
  return h("div", { class: "mk-help" },
    tutor ? h("p", { class: "muted small" }, "Click a word to mark it. Drag across words to highlight a phrase. Everything saves by itself.") : null,
    h("ul", { class: "mk-legend", "aria-label": "What the marks mean" },
      item("mk-circle", "becuse", "spelling"), item("mk-caret", "said", "punctuation"), item("mk-double", "canada", "capital"),
      item("mk-wavy", "they was", "grammar"), item("mk-dashed", "stuff", "word choice"), item("mk-highlight", "and then and so", "sentence problem")));
}

// ---------- skill matrix ------------------------------------------------------
// One row per skill group, one column per marked reading (oldest first), then
// the level now, the trend and how much evidence there is. See ../skills.js.
const fmtDay = (iso) => { const d = new Date(iso); return isNaN(d) ? "" : d.toLocaleDateString("en-CA", { month: "short", day: "numeric" }); };
const gradesText = (gs) => (!gs || !gs.length ? "" : gs.length === 1 ? `Grade ${gs[0]}` : `Grades ${gs[0]}–${gs[gs.length - 1]}`);

// A reading's share of marks on one skill: coloured, with the marks on hover.
function pctCell(c) {
  if (!c || !c.possible) return h("td", { class: "mx-cell empty" });
  const p = Math.round((100 * c.earned) / c.possible);
  return h("td", { class: `mx-cell lv-${levelOf(p).key}`, title: `${num(c.earned)} of ${num(c.possible)} marks` }, `${p}%`);
}
// The level now. Nothing before MIN_MARKS; "early" (outlined) before SOLID_MARKS.
function levelCell(s, unit = "marks") {
  if (!s) return h("td", { class: "mx-cell empty" });
  if (!s.enough) return h("td", { class: "mx-cell thin", title: `Only ${num(s.possible)} ${unit} so far. A level shows after ${MIN_MARKS}.` }, "…");
  return h("td", { class: `mx-cell now lv-${levelOf(s.pct).key}${s.solid ? "" : " early"}`,
    title: `${levelOf(s.pct).label}${s.solid ? "" : ` (early: under ${SOLID_MARKS} ${unit})`} · ${num(s.recent.earned)} of ${num(s.recent.possible)} on the most recent ${unit}` }, `${s.pct}%`);
}
function trendCell(s) {
  if (!s || !s.trend) return h("td", { class: "mx-trend" });
  const t = { up: ["▲", "tr-up", `up from ${s.before}%`], down: ["▼", "tr-down", `down from ${s.before}%`], steady: ["●", "tr-flat", "steady"] }[s.trend];
  return h("td", { class: `mx-trend ${t[1]}` }, h("span", { "aria-hidden": "true" }, t[0]), ` ${t[2]}`);
}
const evidenceText = (s, unit = "mark") => (!s ? "" : `${num(s.possible)} ${unit}${s.possible === 1 ? "" : "s"} · ${plural(s.readings, "reading")}${s.grades.length ? ` · ${gradesText(s.grades)}` : ""}`);
const matrixKey = () => h("p", { class: "muted small" },
  `How to read it: each coloured box is the share of marks earned on that skill in that reading (green 80% or more, yellow 60 to 79%, red under 60%). "Now" uses the most recent ${WINDOW_MARKS} marks on the skill (the last 5 readings for the whole reading), so old work drops out as the student improves; the arrow compares those with the marks before. A level shows after ${MIN_MARKS} marks and has a dotted edge until ${SOLID_MARKS}. When a question is tagged with a second skill, that skill gets half the marks.`);

// The skill matrix as a picture (round 2): one line per skill group on a 0 to
// 100% scale. Each small dot is one marked reading; the bar is the level now,
// coloured and labelled by level, with the trend beside it. The table stays one
// click away for the exact numbers.
function skillLine(label, s, readings, opts = {}) {
  const dots = readings.filter((x) => x.possible).map((x) => {
    const p = Math.round((100 * x.earned) / x.possible);
    return h("span", { class: "sd-dot", style: `left:${p}%`, title: `${x.name}: ${p}% (${num(x.earned)} of ${num(x.possible)} marks)` });
  });
  const ready = s && s.enough;
  const lv = ready ? levelOf(s.pct) : null;
  const arrow = ready && s.trend ? { up: ["▲", "tr-up", `up from ${s.before}%`], down: ["▼", "tr-down", `down from ${s.before}%`], steady: ["●", "tr-flat", "steady"] }[s.trend] : null;
  return h("div", { class: `sd-row${opts.cls ? ` ${opts.cls}` : ""}` },
    h("div", { class: "sd-name" }, label),
    h("div", { class: "sd-track", role: "img", "aria-label": ready ? `${opts.text || "This skill"}: ${s.pct}%, ${lv.label}` : `${opts.text || "This skill"}: not enough marks yet` },
      ready ? h("span", { class: `sd-bar lv-${lv.key}${s.solid ? "" : " early"}`, style: `width:${Math.max(2, s.pct)}%`,
        title: `${lv.label}${s.solid ? "" : " (early: not many marks yet)"} · ${num(s.recent.earned)} of ${num(s.recent.possible)} on the most recent marks` }) : null,
      dots),
    h("div", { class: "sd-now" },
      ready ? [h("strong", {}, `${s.pct}%`), " ", h("span", { class: `sd-lv lv-${lv.key}` }, lv.label)] : h("span", { class: "muted small" }, s ? "not enough yet" : "not tested yet"),
      arrow ? h("span", { class: `sd-tr ${arrow[1]}`, title: arrow[2] }, ` ${arrow[0]} `, h("span", { class: "small" }, arrow[2])) : null));
}

function skillDiagram(d) {
  const cat = S.catalog, st = d.stats, fams = Object.keys(cat.families);
  const name = (r) => (r.m ? numbered(r.m) : r.g.module_id);
  const per = (kind, key) => st.rows.map((r) => ({ ...(r[kind].get(key) || {}), name: name(r) }));
  const out = [
    h("div", { class: "sd-scale", "aria-hidden": "true" }, h("span", {}), h("div", { class: "sd-ticks" }, [0, 60, 80, 100].map((t) => h("span", { style: `left:${t}%` }, `${t}%`))), h("span", {})),
    skillLine(h("strong", {}, "Whole reading"), st.whole.n ? { ...st.whole, enough: true, solid: true, recent: { earned: st.overall.earned, possible: st.overall.possible } } : null,
      st.rows.map((r) => ({ earned: r.earned, possible: r.possible, name: name(r) })), { cls: "sd-total", text: "Whole reading" }),
  ];
  for (const fam of fams) {
    const codes = Object.keys(cat.skills).filter((c) => familyOf(c) === fam && st.skills.has(c));
    const open = S.mxOpen.has(fam);
    const label = codes.length
      ? h("button", { type: "button", class: "mx-toggle", "aria-expanded": String(open), onclick: () => { open ? S.mxOpen.delete(fam) : S.mxOpen.add(fam); render(); } },
          h("span", { "aria-hidden": "true" }, open ? "▾ " : "▸ "), cat.families[fam])
      : h("span", { class: "muted" }, cat.families[fam]);
    out.push(skillLine(label, st.families.get(fam), per("families", fam), { text: cat.families[fam] }));
    if (open) for (const c of codes) out.push(skillLine(h("span", { title: cat.skills[c].what }, skillName(c)), st.skills.get(c), per("skills", c), { cls: "sd-sub", text: skillName(c) }));
  }
  const habits = ["idea", "evidence", "own", "writing"].filter((k) => st.habits.has(k));
  if (habits.length) {
    out.push(h("p", { class: "sd-head" }, "How the student answers"));
    for (const k of habits) out.push(skillLine(h("span", { title: HABITS[k].what }, HABITS[k].name), st.habits.get(k), per("habits", k), { text: HABITS[k].name }));
  }
  return h("div", { class: "sd" }, out,
    h("p", { class: "muted small sd-key" }, h("span", { class: "sd-dot static" }), " one marked reading   ",
      h("span", { class: "sd-bar-key lv-strong" }), " Strong (80% or more)   ", h("span", { class: "sd-bar-key lv-ok" }), " Getting there (60 to 79%)   ",
      h("span", { class: "sd-bar-key lv-weak" }), " Needs practice (under 60%). A faded bar means only a few marks so far."));
}

function matrixCard(d) {
  const view = S.mxView || "picture";
  const card = view === "table" || !d.stats.rows.length ? matrixTableCard(d) : h("section", { class: "card" },
    h("div", { class: "panel-head" }, h("h2", {}, "Skills")), skillDiagram(d));
  if (d.stats.rows.length) card.querySelector(".panel-head")?.append(h("div", { class: "chips" }, [["picture", "Picture"], ["table", "Table"]].map(([v, l]) =>
    h("button", { type: "button", class: "chip", "aria-pressed": String(view === v), onclick: () => { S.mxView = v; render(); } }, l))));
  return card;
}

function matrixTableCard(d) {
  const cat = S.catalog, st = d.stats, fams = Object.keys(cat.families);
  if (!st.rows.length) return h("section", { class: "card" }, h("h2", {}, "Skill matrix"), h("p", { class: "muted" }, "No marked readings yet. The matrix fills in as you mark."));
  const cols = st.rows.map((r) => {
    const title = r.m ? numbered(r.m) : r.g.module_id;
    return h("th", { class: "mx-colh" }, h("button", { type: "button", class: "mx-col",
      title: `${title}${r.grade ? ` · Grade ${r.grade}` : ""} · ${fmtDay(r.when)} · ${r.earned}/${r.possible}. Open the marking.`,
      onclick: () => { S.tab = "handins"; S.open = r.g.submission_id; S.student = null; render(); } }, title));
  });
  const line = (label, s, kind, key, cls = "", unit = "mark") => h("tr", { class: cls },
    h("th", { class: "mx-name", scope: "row" }, label),
    st.rows.map((r) => pctCell(r[kind].get(key))),
    levelCell(s, `${unit}s`), trendCell(s), h("td", { class: "mx-ev" }, evidenceText(s, unit), s && !s.enough ? " · not enough yet" : ""));
  const body = [h("tr", { class: "mx-total" },
    h("th", { class: "mx-name", scope: "row" }, "Whole reading"),
    st.rows.map((r) => pctCell(r)),
    h("td", { class: `mx-cell now lv-${levelOf(st.whole.pct).key}`, title: `The last ${plural(st.whole.n, "reading")}` }, `${st.whole.pct}%`), trendCell(st.whole),
    h("td", { class: "mx-ev" }, `${st.overall.earned}/${st.overall.possible} marks · ${plural(st.readings, "reading")} · ${st.overall.pct}% over all of them`))];
  for (const fam of fams) {
    const f = st.families.get(fam);
    const codes = Object.keys(cat.skills).filter((c) => familyOf(c) === fam && st.skills.has(c));
    const open = S.mxOpen.has(fam);
    body.push(line(codes.length
      ? h("button", { type: "button", class: "mx-toggle", "aria-expanded": String(open), onclick: () => { open ? S.mxOpen.delete(fam) : S.mxOpen.add(fam); render(); } },
          h("span", { "aria-hidden": "true" }, open ? "▾ " : "▸ "), cat.families[fam])
      : h("span", { class: "muted" }, cat.families[fam], " · not tested yet"), f, "families", fam, "mx-fam-row"));
    if (open) for (const c of codes) body.push(line(h("span", { title: cat.skills[c].what }, skillName(c)), st.skills.get(c), "skills", c, "mx-skill-row"));
  }
  body.push(h("tr", { class: "mx-sep" }, h("th", { class: "mx-name", scope: "row" }, "How the student answers"), h("td", { colspan: String(st.rows.length + 3) },
    st.habits.size ? "" : "Fills in for readings marked with the tick boxes.")));
  for (const k of ["idea", "evidence", "own", "writing"]) {
    if (!st.habits.has(k)) continue;
    body.push(line(h("span", { title: HABITS[k].what }, HABITS[k].name), st.habits.get(k), "habits", k, "mx-skill-row", k === "own" || k === "writing" ? "answer" : "mark"));
  }
  const allOpen = fams.every((f) => S.mxOpen.has(f));
  return h("section", { class: "card" },
    h("div", { class: "panel-head" }, h("h2", {}, "Skill matrix"),
      h("button", { type: "button", class: "btn-mini", onclick: () => { S.mxOpen = allOpen ? new Set() : new Set(fams); render(); } }, allOpen ? "Show the 8 groups" : "Show all 23 skills")),
    h("div", { class: "mx-wrap" }, h("table", { class: "mx" },
      h("thead", {}, h("tr", {}, h("th", { class: "mx-name" }, "Skill group"), cols, h("th", {}, "Now"), h("th", {}, "Trend"), h("th", {}, "Evidence"))),
      h("tbody", {}, body))),
    matrixKey());
}

// Every active student against the 8 skill groups: who needs what.
function groupMatrix(rows) {
  const cat = S.catalog, fams = Object.keys(cat.families);
  const data = rows.filter(([, k]) => k.active).map(([id, k]) => ({ id, k, d: studentData(k) }));
  if (!data.length) return h("p", { class: "empty" }, "No active students.");
  const open = (id) => { S.student = id; S.assign = null; S.startGrade = null; render(); window.scrollTo(0, 0); };
  return [h("div", { class: "mx-wrap" }, h("table", { class: "mx group" },
    h("thead", {}, h("tr", {}, h("th", { class: "mx-name" }, "Student"), h("th", {}, "Marked"), h("th", {}, "Average"),
      fams.map((f) => h("th", { class: "mx-famh" }, cat.families[f])),
      h("th", { class: "mx-famh" }, HABITS.evidence.name), h("th", { class: "mx-famh" }, HABITS.own.name))),
    h("tbody", {}, data.map(({ id, k, d }) => h("tr", { class: "clickable", tabindex: "0", onclick: () => open(id), onkeydown: (e) => { if (e.key === "Enter") open(id); } },
      h("th", { class: "mx-name", scope: "row" }, k.studentName, h("span", { class: "muted small" }, d.grade ? ` · Grade ${d.grade}` : "")),
      h("td", {}, String(d.stats.readings)),
      h("td", {}, d.stats.overall.pct == null ? "–" : `${d.stats.overall.pct}%`),
      fams.map((f) => levelCell(d.stats.families.get(f))),
      levelCell(d.stats.habits.get("evidence")), levelCell(d.stats.habits.get("own"), "answers")))))),
    h("p", { class: "muted small" }, `Each box is the student's level now on that skill group (their most recent ${WINDOW_MARKS} marks). "…" means fewer than ${MIN_MARKS} marks so far; blank means not tested yet. A dotted edge means under ${SOLID_MARKS} marks. Tap a student to open their own matrix.`)];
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
    const saved = S.grades.get(s.submission_id);
    if (!saved || saved.status === "returned") continue;
    const g = { ...saved, when: s.submitted_at || saved.graded_at }; // levels follow the order the work was done in
    const old = latest.get(s.module_id);
    if (!old || String(g.graded_at || "") > String(old.graded_at || "")) latest.set(s.module_id, g);
  }
  // Skill levels use the first attempt at each reading, so a fix made after
  // seeing the marks does not raise a level (same rule as ../marks.js).
  const firstOf = (g) => {
    let cur = g, n = 0;
    while (cur.fix_of && n < 10) { const b = S.grades.get(cur.fix_of); if (!b || b.status === "returned") break; cur = b; n += 1; }
    return n ? { ...cur, when: subs.find((x) => x.submission_id === cur.submission_id)?.submitted_at || cur.graded_at } : g;
  };
  const grades = [...latest.values()].map(firstOf);
  const stats = skillStats(grades, S.catalog);
  const newest = new Map(); // reading -> newest hand-in
  for (const s of subs) { const o = newest.get(s.module_id); if (!o || String(s.submitted_at || "") > String(o.submitted_at || "")) newest.set(s.module_id, s); }
  const returned = new Set([...newest].filter(([, s]) => S.grades.get(s.submission_id)?.status === "returned").map(([mid]) => mid));
  const handed = new Set(subs.map((s) => s.module_id).filter((mid) => !returned.has(mid)));
  const toMark = subs.filter((s) => statusOf(s).todo).length;
  const live = [...S.progress.values()].filter((p) => p.student_id === k.studentId).sort((a, b) => msAgo(a) - msAgo(b))[0];
  // Unfinished work: readings started but not handed in. reading -> { pid, p, answered }
  const working = new Map();
  for (const [pid, p] of S.progress) {
    if (p.student_id !== k.studentId || p.kind === "guided" || p.done || !p.module_id || handed.has(p.module_id)) continue;
    const answered = Object.values(p.answers || {}).filter((a) => String(a ?? "").trim()).length;
    if (answered) working.set(p.module_id, { pid, p, answered });
  }
  const grade = k.grade || workingGrade(S.catalog, k.modules || []); // the grade the tutor set, or else the grade of most of their readings
  return { subs, grades, latest, stats, handed, toMark, live, grade, working, returned };
}

function weakest(stats, n = 2) {
  return [...stats.skills.entries()].filter(([, s]) => s.enough).sort((a, b) => a[1].pct - b[1].pct).slice(0, n);
}
function strongest(stats, n = 2) {
  return [...stats.skills.entries()].filter(([, s]) => s.enough && s.pct >= 80).sort((a, b) => b[1].pct - a[1].pct).slice(0, n);
}
const skillName = (code) => S.catalog.skills[code]?.name || code;
const lvPill = (pct, text) => h("span", { class: `pill lv-${levelOf(pct).key}` }, text ?? `${pct}%`);
const trendNote = (s) => (s.trend === "up" ? h("span", { class: "tr-up small" }, ` ▲ up from ${s.before}%`) : s.trend === "down" ? h("span", { class: "tr-down small" }, ` ▼ down from ${s.before}%`) : null);

function renderStudents() {
  if (S.student && S.keys.has(S.student)) return renderProfile(S.student);
  S.student = null;
  const rows = currentKeys().sort((a, b) => Number(b[1].active) - Number(a[1].active) || a[1].studentName.localeCompare(b[1].studentName));
  app.replaceChildren(h("section", { class: "panel" },
    h("div", { class: "panel-head" }, h("h1", {}, "Students"),
      h("div", { class: "chips" }, [["cards", "Cards"], ["matrix", "Skill matrix"]].map(([v, label]) => h("button", { type: "button", class: "chip",
        "aria-pressed": String(S.stuView === v), onclick: () => { S.stuView = v; render(); } }, label)))),
    h("p", { class: "muted" }, "Open a student to see their skills, what to give them next, and to add or remove readings."),
    !rows.length ? h("p", { class: "empty" }, "No students yet.")
      : S.stuView === "matrix" ? groupMatrix(rows)
      : h("div", { class: "stu-grid" }, rows.map(([id, k]) => {
          const d = studentData(k);
          const done = d.handed.size, total = (k.modules || []).length;
          const weak = weakest(d.stats, 1)[0];
          return h("button", { type: "button", class: `stu-card${k.active ? "" : " off"}`, onclick: () => { S.student = id; S.adding = null; S.assign = null; S.startGrade = null; render(); window.scrollTo(0, 0); } },
            h("span", { class: "stu-top" },
              h("span", { class: "avatar", "aria-hidden": "true" }, k.studentName.slice(0, 1).toUpperCase()),
              h("span", { class: "stu-name" }, k.studentName,
                h("span", { class: "muted small" }, officeNo(k) ? `${officeNo(k)} · ` : "", k.username ? `@${k.username}` : "no login yet", d.grade ? ` · Grade ${d.grade}` : "")),
              k.mode === "guided" ? h("span", { class: "pill-guided" }, "Guided") : null,
              (() => { const lv = liveFor(k.studentId); return lv && msAgo(lv[1]) < ACTIVE_MS ? h("span", { class: "status st-live" }, "Working now") : null; })(),
              !k.active ? h("span", { class: "status st-off" }, "Off") : null),
            h("span", { class: "stu-nums" },
              h("span", {}, h("strong", {}, `${done}/${total}`), " readings done"),
              h("span", {}, h("strong", {}, d.stats.overall.pct == null ? "–" : `${d.stats.overall.pct}%`), " average"),
              d.toMark ? h("span", { class: "status st-new" }, `${d.toMark} to mark`) : null,
              d.working.size ? h("span", { class: "status st-live" }, `${d.working.size} in progress`) : null),
            h("span", { class: "live-bar", "aria-hidden": "true" }, h("span", { style: `width:${total ? Math.round((100 * done) / total) : 0}%` })),
            h("span", { class: "stu-foot muted small" },
              weak ? ["Work on: ", h("strong", {}, skillName(weak[0])), ` (${weak[1].pct}%)`] : "Not enough marked work for skills yet",
              d.live ? ` · last active ${agoText(msAgo(d.live))}` : ""));
        })),
    S.adding ? addStudentCard() : h("p", {}, h("button", { type: "button", class: "btn-primary", onclick: () => { S.adding = { name: "", username: "", grade: 5, guided: false, start: true }; render(); } }, "Add a student"))));
}

// What the open profile was drawn from; when it differs, the record has changed.
// The office student number (S-0001), copied from the admin portal by an admin
// tool. The admin portal is its only source: this page shows it and never edits it.
const officeNo = (k) => (typeof k.studentNumber === "string" && /^S-[0-9]{4,}$/.test(k.studentNumber) ? k.studentNumber : "");
const profileSig = (id) => { const k = S.keys.get(id); return k ? JSON.stringify([k.modules || [], k.mode || "", !!k.active, k.skillModules || [], k.studentName, k.grade || 0]) : ""; };

// ---------- add a student ----------------------------------------------------
// The tutor types the name, a username and a password. This page then
//   1. makes the sign-in account, on a second, throwaway connection so the
//      tutor stays signed in (the username becomes <username>@students.tutorwise.ca;
//      no email is ever sent);
//   2. saves the student record, and then ties the new account to it. These are
//      two separate saves, in that order: the database only lets an account be
//      tied to a record that is already there (see add-student.js).
// The password goes straight to Google's sign-in service and is never stored here.
const STUDENT_DOMAIN = "students.tutorwise.ca";
const KEY_CHARS = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
function randomFrom(chars, n) { const a = new Uint32Array(n); crypto.getRandomValues(a); return [...a].map((x) => chars[x % chars.length]).join(""); }
const newKeyId = () => [4, 4, 4].map((n) => randomFrom(KEY_CHARS, n)).join("-");
const cleanUsername = (t) => String(t || "").toLowerCase().replace(/[^a-z0-9._-]/g, "").slice(0, 30);

function addStudentCard() {
  const A = S.adding, cat = S.catalog;
  const grades = [...new Set(cat.modules.map((m) => m.grade))].sort((a, b) => a - b);
  const err = h("p", { class: "key-error", role: "alert" });
  const name = h("input", { type: "text", id: "ns-name", maxlength: "80", autocomplete: "off", value: A.name,
    oninput: (e) => { A.name = e.target.value; if (!A.typedUser) { A.username = cleanUsername(A.name.trim().split(/\s+/)[0]); user.value = A.username; } } });
  const user = h("input", { type: "text", id: "ns-user", maxlength: "30", autocomplete: "off", autocapitalize: "none", spellcheck: "false", value: A.username,
    oninput: (e) => { A.typedUser = true; A.username = cleanUsername(e.target.value); if (e.target.value !== A.username) e.target.value = A.username; } });
  const pw1 = h("input", { type: "password", id: "ns-pw1", autocomplete: "new-password" });
  const pw2 = h("input", { type: "password", id: "ns-pw2", autocomplete: "new-password" });
  const grade = h("select", { id: "ns-grade", onchange: (e) => { A.grade = Number(e.target.value); } },
    grades.map((g) => h("option", { value: String(g), selected: g === A.grade }, `Grade ${g}`)));
  const btn = h("button", { type: "button", class: "btn-primary", onclick: async () => {
    err.textContent = "";
    const studentName = A.name.trim(), username = A.username;
    if (!studentName) { err.textContent = "Type the student's name."; return name.focus(); }
    if (!/^[a-z0-9._-]{3,30}$/.test(username)) { err.textContent = "The username needs 3 to 30 small letters or numbers, with no spaces."; return user.focus(); }
    if ([...S.keys.values()].some((k) => k.username === username)) { err.textContent = "Another student already has that username."; return user.focus(); }
    if (pw1.value.length < 6) { err.textContent = "The password needs at least 6 characters."; return pw1.focus(); }
    if (pw1.value !== pw2.value) { err.textContent = "The two passwords don't match."; return pw2.focus(); }
    const start = A.start ? startingCheck(cat, A.grade).mods.map((m) => m.id) : [];
    const key = newKeyId();
    const record = { studentId: randomFrom(KEY_CHARS.toLowerCase(), 16), studentName, modules: start, active: true, username,
      mode: A.guided ? "guided" : "regular", grade: A.grade, skillModules: [], createdBy: S.user.email };
    btn.disabled = true; btn.textContent = "Adding…";
    try {
      if (window.TW_DEMO) S.keys.set(key, record); // preview: nothing is saved and no account is made
      else {
        const second = initializeApp(fb, `add-student-${Date.now()}`);
        const auth2 = initializeAuth(second, { persistence: inMemoryPersistence });
        const slow = setTimeout(() => { btn.textContent = "Still adding… check your internet connection"; }, 12000);
        try {
          await addStudent({
            createAccount: async (email, pw) => (await createUserWithEmailAndPassword(auth2, email, pw)).user.uid,
            signInAccount: async (email, pw) => (await signInWithEmailAndPassword(auth2, email, pw)).user.uid,
            // read as the student's own sign-in, which is the only one allowed to see it
            accountHasRecord: async (uid) => (await getDoc(doc(getFirestore(second), "sessions", uid))).exists(),
            saveRecord: (k, rec) => setDoc(doc(db, "accessKeys", k), { ...rec, createdAt: serverTimestamp() }),
            linkAccount: (uid, k) => setDoc(doc(db, "sessions", uid), { key: k, createdAt: serverTimestamp(), createdBy: S.user.email }),
            pause: () => new Promise((r) => setTimeout(r, 1200)),
          }, { email: `${username}@${STUDENT_DOMAIN}`, password: pw1.value, key, record });
        } finally { clearTimeout(slow); deleteApp(second).catch(() => {}); }
        if (!S.keys.has(key)) S.keys.set(key, { ...record }); // show them at once; the database's own copy follows
      }
      S.adding = null; S.student = key; S.assign = null; S.startGrade = null; render(); window.scrollTo(0, 0);
    } catch (e) {
      console.error(e);
      btn.disabled = false; btn.textContent = "Add student";
      err.textContent = addStudentError(e, username);
    }
  } }, "Add student");
  const field = (id, label, input, hint) => h("div", { class: "ns-field" }, h("label", { for: id }, label), input, hint ? h("span", { class: "muted small" }, hint) : null);
  return h("section", { class: "card ns-card" },
    h("h2", {}, "Add a student"),
    h("div", { class: "ns-grid" },
      field("ns-name", "Student's name", name),
      field("ns-user", "Username", user, "What they type to sign in. Small letters and numbers."),
      field("ns-pw1", "Password", pw1, "At least 6 characters. Only you and the student know it."),
      field("ns-pw2", "Password again", pw2),
      field("ns-grade", "Grade", grade, "The grade of readings to give them. You can change it later.")),
    h("label", { class: "pick" }, h("input", { type: "checkbox", checked: A.start, onchange: (e) => { A.start = e.target.checked; } }),
      h("span", {}, "Give them the three starting-check readings for that grade")),
    h("label", { class: "pick" }, h("input", { type: "checkbox", checked: A.guided, onchange: (e) => { A.guided = e.target.checked; } }),
      h("span", {}, "Guided mode (step-by-step page)")),
    err,
    h("div", { class: "row" }, btn, h("button", { type: "button", class: "btn-mini", onclick: () => { S.adding = null; render(); } }, "Cancel")));
}

// Name and grade on a student's page.
function editCard(id, k, d, msg) {
  const grades = [...new Set(S.catalog.modules.map((m) => m.grade))].sort((a, b) => a - b);
  const name = h("input", { type: "text", id: "ed-name", maxlength: "80", value: k.studentName });
  const grade = h("select", { id: "ed-grade" }, grades.map((g) => h("option", { value: String(g), selected: g === d.grade }, `Grade ${g}`)));
  const save = h("button", { type: "button", class: "btn-mini", onclick: async () => {
    const studentName = name.value.trim();
    if (!studentName) { profileNote(id, "The name can't be empty."); return name.focus(); }
    const change = { studentName, grade: Number(grade.value) };
    if (window.TW_DEMO) { S.keys.set(id, { ...S.keys.get(id), ...change }); return render("keys"); } // preview: nothing is saved
    try { await updateDoc(doc(db, "accessKeys", id), { ...change, updatedAt: serverTimestamp() }); profileNote(id, "Saved."); }
    catch (e) { console.error(e); profileNote(id, saveFailText(e)); }
  } }, "Save");
  // New password: the tutor types it twice; it goes straight to the sign-in system and is never stored here.
  const pw1 = h("input", { type: "password", id: "ed-pw1", autocomplete: "new-password" });
  const pw2 = h("input", { type: "password", id: "ed-pw2", autocomplete: "new-password" });
  const pwMsg = h("span", { class: "save-msg", role: "status" });
  const setPw = h("button", { type: "button", class: "btn-mini", onclick: async () => {
    if (pw1.value.length < 6) { pwMsg.textContent = "The password needs at least 6 characters."; return pw1.focus(); }
    if (pw1.value !== pw2.value) { pwMsg.textContent = "The two passwords don't match."; return pw2.focus(); }
    if (window.TW_DEMO) { pw1.value = pw2.value = ""; pwMsg.textContent = "Preview: nothing was changed."; return; }
    setPw.disabled = true; pwMsg.textContent = "Saving…";
    try {
      await setStudentPassword({ key: id, password: pw1.value });
      pw1.value = pw2.value = "";
      pwMsg.textContent = `Done. ${k.studentName} signs in with the new password from now on.`;
    } catch (e) {
      console.error(e);
      const m = String(e.message || "");
      pwMsg.textContent = m === "short" ? "The password needs at least 6 characters."
        : m === "nologin" ? "This student has no login yet."
        : e.code === "functions/not-found" ? "Password changes aren't switched on yet."
        : "The password wasn't changed. Check your connection and try again.";
    }
    setPw.disabled = false;
  } }, "Set password");
  return h("details", { class: "card start-more" },
    h("summary", {}, "Edit name, grade and password"),
    h("div", { class: "row filters" },
      h("label", { for: "ed-name" }, "Name ", name), h("label", { for: "ed-grade" }, "Grade ", grade), save),
    h("p", { class: "muted small" }, `The grade decides which readings are recommended and offered first. Marks are changed by opening the hand-in and saving new marks.`),
    k.username ? h("div", { class: "row filters" },
      h("label", { for: "ed-pw1" }, "New password ", pw1), h("label", { for: "ed-pw2" }, "Again ", pw2), setPw, pwMsg) : null,
    h("p", { class: "muted small" }, k.username
      ? `Username: ${k.username}. A new password works straight away; only you and the student know it. To change a username, tell Claude.`
      : "No login yet. Add one with the admin tool (tell Claude)."));
}

// Skill modules ("My modules" on the student's page): give or take away, and how far along they are.
function modulesCard(id, k, msg) {
  const mine = new Set(k.skillModules || []);
  const setTo = async (list) => {
    if (window.TW_DEMO) { S.keys.set(id, { ...S.keys.get(id), skillModules: list }); return render("keys"); } // preview: nothing is saved
    try { await updateDoc(doc(db, "accessKeys", id), { skillModules: list, updatedAt: serverTimestamp() }); }
    catch (e) { console.error(e); profileNote(id, saveFailText(e)); }
  };
  return h("section", { class: "card" },
    h("h2", {}, "Modules"),
    h("p", { class: "muted small" }, "Step-by-step skill lessons. Tick one to put it on the student's My modules page; untick to take it away. Their work is kept either way."),
    h("ul", { class: "plain" }, SKILL_MODULES.map((m) => {
      const found = [...S.work.entries()].find(([, w]) => w.student_id === k.studentId && w.module === m.id);
      const w = found && found[1];
      const when = w && w.updated_at && w.updated_at.toMillis ? agoText(Date.now() - w.updated_at.toMillis()) : "";
      return h("li", { class: "mod-row" },
        h("label", { class: "pick" }, h("input", { type: "checkbox", checked: mine.has(m.id),
          onchange: (e) => setTo(SKILL_MODULES.map((x) => x.id).filter((x) => (x === m.id ? e.target.checked : mine.has(x)))) }),
          h("span", {}, h("strong", {}, numbered(m)), h("span", { class: "muted small" }, ` · ${m.level}`))),
        w ? h("span", { class: "mod-prog" },
              h("span", { class: "bar", "aria-hidden": "true" }, h("span", { class: "lv-strong", style: `width:${Number(w.progress) || 0}%` })),
              h("span", { class: "small" }, `${Number(w.progress) || 0}% done${w.label ? ` · ${w.label}` : ""}${when ? ` · last worked ${when}` : ""}`),
              h("a", { class: "btn-mini", href: `modules/?m=${m.id}&view=${encodeURIComponent(found[0])}${window.TW_DEMO ? "&demo=1" : ""}`, target: "_blank", rel: "noopener" }, "See their work"),
              w.uid ? h("button", { type: "button", class: "btn-mini", onclick: () => { S.modMark = S.modMark?.id === found[0] ? null : { id: found[0], note: "" }; render(); } }, "Mark their work") : null,
              modMarkLine(w, m.id))
          : h("span", { class: "muted small" }, mine.has(m.id) ? "Not started" : "Not given"),
        w && S.modMark?.id === found[0] ? modMarkPanel(id, found[0], w, m) : null);
    })));
}

// ---- marking a skill module
// Each mark is its own moduleMarks record, so earlier feedback stays. The
// student sees the newest one on their My modules page.
const marksFor = (w, moduleId) => S.modMarks.filter((x) => x.uid === w.uid && x.module === moduleId);
const workMs = (w) => (w.updated_at?.toMillis ? w.updated_at.toMillis() : 0);
function modMarkLine(w, moduleId) {
  const last = marksFor(w, moduleId)[0];
  if (!last) return h("span", { class: "pill pill-wait" }, "Not marked yet");
  const newer = workMs(w) > Date.parse(last.at) + 60000; // worked on since the last mark
  return h("span", { class: "small" },
    h("span", { class: `pill ${last.status === "corrections" ? "pill-wait" : ""}` }, last.status === "corrections" ? "Corrections asked" : "Feedback sent"),
    ` ${fmtDate(last.at)}`,
    newer ? [" ", h("span", { class: "pill pill-wait" }, "New work since")] : null);
}
function modMarkPanel(keyId, id, w, m) {
  const st = S.modMark;
  const note = h("textarea", { class: "mk-next", rows: "3", maxlength: "1000", value: st.note || "",
    placeholder: "What they did well, and what to work on next.", "aria-label": `Feedback on ${m.title}`,
    oninput: (e) => { st.note = e.target.value; } });
  const msg = h("p", { class: "small muted", role: "status" });
  const earlier = marksFor(w, m.id);
  async function save(status, btn) {
    const text = note.value.trim();
    if (!text) { msg.textContent = status === "corrections" ? "Write what they need to correct." : "Write a short note first."; return note.focus(); }
    btn.disabled = true; msg.textContent = "Sending…";
    const rec = { uid: w.uid, student_id: w.student_id, student_name: w.student_name || "", module: m.id, status, note: text,
      progress: Number(w.progress) || 0, at: new Date().toISOString() };
    try {
      if (window.TW_DEMO) S.modMarks = [rec, ...S.modMarks]; // preview: nothing is saved
      else await addDoc(collection(db, "moduleMarks"), { ...rec, marked_by: S.user.email });
      S.modMark = null;
      profileNote(keyId, status === "corrections" ? `Sent: ${m.title} needs corrections.` : `Feedback on ${m.title} sent.`);
      render();
    } catch (e) { console.error(e); msg.textContent = saveFailText(e); btn.disabled = false; }
  }
  const btn = (status, label, cls) => h("button", { type: "button", class: cls, onclick: (e) => save(status, e.currentTarget) }, label);
  return h("div", { class: "mod-mark" },
    h("p", { class: "small" }, h("strong", {}, `Mark ${m.title}`), ` · ${Number(w.progress) || 0}% done${w.label ? ` · ${w.label}` : ""}`),
    note,
    h("div", { class: "mod-mark-btns" },
      h("button", { type: "button", class: "btn-secondary", onclick: () => { S.modMark = null; render(); } }, "Cancel"),
      btn("corrections", "Marked: needs corrections", "btn-primary"),
      btn("feedback", "Marked: send feedback", "btn-primary")),
    msg,
    earlier.length ? h("details", { class: "small" }, h("summary", {}, `Earlier feedback (${earlier.length})`),
      h("ul", { class: "plain" }, earlier.map((x) => h("li", {}, h("strong", {}, `${fmtDate(x.at)} · ${x.status === "corrections" ? "Corrections" : "Feedback"}: `), x.note)))) : null);
}

// A message about a save on a student's page. It is kept in S as well as on
// the page, because a live update can redraw the page between the click and the
// database's answer, and a message written only to the old page would be lost.
function profileNote(id, text) {
  S.note = text ? { id, text, at: Date.now() } : null;
  const el = document.querySelector(".profile-note");
  if (el && S.student === id) el.textContent = text || "";
}
const noteFor = (id) => (S.note && S.note.id === id && Date.now() - S.note.at < 20000 ? S.note.text : "");
const saveFailText = (e) => (e && e.code === "permission-denied"
  ? "The database refused that change, so it was not saved. Tell Claude what you were changing."
  : "Couldn't save. Check your connection and try again.");

async function saveModules(id, modules, msgEl) {
  modules = [...new Set(modules)];
  // Preview: nothing is saved; redraw the way a live update from the database would.
  if (window.TW_DEMO) { S.keys.set(id, { ...S.keys.get(id), modules }); return render("keys"); }
  try {
    // The database listener redraws the profile as soon as the change is made
    // (see render); this is only a fallback in case that did not happen.
    await updateDoc(doc(db, "accessKeys", id), { modules, updatedAt: serverTimestamp() });
    if (S.student === id && profileSig(id) !== S.profileSig) render();
  }
  catch (e) { console.error(e); profileNote(id, saveFailText(e)); }
}

function renderProfile(id) {
  const k = S.keys.get(id);
  S.profileSig = profileSig(id);
  const d = studentData(k);
  const cat = S.catalog;
  const assigned = (k.modules || []).map((mid) => cat.byId.get(mid) || { id: mid, title: mid, grade: 0, q: [], marks: 0 });
  const done = d.handed.size;
  const msg = h("span", { class: "save-msg profile-note", role: "status" }, noteFor(id));
  S.assign = S.assign || { grade: d.grade || 5, skill: "", text: "", picked: new Set() };
  const A = S.assign;

  // --- header
  const head = h("div", { class: "prof-head" },
    h("span", { class: "avatar big", "aria-hidden": "true" }, k.studentName.slice(0, 1).toUpperCase()),
    h("div", { class: "prof-id" },
      h("h1", {}, k.studentName),
      h("p", { class: "muted" }, officeNo(k) ? `${officeNo(k)} · ` : "", k.username ? `Signs in as ${k.username}` : "No login yet", d.grade ? ` · working at Grade ${d.grade}` : "",
        d.live ? ` · last active ${agoText(msAgo(d.live))}` : ""),
      (() => { const lv = liveFor(k.studentId); return lv
        ? h("p", {}, h("button", { type: "button", class: "btn-primary", onclick: () => openLive(lv[0]) }, "Live: see their page now"),
            h("span", { class: "muted small" }, ` ${S.modules.has(lv[1].module_id) ? moduleTitle(lv[1].module_id) : lv[1].title || ""} · ${agoText(msAgo(lv[1]))}`))
        : h("p", { class: "muted small" }, "Live: nothing open right now. When they open a reading, a Live button shows here."); })()),
    h("div", { class: "prof-stats" },
      h("div", { class: "pstat" }, h("strong", {}, `${done}/${assigned.length}`), h("span", {}, "readings done")),
      h("div", { class: "pstat" }, h("strong", {}, d.stats.overall.pct == null ? "–" : `${d.stats.overall.pct}%`), h("span", {}, "average")),
      h("div", { class: "pstat" }, h("strong", {}, String(d.toMark)), h("span", {}, "to mark"))));

  const controls = h("div", { class: "row" },
    h("label", { class: "pick" }, h("input", { type: "checkbox", checked: k.mode === "guided", onchange: async (e) => {
      try { await updateDoc(doc(db, "accessKeys", id), { mode: e.target.checked ? "guided" : "regular", updatedAt: serverTimestamp() }); }
      catch (err) { console.error(err); profileNote(id, saveFailText(err)); }
    } }), h("span", {}, "Guided mode (step-by-step page)")),
    h("label", { class: "pick" }, h("input", { type: "checkbox", checked: !!k.active, onchange: async (e) => {
      try { await updateDoc(doc(db, "accessKeys", id), { active: e.target.checked, updatedAt: serverTimestamp() }); }
      catch (err) { console.error(err); profileNote(id, saveFailText(err)); }
    } }), h("span", {}, "Can sign in")), msg);

  // --- strengths / needs work
  const strong = strongest(d.stats, 3), weak = weakest(d.stats, 3).filter(([, s]) => s.pct < 80);
  const summary = h("div", { class: "two-col" },
    h("section", { class: "card tint-ok" }, h("h2", {}, "Strengths"),
      strong.length ? h("ul", { class: "plain" }, strong.map(([c, s]) => h("li", {}, lvPill(s.pct), " ", skillName(c), trendNote(s))))
        : h("p", { class: "muted" }, d.stats.readings ? "No skill at 80% or above yet." : "Shows after the first marked reading.")),
    h("section", { class: "card tint-warn" }, h("h2", {}, "Work on next"),
      weak.length ? h("ul", { class: "plain" }, weak.map(([c, s]) => h("li", {}, lvPill(s.pct), " ", skillName(c), trendNote(s), h("span", { class: "muted small" }, ` · ${cat.skills[c]?.what || ""}`))))
        : h("p", { class: "muted" }, d.stats.readings ? "Nothing below 80% with enough evidence." : "Shows after the first marked reading.")));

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
        h("strong", {}, numbered(m)),
        h("span", { class: "muted small" }, `${cap(m.genre || m.type)} · ${m.marks} marks`),
        why.length ? h("span", { class: "small" }, "Practises: ", why.map(skillName).join(", ")) : null,
        isAssigned.has(m.id)
          ? h("span", { class: "status st-done" }, "Already assigned")
          : h("button", { type: "button", class: "btn-mini", onclick: () => saveModules(id, [...(k.modules || []), m.id], msg) }, "Assign")))))
      : h("p", { class: "muted" }, d.grade ? "No readings left at this grade." : "Assign a first reading to set the grade."));

  // --- assigned readings + add more
  const stOf = (mid) => (d.latest.has(mid) && d.latest.get(mid).status === "complete" ? "marked" : d.handed.has(mid) ? "handed" : "todo");
  // --- is the grade right? (a suggestion from the marks; the tutor decides)
  const adv = gradeAdvice(d.stats, cat, d.grade);
  const advCard = adv && adv.dir !== "stay" ? h("section", { class: `card advice ${adv.dir}` },
    h("h2", {}, adv.dir === "up" ? `Ready to try Grade ${adv.to}?` : `Grade ${d.grade} may be too hard right now`),
    h("p", {}, `The last ${adv.n} Grade ${d.grade} readings average ${adv.pct}%. `, adv.dir === "up"
      ? `That is 85% or more, so some Grade ${adv.to} readings are worth a try.`
      : `That is under 50%, so some Grade ${adv.to} readings may rebuild confidence first.`),
    h("div", { class: "row" },
      h("button", { type: "button", class: "btn-mini", onclick: () => { A.grade = adv.to; A.picked.clear(); S.jump = "add"; render(); } }, `Show Grade ${adv.to} readings`),
      h("span", { class: "muted small" }, "A suggestion from the marks. You decide."))) : null;

  // --- starting check: three readings that together test (nearly) every skill group
  const startGrades = Object.keys(cat.starts || {}).map(Number).sort((a, b) => a - b);
  const sg = S.startGrade ?? (startGrades.includes(d.grade) ? d.grade : 5);
  const sc = startingCheck(cat, sg);
  const scMissing = sc.mods.filter((m) => !isAssigned.has(m.id));
  const scBody = [
    h("p", { class: "muted small" }, `Three Grade ${sg} readings that together test ${sc.families} of the 8 skill groups (${sc.marks} marks). Once they are marked, the skill matrix has a first picture of the student.`),
    h("div", { class: "row filters" },
      h("label", {}, "Grade ", h("select", { onchange: (e) => { S.startGrade = Number(e.target.value); render(); } },
        startGrades.map((g) => h("option", { value: String(g), selected: g === sg }, `Grade ${g}`)))),
      scMissing.length
        ? h("button", { type: "button", class: "btn-primary", onclick: () => saveModules(id, [...(k.modules || []), ...scMissing.map((m) => m.id)], msg) },
            scMissing.length === sc.mods.length ? "Assign these three" : `Assign the ${scMissing.length} not assigned yet`)
        : h("span", { class: "status st-done" }, "All three are assigned")),
    h("ul", { class: "plain" }, sc.mods.map((m) => {
      const st = stOf(m.id), g = d.latest.get(m.id);
      return h("li", {}, h("strong", {}, numbered(m)), h("span", { class: "muted small" }, ` · ${cap(m.genre || m.type)} · ${m.marks} marks · `),
        st === "marked" ? lvPill(Math.round((100 * g.marks_awarded) / g.total_marks), `${g.marks_awarded}/${g.total_marks}`)
          : st === "handed" ? h("span", { class: "status st-new" }, "To mark")
          : isAssigned.has(m.id) ? h("span", { class: "muted small" }, "assigned, not done") : h("span", { class: "muted small" }, "not assigned"));
    }))];
  const startCard = d.stats.readings < 3
    ? h("section", { class: "card" }, h("h2", {}, "Starting check"), scBody)
    : h("details", { class: "card start-more" }, h("summary", {}, "Starting check for a grade"), scBody);

  const assignedCard = h("section", { class: "card" },
    h("div", { class: "panel-head" }, h("h2", {}, `Assigned readings (${assigned.length})`),
      assigned.some((m) => stOf(m.id) === "todo" && !d.working.has(m.id) && !d.returned.has(m.id)) ? h("button", { type: "button", class: "btn-mini", onclick: () => {
        if (confirm(`Remove every reading ${k.studentName} has not started? Readings in progress, readings you sent back and finished work stay.`)) saveModules(id, (k.modules || []).filter((mid) => stOf(mid) !== "todo" || d.working.has(mid) || d.returned.has(mid)), msg);
      } }, "Remove all not done") : null),
    assigned.length ? h("div", { class: "table-wrap tall" }, h("table", { class: "list" },
      h("thead", {}, h("tr", {}, ["Reading", "Grade", "Status", ""].map((t) => h("th", {}, t)))),
      h("tbody", {}, assigned.map((m) => {
        const st = stOf(m.id), g = d.latest.get(m.id);
        const sub = d.subs.find((s) => s.module_id === m.id);
        const w = st === "todo" ? d.working.get(m.id) : null; // started, not handed in
        return h("tr", {},
          h("td", {}, numbered(m)),
          h("td", {}, m.grade ? String(m.grade) : ""),
          h("td", {}, st === "marked" ? [g.first ? h("span", { class: "muted small" }, `First ${g.first.marks_awarded}/${g.first.total_marks} · second `) : null, lvPill(Math.round((100 * g.marks_awarded) / g.total_marks), `${g.marks_awarded}/${g.total_marks}`)]
            : st === "handed" ? h("span", { class: "status st-new" }, "To mark")
            : d.returned.has(m.id) && !w ? h("span", { class: "status st-off" }, "Sent back · not handed in again yet")
            : w ? h("span", { class: "status st-live" }, `${d.returned.has(m.id) ? "Trying again" : "In progress"} · ${w.answered} of ${w.p.total || m.q.length} answered · ${agoText(msAgo(w.p))}`)
            : h("span", { class: "muted" }, "Not done")),
          h("td", { class: "nowrap" },
            sub ? h("button", { type: "button", class: "btn-mini", onclick: () => { S.tab = "handins"; S.open = sub.submission_id; render(); } }, st === "marked" ? "View" : st === "handed" ? "Mark" : "First try") : null,
            st === "todo" && w ? h("button", { type: "button", class: "btn-mini", onclick: () => { S.tab = "live"; S.liveOpen = w.pid; S.student = null; render(); window.scrollTo(0, 0); } }, "See answers") : null,
            st === "todo" ? h("button", { type: "button", class: "btn-mini", onclick: () => {
              if (d.returned.has(m.id) && !confirm(`You sent this reading back to ${k.studentName} to work on again. Remove it anyway? They will no longer be able to open it. Their first try stays in Hand-ins.`)) return;
              if (w && !d.returned.has(m.id) && !confirm(`${k.studentName} has started this reading (${w.answered} answered) and has not handed it in. Remove it anyway? They will no longer be able to open it.`)) return;
              saveModules(id, (k.modules || []).filter((x) => x !== m.id), msg);
            } }, "Remove") : null));
      })))) : h("p", { class: "muted" }, "Nothing assigned yet."));

  const grades = [...new Set(cat.modules.map((m) => m.grade))].sort((a, b) => a - b);
  const text = A.text.trim().toLowerCase();
  const pool = cat.modules.filter((m) => m.grade === A.grade && !isAssigned.has(m.id)
    && (!A.skill || m.q.some((q) => q[4] === A.skill))
    && (!text || `${readingNo(m)} ${m.title} ${m.topic || ""} ${m.genre || ""}`.toLowerCase().includes(text)));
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
      h("span", { class: "pick-text" }, h("strong", {}, numbered(m)), h("span", { class: "muted small" }, `${cap(m.genre || m.type)} · ${m.marks} marks`)))))
      : h("p", { class: "muted" }, "No unassigned readings match."));
  const addBtn = h("button", { type: "button", class: "btn-primary", disabled: !A.picked.size, onclick: () => {
    const add = [...A.picked]; A.picked.clear();
    saveModules(id, [...(k.modules || []), ...add], msg);
  } }, `Assign selected (${A.picked.size})`);
  addCard.append(h("div", { class: "row-end" }, addBtn));

  app.replaceChildren(h("section", { class: "panel profile" },
    h("button", { type: "button", class: "btn-link back", onclick: () => { S.student = null; S.assign = null; render(); } }, "← All students"),
    head, controls, editCard(id, k, d, msg), advCard, summary, d.stats.readings < 3 ? startCard : null, matrixCard(d), recCard, assignedCard, addCard, modulesCard(id, k, msg),
    d.stats.readings < 3 ? null : startCard));
  if (S.jump === "add") { S.jump = null; addCard.scrollIntoView({ block: "start" }); }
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
        h("strong", {}, numbered(m)),
        h("span", { class: "muted small" }, `${cap(m.genre || m.type)} · ${m.q.length} questions · ${m.marks} marks`),
        h("span", { class: "small" }, "Main skills: ", top(m)),
        h("span", { class: "muted small" }, `${assigned.get(m.id) ? plural(assigned.get(m.id), "student") : "Nobody"} assigned · ${plural(handed.get(m.id) || 0, "hand-in")}`)))))));
}
