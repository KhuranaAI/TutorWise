# Priorities agent: nightly trail run

What it does each night (11:47 pm, America/Toronto). It writes records only, sends nothing and spends nothing.

1. Reads `projects` in the Jarvis database. It only uses projects whose `src.ok` is true, meaning he confirmed the sources once.
2. For each confirmed project:
   - **Code folders (`src.git`):** reads `git log --since=<last run> -- <folder>` in the TutorWise repo. It writes one trail entry per day of commits: `{proj, date, text:"Built: <plain summary>", src:"git", ref:"<date>:<proj>", auto:true}`.
   - **Building chats (`src.chats`):** finds sessions with those titles (list_sessions) and reads what happened since the last run (list_events, kinds user/assistant/result). It writes one entry per chat per day: `{src:"chat", ref:"<chat title>:<date>", text:"<chat title>: <what got done>"}`.
3. It skips any entry whose `ref` is already in `projlog`, including entries he hid (`hidden:true`). It never overwrites an entry he edited (`auto:false`).
4. It updates `projects/<id>.last` to the newest entry's date.
5. It records the run in `agentruns`: kind "trail", with a one-line title and counts.

The app already covers the rest by itself:
- Finished tasks go on the trail within minutes (trail keeper).
- Voice "I did" items are synced as done tasks, so they go on the trail too.
- Filing rules, the idea filter and the "this or that?" priority question run in the app.

Privacy: trail text lives only in the Jarvis database. Nothing from it is written to this repo.
