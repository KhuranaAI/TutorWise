// Checks marks.js, the code that turns a student's database records into what
// their page shows. Run from the comprehensions folder:  node dev/marks.test.mjs
// No database and no browser are needed. Every record here is made up.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import assert from "node:assert/strict";

const src = readFileSync(fileURLToPath(new URL("../marks.js", import.meta.url)), "utf8");
const { shapeMarks } = await import("data:text/javascript," + encodeURIComponent(src));

const grade = (sub, mod, at, extra = {}) => ({ submission_id: sub, module_id: mod, student_id: "s1", released: true, status: "complete",
  marks_awarded: 7, total_marks: 10, graded_at: at, questions: [], ...extra });
const sub = (id, mod, at, extra = {}) => ({ submission_id: id, module_id: mod, student_id: "s1", submitted_at: at, answers: [], ...extra });

let n = 0;
const test = (name, fn) => { fn(); n += 1; console.log("ok  " + name); };

test("a marked reading shows its mark and counts as handed in", () => {
  const s = shapeMarks({ grades: [grade("a1", "R1", "2026-12-01T10:00:00Z")], subs: [sub("a1", "R1", "2026-11-30T09:00:00Z")] });
  assert.equal(s.grades.get("R1").marks_awarded, 7);
  assert.ok(s.handed.has("R1"));
  assert.equal(s.grades.get("R1").when, "2026-11-30T09:00:00Z"); // the day it was done, not the day it was marked
  assert.equal(s.returned.size, 0);
});

test("a hand-in that is not marked yet is handed in, with no mark", () => {
  const s = shapeMarks({ subs: [sub("b1", "R2", "2026-12-01T09:00:00Z")] });
  assert.ok(s.handed.has("R2"));
  assert.ok(!s.grades.has("R2"));
});

test("the newest mark wins when a reading was marked twice", () => {
  const s = shapeMarks({ grades: [grade("c1", "R3", "2026-11-01T10:00:00Z", { marks_awarded: 4 }), grade("c2", "R3", "2026-11-20T10:00:00Z", { marks_awarded: 9 })],
    subs: [sub("c1", "R3", "2026-10-30T09:00:00Z"), sub("c2", "R3", "2026-11-19T09:00:00Z")] });
  assert.equal(s.grades.get("R3").marks_awarded, 9);
});

test("a reading sent back comes back to do, with the old answers and the note", () => {
  const s = shapeMarks({
    grades: [grade("d1", "R4", "2026-12-01T10:00:00Z", { status: "returned", returned: { note: "Use full sentences.", at: "2026-12-01T10:00:00Z" } })],
    subs: [sub("d1", "R4", "2026-11-30T09:00:00Z", { answers: [{ question_id: "q1", answer: "first try" }] })],
    handedHere: ["R4"],
  });
  assert.ok(!s.handed.has("R4"), "must not stay 'handed in'");
  assert.ok(!s.grades.has("R4"));
  assert.equal(s.returned.get("R4").note, "Use full sentences.");
  assert.equal(s.returned.get("R4").sub.answers[0].answer, "first try");
});

test("sent back, then handed in again: waiting to be marked, not 'try again'", () => {
  const s = shapeMarks({
    grades: [grade("e1", "R5", "2026-12-01T10:00:00Z", { status: "returned", returned: { note: "Again.", at: "2026-12-01T10:00:00Z" } })],
    subs: [sub("e1", "R5", "2026-11-30T09:00:00Z"), sub("e2", "R5", "2026-12-02T09:00:00Z")],
  });
  assert.ok(s.handed.has("R5"));
  assert.ok(!s.returned.has("R5"));
  assert.ok(!s.grades.has("R5"));
});

test("unfinished work from another device is found; guided-page records are left out", () => {
  const s = shapeMarks({ cloud: [
    { kind: "regular", module_id: "R6", done: false, answers: { q1: "typed elsewhere" } },
    { kind: "guided", module_id: "guided", answers: {} },
  ] });
  assert.equal(s.cloud.get("R6").answers.q1, "typed elsewhere");
  assert.equal(s.cloud.size, 1);
});

