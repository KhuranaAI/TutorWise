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
import { renderModule, h, showError } from "./player.js?v=4"; // bump with index.html
import { loadCatalog, coverUrl, skillStats, levelOf, familyOf, HABITS } from "./skills.js?v=2";
import { mergeDrafts, hasAnswers } from "./drafts.js?v=1";
import { SKILL_MODULES } from "./modules/list.js?v=1";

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
  await import("./teacher/teacher.js?v=6");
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
  student = { key, studentId: data.studentId, name: data.studentName, ids: data.modules || [], catalog, grades: new Map(), handed: new Set(),
    skillModules: data.skillModules || [], work: new Map() };
  if (location.hash === "#modules") V.tab = "modules"; // coming back from a module
  document.body.classList.remove("signed-out");
  await refreshMarks();
  render();
}

// Marks the tutor has finished, and what has been handed in (from any device).
async function refreshMarks() {
  if (DEMO) return; // the preview has no database
  const mine = where("student_id", "==", student.studentId);
  const [g, s, c, w] = await Promise.all([
    // work in the skill modules ("My modules")
    getDocs(query(collection(db, "moduleWork"), where("uid", "==", auth.currentUser.uid))).catch((e) => { console.warn("module work", e.code || e); return null; }),
    getDocs(query(collection(db, "grades"), mine, where("released", "==", true))).catch((e) => { console.warn("marks", e.code || e); return null; }),
    getDocs(query(collection(db, "submissions"), mine)).catch((e) => { console.warn("hand-ins", e.code || e); return null; }),
    // unfinished work saved from any computer or browser profile
    getDocs(query(collection(db, "progress"), where("uid", "==", auth.currentUser.uid))).catch((e) => { console.warn("unfinished work", e.code || e); return null; }),
  ]);
  student.work = new Map();
  if (w) for (const d of w.docs) { const x = d.data(); student.work.set(x.module, x); }
  student.cloud = new Map();
  if (c) for (const d of c.docs) { const x = d.data(); if (x.kind === "regular" && x.module_id) student.cloud.set(x.module_id, x); }
  student.grades = new Map();
  const sentBack = new Map(); // hand-in id -> the tutor's "work on this again" record
  if (g) for (const d of g.docs) {
    const x = d.data(), old = student.grades.get(x.module_id);
    if (x.status === "returned") { sentBack.set(x.submission_id, x); continue; }
    if (!old || String(x.graded_at || "") > String(old.graded_at || "")) student.grades.set(x.module_id, x);
  }
  student.handed = new Set(handedLocal());
  student.subs = new Map();
  if (s) for (const d of s.docs) { const x = d.data(); student.handed.add(x.module_id); student.subs.set(x.submission_id, x); }
  // Sent back by the tutor: when the newest hand-in for a reading was returned,
  // the reading is "to do" again, with those answers to start from.
  const newest = new Map();
  for (const x of student.subs.values()) { const o = newest.get(x.module_id); if (!o || String(x.submitted_at || "") > String(o.submitted_at || "")) newest.set(x.module_id, x); }
  student.returned = new Map();
  for (const [mid, sub] of newest) {
    const r = sentBack.get(sub.submission_id);
    if (!r) continue;
    student.returned.set(mid, { note: (r.returned && r.returned.note) || "", at: (r.returned && r.returned.at) || r.graded_at, sub });
    student.handed.delete(mid); student.grades.delete(mid);
  }
  // Levels follow the order the work was done in, not the order it was marked in.
  for (const x of student.grades.values()) x.when = student.subs.get(x.submission_id)?.submitted_at || x.graded_at;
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
const isReturned = (id) => !!student.returned && student.returned.has(id);
const statusOf = (id) => (isReturned(id) ? "returned" : student.grades.has(id) ? "marked" : student.handed.has(id) ? "handed" : hasDraft(id) ? "started" : "todo");
// Unfinished work lives in two places: this browser (a draft) and the cloud
// (sent every few seconds while the student works). See drafts.js.
// The time a draft last changed is kept beside it, in its own entry, because
// the reading page rewrites the draft itself and would drop the time.
const draftKey = (id) => `tw-draft:${id}:${student.studentId}`;
const timeKey = (id) => `tw-draft-time:${id}:${student.studentId}`;
function readDraft(id) {
  try {
    const d = JSON.parse(local.get(draftKey(id))) || null;
    if (d) d.saved_at = local.get(timeKey(id)) || undefined;
    return d;
  } catch { return null; }
}
const cloudDraft = (id) => {
  const x = student.cloud && student.cloud.get(id);
  return x ? { answers: x.answers, done: x.done, started_at: x.started_at, updatedMs: x.updated_at && x.updated_at.toMillis ? x.updated_at.toMillis() : 0 } : null;
};
function hasDraft(id) {
  const d = readDraft(id), c = cloudDraft(id);
  return (!!d && hasAnswers(d.answers)) || (!!c && !c.done && hasAnswers(c.answers));
}
// Before a reading opens: bring in anything the cloud has that this browser does not.
function restoreDraft(id) {
  const merged = mergeDrafts(readDraft(id), cloudDraft(id));
  if (merged) { local.set(draftKey(id), JSON.stringify({ name: student.name, ...merged })); local.set(timeKey(id), merged.saved_at); }
  return !!merged;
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
    tab("readings", "My readings"), tab("marks", "My marks", marked || null), tab("skills", "My skills"), tab("modules", "My modules")));
  if (V.tab === "marks") return V.open ? renderReview(V.open) : renderMarks();
  if (V.tab === "skills") return renderSkills();
  if (V.tab === "modules") return renderModules();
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
  for (const m of mods) { const st = statusOf(m.id); by[st === "started" || st === "returned" ? "todo" : st].push(m); }
  // First what the tutor sent back, then what is already started.
  const rank = (m) => (isReturned(m.id) ? 2 : hasDraft(m.id) ? 1 : 0);
  by.todo.sort((a, b) => rank(b) - rank(a));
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
        h("span", { class: "eyebrow" }, isReturned(next.id) ? "Your tutor sent this back: try again" : hasDraft(next.id) ? "Keep going" : "Up next"),
        h("span", { class: "next-title" }, next.title),
        isReturned(next.id) && student.returned.get(next.id).note ? h("span", { class: "back-line" }, `"${student.returned.get(next.id).note}"`) : null,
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
    : st === "returned" ? h("span", { class: "pill pill-wait" }, "Try again")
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
  // One line per skill: a bar, the level, and "Improving" when recent marks are up.
  const row = (name, s) => {
    const lv = s.enough ? levelOf(s.pct) : null;
    return h("li", { class: "skill-row" },
      h("span", { class: "skill-name" }, name),
      h("span", { class: "bar", "aria-hidden": "true" }, h("span", { class: lv ? `lv-${lv.key}` : "lv-none", style: `width:${s.enough ? s.pct : 0}%` })),
      h("span", { class: "skill-val" }, s.enough ? `${s.pct}% · ${lv.label}` : "Not enough yet",
        s.enough && s.trend === "up" ? h("span", { class: "up-tag" }, "Improving") : null));
  };
  const rows = (fam) => Object.keys(cat.skills).filter((c) => familyOf(c) === fam && stats.skills.has(c)).map((c) => row(cat.skills[c].name, stats.skills.get(c)));
  const habits = ["idea", "evidence", "own"].filter((k) => stats.habits.has(k));

  app.replaceChildren(h("section", { class: "home" },
    h("h1", {}, "My skills"),
    h("p", { class: "muted" }, "Every question practises a reading skill. Your level comes from your most recent marks on that skill, so it moves as you improve."),
    stats.readings
      ? [...fams.map((fam) => {   // one flat list: player.js's h() flattens one level only
          const list = rows(fam);
          if (!list.length) return null;
          const f = stats.families.get(fam);
          return h("section", { class: "skill-card" },
            h("div", { class: "skill-head" }, h("h2", {}, cat.families[fam]),
              f && f.enough ? h("span", { class: `pill lv-${levelOf(f.pct).key}` }, `${f.pct}%`) : null),
            h("ul", { class: "skill-list" }, list));
        }),
        habits.length ? h("section", { class: "skill-card" },
          h("div", { class: "skill-head" }, h("h2", {}, "How you answer")),
          h("ul", { class: "skill-list" }, habits.map((k) => row(HABITS[k].name, stats.habits.get(k))))) : null]
      : h("p", { class: "empty" }, "Your skills show here after your first reading is marked.")));
  window.scrollTo(0, 0);
}

