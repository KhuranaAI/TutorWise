// node comprehensions/dev/marking-core.test.mjs
import assert from "node:assert/strict";
import { words, cleanMarks, pieces, addMark, tagsOf, savedMarks, WORD_KINDS, PHRASE_KINDS } from "../marking-core.js";

let n = 0;
const check = (name, fn) => { fn(); n += 1; };

check("words keep their places; a click marks the letters, not the comma", () => {
  const w = words("The dog, ran.  \"Fast!\"");
  assert.deepEqual(w.map((x) => x.text), ["The", "dog,", "ran.", "\"Fast!\""]);
  assert.deepEqual(w[1].core, { start: 4, end: 7 });
  assert.deepEqual(w[3].core, { start: 16, end: 20 });
  assert.deepEqual(words("don't").map((x) => x.core), [{ start: 0, end: 5 }]);
});

check("cleanMarks drops bad marks and overlaps", () => {
  const a = "they was late becuase";
  const m = cleanMarks(a, [
    { start: 14, end: 21, kind: "spelling" },
    { start: 0, end: 8, kind: "grammar" },
    { start: 5, end: 8, kind: "spelling" },   // inside the grammar mark
    { start: 0, end: 99, kind: "unclear" },    // past the end
    { start: 2, end: 2, kind: "capital" },     // empty
    { start: 0, end: 4, kind: "made-up" },     // unknown kind
  ]);
  assert.deepEqual(m.map((x) => [x.start, x.end]), [[0, 8], [14, 21]]);
});

check("pieces cut the answer for drawing, numbered in reading order", () => {
  const a = "i think they was late";
  const p = pieces(a, [{ start: 13, end: 16, kind: "grammar" }, { start: 0, end: 1, kind: "capital" }]);
  assert.equal(p.map((x) => x.text).join(""), a);
  assert.deepEqual(p.filter((x) => x.mark).map((x) => [x.text, x.n]), [["i", 1], ["was", 2]]);
  assert.deepEqual(pieces("", []), []);
});

check("addMark replaces what it overlaps", () => {
  const a = "one two three";
  let m = addMark(a, [], { start: 4, end: 7, kind: "spelling" });
  m = addMark(a, m, { start: 0, end: 13, kind: "run_on" });
  assert.deepEqual(m.map((x) => x.kind), ["run_on"]);
});

check("tags: given ones, and run-on or fragment by kind", () => {
  assert.deepEqual(tagsOf([{ kind: "spelling" }, { kind: "run_on" }, { kind: "grammar", tag: "sv-agreement" }, { kind: "fragment", tag: "fragment" }]), ["run-on", "sv-agreement", "fragment"]);
});

check("savedMarks keeps only what is worth saving", () => {
  const s = savedMarks("abc def", [{ start: 0, end: 3, kind: "spelling", fix: "x".repeat(200), extra: 1, by: "ai" }]);
  assert.deepEqual(Object.keys(s[0]).sort(), ["by", "end", "fix", "kind", "start", "tag"]);
  assert.equal(s[0].fix.length, 80);
  assert.equal(savedMarks("abc", [{ start: 0, end: 3, kind: "capital" }])[0].by, "tutor");
});

check("kinds split into word and phrase marks", () => {
  assert.ok(WORD_KINDS.includes("spelling") && PHRASE_KINDS.includes("run_on"));
  assert.equal(WORD_KINDS.length + PHRASE_KINDS.length, 10);
});

console.log(`${n} checks passed`);