test("module work is keyed by module", () => {
  const s = shapeMarks({ work: [{ module: "mainidea", progress: 33, label: "3 of 9" }] });
  assert.equal(s.work.get("mainidea").progress, 33);
});

test("a reading handed in from this browser stays handed in before the database answers", () => {
  const s = shapeMarks({ handedHere: ["R7"] });
  assert.ok(s.handed.has("R7"));
});

test("records in the wrong list cannot pass as something else", () => {
  // The fault this file guards against: the four lists were once read back in
  // the wrong order. Module-work records are not marks, marks are not
  // hand-ins, hand-ins are not unfinished work, unfinished work is not module work.
  const work = [{ module: "mainidea", progress: 33, uid: "u1" }];
  const grades = [grade("f1", "R8", "2026-12-01T10:00:00Z")];
  const subs = [sub("f1", "R8", "2026-11-30T09:00:00Z")];
  const cloud = [{ kind: "regular", module_id: "R9", answers: { q1: "x" } }];
  const s = shapeMarks({ work: cloud, grades: work, subs: grades, cloud: subs });
  assert.equal(s.grades.size, 0, "module work must not become marks");
  assert.equal(s.cloud.size, 0, "hand-ins must not become unfinished work");
  assert.equal(s.work.size, 0, "unfinished work must not become module work");
});

test("marked and sent back to fix: the mark stands and the reading is to do again", () => {
  const g = { ...grade("h1", "R10", "2026-12-02T10:00:00Z"), fix: { questions: ["q3"], note: "Fix the circled words.", at: "2026-12-02T10:00:00Z" } };
  const s = shapeMarks({ grades: [g], subs: [sub("h1", "R10", "2026-12-01T09:00:00Z")] });
  assert.ok(s.grades.has("R10"), "the mark still shows");
  assert.equal(s.returned.get("R10").fix, true);
  assert.deepEqual(s.returned.get("R10").questions, ["q3"]);
  assert.equal(s.returned.get("R10").note, "Fix the circled words.");
  assert.ok(!s.handed.has("R10"));
  // Once the fix is handed in, it is waiting for the tutor again.
  const after = shapeMarks({ grades: [g], subs: [sub("h1", "R10", "2026-12-01T09:00:00Z"), sub("h2", "R10", "2026-12-03T09:00:00Z")] });
  assert.ok(!after.returned.has("R10"));
  assert.ok(after.handed.has("R10") && after.grades.has("R10"));
});

test("a fixed and re-marked reading shows both attempts, and skills use the first", () => {
  const first = grade("k1", "R11", "2026-12-02T10:00:00Z", { marks_awarded: 6, fix: { questions: ["q1"], note: "", at: "2026-12-02T10:00:00Z" } });
  const second = grade("k2", "R11", "2026-12-04T10:00:00Z", { marks_awarded: 9, fix_of: "k1" });
  const s = shapeMarks({ grades: [first, second], subs: [sub("k1", "R11", "2026-12-01T09:00:00Z"), sub("k2", "R11", "2026-12-03T09:00:00Z")] });
  const g = s.grades.get("R11");
  assert.equal(g.marks_awarded, 9);
  assert.equal(g.attempt, 2);
  assert.equal(g.first.marks_awarded, 6);
  assert.equal(s.skillGrades.length, 1);
  assert.equal(s.skillGrades[0].marks_awarded, 6);
  assert.equal(s.skillGrades[0].when, "2026-12-01T09:00:00Z");
  assert.ok(!s.returned.has("R11"));
});

test("a first attempt has no second mark", () => {
  const s = shapeMarks({ grades: [grade("m1", "R12", "2026-12-02T10:00:00Z")], subs: [sub("m1", "R12", "2026-12-01T09:00:00Z")] });
  assert.equal(s.grades.get("R12").attempt, undefined);
  assert.equal(s.grades.get("R12").first, undefined);
  assert.equal(s.skillGrades[0].submission_id, "m1");
});

test("nothing at all is fine", () => {
  const s = shapeMarks();
  assert.equal(s.grades.size + s.handed.size + s.subs.size + s.cloud.size + s.work.size + s.returned.size, 0);
});

console.log(`\n${n} checks passed`);