// ---------- my modules ------------------------------------------------------
// Skill modules the tutor has given this student. Each opens in its own page
// (modules/?m=...), which saves the work to the student's account.
function renderModules() {
  document.title = "My modules | TutorWise";
  const mine = SKILL_MODULES.filter((m) => (student.skillModules || []).includes(m.id));
  app.replaceChildren(h("section", { class: "home" },
    h("h1", {}, "My modules"),
    h("p", { class: "muted" }, "Lessons that teach one skill step by step. Your work is saved to your account, so you can carry on from any computer."),
    mine.length
      ? h("ul", { class: "module-list" }, mine.map((m) => {
          const w = student.work && student.work.get(m.id);
          const pct = w ? Number(w.progress) || 0 : 0;
          return h("li", {}, h("a", { class: "module-card", href: `modules/?m=${m.id}${DEMO ? "&demo=1" : ""}` },
            h("span", { class: "module-main" },
              h("span", { class: "eyebrow" }, m.level),
              h("span", { class: "rcard-title" }, m.title),
              h("span", { class: "rcard-meta" }, m.blurb),
              h("span", { class: "bar", "aria-hidden": "true" }, h("span", { class: "lv-strong", style: `width:${pct}%` })),
              h("span", { class: "rcard-meta" }, w ? `${pct}% done${w.label ? ` · ${w.label}` : ""}` : "Not started")),
            h("span", { class: "btn-primary as-btn" }, w ? "Keep going" : "Start")));
        }))
      : h("p", { class: "empty" }, "No modules yet. When your tutor gives you one, it shows here.")));
  window.scrollTo(0, 0);
}

