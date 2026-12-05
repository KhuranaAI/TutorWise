// Shared by the student and teacher views: the reading catalog, skill levels,
// the skill matrix and "recommended next". No Firebase here.
//
// catalog.json (built from the accepted records) holds, for every reading:
//   { id, rid, title, grade, type, genre, topic, marks, words, img,
//     q: [[question_id, number, "mc"|"w", marks, skill_code, second_skill_code?], ...] }
// plus the 23 skill codes with their names, the 8 skill families, and
// `starts`: for each grade, three readings that together test the most families.
//
// How a level is worked out (the tutor's page explains this in plain words):
//   - a question counts in full for its main skill and at half weight for its
//     second skill, when the record tags one;
//   - a level uses the most recent WINDOW_MARKS marks on that skill, so old
//     work drops out as new work is marked;
//   - nothing shows before MIN_MARKS marks; it is "early" until SOLID_MARKS.

let _catalog = null;
export async function loadCatalog() {
  if (_catalog) return _catalog;
  const res = await fetch(new URL("./catalog.json?v=2", import.meta.url));
  if (!res.ok) throw new Error("catalog " + res.status);
  const data = await res.json();
  const byId = new Map(data.modules.map((m) => [m.id, m]));
  const skillOf = new Map(), skill2Of = new Map();
  for (const m of data.modules) for (const q of m.q) { skillOf.set(q[0], q[4]); if (q[5]) skill2Of.set(q[0], q[5]); }
  _catalog = { ...data, byId, skillOf, skill2Of };
  return _catalog;
}

// The short number printed on the paper copy of a reading: "G5-006" for ENG-RC-G5-006-v2.
// Takes a catalog entry, a module, or an id. "" when it is not a numbered reading.
export function readingNo(x) {
  const s = typeof x === "string" ? x : (x && (x.rid || x.resource_id || x.id || x.module_id)) || "";
  const m = /^ENG-RC-(G[0-9]+-[0-9]+)/.exec(s);
  return m ? m[1] : "";
}
// "G5-006 · Title" for lists the tutor reads.
export const numbered = (m) => { const no = readingNo(m); return no ? `${no} · ${m.title}` : m.title; };

export const coverUrl = (m) => (m && m.img ? new URL(`./img/${m.rid}.webp`, import.meta.url).href : null);
export const familyOf = (code) => code.split("-")[2];
export const MIN_MARKS = 6;      // marks seen on a skill before a level shows
export const SOLID_MARKS = 12;   // marks seen before the level stops being "early"
export const WINDOW_MARKS = 20;  // a level uses the most recent 20 marks on the skill
export const SECOND_WEIGHT = 0.5;
const TREND_MARKS = 10;          // marks needed on each side before an arrow shows
const TREND_POINTS = 15;         // percentage points of change before it counts as up or down

// 3 or 3.5: half marks come from second skills.
export const num = (x) => (Number.isInteger(x) ? String(x) : (Math.round(x * 10) / 10).toFixed(1));

// A level in plain words. `pct` is 0-100.
export function levelOf(pct) {
  if (pct >= 80) return { key: "strong", label: "Strong" };
  if (pct >= 60) return { key: "ok", label: "Getting there" };
  return { key: "weak", label: "Needs practice" };
}

