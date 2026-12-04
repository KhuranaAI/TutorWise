// The steps for adding a student, in order. The sign-in and database calls are
// passed in, so the order can be checked without either (dev/add-student.test.mjs).
// No Firebase and no page code here.
//
//   io.createAccount(email, password) -> uid     makes the sign-in; throws { code } as Firebase does
//   io.signInAccount(email, password) -> uid     signs in to a sign-in that already exists
//   io.accountHasRecord(uid) -> true/false       is a student record tied to that sign-in?
//   io.saveRecord(key, record)                   saves the student record
//   io.linkAccount(uid, key)                     ties the sign-in to the record
//   io.pause()                                   optional: a short wait before a second try
//
// Two things the order has to respect:
//   1. The database only lets a sign-in be tied to a record that is ALREADY
//      saved. So the record is saved first and the tie is made second, as two
//      separate writes. (Sending both at once was refused every time: the
//      database checked for the record before either had been saved.)
//   2. A try that stops half-way leaves a sign-in with no record. Adding the
//      same username again, with the same password, picks that sign-in up and
//      finishes the job instead of saying the username is taken.
//
// A failure is thrown with .step saying where it happened:
//   "account"  nothing was saved (code "taken": the username has a sign-in and
//              the password did not open it; code "in-use": it belongs to a student)
//   "record"   the sign-in exists, the record was not saved; trying again is safe
//   "link"     the record is saved, but the sign-in is not tied to it

const at = (e, step) => { try { e.step = step; } catch { /* a frozen error keeps its own shape */ } return e; };

export async function addStudent(io, { email, password, key, record }) {
  let uid, reused = false;
  try {
    uid = await io.createAccount(email, password);
  } catch (e) {
    if (!e || e.code !== "auth/email-already-in-use") throw at(e || new Error("account"), "account");
    try { uid = await io.signInAccount(email, password); }
    catch (e2) { throw at(Object.assign(new Error("that username has a sign-in already"), { code: "taken", cause: e2 }), "account"); }
    let has;
    try { has = await io.accountHasRecord(uid); }
    catch (e3) { throw at(e3 || new Error("check"), "account"); }
    if (has) throw at(Object.assign(new Error("that username belongs to a student"), { code: "in-use" }), "account");
    reused = true;
  }
  try { await io.saveRecord(key, record); }
  catch (e) { throw at(e || new Error("record"), "record"); }
  try { await io.linkAccount(uid, key); }
  catch {
    // Once more, after a short wait: a dropped connection is the likeliest cause.
    if (io.pause) await io.pause();
    try { await io.linkAccount(uid, key); }
    catch (e2) { throw at(e2 || new Error("link"), "link"); }
  }
  return { uid, reused };
}

// What to tell the tutor, in plain words. `username` is what they typed.
export function addStudentError(e, username) {
  const code = (e && e.code) || "";
  const detail = ` (${[e && e.step, code || (e && e.message)].filter(Boolean).join(": ")})`;
  if (e && e.step === "link") return `The student is saved, but their sign-in is not connected yet, so they can't sign in. Don't add them again. Tell Claude what this says:${detail}`;
  if (code === "taken") return `The username "${username}" already has a sign-in. If you tried to add this student before and it didn't finish, type the same password you used then. Otherwise choose a different username.`;
  if (code === "in-use") return "Another student already has that username.";
  if (code === "auth/weak-password") return "That password is too easy to guess. Use at least 6 characters.";
  if (code === "auth/operation-not-allowed" || code === "auth/admin-restricted-operation") return "New sign-ins are switched off in Firebase (Authentication, Settings, User actions). Tell Claude.";
  if (code === "auth/network-request-failed" || code === "unavailable") return "Couldn't connect. Check your internet and press Add student again.";
  if (code === "auth/too-many-requests") return "Too many tries in a short time. Wait a few minutes, then press Add student again.";
  if (e && e.step === "record") return `The student could not be saved. Press Add student again with the same username and password. If it happens again, tell Claude what this says:${detail}`;
  return `The student couldn't be added. Try again. If it happens again, tell Claude what this says:${detail}`;
}
