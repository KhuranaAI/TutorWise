// What a student's page knows about their own work. No Firebase and no page
// code here, so it can be tested on its own (dev/marks.test.mjs) and so the
// preview runs the same code as a real sign-in.
//
// shapeMarks() takes four lists of plain records, each named for what it holds:
//   work    moduleWork records    work in the skill modules ("My modules")
//   grades  released grades       marks, and the tutor's "work on this again" notes
//   subs    submissions           hand-ins
//   cloud   progress records      unfinished answers, saved from any device
// and handedHere: ids of readings handed in from this browser.
//
// It returns the fields app.js keeps on `student`:
//   work      Map(module -> record)
//   cloud     Map(reading id -> progress record)
//   grades    Map(reading id -> newest finished grade), each with .when
//   handed    Set(reading id)   handed in and not sent back
//   subs      Map(submission id -> hand-in)
//   returned  Map(reading id -> { note, at, sub })   sent back to work on again;
//             with fix: true, questions, grade when it was marked and sent back to fix
//   skillGrades  one grade per reading for the skill levels: the first attempt
//
// A reading the student fixed and handed in again has two marks. The newest
// grade in `grades` then carries .first (the first attempt's grade) and
// .attempt (2, or 3 for a fix of a fix). Skill levels use the first attempt,
// so fixing an answer after seeing the tutor's marks does not raise a level.

// The first attempt behind a grade: follow fix_of back to the start.
// byId is Map(submission id -> grade). Returns the grade itself when it is a first attempt.
export function firstAttempt(g, byId) {
  let cur = g, steps = 0;
  while (cur && cur.fix_of && byId.has(cur.fix_of) && steps < 10) { cur = byId.get(cur.fix_of); steps += 1; }
  return { first: cur || g, attempt: steps + 1 };
}

export function shapeMarks({ work = [], grades = [], subs = [], cloud = [], handedHere = [] } = {}) {
  const out = { work: new Map(), cloud: new Map(), grades: new Map(), handed: new Set(handedHere || []), subs: new Map(), returned: new Map() };

  for (const x of work || []) if (x && x.module) out.work.set(x.module, x);
  for (const x of cloud || []) if (x && x.kind === "regular" && x.module_id) out.cloud.set(x.module_id, x);

  const sentBack = new Map(); // hand-in id -> the tutor's "work on this again" record
  const marked = new Map();   // hand-in id -> its grade (every attempt)
  for (const x of grades || []) {
    if (!x || !x.module_id || !x.submission_id) continue;
    if (x.status === "returned") { sentBack.set(x.submission_id, x); continue; }
    marked.set(x.submission_id, x);
    const old = out.grades.get(x.module_id);
    if (!old || String(x.graded_at || "") > String(old.graded_at || "")) out.grades.set(x.module_id, x);
  }

  for (const x of subs || []) {
    if (!x || !x.module_id || !x.submission_id) continue;
    out.handed.add(x.module_id);
    out.subs.set(x.submission_id, x);
  }

  // Sent back by the tutor: when the newest hand-in for a reading was returned,
  // the reading is "to do" again, with those answers to start from.
  const newest = new Map();
  for (const x of out.subs.values()) {
    const o = newest.get(x.module_id);
    if (!o || String(x.submitted_at || "") > String(o.submitted_at || "")) newest.set(x.module_id, x);
  }
  for (const [mid, sub] of newest) {
    const r = sentBack.get(sub.submission_id);
    if (r) {
      out.returned.set(mid, { note: (r.returned && r.returned.note) || "", at: (r.returned && r.returned.at) || r.graded_at, sub });
      out.handed.delete(mid);
      out.grades.delete(mid);
      continue;
    }
    // Marked and sent back to fix: the mark stands, and the reading is "to do"
    // again with the marked answers, until the student hands in the fix.
    const g = out.grades.get(mid);
    if (g && g.fix && g.submission_id === sub.submission_id) {
      out.returned.set(mid, { note: g.fix.note || "", at: g.fix.at || g.graded_at, sub, fix: true, questions: g.fix.questions || [], grade: g });
      out.handed.delete(mid);
    }
  }

  // Levels follow the order the work was done in, not the order it was marked in.
  const whenOf = (x) => (out.subs.get(x.submission_id) || {}).submitted_at || x.graded_at;
  out.skillGrades = [];
  for (const x of out.grades.values()) {
    x.when = whenOf(x);
    const { first, attempt } = firstAttempt(x, marked);
    if (attempt > 1) { x.first = first; x.attempt = attempt; first.when = whenOf(first); }
    out.skillGrades.push(first);
  }
  return out;
}
