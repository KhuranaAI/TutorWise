// tutorwise.ca/comprehensions: username sign-in, the student's reading list,
// and hand-in to Firestore. The reading itself is drawn by player.js.
//
// How access works (enforced by Firestore rules, not by this file):
//   1. sign in with username + password (the username is turned into a
//      made-up address <username>@students.tutorwise.ca; no email is sent)
//   2. sessions/{uid} = {key} was written by the tutor's admin tool; it ties
//      the login to the student's record accessKeys/{key}
//   3. read accessKeys/{key} (own record only) and modules/{id} (assigned only)
//   4. hand-ins go to submissions/{id}; the browser can never read them back
//   Students in guided mode are sent on to ./guided/.

import { initializeApp } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js";
import { getAuth, signInWithEmailAndPassword, signOut, setPersistence, browserLocalPersistence,
  browserSessionPersistence, onAuthStateChanged } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js";
import { getFirestore, doc, getDoc, setDoc, serverTimestamp } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";
import { renderModule, h, showError } from "./player.js?v=2"; // bump with index.html

const CFG = window.TUTORWISE_CONFIG;
const app = document.getElementById("app");
const topMeta = document.getElementById("topbar-meta");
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

let student = null; // {key, studentId, name, modules: [{...module doc}]}

// ---------- sign in --------------------------------------------------------
function renderSignIn(message = "") {
  topMeta.replaceChildren();
  document.title = "Reading Comprehension | TutorWise";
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
    h("h1", {}, "Reading Comprehension"),
    h("p", { class: "muted", id: "key-help" }, "Sign in with the username and password your tutor gave you."),
    h("label", { for: "username", class: "key-label" }, "Username"),
    user,
    h("label", { for: "password", class: "key-label" }, "Password"),
    pass,
    h("label", { class: "remember" }, remember, " Keep me signed in on this device"),
    btn, err);
  app.replaceChildren(h("section", { class: "key-wrap" }, form));
  user.focus();
}

async function openStudent() {
  const s = await getDoc(doc(db, "sessions", auth.currentUser.uid));
  if (!s.exists()) throw Object.assign(new Error("login not linked to a student"), { code: "no-record" });
  const key = s.data().key;
  const k = await getDoc(doc(db, "accessKeys", key));
  if (!k.exists()) throw Object.assign(new Error("record not readable"), { code: "permission-denied" });
  const data = k.data();
  if (data.mode === "guided") { location.replace("./guided/"); return; }
  const modules = [];
  for (const id of data.modules) {
    const m = await getDoc(doc(db, "modules", id)).catch(() => null);
    if (m && m.exists()) modules.push(m.data());
  }
  student = { key, studentId: data.studentId, name: data.studentName, modules };
  renderList();
}

async function leave() {
  student = null;
  await signOut(auth).catch(() => {});
  renderSignIn();
}

// ---------- reading list ---------------------------------------------------
function handedIn() {
  try { return JSON.parse(local.get(`${DONE_STORE}:${student.studentId}`)) || []; } catch { return []; }
}

function renderList() {
  document.title = "My readings | TutorWise";
  topMeta.replaceChildren(h("span", {}, student.name),
    h("button", { type: "button", class: "btn-signout", onclick: leave }, "Sign out"));
  const done = new Set(handedIn());
  app.replaceChildren(h("section", { class: "catalog" },
    h("h1", {}, `Hi, ${student.name.split(" ")[0]}`),
    student.modules.length
      ? [h("p", { class: "muted" }, "Choose a reading to begin. Your answers save on this device as you go."),
         h("ul", { class: "catalog-list" }, student.modules.map((m) => h("li", {},
           h("button", { type: "button", class: "cat-item", onclick: () => openModule(m) },
             h("span", { class: "cat-title" }, m.title),
             h("span", { class: "cat-meta" }, `Grade ${m.grade} · ${cap(m.genre || m.text_type)} · ${m.questions.length} questions · ${m.total_marks} marks`),
             done.has(m.module_id) && h("span", { class: "cat-done" }, "Handed in")))))]
      : h("p", { class: "muted" }, "No readings have been assigned to you yet. Ask your tutor.")));
  window.scrollTo(0, 0);
}

const cap = (s) => (s ? s[0].toUpperCase() + s.slice(1) : "");

// ---------- one reading ----------------------------------------------------
function openModule(m) {
  const { uploaded_at, ...mod } = m; // eslint-disable-line no-unused-vars
  CFG.studentName = student.name;
  CFG.draftScope = student.studentId;
  CFG.onBack = renderList;
  CFG.submit = async (sub) => {
    await setDoc(doc(db, "submissions", sub.submission_id), {
      ...sub,
      student_name: student.name,
      uid: auth.currentUser.uid,
      key: student.key,
      student_id: student.studentId,
      received_at: serverTimestamp(),
    });
    const done = new Set(handedIn()); done.add(mod.module_id);
    local.set(`${DONE_STORE}:${student.studentId}`, JSON.stringify([...done]));
  };
  CFG.onDraft = (m, state, done) => liveProgress(m, state, done);
  renderModule(null, mod); // draws its own top bar, with "← My readings" from CFG.onBack
  window.scrollTo(0, 0);
}

// ---------- live progress -------------------------------------------------
// While a student works, their answers go to progress/{uid}__{module} every
// few seconds so the tutor can watch on the teacher page. Failures are quiet:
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

// ---------- start ----------------------------------------------------------
const stop = onAuthStateChanged(auth, (u) => {
  stop();
  if (u && !u.isAnonymous) {
    openStudent().catch(async (e) => { console.error(e); await signOut(auth).catch(() => {}); renderSignIn("Please sign in again."); });
  } else {
    if (u) signOut(auth).catch(() => {}); // an old access-key visit
    renderSignIn();
  }
});
