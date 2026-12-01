# Jarvis connector (step 2)

Remote MCP server for Claude voice and chat: ten tools (overview, search, add / change / finish tasks, notes, calendar
events, questions and answers, agents waiting). Cloudflare Worker + D1 (SQLite), same document shape as the Jarvis
database, change log for syncing. Step 2 runs on a COPY of his records (loaded once from the artifact database; the
records themselves are never in this repo). HQ still uses its own database; step 3 makes both use one store.

Deploy: as in ../proof/README.md with name `jarvis` and database `jarvis`; secret `MCP_TOKEN`; load the copy with
`wrangler d1 execute jarvis --remote --file=load.sql` (generated from an ArtifactData export, kept outside the repo).
Runs locally with `npx wrangler dev` (home-lab rule).
