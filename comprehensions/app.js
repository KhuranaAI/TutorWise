// tutorwise.ca/comprehensions: one sign-in page for students and the tutor.
//
// Students: username + password -> My readings, My marks, My skills. The
// reading itself is drawn by player.js. Students in guided mode go to ./guided/.
// Tutor: "Teacher sign in" (Google) -> the teacher view (teacher/teacher.js),
// loaded on this same page.
//
// How access works (enforced by Firestore rules, not by this file):
//   1. username + password; the username is turned into a made-up address
//      <username>@students.tutorwise.ca (no email is sent)
//   2. sessions/{uid} = {key}, written by the tutor's admin tool, ties the
//      login to the student's record accessKeys/{key}
//   3. the student can read: their own record, assigned readings, their own
//      hand-ins, and their own marks once the tutor has finished marking

import { initializeApp } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js";
import { getAuth, signInWithEmailAndPassword, signOut, setPersistence, browserLocalPersistence,
  browserSessionPersistence, onAuthStateChanged, GoogleAuthProvider, signInWithPopup, signInWithRedirect,
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js";
import { getFirestore, doc, getDoc, getDocs, setDoc, collection, query, where, serverTimestamp,
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";
import { renderModule, h, showError } from "./player.js?v=3"; // bump with index.html
import { loadCatalog, coverUrl, skillStats, levelOf, familyOf } from "./skills.js?v=1";

const CFG = window.TUTORWISE_CONFIG;
const app = document.getElementById("app");
const topMeta = document.getElementById("topbar-meta");
const tabsEl = document.getElementById("tabs");
const DONE_STORE = "tw-handed-in";
const USER_DOMAIN = "students.tutorwise.ca";

const fb = window.TUTORWISE_FIREBASE || {};
if (!fb.projectId) {
  showError("Reading comprehension isn't switched on yet. Please check back soon.");
  throw new Error("config.js has no Firebase settings");
}
const fbApp = initializeApp(fb);
const auth = getAuth(fbApp);
const db = getFirestore(fbApp);

const local = {
  get(k) { try { return localStorage.getItem(k); } catch { return null; } },
  set(k, v) { try { localStorage.setItem(k, v); } catch { /* ignore */ } },
  del(k) { try { localStorage.removeItem(k); } catch { /* ignore */ } },
};
local.del("tw-access-key"); // left over from access keys

const normUser = (u) => String(u).trim().toLowerCase();
const cap = (s) => (s ? s[0].toUpperCase() + s.slice(1) : "");
const fmtDay = (v) => {
  const d = !v ? null : typeof v === "string" ? new Date(v) : v.toDate ? v.toDate() : v;
  return d ? d.toLocaleDateString("en-CA", { month: "short", day: "numeric", year: "numeric" }) : "";
};

// student = {key, studentId, name, ids: [module ids], catalog, grades: Map(module_id -> grade), handed: Set(module_id)}
let student = null;
const V = { tab: "readings", filter: "todo", open: null };

// ---------- sign in --------------------------------------------------------
function renderSignIn(message = "") {
  topMeta.replaceChildren();
  tabsEl.hidden = true;
  document.body.classList.add("signed-out");
  document.title = "Reading | TutorWise";
  const user = h("input", { id: "username", type: "text", autocomplete: "username", autocapitalize: "none",
    spellcheck: "false", maxlength: "32" });
  const pass = h("input", { id: "password", type: "password", autocomplete: "current-password", maxlength: "100" });
  const remember = h("input", { id: "remember", type: "checkbox", checked: true });
  const err = h("p", { class: "key-error", role: "alert" }, message);
  const btn = h("button", { type: "submit", class: "btn-primary" }, "Sign in");
  const form = h("form", { class: "key-card", novalidate: true, onsubmit: async (e) => {
      e.preventDefault();
      const u = normUser(user.value);
      if (!u || !pass.value) { err.textContent = "Type your username and your password."; (u ? pass : user).focus(); return; }
      btn.disabled = true; btn.textContent = "Signing in…"; err.textContent = "";
      try {
        await setPersistence(auth, remember.checked ? browserLocalPersistence : browserSessionPersistence);
        await signInWithEmailAndPassword(auth, `${u}@${USER_DOMAIN}`, pass.value);
        await openStudent();
      } catch (e2) {
        console.error(e2);
        await signOut(auth).catch(() => {});
        btn.disabled = false; btn.textContent = "Sign in";
        const c = e2.code || "";
        err.textContent = /invalid-credential|wrong-password|user-not-found|invalid-email|permission-denied|no-record/.test(c)
          ? "That username or password didn't work. Check them with your tutor and try again."
          : /too-many-requests/.test(c) ? "Too many tries. Wait a few minutes, then try again."
          : "We couldn't connect. Check your internet connection and try again.";
        pass.value = ""; pass.focus();
      }
    } },
    h("p", { class: "eyebrow" }, "TutorWise Reading"),
    h("h1", {}, "Welcome back"),
    h("p", { class: "muted", id: "key-help" }, "Sign in with the username and password your tutor gave you."),
    h("label", { for: "username", class: "key-label" }, "Username"),
    user,
    h("label", { for: "password", class: "key-label" }, "Password"),
    pass,
    h("label", { class: "remember" }, remember, " Keep me signed in on this device"),
    btn, err);
  const teacherErr = h("span", { class: "key-error", role: "alert" });
  const teacher = h("p", { class: "teacher-link" },
    h("button", { type: "button", class: "btn-link", onclick: async () => {
      teacherErr.textContent = "";
      const provider = new GoogleAuthProvider();
      try { await signInWithPopup(auth, provider); await openTeacher(); }
      catch (e) {
        if (e.code === "auth/popup-blocked" || e.code === "auth/operation-not-supported-in-this-environment") return signInWithRedirect(auth, provider);
        if (e.code !== "auth/popup-closed-by-user" && e.code !== "auth/cancelled-popup-request") { console.error(e); teacherErr.textContent = " Sign-in didn't work. Try again."; }
      }
    } }, "Teacher sign in"), teacherErr);
  app.replaceChildren(h("section", { class: "key-wrap" },
    h("div", { class: "key-art", "aria-hidden": "true" }), form, teacher));
  user.focus();
}

async function openTeacher() {
  document.body.classList.remove("signed-out");
  app.replaceChildren(h("p", { class: "loading" }, "Loading…"));
  window.TW_PORTAL = true; // teacher.js: on sign-out, come back to this sign-in page
  await import("./teacher/teacher.js?v=3");
}

async function openStudent() {
  const s = await getDoc(doc(db, "sessions", auth.currentUser.uid));
  if (!s.exists()) throw Object.assign(new Error("login not linked to a student"), { code: "no-record" });
  const key = s.data().key;
  const k = await getDoc(doc(db, "accessKeys", key));
  if (!k.exists()) throw Object.assign(new Error("record not readable"), { code: "permission-denied" });
  const data = k.data();
  if (data.mode === "guided") { location.replace("./guided/"); return; }
  const catalog = await loadCatalog();
  student = { key, studentId: data.studentId, name: data.studentName, ids: data.modules || [], catalog, grades: new Map(), handed: new Set() };
  document.body.classList.remove("signed-out");
  await refreshMarks();
  render();
}

// Marks the tutor has finished, and what has been handed in (from any device).
async function refreshMarks() {
  const mine = where("student_id", "==", student.studentId);
  const [g, s] = await Promise.all([
    getDocs(query(collection(db, "grades"), mine, where("released", "==", true))).catch((e) => { console.warn("marks", e.code || e); return null; }),
    getDocs(query(collection(db, "submissions"), mine)).catch((e) => { console.warn("hand-ins", e.code || e); return null; }),
  ]);
  student.grades = new Map();
  if (g) for (const d of g.docs) {
    const x = d.data(), old = student.grades.get(x.module_id);
    if (!old || String(x.graded_at || "") > String(old.graded_at || "")) student.grades.set(x.module_id, x);
  }
  student.handed = new Set(handedLocal());
  student.subs = new Map();
  if (s) for (const d of s.docs) { const x = d.data(); student.handed.add(x.module_id); student.subs.set(x.submission_id, x); }
}

async function leave() {
  student = null;
  await signOut(auth).catch(() => {});
  renderSignIn();
}

function handedLocal() {
  try { return JSON.parse(local.get(`${DONE_STORE}:${student.studentId}`)) || []; } catch { return []; }
}

// ---------- shell ----------------------------------------------------------
const statusOf = (id) => (student.grades.has(id) ? "marked" : student.handed.has(id) ? "handed" : hasDraft(id) ? "started" : "todo");
function hasDraft(id) {
  try { const d = JSON.parse(local.get(`tw-draft:${id}:${student.studentId}`)); return !!d && Object.values(d.answers || {}).some((a) => String(a ?? "").trim()); } catch { return false; }
}
const myModules = () => student.ids.map((id) => student.catalog.byId.get(id)).filter(Boolean);

function render() {
  document.title = "My readings | TutorWise";
  topMeta.replaceChildren(h("span", {}, student.name),
    h("button", { type: "button", class: "btn-signout", onclick: leave }, "Sign out"));
  const marked = student.grades.size;
  const tab = (id, label, badge) => h("button", { type: "button", class: "tab", "aria-current": V.tab === id ? "page" : null,
    onclick: () => { V.tab = id; V.open = null; render(); } }, label, badge ? h("span", { class: "badge" }, badge) : null);
  tabsEl.hidden = false;
  tabsEl.replaceChildren(h("div", { class: "tabs-inner" },
    tab("readings", "My readings"), tab("marks", "My marks", marked || null), tab("skills", "My skills")));
  if (V.tab === "marks") return V.open ? renderReview(V.open) : renderMarks();
  if (V.tab === "skills") return renderSkills();
  renderReadings();
  window.scrollTo(0, 0);
}

function ring(pct, label) {
  const p = pct == null ? 0 : Math.max(0, Math.min(100, pct));
  return h("div", { class: "ring", style: `--p:${p}`, role: "img", "aria-label": label },
    h("span", {}, pct == null ? "–" : `${Math.round(pct)}%`));
}

function cover(m, cls = "cover-img") {
  const url = coverUrl(m);
  return url
    ? h("img", { class: cls, src: url, alt: "", loading: "lazy" })
    : h("div", { class: `${cls} cover-blank g${m.grade % 6}`, "aria-hidden": "true" }, h("span", {}, m.title.slice(0, 1)));
}

// ---------- my readings ----------------------------------------------------
function renderReadings() {
  const mods = myModules();
  const by = { todo: [], handed: [], marked: [] };
  for (const m of mods) { const st = statusOf(m.id); by[st === "started" ? "todo" : st].push(m); }
  by.todo.sort((a, b) => Number(hasDraft(b.id)) - Number(hasDraft(a.id)));
  const stats = skillStats([...student.grades.values()], student.catalog);
  const next = by.todo[0];
  const chip = (id, label) => h("button", { type: "button", class: "chip", "aria-pressed": String(V.filter === id),
    onclick: () => { V.filter = id; render(); } }, `${label} (${by[id].length})`);
  const list = by[V.filter];
  const empty = { todo: "Nothing left to do. Ask your tutor for more readings.", handed: "Nothing is waiting to be marked.", marked: "No marks yet. Marks show here after your tutor has marked your work." }[V.filter];

  app.replaceChildren(h("section", { class: "home" },
    h("div", { class: "hero" },
      h("div", { class: "hero-text" },
        h("p", { class: "eyebrow" }, "TutorWise Reading"),
        h("h1", {}, `Hi, ${student.name.split(" ")[0]}`),
        h("p", {}, mods.length
          ? `${by.marked.length + by.handed.length} of ${mods.length} readings done.`
          : "No readings have been given to you yet. Ask your tutor.")),
      h("div", { class: "hero-stats" },
        h("div", { class: "stat" }, ring(mods.length ? (100 * (by.marked.length + by.handed.length)) / mods.length : null, "Readings done"), h("span", {}, "Readings done")),
        h("div", { class: "stat" }, ring(stats.overall.pct, "Average mark"), h("span", {}, "Average mark")))),
    next && V.filter === "todo" ? h("button", { type: "button", class: "next-up", onclick: () => openModule(next) },
      cover(next, "next-img"),
      h("span", { class: "next-text" },
        h("span", { class: "eyebrow" }, hasDraft(next.id) ? "Keep going" : "Up next"),
        h("span", { class: "next-title" }, next.title),
        h("span", { class: "muted" }, `Grade ${next.grade} · ${cap(next.genre || next.type)} · ${next.q.length} questions · ${next.marks} marks`),
        h("span", { class: "btn-primary as-btn" }, hasDraft(next.id) ? "Continue" : "Start reading"))) : null,
    h("div", { class: "chips" }, chip("todo", "To do"), chip("handed", "Handed in"), chip("marked", "Marked")),
    list.length
      ? h("ul", { class: "card-grid" }, list.map((m) => readingCard(m)))
      : h("p", { class: "empty" }, empty)));
}

function readingCard(m) {
  const st = statusOf(m.id);
  const g = student.grades.get(m.id);
  const pill = st === "marked" ? h("span", { class: "pill pill-ok" }, `${g.marks_awarded}/${g.total_marks}`)
    : st === "handed" ? h("span", { class: "pill pill-wait" }, "Handed in")
    : st === "started" ? h("span", { class: "pill pill-go" }, "Started") : null;
  const go = () => {
    if (st === "marked") { V.tab = "marks"; V.open = g.submission_id; return render(); }
    if (st === "handed") return;
    openModule(m);
  };
  return h("li", {}, h("button", { type: "button", class: `rcard st-${st}`, onclick: go, disabled: st === "handed" },
    cover(m), pill,
    h("span", { class: "rcard-body" },
      h("span", { class: "rcard-title" }, m.title),
      h("span", { class: "rcard-meta" }, `Grade ${m.grade} · ${cap(m.genre || m.type)}`),
      h("span", { class: "rcard-meta" }, `${m.q.length} questions · ${m.marks} marks`))));
}

// ---------- my marks -------------------------------------------------------
function renderMarks() {
  document.title = "My marks | TutorWise";
  const rows = [...student.grades.values()].sort((a, b) => String(b.graded_at || "").localeCompare(String(a.graded_at || "")));
  app.replaceChildren(h("section", { class: "home" },
    h("h1", {}, "My marks"),
    rows.length
      ? h("ul", { class: "mark-list" }, rows.map((g) => {
          const m = student.catalog.byId.get(g.module_id);
          const pct = Math.round((100 * g.marks_awarded) / g.total_marks);
          return h("li", {}, h("button", { type: "button", class: "mark-row", onclick: () => { V.open = g.submission_id; render(); } },
            m ? cover(m, "mark-img") : null,
            h("span", { class: "mark-main" },
              h("span", { class: "rcard-title" }, m ? m.title : g.module_id),
              h("span", { class: "rcard-meta" }, `Marked ${fmtDay(g.marked_at || g.graded_at)}`)),
            h("span", { class: `score lv-${levelOf(pct).key}` }, `${g.marks_awarded}/${g.total_marks}`, h("small", {}, `${pct}%`))));
        }))
      : h("p", { class: "empty" }, "No marks yet. After you hand in a reading, your tutor marks it and your mark shows here.")));
  window.scrollTo(0, 0);
}

async function renderReview(subId) {
  const g = [...student.grades.values()].find((x) => x.submission_id === subId);
  if (!g) { V.open = null; return render(); }
  const m = student.catalog.byId.get(g.module_id);
  app.replaceChildren(h("p", { class: "loading" }, "Loading…"));
  let mod = null;
  try { const d = await getDoc(doc(db, "modules", g.module_id)); if (d.exists()) mod = d.data(); } catch (e) { console.warn(e); }
  if (V.open !== subId) return;
  const qById = new Map((mod?.questions || []).map((q) => [q.question_id, q]));
  const pct = Math.round((100 * g.marks_awarded) / g.total_marks);
  const optText = (q, key) => { const o = q?.options?.find((x) => x.key === key); return o ? `(${o.key}) ${o.text}` : key ? `(${key})` : "No answer"; };

  app.replaceChildren(h("section", { class: "home review" },
    h("button", { type: "button", class: "btn-link back", onclick: () => { V.open = null; render(); } }, "← All my marks"),
    h("div", { class: "review-head" },
      m ? cover(m, "review-img") : null,
      h("div", {},
        h("h1", {}, m ? m.title : g.module_id),
        h("p", { class: "muted" }, `Marked ${fmtDay(g.marked_at || g.graded_at)}`),
        h("p", { class: `score big lv-${levelOf(pct).key}` }, `${g.marks_awarded} / ${g.total_marks}`, h("small", {}, `${pct}%`)))),
    mod ? h("details", { class: "passage-ref" }, h("summary", {}, "Show the reading"),
      mod.passage_paragraphs.map((p) => h("p", {}, h("strong", {}, `[${p.n}] `), p.text))) : null,
    (g.questions || []).map((r) => {
      const q = qById.get(r.question_id);
      const full = r.score === r.max_marks, none = !r.score;
      const mc = r.type === "multiple_choice";
      const skill = student.catalog.skills[student.catalog.skillOf.get(r.question_id)];
      return h("section", { class: `rq ${full ? "ok" : none ? "bad" : "part"}` },
        h("div", { class: "rq-head" },
          h("span", { class: "q-num" }, `${r.number}.`),
          h("p", { class: "q-text" }, q ? q.text : r.question_text || ""),
          h("span", { class: "rq-score" }, `${r.score}/${r.max_marks}`)),
        skill ? h("p", { class: "rq-skill" }, skill.name) : null,
        h("p", { class: "rq-label" }, "Your answer"),
        h("p", { class: "rq-answer" }, mc ? optText(q, r.answer) : String(r.answer ?? "").trim() || "No answer"),
        mc && !full ? [h("p", { class: "rq-label" }, "Correct answer"), h("p", { class: "rq-answer good" }, optText(q, r.correct_option)),
          r.feedback ? h("p", { class: "rq-note" }, r.feedback) : null] : null,
        !mc && r.reasoning ? [h("p", { class: "rq-label" }, "Your tutor's comment"), h("p", { class: "rq-note" }, r.reasoning.replace(/^AI:\s*/, ""))] : null,
        !mc && !full && r.rubric?.model_answer ? h("details", { class: "rq-model" }, h("summary", {}, "See a full-mark answer"), h("p", {}, r.rubric.model_answer)) : null);
    })));
  window.scrollTo(0, 0);
}

// ---------- my skills ------------------------------------------------------
function renderSkills() {
  document.title = "My skills | TutorWise";
  const stats = skillStats([...student.grades.values()], student.catalog);
  const cat = student.catalog;
  const fams = Object.keys(cat.families);
  const rows = (fam) => Object.keys(cat.skills).filter((c) => familyOf(c) === fam).map((code) => {
    const s = stats.skills.get(code);
    if (!s) return null;
    const lv = s.enough ? levelOf(s.pct) : null;
    return h("li", { class: "skill-row" },
      h("span", { class: "skill-name" }, cat.skills[code].name),
      h("span", { class: "bar", "aria-hidden": "true" }, h("span", { class: lv ? `lv-${lv.key}` : "lv-none", style: `width:${s.enough ? s.pct : 0}%` })),
      h("span", { class: "skill-val" }, s.enough ? `${s.pct}% · ${lv.label}` : "Not enough yet"));
  }).filter(Boolean);

  app.replaceChildren(h("section", { class: "home" },
    h("h1", {}, "My skills"),
    h("p", { class: "muted" }, "Each question practises one reading skill. This shows how you are doing on each skill across all your marked readings."),
    stats.readings
      ? fams.map((fam) => {
          const list = rows(fam);
          if (!list.length) return null;
          const f = stats.families.get(fam);
          return h("section", { class: "skill-card" },
            h("div", { class: "skill-head" }, h("h2", {}, cat.families[fam]),
              f && f.enough ? h("span", { class: `pill lv-${levelOf(f.pct).key}` }, `${f.pct}%`) : null),
            h("ul", { class: "skill-list" }, list));
        })
      : h("p", { class: "empty" }, "Your skills show here after your first reading is marked.")));
  window.scrollTo(0, 0);
}

// ---------- one reading ----------------------------------------------------
async function openModule(m) {
  app.replaceChildren(h("p", { class: "loading" }, "Opening…"));
  let mod;
  try {
    const d = await getDoc(doc(db, "modules", m.id));
    if (!d.exists()) throw new Error("missing");
    const { uploaded_at, ...rest } = d.data(); // eslint-disable-line no-unused-vars
    mod = rest;
  } catch (e) {
    console.error(e);
    app.replaceChildren(h("p", { class: "error-box" }, "This reading couldn't be opened. Check your internet connection, or ask your tutor."),
      h("p", {}, h("button", { type: "button", class: "btn-primary", onclick: render }, "Back to my readings")));
    return;
  }
  tabsEl.hidden = true;
  CFG.studentName = student.name;
  CFG.draftScope = student.studentId;
  CFG.cover = coverUrl(m);
  CFG.onBack = async () => { await refreshMarks().catch(() => {}); render(); };
  CFG.onDraft = (mm, state, done) => liveProgress(mm, state, done);
  CFG.submit = async (sub) => {
    await setDoc(doc(db, "submissions", sub.submission_id), {
      ...sub,
      student_name: student.name,
      uid: auth.currentUser.uid,
      key: student.key,
      student_id: student.studentId,
      received_at: serverTimestamp(),
    });
    const done = new Set(handedLocal()); done.add(mod.module_id);
    local.set(`${DONE_STORE}:${student.studentId}`, JSON.stringify([...done]));
  };
  renderModule(null, mod); // draws its own top bar, with "← My readings" from CFG.onBack
  window.scrollTo(0, 0);
}

// ---------- live progress -------------------------------------------------
// While a student works, their answers go to progress/{uid}__{module} every
// few seconds so the tutor can watch on the teacher view. Failures are quiet:
// the work is still saved on the device and handed in as before.
let liveTimer = null;
function liveProgress(m, state, done) {
  clearTimeout(liveTimer);
  const send = () => {
    const answered = m.questions.filter((q) => String(state.answers[q.question_id] ?? "").trim()).length;
    const answers = {};
    for (const q of m.questions) {
      const a = state.answers[q.question_id];
      if (a != null && String(a).trim()) answers[q.question_id] = String(a).slice(0, 4000);
    }
    setDoc(doc(db, "progress", `${auth.currentUser.uid}__${m.module_id}`), {
      uid: auth.currentUser.uid, key: student.key, student_id: student.studentId, student_name: student.name,
      kind: "regular", module_id: m.module_id, title: m.title,
      answered, total: m.questions.length, answers, done: !!done, updated_at: serverTimestamp(),
    }).catch((e) => console.warn("live progress not sent", e.code || e));
  };
  if (done) send(); else liveTimer = setTimeout(send, 4000);
}

// ---------- layout preview (this computer only) -----------------------------
// http://localhost:.../comprehensions/?demo=student or ?demo=teacher fills the
// pages with made-up marks so the layout can be checked without signing in.
// It never runs on tutorwise.ca and reads or writes nothing in the database.
const DEMO = /^(localhost|127\.0\.0\.1)$/.test(location.hostname) ? new URLSearchParams(location.search).get("demo") : null;
export function demoGrades(catalog, ids, studentId) {
  return ids.map((id, i) => {
    const m = catalog.byId.get(id);
    const questions = m.q.map((q, j) => {
      const weak = /INF|ANA/.test(q[4]);
      const score = Math.max(0, Math.min(q[3], Math.round(q[3] * (weak ? 0.45 : 0.9) - ((i + j) % 3 === 0 ? 1 : 0))));
      return { question_id: q[0], number: q[1], type: q[2] === "mc" ? "multiple_choice" : "short_answer", max_marks: q[3], score,
        answer: q[2] === "mc" ? "b" : "A made-up answer for the preview.", correct_option: q[2] === "mc" ? "c" : undefined,
        reasoning: q[2] === "mc" ? null : "Preview comment: you found one detail; add the second.", status: "graded" };
    });
    const got = questions.reduce((a, q) => a + q.score, 0);
    return { submission_id: `demo-${i}`, module_id: id, student_id: studentId, status: "complete", released: true, questions,
      marks_awarded: got, total_marks: m.marks, percent: Math.round((100 * got) / m.marks), graded_at: `2026-11-${10 + i}T10:00:00Z` };
  });
}
if (DEMO === "student") {
  const catalog = await loadCatalog();
  const ids = catalog.modules.filter((m) => m.grade === 5).slice(0, 14).map((m) => m.id);
  student = { key: "DEMO", studentId: "demo", name: "Demo Student", ids, catalog, grades: new Map(), handed: new Set(ids.slice(0, 7)), subs: new Map() };
  for (const g of demoGrades(catalog, ids.slice(0, 6), "demo")) student.grades.set(g.module_id, g);
  render();
} else if (DEMO === "teacher") {
  window.TW_DEMO = { demoGrades };
  openTeacher();
}

// ---------- start ----------------------------------------------------------
const stop = DEMO ? () => {} : onAuthStateChanged(auth, (u) => {
  stop();
  if (u && !u.isAnonymous && u.providerData.some((p) => p.providerId === "google.com")) {
    openTeacher().catch((e) => { console.error(e); renderSignIn("Please sign in again."); });
  } else if (u && !u.isAnonymous) {
    openStudent().catch(async (e) => { console.error(e); await signOut(auth).catch(() => {}); renderSignIn("Please sign in again."); });
  } else {
    if (u) signOut(auth).catch(() => {}); // an old access-key visit
    let m = "";
    try { m = sessionStorage.getItem("tw-signin-msg") || ""; sessionStorage.removeItem("tw-signin-msg"); } catch { /* ignore */ }
    renderSignIn(m);
  }
});
