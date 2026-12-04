// Checks drafts.js: unfinished work that follows the student, and which
// answers a sent-back reading opens with.
// Run from the comprehensions folder:  node dev/drafts.test.mjs
// No database and no browser are needed. Everything here is made up.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import assert from "node:assert/strict";

const src = readFileSync(fileURLToPath(new URL("../drafts.js", import.meta.url)), "utf8");
const { mergeDrafts, hasAnswers, startFromHandIn } = await import("data:text/javascript," + encodeURIComponent(src));

let n = 0;
const test = (name, fn) => { fn(); n += 1; console.log("ok  " + name); };
const sub = { submitted_at: "2026-12-01T16:00:00.000Z", answers: [{ question_id: "q1", answer: "handed in" }] };

test("sent back, nothing in this browser: start from the hand-in", () => {
  assert.equal(startFromHandIn(null, sub), true);
  assert.equal(startFromHandIn({ answers: { q1: "  " }, saved_at: "2026-12-02T10:00:00.000Z" }, sub), true, "a draft with only blanks is not a draft");
});

test("sent back, and an OLDER draft sits in this browser (started here, handed in elsewhere): the hand-in wins", () => {
  assert.equal(startFromHandIn({ answers: { q1: "an early try" }, saved_at: "2026-11-30T09:00:00.000Z" }, sub), true);
});

test("sent back, and the student has already been fixing it here: their newer work is kept", () => {
  assert.equal(startFromHandIn({ answers: { q1: "fixed answer" }, saved_at: "2026-12-02T09:00:00.000Z" }, sub), false);
});

test("a draft with no time on it (saved before times were kept) does not block the hand-in", () => {
  assert.equal(startFromHandIn({ answers: { q1: "old" } }, sub), true);
});

test("work from another computer is brought in when this browser has none", () => {
  const m = mergeDrafts(null, { answers: { q1: "typed elsewhere" }, done: false, started_at: "2026-12-01T10:00:00.000Z", updatedMs: Date.parse("2026-12-01T10:05:00.000Z") });
  assert.equal(m.answers.q1, "typed elsewhere");
});

test("work that was handed in is never restored as a draft", () => {
  assert.equal(mergeDrafts(null, { answers: { q1: "x" }, done: true, updatedMs: 1 }), null);
});

test("question by question, the newer side wins and nothing is dropped", () => {
  const mine = { answers: { q1: "mine, newer", q2: "only here" }, saved_at: "2026-12-02T12:00:00.000Z" };
  const cloud = { answers: { q1: "cloud, older", q3: "only in the cloud" }, done: false, updatedMs: Date.parse("2026-12-02T09:00:00.000Z") };
  const m = mergeDrafts(mine, cloud);
  assert.equal(m.answers.q1, "mine, newer");
  assert.equal(m.answers.q2, "only here");
  assert.equal(m.answers.q3, "only in the cloud");
});

test("hasAnswers ignores blanks", () => {
  assert.equal(hasAnswers({ q1: "", q2: "   " }), false);
  assert.equal(hasAnswers({ q1: "", q2: "a" }), true);
});

console.log(`\n${n} checks passed`);