// ---------- one reading ----------------------------------------------------
async function openModule(m) {
  app.replaceChildren(h("p", { class: "loading" }, "Opening…"));
  let mod;
  try {
    if (DEMO) mod = demoModule(m);
    else {
      // The reading, and the newest copy of this student's unfinished answers.
      const [d, c] = await Promise.all([
        getDoc(doc(db, "modules", m.id)),
        getDoc(doc(db, "progress", `${auth.currentUser.uid}__${m.id}`)).catch((e) => { console.warn("unfinished work", e.code || e); return null; }),
      ]);
      if (!d.exists()) throw new Error("missing");
      const { uploaded_at, ...rest } = d.data(); // eslint-disable-line no-unused-vars
      mod = rest;
      if (c && c.exists()) { student.cloud = student.cloud || new Map(); student.cloud.set(m.id, c.data()); }
    }
    const back = isReturned(m.id) ? student.returned.get(m.id) : null;
    const mine = readDraft(m.id);
    if (back && !(mine && hasAnswers(mine.answers))) {
      const answers = Object.fromEntries((back.sub.answers || []).filter((a) => String(a.answer ?? "").trim()).map((a) => [a.question_id, a.answer]));
      local.set(draftKey(m.id), JSON.stringify({ name: student.name, answers, started_at: back.sub.started_at || new Date().toISOString() }));
      local.set(timeKey(m.id), back.at || back.sub.submitted_at || new Date().toISOString());
    }
    restoreDraft(m.id);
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
  CFG.onBack = async () => { flushLive(); await refreshMarks().catch(() => {}); render(); };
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
  if (isReturned(m.id)) {
    const back = student.returned.get(m.id);
    document.querySelector("form.questions")?.prepend(h("div", { class: "back-note", role: "note" },
      h("strong", {}, "Your tutor asked you to work on this again."),
      back.note ? h("p", {}, `"${back.note}"`) : null,
      h("p", {}, "Your answers are still here. Fix them, then press Hand in again.")));
  }
  window.scrollTo(0, 0);
}

// ---------- live progress and cloud save ------------------------------------
// While a student works, their answers go to progress/{uid}__{module} a few
// seconds after each change. The tutor watches that on "Live now", and it is
// the cloud copy that restoreDraft() brings back on another computer or browser
// profile. It is also sent at once when the student leaves the page or goes
// back to the list. Failures are quiet: the draft on the device is still there.
let liveTimer = null, liveSend = null, liveSeen = { id: null, json: "" };
function liveProgress(m, state, done) {
  clearTimeout(liveTimer); liveSend = null;
  // Note the time whenever an answer really changes, so the newer copy can be
  // told apart later. Just opening a reading is not a change.
  const json = JSON.stringify(state.answers);
  if (done) local.del(timeKey(m.module_id));
  else if (liveSeen.id !== m.module_id) liveSeen = { id: m.module_id, json };
  else if (json !== liveSeen.json) { liveSeen.json = json; local.set(timeKey(m.module_id), new Date().toISOString()); }
  if (DEMO) return;
  const send = () => {
    liveSend = null;
    const answered = m.questions.filter((q) => String(state.answers[q.question_id] ?? "").trim()).length;
    // Only the questions touched in this browser are sent, and the write is a
    // merge. So if the cloud copy could not be read when the reading opened,
    // saving from here can never wipe answers this browser has not seen. An
    // answer the student cleared is sent as blank.
    const answers = {};
    for (const q of m.questions) {
      if (!(q.question_id in state.answers)) continue;
      answers[q.question_id] = String(state.answers[q.question_id] ?? "").slice(0, 20000);
    }
    const body = {
      uid: auth.currentUser.uid, key: student.key, student_id: student.studentId, student_name: student.name,
      kind: "regular", module_id: m.module_id, title: m.title, started_at: state.started_at || null,
      answered, total: m.questions.length, answers, done: !!done, updated_at: serverTimestamp(),
    };
    if (student.cloud) { // keep our own copy in step, so "Keep going" shows without a reload
      const old = student.cloud.get(m.module_id);
      student.cloud.set(m.module_id, { ...body, answers: { ...(old && old.answers), ...answers }, updated_at: { toMillis: () => Date.now() } });
    }
    setDoc(doc(db, "progress", `${auth.currentUser.uid}__${m.module_id}`), body, { merge: true })
      .catch((e) => console.warn("answers not saved to the cloud", e.code || e));
  };
  if (done) send(); else { liveSend = send; liveTimer = setTimeout(send, 3000); }
}
// Send anything still waiting, right now.
function flushLive() { if (liveSend) { clearTimeout(liveTimer); liveSend(); } }
document.addEventListener("visibilitychange", () => { if (document.visibilityState === "hidden") flushLive(); });
window.addEventListener("pagehide", flushLive);

// ---------- layout preview (this computer only) -----------------------------
// http://localhost:.../comprehensions/?demo=student or ?demo=teacher fills the
// pages with made-up marks so the layout can be checked without signing in.
// It never runs on tutorwise.ca and reads or writes nothing in the database.
const DEMO = /^(localhost|127\.0\.0\.1)$/.test(location.hostname) ? new URLSearchParams(location.search).get("demo") : null;
export function demoGrades(catalog, ids, studentId, tag = "") {
  return ids.map((id, i) => {
    const m = catalog.byId.get(id);
    const late = i >= ids.length / 2;
    const questions = m.q.map((q, j) => {
      const weak = /INF|ANA/.test(q[4]);
      const score = tag === "n" ? ((i + j) % 6 === 0 ? q[3] - 1 : q[3])
        : Math.max(0, Math.min(q[3], Math.round(q[3] * (weak ? (late ? 0.8 : 0.35) : 0.9) - ((i + j) % 3 === 0 ? 1 : 0))));
      const written = q[2] !== "mc";
      const points = written && q[3] <= 3 ? Array.from({ length: q[3] }, (_, n) => ({ id: `c${n + 1}`, marks: 1,
        criterion: n === 0 ? "States the idea" : "Gives one detail from the passage that supports it" })) : null;
      return { question_id: q[0], number: q[1], type: written ? "short_answer" : "multiple_choice", max_marks: q[3], score,
        answer: written ? "A made-up answer for the preview." : "b", correct_option: written ? undefined : "c",
        reasoning: written ? "Preview comment: you found one detail; add the second." : null, status: "graded",
        ...(points ? { rubric: { marking_criteria: points }, crit: Object.fromEntries(points.map((c, n) => [c.id, n < score])) } : {}),
        ...(written ? { copied: (i + j) % 4 === 0 ? 0.85 : 0.1 } : {}) };
    });
    const got = questions.reduce((a, q) => a + q.score, 0);
    return { submission_id: `demo-${tag}${i}`, module_id: id, student_id: studentId, status: "complete", released: true, questions,
      marks_awarded: got, total_marks: m.marks, percent: Math.round((100 * got) / m.marks), graded_at: `2026-11-${10 + i}T10:00:00Z` };
  });
}
// A made-up reading for the preview (the real ones need a sign-in to open).
function demoModule(m) {
  return { schema: "tutorwise.module.student/1", module_id: m.id, resource_id: m.rid, version: 1, title: m.title, grade: m.grade,
    genre: m.genre, text_type: m.type, total_marks: m.marks, student_instructions: "Preview only. This passage and these questions are made up.",
    passage_paragraphs: [{ n: 1, text: "This is a made-up passage for the preview. The fox waited by the frozen river until the moon came up over the hill." }, { n: 2, text: "Nothing on this page comes from a real reading." }],
    questions: m.q.map((q) => ({ question_id: q[0], number: q[1], marks: q[3], type: q[2] === "mc" ? "multiple_choice" : q[3] >= 3 ? "long_answer" : "short_answer",
      text: q[2] === "mc" ? "A made-up multiple-choice question." : "A made-up written question.",
      ...(q[2] === "mc" ? { options: ["a", "b", "c", "d"].map((o) => ({ key: o, text: `Choice ${o}` })) } : {}) })) };
}
if (DEMO === "student") {
  const catalog = await loadCatalog();
  const ids = catalog.modules.filter((m) => m.grade === 5).slice(0, 14).map((m) => m.id);
  student = { key: "DEMO", studentId: "demo", name: "Demo Student", ids, catalog, grades: new Map(), handed: new Set(ids.slice(0, 7)), subs: new Map(),
    skillModules: ["essay", "mainidea", "osslt"], work: new Map([["mainidea", { module: "mainidea", progress: 33, label: "3 of 9 story rounds finished" }]]) };
  if (location.hash === "#modules") V.tab = "modules";
  for (const g of demoGrades(catalog, ids.slice(0, 7), "demo")) student.grades.set(g.module_id, g);
  // One reading was sent back by the tutor, with the first try's answers.
  const again = catalog.byId.get(ids[9]);
  student.returned = new Map([[again.id, { note: "Use full sentences, and give a detail from the passage for questions 3 and 4.", at: "2026-11-30T16:00:00.000Z",
    sub: { started_at: "2026-11-29T15:00:00.000Z", submitted_at: "2026-11-29T15:30:00.000Z",
      answers: again.q.map((q) => ({ question_id: q[0], answer: q[2] === "mc" ? "a" : "first try answer" })) } }]]);
  // One reading has work "in the cloud" that this browser has never seen (as if done on another computer).
  const away = catalog.byId.get(ids[8]);
  student.cloud = new Map([[away.id, { kind: "regular", module_id: away.id, done: false, started_at: "2026-11-28T15:00:00.000Z",
    updated_at: { toMillis: () => Date.parse("2026-11-28T15:20:00.000Z") },
    answers: Object.fromEntries(away.q.slice(0, 3).map((q) => [q[0], q[2] === "mc" ? "c" : "An answer written on another computer."])) }]]);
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
