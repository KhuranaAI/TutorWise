# Jarvis connector — step 1 proof (throwaway)

A tiny remote MCP server (Cloudflare Worker + D1 SQLite) with four tools and about twenty made-up tasks. No real Jarvis
records. Purpose: measure voice on phone and computer (does it feel right, how many approval prompts, speed), and whether
the HQ page can call a custom connector. Then it is thrown away or replaced by step 2.

Files: `worker.js` (the server), `schema.sql` (one document table + change log, the same shape as the Jarvis database),
`wrangler.toml` (Cloudflare config). Runs on his own machine too: `npx wrangler dev` (home-lab rule).

## Deploy (done from a build session with his Cloudflare API token, or by hand)
1. `npx wrangler d1 create jarvis-test` → put the database_id in wrangler.toml.
2. `npx wrangler d1 execute jarvis-test --remote --file=schema.sql`
3. `npx wrangler secret put MCP_TOKEN` (a long random string; never committed).
4. `npx wrangler deploy` → `https://jarvis-test.<account>.workers.dev`
5. Connector URL for Claude: `https://jarvis-test.<account>.workers.dev/mcp/<MCP_TOKEN>` (keep it private).

## Add it to Claude
Settings → Connectors → Add custom connector → name "Jarvis Test", paste the URL, no OAuth. Then in a chat or in voice:
"Jarvis test: what's on today?", "add a task to buy printer ink", "mark the vanity light done".

## Cost
Cloudflare free plan (no card needed): 100,000 requests a day; this proof uses a few hundred. $0.
