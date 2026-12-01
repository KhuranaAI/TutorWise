// Jarvis connector, step 1 proof (throwaway). Test records only; never real data.
// A remote MCP server over Streamable HTTP (JSON responses), for Claude custom connectors.
// Runs on Cloudflare Workers with a D1 (SQLite) database, or locally with `npx wrangler dev`.
// Access: the URL path must contain the secret MCP_TOKEN (set with `wrangler secret put MCP_TOKEN`).

const PROTOCOL = '2025-06-18';
const now = () => new Date().toISOString();
const TOOLS = [
  { name: 'jarvis_overview', description: "Jarvis (TEST data only): today's open tasks, how many are done, and the last notes. Use it first when he asks what's on, what's next or how the day looks.",
    inputSchema: { type: 'object', properties: {}, additionalProperties: false }, annotations: { readOnlyHint: true, title: 'Jarvis overview (test)' } },
  { name: 'jarvis_search', description: 'Jarvis (TEST data only): find tasks or notes whose text contains the words.',
    inputSchema: { type: 'object', properties: { q: { type: 'string', description: 'Words to look for' } }, required: ['q'], additionalProperties: false }, annotations: { readOnlyHint: true, title: 'Search Jarvis (test)' } },
  { name: 'jarvis_add_task', description: 'Jarvis (TEST data only): add a task. Say back what was added.',
    inputSchema: { type: 'object', properties: { title: { type: 'string' }, due: { type: 'string', description: 'YYYY-MM-DD, only if he gave a date' } }, required: ['title'], additionalProperties: false }, annotations: { title: 'Add a Jarvis task (test)' } },
  { name: 'jarvis_done', description: 'Jarvis (TEST data only): mark a task done, by its id or by words from its title.',
    inputSchema: { type: 'object', properties: { id: { type: 'string' }, title: { type: 'string' } }, additionalProperties: false }, annotations: { title: 'Mark a Jarvis task done (test)' } },
];
const INSTRUCTIONS = 'This is a TEST copy of Jarvis, Nimish\'s planner, with made-up records. Call him sir. Use 12-hour times. Never invent tasks or dates. Keep answers short; this is often used by voice.';

const SEED = [
  ['Buy printer paper for the centre', null], ['Call the landlord about the heater', '2026-12-04'], ['Plan the January timetable', null],
  ['Order the vanity light', '2026-12-03'], ['Reply to the new enquiry from the website', null], ['Back up the laptop', null],
  ['Book the car service', '2026-12-10'], ['Draft the December newsletter', null], ['Renew the domain name', '2026-12-15'],
  ['Pick up dry cleaning', null], ['Sort the receipts folder', null], ['Write the teacher onboarding checklist', null],
  ['Fix the squeaky door at the centre', null], ['Gym: 30 minutes', null], ['Prepare the parent survey', null],
  ['Test the new projector', null], ['Clean the whiteboards', null], ['Update the price sheet', null],
];

async function seed(db) {
  const r = await db.prepare('SELECT COUNT(*) AS n FROM docs').first();
  if (r && r.n > 0) return;
  const st = [];
  SEED.forEach(([t, due], i) => st.push(db.prepare('INSERT INTO docs (col,id,json,version,updated_at) VALUES (?,?,?,?,?)')
    .bind('tasks', 'test' + String(i + 1).padStart(2, '0'), JSON.stringify({ t, due, s: i % 6 === 5 ? 'done' : 'ready', test: true }), 1, now())));
  st.push(db.prepare('INSERT INTO docs (col,id,json,version,updated_at) VALUES (?,?,?,?,?)').bind('notes', 'n1', JSON.stringify({ text: 'Test note: this is a throwaway copy.', at: now() }), 1, now()));
  st.push(db.prepare('INSERT INTO docs (col,id,json,version,updated_at) VALUES (?,?,?,?,?)').bind('notes', 'n2', JSON.stringify({ text: 'Test note: Jarvis records are not here.', at: now() }), 1, now()));
  await db.batch(st);
}
async function all(db, col) { const { results } = await db.prepare('SELECT id,json,version FROM docs WHERE col=?').bind(col).all(); return results.map(r => ({ id: r.id, v: r.version, ...JSON.parse(r.json) })); }
async function put(db, col, id, data, version) {
  await db.batch([db.prepare('INSERT INTO docs (col,id,json,version,updated_at) VALUES (?,?,?,?,?) ON CONFLICT(col,id) DO UPDATE SET json=excluded.json, version=docs.version+1, updated_at=excluded.updated_at')
    .bind(col, id, JSON.stringify(data), version || 1, now()), db.prepare('INSERT INTO changes (col,id,at) VALUES (?,?,?)').bind(col, id, now())]);
}

