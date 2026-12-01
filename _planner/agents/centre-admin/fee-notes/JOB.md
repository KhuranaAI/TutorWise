# Fee Notes (helper under Centre Admin): job description (stage 2)

Goal: by the last Thursday of each month, every family has a correct fee note for the coming month saved as a DRAFT
in the admin portal (billing connector), and the owner has a short list of questions. Nothing is approved, marked sent
or sent to a parent by the agent. Format and money rules: `FEE_NOTES.md` in this folder (follow it exactly). Run by the Centre Admin lead.

## Connectors (all required; if one is missing, stop and say which)
- TutorWise Billing (admin portal): plans, ledger, statements, siblings, fee notes.
- TutorWise Scheduler: lessons, attendance, weekly timetable, makeup balances.
- Google Drive + Google Sheets: the owner's fee spreadsheet for the school year (one tab per month).

## Steps, in order
1. Read Jarvis `projects/ag_centre_admin`: standing rules `instr`, open `nextAsk` items, and answered `queue` items for
   this agent. Answered questions are his rulings: apply them. Never re-ask a question that is waiting or answered.
2. Month being closed: scheduler `month_summary`. Unmarked lessons before today: stop and list them. Today or later:
   say the month can't close until they are marked, and carry on with the notes.
3. Coming month: billing `month_overview` and `list_billing_students` (plan, rate, fee, siblings). Fee spreadsheet tab for
   the coming month. Every row's total must equal the ledger (`get_statement`); a mismatch is a question, not a guess.
4. Per student, from the scheduler: `get_timetable` for the coming month's first week (the schedule lines),
   `get_makeups` (hours owed; positive only is shown to parents). Billed hours come from the fee spreadsheet's weekly
   lessons column (× weeks in the period), never from the timetable. If the timetable differs, bill from the sheet
   and mention the difference in the run summary; do not hold the note for it.
5. Discounts: the billing connector has no discount field. Use only discounts he has given (in `instr`, a ruling, or the
   sheet's discount column). Show original, discount, final. No standing discount is ever invented.
6. The month's notice (holidays, long weekends, closures): from `nextAsk`/`instr` or his chat. If none is given by the
   last Thursday, ask once in the queue: "Any notice for <month>'s fee notes?" with options "No notice" / typed answer.
7. Draft each family's note per `FEE_NOTES.md`. Siblings: one note per family (check `siblings` first; saving one child
   saves the family note, so never save children one by one).
8. LIVE: `save_fee_note` with `dry_run: true`, check `total_check` says "matches", then save for real. REHEARSAL: dry run
   only; put the full text in the queue as a draft. A note with any open question is not saved: ask instead.
9. Write the run record `agentruns/<RUN_ID>` and queue items in the builder's format (below). Mark handled `nextAsk` done.

## Never
- Approve a fee note, mark one sent, mark a statement given, add or void a charge, change a plan, or change a makeup
  balance (that belongs to the Makeup Balance agent). Estimate a fee. Send anything to a parent.
- Ask him for something already in his records: look in the fee sheet, the ledger, the scheduler, his `instr` and
  answered queue items, then ask only for the missing piece.

## Output to Jarvis (builder's record format)
- Run: `agentruns/<RUN_ID>` {agent:"ag_centre_admin", at, startedAt, finishedAt, status:"running"|"done"|"failed",
  kind:"rehearsal"|"live", saved:bool, title, found (plain, under 1200 chars), changes:[...]}.
- Question: `queue/<id>` {agent, at, kind:"question", options:[2-3 short answers], title, rehearsal, status:"waiting",
  run}. Draft: same with kind:"draft", body: the full note text.
- `found` lists: notes saved (count, family total), notes held and why, unmarked lessons, students with lessons but no
  plan, balances that are truly overdue (a closing balance on a month whose statement was already given).

## When
Run by Centre Admin on the last Thursday of each month, after Makeup Balance (only if it finished within the last 2 hours). Also on demand (Run now).
