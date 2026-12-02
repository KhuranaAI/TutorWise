// Stands in for /literacy/backend.js when the OSSLT pages run inside
// tutorwise.ca/comprehensions. The student is already signed in there, so there
// is no PIN screen here. Work is kept in this browser under one key, and the
// page around this one (../frame.js) copies that key to the student's own
// account in the comprehensions database and puts it back on any computer.
(function () {
  "use strict";
  const KEY = "osslt-prep-v1:me";
  const MODS = ["m1", "m2", "m3", "m4", "m5", "m6"]; // the OSSLT modules; m7+ are other lessons
  let name = "Student";
  try { name = localStorage.getItem("tw-module-who") || name; } catch (e) { /* keep the default */ }

  // How far along: steps reached, out of all steps in the six modules.
  function report(S) {
    try {
      let at = 0, all = 0, done = 0;
      for (const m of MODULES.filter((x) => MODS.includes(x.id))) {
        const last = Math.max(1, stepsOf(m).length - 1);
        const pos = Math.min((S.pos && S.pos[m.id]) || 0, last);
        all += last; at += pos; if (pos >= last || (S.fin && S.fin[m.id])) done += 1;
      }
      localStorage.setItem("tw-module-progress:osslt", JSON.stringify({ pct: Math.round((100 * at) / all), label: done + " of " + MODS.length + " modules finished" }));
    } catch (e) { /* progress is a nicety */ }
  }

  const read = () => { try { return JSON.parse(localStorage.getItem(KEY)); } catch (e) { return null; } };
  const api = {
    doc(path) {
      const mine = path.indexOf("progress/") === 0;
      return {
        async get() { const d = mine ? read() : null; return { exists: !!d, data: () => d }; },
        async set(v) { if (!mine) return; localStorage.setItem(KEY, JSON.stringify(v)); report(v); },
        onSnapshot(next) { next({ exists: false, data: () => ({}) }); return function () {}; }, // marks are not shown here
      };
    },
    async current() { return { id: "me", name: name, modules: MODS }; },
    async signOut() { (window.top || window).location.href = "../../"; },
    async signInStudent() { throw new Error("no sign-in here"); },
    async tutorExists() { return true; },
    async tutorSignIn() { throw new Error("no tutor view here"); },
    async tutorCreate() { throw new Error("no tutor view here"); },
  };
  window.__twBackendReady(api);
  initApp(); // in /literacy this call sits at the end of teacher.js, which is not loaded here
})();