// ---------- how the student answers -----------------------------------------
// Each marking point in a record is worth one mark. Some ask for the idea
// itself; others ask the student to back it with a detail, clue or quotation
// from the text. The records do not label which is which, so this reads the
// wording. Checked against all 6,128 marking points (Dec 2026): what it calls
// "evidence" is reliably evidence; it misses some, which then count as "idea".
const NOUN = "(details?|clues?|evidence|quotations?|quotes?|examples?|facts?|figures?|words? or phrases?|phrases?|signal words?|lines?|sentences?)";
const EVIDENCE = [
  new RegExp(`\\b(support(s|ed|ing)?|back(s|ed|ing)?( it| this)? up)\\b[^.;]{0,80}\\b(with|by|using)\\b[^.;]{0,60}\\b${NOUN}\\b`, "i"),
  new RegExp(`\\b(gives?|uses?|using|quotes?|cites?|includes?|provides?|adds?|offers?|points? to|refers? to|draws? on|selects?|chooses?|copies)\\b[^.;]{0,70}\\b${NOUN}\\b[^.;]{0,60}\\b(from|in|of)\\b[^.;]{0,25}\\b(text|passage|story|article|paragraphs?|list|package|speech|letter|poem|both texts?|either text|text [ab])\\b`, "i"),
  new RegExp(`^(one|a|an|two|a second|another|the second|a first|second)\\b[^.;]{0,50}\\b${NOUN}\\b`, "i"),
  /^(quotes?|cites?)\b/i,
  new RegExp(`\\b(gives?|uses?|adds?|provides?|includes?|offers?)\\b (one|a|an|two|a second|another|at least (one|two)|both)\\b[^.;]{0,30}\\b(accurate|specific|relevant|supporting|different|further|second)?\\s*${NOUN}\\b`, "i"),
];
export function pointKind(text) {
  let s = String(text || ""), prev;
  do { prev = s; s = s.replace(/\([^()]*\)/g, ""); } while (s !== prev); // drop "(any of: ...)" lists of accepted answers
  s = s.replace(/\s+/g, " ").trim().slice(0, 220);
  return EVIDENCE.some((re) => re.test(s)) ? "evidence" : "idea";
}
export const HABITS = {
  idea: { name: "Gets the idea", what: "Marking points for the idea itself: the fact, the inference, the judgment." },
  evidence: { name: "Backs it with evidence", what: "Marking points that ask for a detail, clue or quotation from the text." },
  own: { name: "Uses own words", what: "Written answers that are not mostly copied word for word from the passage." },
  writing: { name: "Writing (AI check)", what: "Sentences, spelling, grammar and punctuation, judged by the AI apart from the reading mark. Level 3 of 4 meets the grade standard." },
};

