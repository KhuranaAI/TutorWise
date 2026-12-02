// tutorwise.ca/comprehensions/modules/?m=<module>
//
// The page around every skill module. The modules themselves are ordinary pages
// that keep their work in the browser. This page makes that work belong to the
// signed-in student:
//   1. it checks the sign-in and that the tutor gave this student the module;
//   2. it puts the student's saved work (moduleWork/{uid}__{module}) into the
//      browser before the module opens, replacing whatever was there, so a shared
//      computer never shows one student another student's work;
//   3. while the student works, it copies every change back to their account.
// The tutor can open a student's work with &view=<moduleWork id>; nothing is saved then.

import { initializeApp } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js";
import { getAuth, onAuthStateChanged } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js";
import { getFirestore, doc, getDoc, setDoc, serverTimestamp } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";
import { moduleById, progressKey, workId } from "./list.js?v=1";

const params = new URLSearchParams(location.search);
const mod = moduleById(params.get("m"));
const viewId = params.get("view"); // tutor only: a student's moduleWork id
const DEMO = /^(localhost|127\.0\.0\.1)$/.test(location.hostname) && params.get("demo") === "1"; // preview on this computer: no sign-in, nothing saved
const $ = (id) => document.getElementById(id);
const saveEl = $("save");
const OWNER = mod ? `tw-module-owner:${mod.id}` : "";
const WHO = "tw-module-who";
const keys = mod ? [...mod.keys, progressKey(mod.id)] : [];

function message(text, link = true) {
  const p = document.createElement("p"); p.className = "msg"; p.textContent = text + " ";
  if (link) { const a = document.createElement("a"); a.href = "../"; a.textContent = "Back to TutorWise Reading"; p.append(a); }
  $("stage").replaceChildren(p);
}
const store = {
  get(k) { try { return localStorage.getItem(k); } catch { return null; } },
  set(k, v) { try { localStorage.setItem(k, v); } catch { /* ignore */ } },
  del(k) { try { localStorage.removeItem(k); } catch { /* ignore */ } },
};
// What the module has in the browser right now: { key: text }.
function snapshot() {
  const out = {};
  for (const k of keys) { const v = store.get(k); if (v != null) out[k] = v; }
  return out;
}
// Replace what is in the browser with `state` (the student's saved work, or nothing).
function seed(state, owner) {
  for (const k of keys) store.del(k);
  for (const [k, v] of Object.entries(state || {})) if (keys.includes(k) && typeof v === "string") store.set(k, v);
  store.set(OWNER, owner);
}
function open() {
  const f = document.createElement("iframe");
  f.title = mod.title; f.src = `./${mod.id}/`;
  $("stage").replaceChildren(f);
}
function progressOf(state) {
  try { const p = JSON.parse(state[progressKey(mod.id)] || "null"); return p && typeof p.pct === "number" ? { pct: Math.max(0, Math.min(100, Math.round(p.pct))), label: String(p.label || "").slice(0, 80) } : { pct: 0, label: "" }; }
  catch { return { pct: 0, label: "" }; }
}

if (!mod) message("That module wasn't found.");
else {
  $("title").textContent = mod.title;
  document.title = `${mod.title} | TutorWise`;
  if (DEMO) { seed(store.get(OWNER) === "demo" ? snapshot() : {}, "demo"); store.set(WHO, "Demo Student"); saveEl.textContent = "Preview: nothing is saved"; open(); }
  else start();
}

function start() {
  const fb = window.TUTORWISE_FIREBASE || {};
  if (!fb.projectId) return message("Modules aren't switched on yet.");
  const app = initializeApp(fb);
  const auth = getAuth(app), db = getFirestore(app);
  const stop = onAuthStateChanged(auth, async (u) => {
    stop();
    try {
      if (!u || u.isAnonymous) return location.replace("../");
      const teacher = u.providerData.some((p) => p.providerId === "google.com");
      if (teacher) return await asTutor(db);
      await asStudent(db, u);
    } catch (e) {
      console.error(e);
      message(e.code === "permission-denied" ? "You don't have this module. Ask your tutor." : "This module couldn't be opened. Check your internet connection and try again.");
    }
  });
}

