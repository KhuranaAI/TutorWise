// Shared by the student and teacher views: the reading catalog, skill scores
// and "recommended next". No Firebase here.
//
// catalog.json (built from the accepted records) holds, for every reading:
//   { id, rid, title, grade, type, genre, topic, marks, words, img,
//     q: [[question_id, number, "mc"|"w", marks, skill_code], ...] }
// plus the 23 skill codes with their names and the 8 skill families.

let _catalog = null;
export async function loadCatalog() {
  if (_catalog) return _catalog;
  const res = await fetch(new URL("./catalog.json?v=1", import.meta.url));
  if (!res.ok) throw new Error("catalog " + res.status);
  const data = await res.json();
  const byId = new Map(data.modules.map((m) => [m.id, m]));
  const skillOf = new Map();
  for (const m of data.modules) for (const q of m.q) skillOf.set(q[0], q[4]);
  _catalog = { ...data, byId, skillOf };
  return _catalog;
}

export const coverUrl = (m) => (m && m.img ? new URL(`./img/${m.rid}.webp`, import.meta.url).href : null);
export const familyOf = (code) => code.split("-")[2];
export const MIN_MARKS = 4; // marks attempted on a skill before we show a level for it

// A level in plain words. `pct` is 0-100.
export function levelOf(pct) {
  if (pct >= 80) return { key: "strong", label: "Strong" };
  if (pct >= 60) return { key: "ok", label: "Getting there" };
  return { key: "weak", label: "Needs practice" };
}

/**
 * Skill scores from marked work.
 * `grades` = grade documents (complete ones only are counted).
 * Returns { skills: Map(code -> {earned, possible, n, pct, enough}), families: Map(fam -> same),
 *           overall: {earned, possible, pct}, readings }
 */
export function skillStats(grades, catalog) {
  const skills = new Map(), families = new Map();
  let earned = 0, possible = 0, readings = 0;
  const add = (map, k, e, p) => {
    const s = map.get(k) || { earned: 0, possible: 0, n: 0 };
    s.earned += e; s.possible += p; s.n += 1; map.set(k, s);
  };
  for (const g of grades) {
    if (g.status !== "complete") continue;
    readings += 1;
    for (const q of g.questions || []) {
      const code = catalog.skillOf.get(q.question_id);
      const max = Number(q.max_marks ?? q.marks ?? 0), got = Number(q.score ?? 0);
      if (!max) continue;
      earned += got; possible += max;
      if (!code) continue;
      add(skills, code, got, max);
      add(families, familyOf(code), got, max);
    }
  }
  for (const map of [skills, families]) {
    for (const s of map.values()) { s.pct = Math.round((100 * s.earned) / s.possible); s.enough = s.possible >= MIN_MARKS; }
  }
  return { skills, families, overall: { earned, possible, pct: possible ? Math.round((100 * earned) / possible) : null }, readings };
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
