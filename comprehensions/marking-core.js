// Marks drawn on a student's answer, the way a teacher marks a page: a red
// circle round a misspelt word, a caret for punctuation, a wavy line under
// grammar, a double line under a capital, a dashed line under word choice, or a
// highlight on a phrase (run-on, fragment...). Each mark is { start, end, kind, fix, tag, by } where start and
// end are character positions in the answer, fix is a few words saying what to
// change, tag is an error tag from skillmap.json (or null) and by is "ai" or
// "tutor".
//
// No page or Firebase code here, so it can be tested on its own
// (dev/marking-core.test.mjs). Used by teacher/teacher.js and app.js.
// Keep KINDS in step with functions/marking.js.

export const MARK_KINDS = {
  // Word marks, each drawn the way a teacher's pen would.
  spelling: { label: "Spelling", shape: "circle", word: true },
  capital: { label: "Capital", shape: "double", word: true },
  punctuation: { label: "Punctuation", shape: "caret", word: true },
  word_choice: { label: "Word choice", shape: "dashed", word: true },
  grammar: { label: "Grammar", shape: "wavy", word: true },
  // Phrase marks: a highlight across the words.
  run_on: { label: "Run-on", shape: "highlight", word: false },
  fragment: { label: "Fragment", shape: "highlight", word: false },
  unclear: { label: "Unclear", shape: "highlight", word: false },
  not_from_text: { label: "Not from the text", shape: "highlight", word: false },
  copied: { label: "Copied", shape: "highlight", word: false },
};
export const WORD_KINDS = Object.keys(MARK_KINDS).filter((k) => MARK_KINDS[k].word);
export const PHRASE_KINDS = Object.keys(MARK_KINDS).filter((k) => !MARK_KINDS[k].word);

// The skill-map tag a kind feeds when the marker gave none.
const KIND_TAG = { run_on: "run-on", fragment: "fragment" };

/** The words of an answer with where each sits: [{ text, start, end }]. */
export function words(answer) {
  const out = [];
  const re = /\S+/g;
  for (let m = re.exec(answer); m; m = re.exec(answer)) {
    // Keep punctuation on the word for display, but mark only the letters part
    // when a word is clicked ("dog," circles "dog").
    const t = m[0];
    const lead = t.match(/^[^\p{L}\p{N}]*/u)[0].length;
    const trail = t.length - lead > 0 ? t.slice(lead).match(/[^\p{L}\p{N}']*$/u)[0].length : 0;
    const core = lead + trail < t.length ? { start: m.index + lead, end: m.index + t.length - trail } : { start: m.index, end: m.index + t.length };
    out.push({ text: t, start: m.index, end: m.index + t.length, core });
  }
  return out;
}

/** Marks that fit the answer, in order, with no two overlapping (the earlier one wins). */
export function cleanMarks(answer, marks) {
  const n = String(answer || "").length;
  const ok = (marks || [])
    .filter((m) => m && MARK_KINDS[m.kind] && Number.isInteger(m.start) && Number.isInteger(m.end) && m.start >= 0 && m.end <= n && m.start < m.end)
    .sort((a, b) => a.start - b.start || b.end - a.end);
  const out = [];
  for (const m of ok) if (!out.length || m.start >= out[out.length - 1].end) out.push(m);
  return out;
}

/**
 * The answer cut into pieces for drawing: [{ text, start, mark|null, n }], where
 * start is where the piece begins in the answer and n is the mark's number
 * (1, 2, 3...) in reading order.
 */
export function pieces(answer, marks) {
  const a = String(answer || "");
  const list = cleanMarks(a, marks);
  const out = [];
  let at = 0;
  list.forEach((m, i) => {
    if (m.start > at) out.push({ text: a.slice(at, m.start), start: at, mark: null });
    out.push({ text: a.slice(m.start, m.end), start: m.start, mark: m, n: i + 1 });
    at = m.end;
  });
  if (at < a.length) out.push({ text: a.slice(at), start: at, mark: null });
  return out;
}

/** Add a mark, replacing any it overlaps. */
export function addMark(answer, marks, mark) {
  const keep = (marks || []).filter((m) => m.end <= mark.start || m.start >= mark.end);
  return cleanMarks(answer, [...keep, mark]);
}

/** The error tags a set of marks feeds into the skill map. */
export function tagsOf(marks) {
  return [...new Set((marks || []).map((m) => m.tag || KIND_TAG[m.kind]).filter(Boolean))];
}

/** "Spelling: because" style line for a mark, for lists and screen readers. */
export const markText = (m) => `${(MARK_KINDS[m.kind] || {}).label || m.kind}${m.fix ? `: ${m.fix}` : ""}`;

/** The marks with only the fields worth saving. */
export const savedMarks = (answer, marks) => cleanMarks(answer, marks).map((m) => ({ start: m.start, end: m.end, kind: m.kind, fix: String(m.fix || "").slice(0, 80), tag: m.tag || null, by: m.by === "ai" ? "ai" : "tutor" }));