// The tutor: a student's work to look at, or the empty module. Nothing is saved.
async function asTutor(db) {
  $("back").textContent = "← Back";
  $("back").addEventListener("click", (e) => { if (history.length > 1) { e.preventDefault(); history.back(); } });
  if (!viewId) { seed({}, "tutor"); store.set(WHO, "Tutor preview"); saveEl.textContent = "Tutor preview: nothing is saved"; return open(); }
  const d = await getDoc(doc(db, "moduleWork", viewId));
  if (!d.exists() || d.data().module !== mod.id) return message("That student hasn't started this module yet.");
  seed(d.data().state, `view:${viewId}`);
  store.set(WHO, d.data().student_name || "Student");
  $("title").textContent = `${mod.title} · ${d.data().student_name || "student"}`;
  saveEl.className = "save warn"; saveEl.textContent = "Looking at a student's work: nothing you change is saved";
  open();
}

async function asStudent(db, u) {
  const s = await getDoc(doc(db, "sessions", u.uid));
  if (!s.exists()) return location.replace("../");
  const key = s.data().key;
  const k = await getDoc(doc(db, "accessKeys", key));
  if (!k.exists()) return location.replace("../");
  const me = k.data();
  if (!(me.skillModules || []).includes(mod.id)) return message("Your tutor hasn't given you this module yet.");

  const ref = doc(db, "moduleWork", workId(u.uid, mod.id));
  const saved = await getDoc(ref); // if this fails we stop here, rather than open an empty module and save over real work
  if (saved.exists()) seed(saved.data().state, u.uid);
  else if (store.get(OWNER) !== u.uid) seed({}, u.uid); // someone else's work, or none: start clean
  store.set(WHO, me.studentName || "Student");
  open();

  // Copy every change to the student's account.
  let last = JSON.stringify(saved.exists() ? snapshot() : {}), timer = null, busy = false, again = false;
  const say = (t, warn = false) => { saveEl.className = warn ? "save warn" : "save"; saveEl.textContent = t; };
  say(saved.exists() ? "Saved to your account" : "");
  async function push() {
    timer = null;
    if (busy) { again = true; return; }
    const state = snapshot(), json = JSON.stringify(state);
    if (json === last) return;
    busy = true; say("Saving…");
    try {
      const p = progressOf(state);
      await setDoc(ref, { uid: u.uid, key, student_id: me.studentId, student_name: me.studentName, module: mod.id,
        state, progress: p.pct, label: p.label, updated_at: serverTimestamp() });
      last = json; say("Saved to your account");
    } catch (e) {
      console.warn("module work not saved", e.code || e);
      say(json.length > 900000 ? "Too much to save. Tell your tutor." : "Not saved yet. Check your internet.", true);
      timer = setTimeout(push, 15000);
    }
    busy = false;
    if (again) { again = false; queue(500); }
  }
  const queue = (ms = 2000) => { if (!timer) timer = setTimeout(push, ms); };
  const changed = () => { if (JSON.stringify(snapshot()) !== last) { say("Saving…"); queue(); } };
  window.addEventListener("storage", (e) => { if (!e.key || keys.includes(e.key)) changed(); }); // fires when the module (in the frame) saves
  setInterval(changed, 4000);                                                                     // and a regular check, in case it does not
  const now = () => { if (timer) { clearTimeout(timer); timer = null; } push(); };
  document.addEventListener("visibilitychange", () => { if (document.visibilityState === "hidden") now(); });
  window.addEventListener("pagehide", now);
  $("back").addEventListener("click", async (e) => { e.preventDefault(); if (JSON.stringify(snapshot()) !== last) { clearTimeout(timer); timer = null; await push(); } location.href = "../#modules"; });
}