async function callTool(env, name, a) {
  const db = env.DB; await seed(db);
  const tasks = await all(db, 'tasks');
  if (name === 'jarvis_overview') {
    const open = tasks.filter(t => t.s !== 'done'), notes = await all(db, 'notes');
    return { open: open.map(t => ({ id: t.id, title: t.t, due: t.due })), done: tasks.length - open.length, notes: notes.slice(-3).map(n => n.text), test: true };
  }
  if (name === 'jarvis_search') {
    const q = String(a.q || '').toLowerCase().split(/\s+/).filter(Boolean);
    return { tasks: tasks.filter(t => q.every(w => t.t.toLowerCase().includes(w))).map(t => ({ id: t.id, title: t.t, status: t.s, due: t.due })), test: true };
  }
  if (name === 'jarvis_add_task') {
    const title = String(a.title || '').trim().slice(0, 200); if (!title) throw new Error('A title is needed.');
    if (tasks.some(t => t.s !== 'done' && t.t.toLowerCase() === title.toLowerCase())) return { added: false, reason: 'That task is already on the list.' };
    const id = 'add' + Date.now().toString(36); const due = /^\d{4}-\d{2}-\d{2}$/.test(a.due || '') ? a.due : null;
    await put(db, 'tasks', id, { t: title, due, s: 'ready', test: true, at: now() }); return { added: true, id, title, due };
  }
  if (name === 'jarvis_done') {
    let t = a.id ? tasks.find(x => x.id === a.id) : null;
    if (!t && a.title) { const q = String(a.title).toLowerCase(); const m = tasks.filter(x => x.s !== 'done' && x.t.toLowerCase().includes(q)); if (m.length > 1) return { done: false, reason: 'More than one task matches', matches: m.map(x => x.t) }; t = m[0]; }
    if (!t) return { done: false, reason: 'No open task matches.' };
    const { id, v, ...rest } = t; await put(db, 'tasks', id, { ...rest, s: 'done', doneAt: now() }); return { done: true, id, title: t.t };
  }
  throw new Error('Unknown tool: ' + name);
}

async function rpc(env, m) {
  const res = (result) => ({ jsonrpc: '2.0', id: m.id, result }), err = (code, message) => ({ jsonrpc: '2.0', id: m.id, error: { code, message } });
  if (m.method === 'initialize') return res({ protocolVersion: (m.params && m.params.protocolVersion) || PROTOCOL, capabilities: { tools: { listChanged: false } }, serverInfo: { name: 'jarvis-test', version: '0.1.0' }, instructions: INSTRUCTIONS });
  if (m.method === 'ping') return res({});
  if (m.method === 'tools/list') return res({ tools: TOOLS });
  if (m.method === 'tools/call') {
    const t0 = Date.now();
    try { const out = await callTool(env, m.params.name, m.params.arguments || {}); out.ms = Date.now() - t0; return res({ content: [{ type: 'text', text: JSON.stringify(out) }], structuredContent: out }); }
    catch (e) { return res({ content: [{ type: 'text', text: String(e.message || e) }], isError: true }); }
  }
  if (m.id === undefined) return null; // notification
  return err(-32601, 'Method not found: ' + m.method);
}

export default {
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