// Share of an answer's words that sit inside a run of 4 or more words lifted
// straight from the passage. null when the answer is too short to judge.
export const COPIED_AT = 0.7;
const WRITING_SHARE = { 1: 0.4, 2: 0.6, 3: 0.8, 4: 1 };
const words = (s) => String(s || "").toLowerCase().replace(/[’']/g, "").replace(/[^a-z0-9]+/g, " ").trim().split(" ").filter(Boolean);
export function passageGrams(paragraphs) {
  const grams = new Set();
  for (const p of paragraphs || []) {
    const w = words(p.text);
    for (let i = 0; i + 4 <= w.length; i++) grams.add(w.slice(i, i + 4).join(" "));
  }
  return grams;
}
export function copiedShare(answer, grams) {
  const w = words(answer);
  if (w.length < 6 || !grams || !grams.size) return null;
  const hit = new Array(w.length).fill(false);
  for (let i = 0; i + 4 <= w.length; i++) if (grams.has(w.slice(i, i + 4).join(" "))) for (let j = i; j < i + 4; j++) hit[j] = true;
  return Math.round((100 * hit.filter(Boolean).length) / w.length) / 100;
}

// ---------- levels ----------------------------------------------------------
// The newest `marks` marks of a time-ordered list of {got, max}.
function tail(list, marks) {
  let earned = 0, possible = 0, i = list.length;
  const grades = new Set();
  while (i > 0 && possible < marks) { const e = list[--i]; earned += e.got; possible += e.max; if (e.grade != null) grades.add(e.grade); }
  return { earned, possible, grades: [...grades].sort((a, b) => a - b) };
}
const pctOf = (e, p) => (p ? Math.round((100 * e) / p) : null);

function summarise(list) {
  let earned = 0, possible = 0, n = 0;
  const mids = new Set();
  for (const e of list) { earned += e.got; possible += e.max; if (!e.second) n += 1; mids.add(e.mid); }
  const recent = tail(list, WINDOW_MARKS);
  // The arrow: the newest marks against the ones before them. With a lot of
  // evidence that is the level window against everything older; with less, the
  // newer half against the older half. No arrow until both sides have
  // TREND_MARKS, and one mark either way must not be enough to flip it.
  let trend = null, before = null;
  if (possible >= 2 * TREND_MARKS) {
    const newer = possible >= WINDOW_MARKS + TREND_MARKS ? recent : tail(list, possible / 2);
    const oP = possible - newer.possible, oE = earned - newer.earned;
    if (oP >= TREND_MARKS && newer.possible >= TREND_MARKS) {
      before = pctOf(oE, oP);
      const diff = pctOf(newer.earned, newer.possible) - before;
      trend = diff >= TREND_POINTS ? "up" : diff <= -TREND_POINTS ? "down" : "steady";
    }
  }
  return {
    earned, possible, n, readings: mids.size,
    pct: pctOf(recent.earned, recent.possible), allPct: pctOf(earned, possible),
    recent, before, trend, grades: recent.grades,
    enough: possible >= MIN_MARKS, solid: possible >= SOLID_MARKS,
  };
}

/**
 * Skill levels and the skill matrix from marked work.
 * `grades` = grade documents (only complete ones count). Give each a `when`
 * (the hand-in time) if you have it; otherwise the marking time is used.
 * Returns {
 *   skills, families, habits: Map(key -> { earned, possible, n, readings, pct, allPct, trend, enough, solid, grades }),
 *   rows: one per marked reading, oldest first:
 *         { g, m, when, grade, earned, possible, pct, skills, families, habits: Map(key -> {earned, possible}) },
 *   whole: { pct, n, before, trend } for the last five readings, overall: { earned, possible, pct }, readings }
 */
export function skillStats(grades, catalog) {
  const stamp = (g) => String(g.when || g.graded_at || "");
  const done = grades.filter((g) => g.status === "complete").sort((a, b) => stamp(a).localeCompare(stamp(b)));
  const lists = { skills: new Map(), families: new Map(), habits: new Map() };
  const push = (map, k, e) => { if (!map.has(k)) map.set(k, []); map.get(k).push(e); };
  const cell = (map, k, got, max) => { const c = map.get(k) || { earned: 0, possible: 0 }; c.earned += got; c.possible += max; map.set(k, c); };
  const rows = [];
  let earned = 0, possible = 0;

  for (const g of done) {
    const m = catalog.byId.get(g.module_id) || null;
    const row = { g, m, when: stamp(g), grade: m ? m.grade : null, earned: 0, possible: 0, skills: new Map(), families: new Map(), habits: new Map() };
    const add = (kind, k, got, max, second = false) => {
      push(lists[kind], k, { got, max, second, grade: row.grade, mid: g.module_id });
      cell(row[kind], k, got, max);
    };
    for (const q of g.questions || []) {
      const max = Number(q.max_marks ?? q.marks ?? 0), got = Number(q.score ?? 0);
      if (!max) continue;
      earned += got; possible += max; row.earned += got; row.possible += max;
      const code = catalog.skillOf.get(q.question_id) || q.primary_skill || null;
      const code2 = catalog.skill2Of.get(q.question_id) || q.secondary_skill || null;
      if (code) { add("skills", code, got, max); add("families", familyOf(code), got, max); }
      if (code2 && code2 !== code) {
        add("skills", code2, got * SECOND_WEIGHT, max * SECOND_WEIGHT, true);
        // the question already counts in full for its own family
        if (!code || familyOf(code2) !== familyOf(code)) add("families", familyOf(code2), got * SECOND_WEIGHT, max * SECOND_WEIGHT, true);
      }
      // ticked marking points (saved by the tutor's marking page)
      const points = q.rubric && q.rubric.marking_criteria;
      if (q.crit && points) for (const c of points) if (c.id in q.crit) add("habits", pointKind(c.criterion), q.crit[c.id] ? c.marks : 0, c.marks);
      if (typeof q.copied === "number") add("habits", "own", q.copied >= COPIED_AT ? 0 : 1, 1);
      // The AI's writing level (1 to 4): level 3 meets the grade standard, so it reads as 80%.
      if (q.writing && WRITING_SHARE[q.writing.level] != null) add("habits", "writing", WRITING_SHARE[q.writing.level], 1);
    }
    row.pct = pctOf(row.earned, row.possible);
    rows.push(row);
  }
  const fin = (map) => new Map([...map].map(([k, list]) => [k, summarise(list)]));
  // The whole reading: the last five readings against the ones before them.
  const sum = (list) => pctOf(list.reduce((a, r) => a + r.earned, 0), list.reduce((a, r) => a + r.possible, 0));
  const lastFive = rows.slice(-5), older = rows.slice(0, -5);
  const whole = { pct: sum(lastFive), n: lastFive.length, before: older.length >= 2 ? sum(older) : null, trend: null };
  if (whole.before != null) whole.trend = whole.pct - whole.before >= 10 ? "up" : whole.pct - whole.before <= -10 ? "down" : "steady";
  return { skills: fin(lists.skills), families: fin(lists.families), habits: fin(lists.habits), rows, whole,
    overall: { earned, possible, pct: pctOf(earned, possible) }, readings: rows.length };
}

/**
 * Is the grade right? Looks at the last five marked readings at `grade`.
 * { dir: "up"|"down"|"stay", to, pct, n } or null when there is too little to say.
 * Up: 85% or more across at least four. Down: under 50% across at least three.
 */
export function gradeAdvice(stats, catalog, grade) {
  if (grade == null) return null;
  const at = stats.rows.filter((r) => r.grade === grade && r.possible).slice(-5);
  if (at.length < 3) return null;
  const pct = pctOf(at.reduce((a, r) => a + r.earned, 0), at.reduce((a, r) => a + r.possible, 0));
  const has = (g) => catalog.modules.some((m) => m.grade === g);
  if (at.length >= 4 && pct >= 85 && has(grade + 1)) return { dir: "up", to: grade + 1, pct, n: at.length };
  if (pct < 50 && has(grade - 1)) return { dir: "down", to: grade - 1, pct, n: at.length };
  return { dir: "stay", to: grade, pct, n: at.length };
}

/**
 * Readings to do next: same grade (or the grade given), not yet done, ranked by
 * how many marks they carry on the student's weakest measured skills.
 * Returns [{ m, why: [skill codes], score }], best first.
 */
export function recommend(catalog, { grade, doneIds, stats, limit = 5 }) {
  const done = new Set(doneIds);
  const weak = [...stats.skills.entries()].filter(([, s]) => s.enough && s.pct < 80).sort((a, b) => a[1].pct - b[1].pct).slice(0, 4);
  const weight = new Map(weak.map(([code, s]) => [code, (100 - s.pct) / 100]));
  const untested = (code) => !stats.skills.has(code);
  const out = [];
  for (const m of catalog.modules) {
    if (m.grade !== grade || done.has(m.id)) continue;
    let score = 0; const why = new Set();
    for (const q of m.q) {
      if (weight.has(q[4])) { score += q[3] * weight.get(q[4]); why.add(q[4]); }
      else if (untested(q[4])) score += q[3] * 0.15; // a little credit for skills we know nothing about yet
      if (q[5] && weight.has(q[5])) { score += q[3] * SECOND_WEIGHT * weight.get(q[5]); why.add(q[5]); }
    }
    out.push({ m, why: [...why], score });
  }
  out.sort((a, b) => b.score - a.score || a.m.rid.localeCompare(b.m.rid));
  return out.slice(0, limit);
}

// Most common grade among a student's assigned readings (their working level).
export function workingGrade(catalog, moduleIds) {
  const count = new Map();
  for (const id of moduleIds) { const m = catalog.byId.get(id); if (m) count.set(m.grade, (count.get(m.grade) || 0) + 1); }
  let best = null;
  for (const [g, n] of count) if (best == null || n > count.get(best) || (n === count.get(best) && g > best)) best = g;
  return best;
}

// The three starting-check readings for a grade, and what they cover.
export function startingCheck(catalog, grade) {
  const mods = ((catalog.starts || {})[String(grade)] || []).map((id) => catalog.byId.get(id)).filter(Boolean);
  const fams = new Set();
  for (const m of mods) for (const q of m.q) fams.add(familyOf(q[4]));
  return { mods, families: fams.size, marks: mods.reduce((a, m) => a + m.marks, 0) };
}
