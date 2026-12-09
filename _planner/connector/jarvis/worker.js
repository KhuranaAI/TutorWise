// Jarvis connector (step 2): a remote MCP server for Claude voice and chat, over Streamable HTTP (JSON responses).
// Cloudflare Worker + D1 (SQLite): one generic document table (same shape as the Jarvis database) + a change log.
// Runs anywhere wrangler/workerd runs (home-lab rule). Access: the URL path must contain the secret MCP_TOKEN.
// Step 2 works on a COPY of the records; HQ keeps using its own database until he flips the switch (step 3).

const PROTOCOL = '2025-06-18';
const nowIso = () => new Date().toISOString();
const tz = 'America/Toronto';
const ymd = (d = new Date()) => new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);
const hm = (d = new Date()) => new Intl.DateTimeFormat('en-GB', { timeZone: tz, hour: '2-digit', minute: '2-digit', hour12: false }).format(d);
const addD = (s, n) => { const d = new Date(s + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const t12 = (s) => { if (!s || !/^\d\d:\d\d$/.test(s)) return s || null; let [h, m] = s.split(':').map(Number); const ap = h >= 12 ? 'pm' : 'am'; h = h % 12 || 12; return m ? `${h}:${String(m).padStart(2, '0')} ${ap}` : `${h} ${ap}`; };
const OPEN = (t) => t && !['done', 'parked', 'recurring', 'idea'].includes(t.s) && !t.daily && !t.chore;

const INSTRUCTIONS = `Jarvis is Nimish's personal planner (he runs TutorWise, a tutoring centre). These tools read and change his Jarvis records.
Rules: call him sir. Use 12-hour times. Keep spoken answers short and plain. Never invent tasks, dates, prices or facts; if something isn't in Jarvis, say so. Never volunteer fees or amounts. Weekends are days off unless a day is marked a work day; Dec 24, 25, 31 and Jan 1 are written off. Quiet after 8 pm: don't raise new questions then unless he asks.
NOTHING HE SAYS MAY BE LOST. Turn what he says into the right tool calls, never only a note:
- "I did / finished / sent / booked ..." -> jarvis_log_done with every item he names (it ticks matching tasks and records the rest as done).
- A new thing to do -> jarvis_add_task. If it answers that a similar task exists, tell him its name and ask: same thing, or add it anyway (force)?
- "Remind me ...", "make sure I/my brother ...", "don't let me forget ..." -> jarvis_remind with an exact local time (ask if he gave none; if he says "later" or "soon" pick a sensible time today and say it).
- "Here's my list for today", "rework today", "plan my day around ..." -> jarvis_plan_today with the items in his order.
- "Don't bug me for 2 hours", "I'm busy until 5" -> jarvis_snooze. "Change my check-ins to ..." -> jarvis_checkins.
- "I had / ate / drank ..." -> jarvis_food_log with each food (his regular foods are matched by name; for anything new give your best calorie estimate). "This is how I take my coffee", "my usual breakfast is ..." -> jarvis_food_regular. "What have I eaten today?" -> jarvis_food_today.
- New tasks: pass project when he names one or it is obvious. If jarvis_add_task answers that it isn't sure which project, ask him once and, if he says things like that always go there, call jarvis_file_rule.
- Only if nothing fits, jarvis_note.
Always say back exactly what changed, in one or two short sentences. Start with jarvis_overview when he asks what's on, what's next, or how the day looks.
Changes reach the Jarvis app the next time it is open (it syncs every minute or two); reminders and check-ins reach his phone by themselves.`;

const S = (props, req = []) => ({ type: 'object', properties: props, required: req, additionalProperties: false });
const TOOLS = [
  { name: 'jarvis_overview', description: "Today in Jarvis: the date and time, today's plan (picks in order), what's due in the next 3 days, today's calendar, how many questions and agent items wait for him, and his last few messages. Use first for 'what's on', 'what's next', 'how's my day'.", inputSchema: S({ date: { type: 'string', description: 'YYYY-MM-DD; omit for today' } }), annotations: { readOnlyHint: true, title: 'Jarvis: overview' } },
  { name: 'jarvis_search', description: 'Find tasks, projects, notes or calendar events by words in their text.', inputSchema: S({ q: { type: 'string' }, include_done: { type: 'boolean', description: 'Also search finished and parked tasks' } }, ['q']), annotations: { readOnlyHint: true, title: 'Jarvis: search' } },
  { name: 'jarvis_add_task', description: 'Add a task to his week list. Give a short clear title. Add due only if he gave a date or a "by" day.', inputSchema: S({ title: { type: 'string' }, due: { type: 'string', description: 'YYYY-MM-DD' }, notes: { type: 'string' }, area: { type: 'string', description: 'e.g. centre, home, health, growth, people' }, project: { type: 'string', description: 'Project name, if he named one or it is obvious' }, minutes: { type: 'integer' }, force: { type: 'boolean', description: 'Add even though a similar task exists' }, remind_at: { type: 'string', description: 'Optional local YYYY-MM-DDTHH:MM to also remind him' } }, ['title']), annotations: { title: 'Jarvis: add task' } },
  { name: 'jarvis_update_task', description: "Change a task: title, due date, notes, length, or status (ready, waiting, parked). Find it by id or words from its title.", inputSchema: S({ id: { type: 'string' }, match: { type: 'string', description: 'words from the title' }, title: { type: 'string' }, due: { type: 'string' }, notes: { type: 'string' }, minutes: { type: 'integer' }, status: { type: 'string', enum: ['ready', 'waiting', 'parked'] }, waiting_on: { type: 'string' } }), annotations: { title: 'Jarvis: change task' } },
  { name: 'jarvis_done', description: 'Mark a task done, by id or by words from its title.', inputSchema: S({ id: { type: 'string' }, match: { type: 'string' } }), annotations: { title: 'Jarvis: mark done' } },
  { name: 'jarvis_note', description: "Save something he said for Jarvis to sort later (an idea, a thought, a change of plan) when it isn't clearly one task.", inputSchema: S({ text: { type: 'string' } }, ['text']), annotations: { title: 'Jarvis: note' } },
  { name: 'jarvis_add_event', description: 'Put something on his calendar. Times 24-hour HH:MM; leave times out for all-day.', inputSchema: S({ title: { type: 'string' }, date: { type: 'string', description: 'YYYY-MM-DD' }, start: { type: 'string' }, end: { type: 'string' }, where: { type: 'string' } }, ['title', 'date']), annotations: { title: 'Jarvis: add event' } },
  { name: 'jarvis_questions', description: "The open questions Jarvis has for him (e.g. 'Is this done?'), highest priority first.", inputSchema: S({ limit: { type: 'integer' } }), annotations: { readOnlyHint: true, title: 'Jarvis: open questions' } },
  { name: 'jarvis_answer', description: "Record his answer to one of Jarvis's open questions (by id). If he says a task is done, also call jarvis_done.", inputSchema: S({ id: { type: 'string' }, answer: { type: 'string' } }, ['id', 'answer']), annotations: { title: 'Jarvis: answer question' } },
  { name: 'jarvis_log_done', description: 'He did one or more things. Ticks each matching open task; anything not on his list is recorded as done anyway so it counts. Pass every item he names.', inputSchema: S({ items: { type: 'array', items: { type: 'string' }, description: 'Each thing he did, in his words' }, when: { type: 'string', description: 'YYYY-MM-DD if not today' } }, ['items']), annotations: { title: 'Jarvis: log what he did' } },
  { name: 'jarvis_plan_today', description: "Rebuild today's plan from his list, in his order. Each item is matched to an existing task or added. Use when he gives a list for today or asks to rework the day.", inputSchema: S({ items: { type: 'array', items: { type: 'string' } }, note: { type: 'string', description: 'Anything about the day, e.g. woke late, lessons 4:30-6:30' } }, ['items']), annotations: { title: "Jarvis: today's plan" } },
  { name: 'jarvis_remind', description: "A reminder that reaches his phone at an exact time, even with the app closed. If it is about a task, it keeps nudging daily (up to 3 times) until the task is done.", inputSchema: S({ text: { type: 'string', description: 'What to remind him of, short' }, at: { type: 'string', description: 'Local date and time YYYY-MM-DDTHH:MM (America/Toronto)' }, task: { type: 'string', description: 'Optional: words from the related task title' }, urgent: { type: 'boolean', description: 'Also sends during quiet time or a snooze' } }, ['text', 'at']), annotations: { title: 'Jarvis: remind me' } },
  { name: 'jarvis_reminders', description: 'Upcoming reminders and check-in times.', inputSchema: S({}), annotations: { readOnlyHint: true, title: 'Jarvis: reminders' } },
  { name: 'jarvis_cancel_reminder', description: 'Cancel a reminder by id or words from it.', inputSchema: S({ id: { type: 'string' }, match: { type: 'string' } }), annotations: { title: 'Jarvis: cancel reminder' } },
  { name: 'jarvis_snooze', description: "Hold reminders and check-ins: 'don't bug me for 2 hours'. minutes 0 ends the snooze. Urgent reminders still come.", inputSchema: S({ minutes: { type: 'integer' }, until: { type: 'string', description: 'Local HH:MM today, instead of minutes' } }), annotations: { title: 'Jarvis: snooze' } },
  { name: 'jarvis_checkins', description: "Set the times his phone asks 'Tell Jarvis what you did' (24-hour HH:MM, America/Toronto).", inputSchema: S({ times: { type: 'array', items: { type: 'string' } }, days: { type: 'string', enum: ['weekdays', 'every day'] }, off: { type: 'boolean' } }), annotations: { title: 'Jarvis: check-in times' } },
  { name: 'jarvis_agent_schedule', description: "Set when one of his agents runs (e.g. 'Fee Notes on the last Wednesday of the month at 6 pm', 'Makeup Balance every Friday at 8'). Say back the schedule.", inputSchema: S({ agent: { type: 'string', description: 'Agent name, e.g. Fee Notes' }, freq: { type: 'string', enum: ['off', 'daily', 'weekly', 'monthly'] }, weekday: { type: 'string', enum: ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'] }, which: { type: 'string', enum: ['last', '1', '2', '3', '4', 'date'], description: 'Monthly only: which weekday of the month, or a fixed date' }, date: { type: 'integer', description: 'Monthly by date: day 1-28' }, time: { type: 'string', description: '24-hour HH:MM' } }, ['agent', 'freq']), annotations: { title: 'Jarvis: agent schedule' } },
  { name: 'jarvis_food_log', description: "He ate or drank something. One entry per food. His regular foods (e.g. 'coffee' = how he takes it) are matched by name and their calories used; for a food that isn't a regular, give your best calorie estimate in kcal (it is marked as an estimate).", inputSchema: S({ items: { type: 'array', items: S({ food: { type: 'string', description: 'In his words, e.g. coffee, 2 rotis with dal' }, amount: { type: 'number', description: 'How many servings, default 1' }, kcal: { type: 'number', description: 'Your estimate for the whole amount, only for a food that is not a regular' }, protein: { type: 'number', description: 'Optional grams, estimate' }, time: { type: 'string', description: 'Local HH:MM if not now' } }, ['food']) }, date: { type: 'string', description: 'YYYY-MM-DD if not today' } }, ['items']), annotations: { title: 'Jarvis: food log' } },
  { name: 'jarvis_food_regular', description: "Teach Jarvis one of his regular foods or drinks and how he has it, so saying its name later logs it with the right calories. Also use to change or remove one.", inputSchema: S({ name: { type: 'string', description: 'e.g. Coffee' }, how: { type: 'string', description: 'How he has it, e.g. double double: 2 cream, 2 sugar, medium' }, kcal: { type: 'number', description: 'Calories per serving (your estimate if he gave none)' }, protein: { type: 'number' }, also_called: { type: 'array', items: { type: 'string' }, description: 'Other words he uses for it' }, remove: { type: 'boolean' } }, ['name']), annotations: { title: 'Jarvis: regular food' } },
  { name: 'jarvis_food_today', description: "What he has eaten on a day, with calories, and his regular foods.", inputSchema: S({ date: { type: 'string' } }), annotations: { readOnlyHint: true, title: 'Jarvis: food today' } },
  { name: 'jarvis_file_rule', description: "Remember which project a kind of task belongs to, e.g. anything about the car goes to Camry Maintenance.", inputSchema: S({ words: { type: 'array', items: { type: 'string' }, description: 'Words that mark such tasks, e.g. car, camry, oil change' }, project: { type: 'string', description: 'Project name' } }, ['words', 'project']), annotations: { title: 'Jarvis: filing rule' } },
  { name: 'sync_changes', description: 'For the Jarvis app only; never call this in a conversation. Returns changes made by voice since a sequence number.', inputSchema: S({ since: { type: 'integer' } }, ['since']), annotations: { readOnlyHint: true, title: 'Jarvis app sync (pull)' } },
  { name: 'sync_put', description: 'For the Jarvis app only; never call this in a conversation. The app sends its current records.', inputSchema: S({ since: { type: 'integer' }, docs: { type: 'array', items: { type: 'object' } } }, ['docs']), annotations: { title: 'Jarvis app sync (push)' } },
  { name: 'jarvis_agents', description: "What his agents (Centre Admin, Makeup Balance, ...) are waiting on him for: their open questions and drafts.", inputSchema: S({}), annotations: { readOnlyHint: true, title: 'Jarvis: agents waiting' } },
];

async function all(db, col) { const { results } = await db.prepare('SELECT id,json,version FROM docs WHERE col=?').bind(col).all(); return results.map(r => ({ id: r.id, _v: r.version, ...JSON.parse(r.json) })); }
async function get(db, col, id) { const r = await db.prepare('SELECT json,version FROM docs WHERE col=? AND id=?').bind(col, id).first(); return r ? { id, _v: r.version, ...JSON.parse(r.json) } : null; }
async function put(db, col, id, data, op) {
  const clean = { ...data }; delete clean.id; delete clean._v;
  await db.batch([db.prepare('INSERT INTO docs (col,id,json,version,updated_at) VALUES (?,?,?,1,?) ON CONFLICT(col,id) DO UPDATE SET json=excluded.json, version=docs.version+1, updated_at=excluded.updated_at').bind(col, id, JSON.stringify(clean), nowIso()),
    db.prepare('INSERT INTO changes (col,id,at,origin,op) VALUES (?,?,?,?,?)').bind(col, id, nowIso(), 'voice', JSON.stringify(op || { kind: 'set' }))]);
}
const monOf = (d) => { const x = new Date(d + 'T12:00:00Z'); x.setUTCDate(x.getUTCDate() - ((x.getUTCDay() + 6) % 7)); return x.toISOString().slice(0, 10); };
const newId = (p) => p + Date.now().toString(36) + Math.random().toString(36).slice(2, 5);
function findTask(tasks, a, openOnly = true) {
  if (a.id) { const t = tasks.find(x => x.id === a.id); return t ? { t } : { err: 'No task has that id.' }; }
  const q = String(a.match || '').toLowerCase().trim(); if (!q) return { err: 'Say which task (id or words from its title).' };
  const words = q.split(/\s+/); const m = tasks.filter(x => (!openOnly || OPEN(x)) && words.every(w => String(x.t || '').toLowerCase().includes(w)));
  if (!m.length) return { err: 'No open task matches that.' };
  if (m.length > 1) return { err: 'More than one task matches; say which.', matches: m.slice(0, 6).map(x => ({ id: x.id, title: x.t })) };
  return { t: m[0] };
}

const STOP = new Set('a an the to for of and or on in at my me i is it be do get go up with about from this that his her their our some any by as into out off'.split(' '));
const words = (x) => String(x || '').toLowerCase().replace(/[’']/g, '').replace(/[^a-z0-9 ]+/g, ' ').split(/\s+/).filter(w => w.length > 1 && !STOP.has(w)).map(w => w.replace(/(ing|ed|es|s)$/, '')).map(w => w.length > 4 ? w.slice(0, 4) : w);
function sim(a, b) { const A = new Set(words(a)), B = new Set(words(b)); if (!A.size || !B.size) return 0; let n = 0; for (const w of A) if (B.has(w)) n++; return n / Math.min(A.size, B.size) * (n >= 2 || Math.min(A.size, B.size) <= 2 ? 1 : 0.6); }
function best(tasks, text, openOnly = true) { let top = null, sc = 0; for (const t of tasks) { if (openOnly && !OPEN(t)) continue; const v = sim(text, t.t); if (v > sc) { sc = v; top = t } } return { t: top, score: sc }; }
const nowLocal = () => ymd() + 'T' + hm();
const plusMin = (local, m) => { const d = new Date(local + ':00Z'); d.setUTCMinutes(d.getUTCMinutes() + m); return d.toISOString().slice(0, 16); };
async function cfg(db) { return (await get(db, 'cfg', 'notify')) || { id: 'notify', checkins: [{ time: '13:05' }, { time: '18:35' }], days: 'weekdays', quietAt: '20:00', quietUntil: null, sent: {} }; }
async function saveCfg(db, c) { const { id, _v, ...d } = c; await db.prepare('INSERT INTO docs (col,id,json,version,updated_at) VALUES (?,?,?,1,?) ON CONFLICT(col,id) DO UPDATE SET json=excluded.json, version=docs.version+1, updated_at=excluded.updated_at').bind('cfg', 'notify', JSON.stringify(d), nowIso()).run(); }
async function push(env, title, body, opts = {}) {
  if (env.NTFY_DRY) { console.log('PUSH', title, '|', body); return true; }
  if (!env.NTFY_TOPIC) return false;
  const r = await fetch('https://ntfy.sh/' + env.NTFY_TOPIC, { method: 'POST', body, headers: { Title: title.replace(/[^\x20-\x7E]/g, ''), Priority: opts.urgent ? '5' : opts.low ? '2' : '4', Tags: opts.tag || 'bell', Click: opts.click || 'https://claude.ai/new' } });
  return r.ok;
}
const PJ = (p) => p && !p.agent && (p.status || 'active') !== 'done';
async function fileProject(db, title, named) {
  const ps = (await all(db, 'projects')).filter(PJ);
  if (named) { const n = String(named).toLowerCase(); const p = ps.find(x => String(x.name).toLowerCase() === n) || ps.find(x => String(x.name).toLowerCase().includes(n)) || ps.reduce((b, x) => { const v = sim(named, x.name); return v > b.v ? { p: x, v } : b; }, { p: null, v: 0 }).p; if (p) return { id: p.id, name: p.name }; }
  const rules = (await get(db, 'filing', 'rules'))?.rules || [], tw = ' ' + String(title).toLowerCase().replace(/[^a-z0-9 ]+/g, ' ') + ' ';
  for (const r of rules) if ((r.words || []).some(w => w && tw.includes(' ' + String(w).toLowerCase() + ' '))) { const p = ps.find(x => x.id === r.proj); if (p) return { id: p.id, name: p.name, rule: true }; }
  const g = ps.map(p => ({ p, v: sim(title, p.name + ' ' + (p.next || '')) })).filter(x => x.v > 0).sort((x, y) => y.v - x.v).slice(0, 3);
  return { ask: true, guesses: g.map(x => x.p.name) };
}
const mealOf = (h) => { const m = +h.slice(0, 2) * 60 + +h.slice(3, 5); return m < 660 ? 'breakfast' : m < 900 ? 'lunch' : m < 1050 ? 'snack' : m < 1290 ? 'dinner' : 'late snack'; };
function matchFood(foods, text) { const q = String(text).toLowerCase(); let top = null, sc = 0; for (const f of foods) { for (const n of [f.name, ...(f.aka || [])]) { const nn = String(n || '').toLowerCase(); if (!nn) continue; const v = q === nn ? 2 : new RegExp('\\b' + nn.replace(/[^a-z0-9 ]/g, '') + 's?\\b').test(q) ? 1.5 : sim(q, nn); if (v > sc) { sc = v; top = f; } } } return sc >= 0.8 ? top : null; }
async function foodDay(db, d) { const log = (await all(db, 'foodlog')).filter(x => x.date === d && !x.gone).sort((x, y) => String(x.at).localeCompare(String(y.at))); return { date: d, entries: log.map(x => ({ id: x.id, food: x.text, time: t12(x.at), meal: x.meal, kcal: x.kcal, estimate: !!x.est })), total_kcal: Math.round(log.reduce((s, x) => s + (+x.kcal || 0), 0)) }; }
async function callTool(env, name, a) {
  const db = env.DB, td = ymd();
  if (name === 'jarvis_overview') {
    const d = /^\d{4}-\d{2}-\d{2}$/.test(a.date || '') ? a.date : td;
    const [tasks, plan, events, qs, queue, dumps, day] = await Promise.all([all(db, 'tasks'), get(db, 'plans', d), all(db, 'events'), all(db, 'questions'), all(db, 'queue'), all(db, 'dumps'), get(db, 'days', d)]);
    const byId = new Map(tasks.map(t => [t.id, t]));
    const picks = (plan?.picks || []).map(p => { const t = byId.get(p.id); return t ? { id: t.id, title: t.t, done: t.s === 'done' || plan.marks?.[p.id] === 'done', minutes: p.min || t.est || null, first_step: p.first || null } : null; }).filter(Boolean);
    const pinned = tasks.filter(t => OPEN(t) && t.day === d && !picks.some(p => p.id === t.id)).map(t => ({ id: t.id, title: t.t }));
    const soon = tasks.filter(t => OPEN(t) && t.due && t.due >= d && t.due <= addD(d, 3)).sort((x, y) => x.due.localeCompare(y.due)).map(t => ({ id: t.id, title: t.t, due: t.due }));
    const overdue = tasks.filter(t => OPEN(t) && t.due && t.due < d).length;
    const cal = events.filter(e => e.date === d).map(e => ({ title: e.t, start: t12(e.s), end: t12(e.e), where: e.where || null })).sort((x, y) => String(x.start).localeCompare(String(y.start)));
    const dow = new Date(d + 'T12:00:00Z').getUTCDay();
    return { date: d, now: d === td ? t12(hm()) : null, day_off: !!day?.off || ((dow === 0 || dow === 6) && !day?.workDay), headline: plan?.headline || null, plan: picks, also_pinned_today: pinned, due_next_3_days: soon, overdue_count: overdue, calendar: cal,
      reminders_today: (await all(db, 'reminders')).filter(r => r.status === 'pending' && r.at.slice(0, 10) === d).map(r => ({ text: r.text, at: t12(r.at.slice(11)) })),
      open_questions: qs.filter(q => !q.ans).length, agent_items_waiting: queue.filter(x => x.status === 'waiting').length,
      last_messages: dumps.sort((x, y) => String(y.at).localeCompare(String(x.at))).slice(0, 3).map(x => ({ at: x.at, said: x.text, reply: x.reply })), copy: true };
  }
  if (name === 'jarvis_search') {
    const w = String(a.q || '').toLowerCase().split(/\s+/).filter(Boolean); const hit = (s) => w.every(x => String(s || '').toLowerCase().includes(x));
    const [tasks, projects, notes, events] = await Promise.all([all(db, 'tasks'), all(db, 'projects'), all(db, 'notes'), all(db, 'events')]);
    return { tasks: tasks.filter(t => (a.include_done || OPEN(t)) && (hit(t.t) || hit(t.n))).slice(0, 15).map(t => ({ id: t.id, title: t.t, status: t.s, due: t.due || null, day: t.day || null })),
      projects: projects.filter(p => hit(p.name) || hit(p.n)).slice(0, 8).map(p => ({ id: p.id, name: p.name, status: p.status, next: p.next || null })),
      notes: notes.filter(n => hit(n.text)).slice(0, 5).map(n => ({ id: n.id, text: n.text })), events: events.filter(e => hit(e.t)).slice(0, 8).map(e => ({ title: e.t, date: e.date, start: t12(e.s) })) };
  }
  if (name === 'jarvis_add_task') {
    const title = String(a.title || '').trim().slice(0, 200); if (!title) throw new Error('A title is needed.');
    const tasks = await all(db, 'tasks'); const m0 = best(tasks, title);
    if (!a.force && m0.t && (m0.score >= 0.6 || String(m0.t.t).toLowerCase() === title.toLowerCase())) return { added: false, reason: 'A similar task is already on the list. Ask him: same thing (then just update it), or add it anyway (force: true)?', existing: { id: m0.t.id, title: m0.t.t, due: m0.t.due || null } };
    const fp = await fileProject(db, title, a.project);
    const id = newId('tv'), due = /^\d{4}-\d{2}-\d{2}$/.test(a.due || '') ? a.due : null;
    const wk = monOf(td), wkN = tasks.filter(t => t.wk === wk).reduce((m, t) => Math.max(m, +t.wkN || 0), 0) + 1;
    const onWk = !(due && due > addD(wk, 6));
    await put(db, 'tasks', id, { t: title, a: a.area || 'other', s: 'ready', p: 3, est: a.minutes || null, due, hard: false, ai: false, next: '', n: a.notes || '', src: 'voice ' + td, since: td, up: nowIso(), ...(fp.id ? { proj: fp.id } : {}), ...(onWk ? { wk, wkN, day: null, pin: false } : {}) }, { kind: 'add' });
    let reminder = null; if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(a.remind_at || '')) { reminder = newId('rm'); await db.prepare('INSERT INTO docs (col,id,json,version,updated_at) VALUES (?,?,?,1,?)').bind('reminders', reminder, JSON.stringify({ text: title, at: a.remind_at, task_id: id, tries: 0, status: 'pending', made: nowIso() }), nowIso()).run(); }
    return { added: true, id, title, due, reminder_at: reminder ? a.remind_at : null, project: fp.name || null, ...(fp.ask ? { project_unsure: 'Not sure which project this belongs to. Ask him once; Jarvis will also ask in the app.', guesses: fp.guesses } : {}) };
  }
  if (name === 'jarvis_update_task') {
    const tasks = await all(db, 'tasks'); const f = findTask(tasks, a, false); if (f.err) return f;
    const t = f.t, ch = {};
    if (a.title) ch.t = String(a.title).slice(0, 200); if (a.due !== undefined) ch.due = /^\d{4}-\d{2}-\d{2}$/.test(a.due) ? a.due : null;
    if (a.notes) ch.n = String(a.notes).slice(0, 2000); if (a.minutes) ch.est = a.minutes; if (a.status) ch.s = a.status; if (a.waiting_on) ch.wait = a.waiting_on;
    if (!Object.keys(ch).length) return { changed: false, reason: 'Nothing to change was given.' };
    await put(db, 'tasks', t.id, { ...t, ...ch, up: nowIso() }, { kind: 'update', set: ch }); return { changed: true, id: t.id, title: ch.t || t.t, set: ch };
  }
  if (name === 'jarvis_done') {
    const tasks = await all(db, 'tasks'); const f = findTask(tasks, a, true); if (f.err) return f;
    await put(db, 'tasks', f.t.id, { ...f.t, s: 'done', doneAt: nowIso(), up: nowIso() }, { kind: 'done' }); return { done: true, id: f.t.id, title: f.t.t };
  }
  if (name === 'jarvis_note') { const id = newId('dv'); await put(db, 'dumps', id, { text: String(a.text).slice(0, 4000), at: nowIso(), reply: '', src: 'voice' }, { kind: 'note' }); return { saved: true, id }; }
  if (name === 'jarvis_add_event') {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(a.date || '')) throw new Error('A date (YYYY-MM-DD) is needed.');
    const ok = (x) => /^\d\d:\d\d$/.test(x || '') ? x : null; const ev = await all(db, 'events');
    const clash = ok(a.start) ? ev.filter(e => e.date === a.date && e.s && e.e && ok(a.start) < e.e && (ok(a.end) || ok(a.start)) > e.s).map(e => e.t) : [];
    const id = newId('ev'); await put(db, 'events', id, { t: String(a.title).slice(0, 200), date: a.date, s: ok(a.start), e: ok(a.end), where: a.where || '', at: nowIso(), src: 'voice', approx: false }, { kind: 'event' });
    return { added: true, id, title: a.title, date: a.date, start: t12(ok(a.start)), clashes_with: clash };
  }
  if (name === 'jarvis_questions') {
    const [qs, tasks] = await Promise.all([all(db, 'questions'), all(db, 'tasks')]); const byId = new Map(tasks.map(t => [t.id, t]));
    const open = qs.filter(q => !q.ans).sort((x, y) => (y.pr || 0) - (x.pr || 0)).slice(0, Math.min(20, a.limit || 5));
    return { count: qs.filter(q => !q.ans).length, questions: open.map(q => ({ id: q.id, question: q.q, about: byId.get(q.tid)?.t || null, task_id: q.tid || null })) };
  }
  if (name === 'jarvis_answer') {
    const q = await get(db, 'questions', a.id); if (!q) return { saved: false, reason: 'No question has that id.' };
    await put(db, 'questions', q.id, { ...q, ans: 'said', said: String(a.answer).slice(0, 500), ansAt: nowIso() }, { kind: 'answer', said: String(a.answer).slice(0, 500) }); return { saved: true, id: q.id };
  }
  if (name === 'jarvis_agents') {
    const [queue, projects] = await Promise.all([all(db, 'queue'), all(db, 'projects')]); const nm = new Map(projects.map(p => [p.id, String(p.name || '').replace(/^Agent:\s*/, '')]));
    const w = queue.filter(x => x.status === 'waiting'); return { waiting: w.length, items: w.map(x => ({ id: x.id, agent: nm.get(x.agent) || x.agent, kind: x.kind, title: x.title, options: x.options || null })) };
  }
  if (name === 'jarvis_log_done') {
    const tasks = await all(db, 'tasks'), when = /^\d{4}-\d{2}-\d{2}$/.test(a.when || '') ? a.when : td, out = [];
    for (const raw of (a.items || []).slice(0, 15)) {
      const text = String(raw).trim(); if (!text) continue; const m = best(tasks.filter(t => !out.some(o => o.id === t.id)), text);
      if (m.t && m.score >= 0.6) { await put(db, 'tasks', m.t.id, { ...m.t, s: 'done', doneAt: when === td ? nowIso() : when + 'T17:00:00.000Z', up: nowIso() }, { kind: 'done' }); m.t.s = 'done'; out.push({ said: text, ticked: m.t.t, id: m.t.id }); }
      else { const id = newId('tv'); await put(db, 'tasks', id, { t: text.slice(0, 200), a: 'other', s: 'done', p: 3, doneAt: when === td ? nowIso() : when + 'T17:00:00.000Z', since: when, src: 'voice done ' + td, up: nowIso(), extra: true }, { kind: 'add' }); out.push({ said: text, recorded_as_new_done: true, id }); }
    }
    return { logged: out.length, items: out };
  }
  if (name === 'jarvis_plan_today') {
    const tasks = await all(db, 'tasks'), picks = [], made = [], names = [];
    for (const raw of (a.items || []).slice(0, 20)) {
      const text = String(raw).trim(); if (!text) continue; const m = best(tasks.filter(t => !picks.some(p => p.id === t.id)), text);
      let t = m.t && m.score >= 0.6 ? m.t : null;
      if (!t) { const id = newId('tv'); t = { id, t: text.slice(0, 200), a: 'other', s: 'ready', p: 2, since: td, src: 'voice ' + td, up: nowIso(), wk: monOf(td), day: td, pin: true }; await put(db, 'tasks', id, t, { kind: 'add' }); made.push(text); }
      else if (t.day !== td) { await put(db, 'tasks', t.id, { ...t, day: td, pin: true, up: nowIso() }, { kind: 'update', set: { day: td, pin: true } }); }
      picks.push({ id: t.id, why: 'On your list for today.', first: '', min: t.est || 30 }); names.push(t.t);
    }
    const old = await get(db, 'plans', td);
    const plan = { ...(old || {}), at: nowIso(), by: 'voice', headline: a.note ? String(a.note).slice(0, 200) : 'Your list, in your order.', picks, quick: [], leftOut: '', marks: (old && old.marks) || {} };
    await put(db, 'plans', td, plan, { kind: 'plan' });
    return { planned: picks.length, order: names, added_new: made };
  }
  if (name === 'jarvis_remind') {
    if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(a.at || '')) throw new Error('A local time like 2026-12-10T16:00 is needed.');
    let task = null; if (a.task) { const m = best(await all(db, 'tasks'), a.task); if (m.t && m.score >= 0.5) task = m.t; }
    const id = newId('rm'); await db.prepare('INSERT INTO docs (col,id,json,version,updated_at) VALUES (?,?,?,1,?)').bind('reminders', id, JSON.stringify({ text: String(a.text).slice(0, 200), at: a.at, task_id: task?.id || null, urgent: !!a.urgent, tries: 0, status: 'pending', made: nowIso() }), nowIso()).run();
    const [d, t] = a.at.split('T'); return { set: true, id, text: a.text, when: (d === td ? 'today' : d) + ' at ' + t12(t), linked_task: task?.t || null, note: task ? 'It will nudge again each morning until that task is done (3 times at most).' : null };
  }
  if (name === 'jarvis_reminders') {
    const rs = (await all(db, 'reminders')).filter(r => r.status === 'pending').sort((x, y) => x.at.localeCompare(y.at)); const c = await cfg(db);
    return { reminders: rs.slice(0, 20).map(r => ({ id: r.id, text: r.text, at: r.at.replace('T', ' ') })), checkins: (c.checkins || []).map(x => t12(x.time)), days: c.days, snoozed_until: c.quietUntil && c.quietUntil > nowLocal() ? c.quietUntil.replace('T', ' ') : null };
  }
  if (name === 'jarvis_cancel_reminder') {
    const rs = (await all(db, 'reminders')).filter(r => r.status === 'pending'); const r = a.id ? rs.find(x => x.id === a.id) : rs.map(x => ({ x, v: sim(a.match || '', x.text) })).sort((p, q) => q.v - p.v)[0]?.x;
    if (!r) return { cancelled: false, reason: 'No pending reminder matches.' };
    await db.prepare("UPDATE docs SET json=json_set(json,'$.status','cancelled') WHERE col='reminders' AND id=?").bind(r.id).run(); return { cancelled: true, text: r.text };
  }
  if (name === 'jarvis_snooze') {
    const c = await cfg(db); let until = null; if (a.until && /^\d\d:\d\d$/.test(a.until)) until = td + 'T' + a.until; else if (+a.minutes > 0) until = plusMin(nowLocal(), Math.min(+a.minutes, 24 * 60));
    c.quietUntil = until; await saveCfg(db, c); return until ? { snoozed_until: t12(until.slice(11)), note: 'Urgent reminders still come through.' } : { snooze: 'off' };
  }
  if (name === 'jarvis_checkins') {
    const c = await cfg(db); if (a.off) c.checkins = []; else if (Array.isArray(a.times)) c.checkins = a.times.filter(x => /^\d\d:\d\d$/.test(x)).slice(0, 6).map(time => ({ time }));
    if (a.days) c.days = a.days; await saveCfg(db, c); return { checkins: c.checkins.map(x => t12(x.time)), days: c.days };
  }
  if (name === 'jarvis_agent_schedule') {
    const ps = (await all(db, 'projects')).filter(p => p.agent), q = String(a.agent || '').toLowerCase().replace(/\bagent\b/g, '').trim();
    const nm = p => String(p.name || '').replace(/^Agent:\s*/, '').toLowerCase();
    const m = ps.filter(p => nm(p) === q).concat(ps.filter(p => nm(p) !== q && (nm(p).includes(q) || q.includes(nm(p)))));
    if (!m.length) return { saved: false, reason: 'No agent by that name.', agents: ps.map(p => nm(p)) };
    const p = m[0], D = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'], dow = Math.max(0, D.indexOf(a.weekday || 'Wednesday'));
    const time = /^\d\d:\d\d$/.test(a.time || '') ? a.time : '18:00';
    const sc = a.freq === 'off' ? { freq: 'off' } : a.freq === 'daily' ? { freq: 'daily', time } : a.freq === 'weekly' ? { freq: 'weekly', dow, time } :
      { freq: 'monthly', time, ...(a.which === 'date' ? { dom: Math.max(1, Math.min(28, +a.date || 1)) } : a.which && a.which !== 'last' ? { nth: +a.which, dow } : { last: true, dow }) };
    const at = t12(sc.time), N = ['', '1st', '2nd', '3rd', '4th'];
    sc.text = sc.freq === 'off' ? 'Only when asked' : sc.freq === 'daily' ? `Every day at ${at}` : sc.freq === 'weekly' ? `Every ${D[sc.dow]} at ${at}` : (sc.last ? `Last ${D[sc.dow]} of the month` : sc.nth ? `${N[sc.nth]} ${D[sc.dow]} of the month` : `Day ${sc.dom} of the month`) + ` at ${at}`;
    await put(db, 'projects', p.id, { ...p, schedule: sc, up: nowIso() }, { kind: 'set' });
    return { saved: true, agent: String(p.name).replace(/^Agent:\s*/, ''), schedule: sc.text };
  }
  if (name === 'jarvis_food_log') {
    const d = /^\d{4}-\d{2}-\d{2}$/.test(a.date || '') ? a.date : td, foods = await all(db, 'foods'), out = [], ask = [];
    for (const it of (a.items || []).slice(0, 12)) {
      const text = String(it.food || '').trim().slice(0, 120); if (!text) continue; const amt = +it.amount > 0 ? +it.amount : 1, at = /^\d\d:\d\d$/.test(it.time || '') ? it.time : (d === td ? hm() : '12:00');
      const f = matchFood(foods, text); let kcal = null, est = false, protein = null;
      if (f) { kcal = Math.round((+f.kcal || 0) * amt); protein = f.protein ? Math.round(f.protein * amt) : null; }
      else if (+it.kcal > 0) { kcal = Math.round(+it.kcal); est = true; protein = +it.protein || null; }
      else { ask.push(text); continue; }
      const id = newId('fl'); await put(db, 'foodlog', id, { date: d, at, text: f ? (amt !== 1 ? amt + ' × ' : '') + f.name : text, said: text, food: f ? f.id : null, amount: amt, kcal, protein, est, meal: mealOf(at), src: 'voice', up: nowIso() }, { kind: 'set' });
      out.push({ food: f ? f.name : text, kcal, regular: !!f, how: f?.how || null, estimate: est });
    }
    const day = await foodDay(db, d);
    return { logged: out, need_calorie_estimate_for: ask.length ? ask : undefined, today_total_kcal: day.total_kcal, tip: out.some(o => o.estimate) ? 'For a new food he eats often, offer to save it as a regular (jarvis_food_regular).' : undefined };
  }
  if (name === 'jarvis_food_regular') {
    const foods = await all(db, 'foods'), nm = String(a.name || '').trim().slice(0, 60); if (!nm) throw new Error('A name is needed.');
    const ex = foods.find(f => String(f.name).toLowerCase() === nm.toLowerCase()) || matchFood(foods, nm);
    if (a.remove) { if (!ex) return { removed: false, reason: 'No regular food by that name.' }; await put(db, 'foods', ex.id, { ...ex, gone: true, up: nowIso() }); return { removed: ex.name }; }
    const doc = { ...(ex || {}), name: ex ? ex.name : nm.charAt(0).toUpperCase() + nm.slice(1), how: a.how ?? ex?.how ?? '', kcal: +a.kcal > 0 ? Math.round(+a.kcal) : (ex?.kcal || null), protein: +a.protein > 0 ? +a.protein : (ex?.protein || null), aka: [...new Set([...(ex?.aka || []), ...(a.also_called || []).map(x => String(x).toLowerCase().slice(0, 40))])].slice(0, 10), gone: false, up: nowIso() };
    const id = ex ? ex.id : 'fd_' + nm.toLowerCase().replace(/[^a-z0-9]+/g, '_').slice(0, 30); await put(db, 'foods', id, doc);
    return { saved: doc.name, how: doc.how, kcal: doc.kcal, was_new: !ex };
  }
  if (name === 'jarvis_food_today') {
    const d = /^\d{4}-\d{2}-\d{2}$/.test(a.date || '') ? a.date : td; const day = await foodDay(db, d);
    return { ...day, regulars: (await all(db, 'foods')).filter(f => !f.gone).map(f => ({ name: f.name, how: f.how, kcal: f.kcal })) };
  }
  if (name === 'jarvis_file_rule') {
    const ps = (await all(db, 'projects')).filter(PJ), fp = await fileProject(db, '', a.project); if (!fp.id) return { saved: false, reason: 'No project by that name.', projects: ps.map(p => p.name).slice(0, 25) };
    const cur = (await get(db, 'filing', 'rules')) || { rules: [] }, w = (a.words || []).map(x => String(x).toLowerCase().trim()).filter(Boolean).slice(0, 8);
    const rules = [...(cur.rules || []).filter(r => r.proj !== fp.id || !(r.words || []).some(x => w.includes(x))), { words: w, proj: fp.id, at: nowIso() }];
    await put(db, 'filing', 'rules', { rules }); return { saved: true, project: fp.name, words: w };
  }
  if (name === 'sync_changes') {
    const since = +a.since || 0;
    const { results } = await db.prepare("SELECT c.seq,c.col,c.id,c.op,d.json FROM changes c LEFT JOIN docs d ON d.col=c.col AND d.id=c.id WHERE c.seq>? AND c.origin='voice' ORDER BY c.seq LIMIT 200").bind(since).all();
    const top = await db.prepare('SELECT MAX(seq) AS m FROM changes').first();
    return { seq: results.length ? results[results.length - 1].seq : Math.max(since, top?.m || 0), more: results.length === 200, changes: results.map(r => ({ seq: r.seq, col: r.col, id: r.id, op: JSON.parse(r.op || '{}'), data: r.json ? JSON.parse(r.json) : null })) };
  }
  if (name === 'sync_put') {
    const since = +a.since || 0, docs = (a.docs || []).slice(0, 300); let n = 0, skipped = 0; const st = [];
    const { results: fresh } = await db.prepare("SELECT DISTINCT col||'/'||id AS k FROM changes WHERE seq>? AND origin='voice'").bind(since).all();
    const hold = new Set(fresh.map(r => r.k));
    for (const d of docs) { if (!d || !d.col || !d.id || typeof d.data !== 'object') continue; if (hold.has(d.col + '/' + d.id)) { skipped++; continue; }
      st.push(db.prepare('INSERT INTO docs (col,id,json,version,updated_at) VALUES (?,?,?,1,?) ON CONFLICT(col,id) DO UPDATE SET json=excluded.json, version=docs.version+1, updated_at=excluded.updated_at').bind(String(d.col), String(d.id), JSON.stringify(d.data), nowIso())); n++; }
    for (let i = 0; i < st.length; i += 50) await db.batch(st.slice(i, i + 50));
    return { saved: n, skipped_newer_voice_changes: skipped };
  }
  throw new Error('Unknown tool: ' + name);
}

async function rpc(env, m) {
  const res = (result) => ({ jsonrpc: '2.0', id: m.id, result }), err = (code, message) => ({ jsonrpc: '2.0', id: m.id, error: { code, message } });
  if (m.method === 'initialize') return res({ protocolVersion: (m.params && m.params.protocolVersion) || PROTOCOL, capabilities: { tools: { listChanged: false } }, serverInfo: { name: 'jarvis', version: '0.4.0' }, instructions: INSTRUCTIONS });
  if (m.method === 'ping') return res({});
  if (m.method === 'tools/list') return res({ tools: TOOLS });
  if (m.method === 'tools/call') {
    const t0 = Date.now();
    try { const out = await callTool(env, m.params.name, m.params.arguments || {}); return res({ content: [{ type: 'text', text: JSON.stringify(out) }], structuredContent: { ...out, ms: Date.now() - t0 } }); }
    catch (e) { return res({ content: [{ type: 'text', text: String(e.message || e) }], isError: true }); }
  }
  if (m.id === undefined) return null;
  return err(-32601, 'Method not found: ' + m.method);
}

async function tick(env) {
  const db = env.DB, c = await cfg(db), now = nowLocal(), td = now.slice(0, 10), t = now.slice(11), dow = new Date(td + 'T12:00:00Z').getUTCDay();
  const snoozed = c.quietUntil && c.quietUntil > now, quiet = t >= (c.quietAt || '20:00') || t < '07:30';
  const day = await get(db, 'days', td), offDay = !!day?.off;
  const tasks = new Map((await all(db, 'tasks')).map(x => [x.id, x])); let sent = 0;
  for (const r of await all(db, 'reminders')) {
    if (r.status !== 'pending' || r.at > now) continue;
    const task = r.task_id ? tasks.get(r.task_id) : null; if (task && task.s === 'done') { r.status = 'done'; }
    else if (snoozed && !r.urgent) continue;
    else {
      const ok = await push(env, r.tries ? 'Still open' : 'Reminder', r.text + (task && r.tries ? ' (not ticked off yet)' : ''), { urgent: r.urgent, tag: 'alarm_clock' }); if (!ok) continue; sent++;
      r.tries = (r.tries || 0) + 1; r.lastSent = now;
      if (task && r.tries < 3) r.at = addD(td, 1) + 'T10:00'; else r.status = 'sent';
    }
    const { id, _v, ...d } = r; await db.prepare("UPDATE docs SET json=?, version=version+1, updated_at=? WHERE col='reminders' AND id=?").bind(JSON.stringify(d), nowIso(), r.id).run();
  }
  const workday = c.days === 'every day' || (dow >= 1 && dow <= 5) || day?.workDay;
  if (!snoozed && !quiet && !offDay && workday) for (const ci of c.checkins || []) {
    const key = td + ' ' + ci.time; if ((c.sent || {})[key] || t < ci.time || t > plusMin(td + 'T' + ci.time, 40).slice(11)) continue;
    const open = [...tasks.values()].filter(x => OPEN(x) && x.day === td).length;
    if (await push(env, 'Tell Jarvis what you did', `Quick check-in, sir: what got done${open ? `, and what's still open (${open} on today's list)` : ''}? Tap and talk.`, { tag: 'speech_balloon' })) { c.sent = { ...(c.sent || {}), [key]: now }; sent++; }
  }
  // morning "don't let these slip": open purchases and slipping tasks, once a work day at 10:15
  const mk = td + ' slip'; if (!snoozed && !quiet && !offDay && workday && t >= (c.slipAt || '10:15') && !(c.sent || {})[mk]) {
    const all_ = [...tasks.values()].filter(OPEN), buy = all_.filter(x => /\b(buy|order|purchase|pick up|restock|refill)\b/i.test(x.t || ''));
    const slip = all_.filter(x => !buy.includes(x) && ((+x.defer || 0) >= 2 || x.carried || (x.due && x.due < addD(td, -2)))).sort((p, q) => (+q.defer || 0) - (+p.defer || 0)).slice(0, 3);
    if (buy.length || slip.length) { const lines = [...(buy.length ? ['To buy: ' + buy.slice(0, 4).map(x => x.t).join('; ')] : []), ...(slip.length ? ['Slipping: ' + slip.map(x => x.t).join('; ')] : [])];
      if (await push(env, "Don't let these slip", lines.join('\n').slice(0, 900), { tag: 'pushpin' })) { c.sent = { ...(c.sent || {}), [mk]: now }; sent++; } }
    else c.sent = { ...(c.sent || {}), [mk]: now };
  }
  if (c.sent) { const keep = {}; for (const [k, v] of Object.entries(c.sent)) if (k.slice(0, 10) >= addD(td, -2)) keep[k] = v; c.sent = keep; }
  await saveCfg(db, c); return sent;
}

export default {
  async scheduled(ev, env, ctx) { ctx.waitUntil(tick(env)); },
  async fetch(req, env) {
    const url = new URL(req.url), parts = url.pathname.split('/').filter(Boolean);
    const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*', 'Access-Control-Allow-Methods': 'POST, GET, OPTIONS, DELETE' };
    if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });
    if (parts[0] !== 'mcp' || !env.MCP_TOKEN || parts[1] !== env.MCP_TOKEN) return new Response('Not found', { status: 404 });
    if (req.method === 'GET') return new Response('Method not allowed', { status: 405, headers: { ...cors, Allow: 'POST' } });
    if (req.method === 'DELETE') return new Response(null, { status: 204, headers: cors });
    if (req.method !== 'POST') return new Response('Method not allowed', { status: 405, headers: cors });
    let body; try { body = await req.json(); } catch { return Response.json({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } }, { status: 400, headers: cors }); }
    const batch = Array.isArray(body), out = [];
    for (const m of batch ? body : [body]) { const r = await rpc(env, m); if (r) out.push(r); }
    if (!out.length) return new Response(null, { status: 202, headers: cors });
    return Response.json(batch ? out : out[0], { headers: { ...cors, 'Mcp-Session-Id': req.headers.get('Mcp-Session-Id') || crypto.randomUUID() } });
  },
};
