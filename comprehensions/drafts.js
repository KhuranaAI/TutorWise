// Unfinished work that follows the student. No Firebase here.
//
// The reading page keeps a draft in the browser (localStorage), which lives in
// one browser profile on one computer. The same answers also go to the cloud
// every few seconds (progress/{uid}__{reading}, which is also what the tutor
// watches on "Live now"). When a reading is opened, mergeDrafts() joins the
// two, so work started in one place carries on in another.

export const filled = (answers) => Object.fromEntries(Object.entries(answers || {}).filter(([, a]) => String(a ?? "").trim()));
export const hasAnswers = (answers) => Object.keys(filled(answers)).length > 0;

/**
 * A reading the tutor sent back opens with the answers that were handed in,
 * unless this browser holds a draft changed AFTER that hand-in (the student
 * has already begun fixing it here). An older draft, left on a computer where
 * the reading was started but not handed in, must not win.
 *   mine = the draft on this device ({ answers, saved_at }) or null
 *   sub  = the hand-in that was sent back ({ submitted_at })
 */
export function startFromHandIn(mine, sub) {
  if (!mine || !hasAnswers(mine.answers)) return true;
  return !(String(mine.saved_at || "") > String((sub && sub.submitted_at) || ""));
}

/**
 * mine  = the draft on this device: { name, answers, started_at, saved_at } or null
 * cloud = { answers, done, started_at, updatedMs } or null
 * Returns the draft to carry on from, or null when the cloud adds nothing.
 *
 * Question by question: an answer only one side has is kept. When both sides
 * have one, the newer side wins. A draft on this device with no time on it
 * (saved before Dec 2026) always wins, so nothing the student can see here is
 * ever replaced by something older. Work that was handed in is never restored.
 */
export function mergeDrafts(mine, cloud) {
  if (!cloud || cloud.done) return null;
  const theirs = filled(cloud.answers);
  if (!Object.keys(theirs).length) return null;
  const ours = filled(mine && mine.answers);
  const myMs = mine && mine.saved_at ? Date.parse(mine.saved_at) || 0 : 0;
  const cloudMs = cloud.updatedMs || 0;
  const cloudNewer = myMs > 0 && cloudMs >= myMs;
  const answers = cloudNewer ? { ...ours, ...theirs } : { ...theirs, ...ours };
  const keys = Object.keys(answers);
  if (keys.length === Object.keys(ours).length && keys.every((k) => answers[k] === ours[k])) return null; // nothing new
  const starts = [mine && mine.started_at, cloud.started_at].filter(Boolean).sort();
  return { ...(mine || {}), answers, started_at: starts[0] || new Date().toISOString(),
    saved_at: new Date(Math.max(myMs, cloudMs) || Date.now()).toISOString() };
}
