// Checks teacher/add-student.js: the order of the steps when a student is added.
// Run from the comprehensions folder:  node dev/add-student.test.mjs
// No database, no sign-in service and no browser are used. Everything is made up.
//
// The stand-in database below follows the two rules that matter:
//   - a sign-in can only be tied to a student record that is already saved
//     (firestore.rules: sessions create needs exists(accessKeys/{key}));
//   - when two writes are sent together, that check looks at the database as
//     it was BEFORE them. That is why the first version of this page, which
//     sent both at once, was refused every time.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import assert from "node:assert/strict";

const src = readFileSync(fileURLToPath(new URL("../teacher/add-student.js", import.meta.url)), "utf8");
const { addStudent, addStudentError } = await import("data:text/javascript," + encodeURIComponent(src));

const fail = (code) => Object.assign(new Error(code), { code });
function world({ accounts = {}, records = {}, links = {}, refuseRecord = false, linkFailures = 0 } = {}) {
  const w = { accounts: { ...accounts }, records: { ...records }, links: { ...links }, calls: [], n: 0 };
  w.io = {
    async createAccount(email, password) {
      w.calls.push("createAccount");
      if (w.accounts[email]) throw fail("auth/email-already-in-use");
      if (password.length < 6) throw fail("auth/weak-password");
      w.accounts[email] = { password, uid: `uid${++w.n}` };
      return w.accounts[email].uid;
    },
    async signInAccount(email, password) {
      w.calls.push("signInAccount");
      const a = w.accounts[email];
      if (!a || a.password !== password) throw fail("auth/invalid-credential");
      return a.uid;
    },
    async accountHasRecord(uid) { w.calls.push("accountHasRecord"); return !!w.links[uid]; },
    async saveRecord(key, record) { w.calls.push("saveRecord"); if (refuseRecord) throw fail("permission-denied"); w.records[key] = record; },
    async linkAccount(uid, key) {
      w.calls.push("linkAccount");
      if (linkFailures > 0) { linkFailures -= 1; throw fail("unavailable"); }
      if (!w.records[key]) throw fail("permission-denied"); // the record must already be saved
      w.links[uid] = { key };
    },
    // The old way: both writes sent together. The check for the record sees the
    // database before either write, so the pair is refused.
    async sendTogether(uid, key, record) {
      if (!w.records[key]) throw fail("permission-denied");
      w.records[key] = record; w.links[uid] = { key };
    },
  };
  return w;
}
const job = (over = {}) => ({ email: "sam@students.tutorwise.ca", password: "secret12", key: "AAAA-BBBB-CCCC", record: { studentName: "Sample", username: "sam" }, ...over });

let n = 0;
const test = async (name, fn) => { await fn(); n += 1; console.log("ok  " + name); };

await test("the fault: sending the record and the tie together is refused", async () => {
  const w = world();
  const uid = await w.io.createAccount("sam@students.tutorwise.ca", "secret12");
  await assert.rejects(() => w.io.sendTogether(uid, "AAAA-BBBB-CCCC", { studentName: "Sample" }), { code: "permission-denied" });
  assert.equal(Object.keys(w.records).length, 0, "no record, so the student never showed up");
});

await test("a new student: sign-in made, record saved, then tied together, in that order", async () => {
  const w = world();
  const r = await addStudent(w.io, job());
  assert.deepEqual(w.calls, ["createAccount", "saveRecord", "linkAccount"]);
  assert.equal(w.records["AAAA-BBBB-CCCC"].username, "sam");
  assert.deepEqual(w.links[r.uid], { key: "AAAA-BBBB-CCCC" });
  assert.equal(r.reused, false);
});

await test("a sign-in left over from a try that did not finish is picked up when the password matches", async () => {
  const w = world({ accounts: { "sam@students.tutorwise.ca": { password: "secret12", uid: "old1" } } });
  const r = await addStudent(w.io, job());
  assert.equal(r.uid, "old1");
  assert.equal(r.reused, true);
  assert.ok(w.records["AAAA-BBBB-CCCC"]);
  assert.deepEqual(w.links.old1, { key: "AAAA-BBBB-CCCC" });
});

await test("a left-over sign-in with a different password: nothing is saved, and the message says what to do", async () => {
  const w = world({ accounts: { "sam@students.tutorwise.ca": { password: "first-try", uid: "old1" } } });
  await assert.rejects(() => addStudent(w.io, job()), (e) => e.code === "taken" && e.step === "account");
  assert.equal(Object.keys(w.records).length, 0);
  assert.match(addStudentError(Object.assign(new Error("x"), { code: "taken", step: "account" }), "sam"), /same password/);
});

await test("a username that belongs to a student is never taken over", async () => {
  const w = world({ accounts: { "sam@students.tutorwise.ca": { password: "secret12", uid: "old1" } }, records: { "ZZZZ-ZZZZ-ZZZZ": { username: "sam" } }, links: { old1: { key: "ZZZZ-ZZZZ-ZZZZ" } } });
  await assert.rejects(() => addStudent(w.io, job()), (e) => e.code === "in-use" && e.step === "account");
  assert.deepEqual(w.links.old1, { key: "ZZZZ-ZZZZ-ZZZZ" }, "still tied to its own record");
  assert.ok(!w.records["AAAA-BBBB-CCCC"]);
});

await test("the record is refused: no tie is attempted, and trying again later works", async () => {
  const w = world({ refuseRecord: true });
  await assert.rejects(() => addStudent(w.io, job()), (e) => e.step === "record" && e.code === "permission-denied");
  assert.ok(!w.calls.includes("linkAccount"));
  // the same username and password again, once saving works
  const w2 = world({ accounts: w.accounts });
  const r = await addStudent(w2.io, job());
  assert.equal(r.reused, true);
  assert.ok(w2.records["AAAA-BBBB-CCCC"]);
});

await test("the tie fails once (a dropped connection) and is tried again", async () => {
  const w = world({ linkFailures: 1 });
  const r = await addStudent(w.io, job());
  assert.deepEqual(w.links[r.uid], { key: "AAAA-BBBB-CCCC" });
  assert.equal(w.calls.filter((c) => c === "linkAccount").length, 2);
});

await test("the tie fails twice: the record is saved and the message says the sign-in is not connected", async () => {
  const w = world({ linkFailures: 2 });
  let err;
  await addStudent(w.io, job()).catch((e) => { err = e; });
  assert.equal(err.step, "link");
  assert.ok(w.records["AAAA-BBBB-CCCC"]);
  assert.match(addStudentError(err, "sam"), /not connected/);
});

await test("a password that is too short is reported as such, and nothing is saved", async () => {
  const w = world();
  let err;
  await addStudent(w.io, job({ password: "abc" })).catch((e) => { err = e; });
  assert.equal(err.code, "auth/weak-password");
  assert.equal(err.step, "account");
  assert.equal(Object.keys(w.records).length, 0);
  assert.match(addStudentError(err, "sam"), /at least 6/);
});

await test("an unknown failure shows where it happened and the code, so it can be reported", async () => {
  const msg = addStudentError(Object.assign(new Error("x"), { code: "permission-denied", step: "record" }), "sam");
  assert.match(msg, /record: permission-denied/);
});

console.log(`\n${n} checks passed`);
