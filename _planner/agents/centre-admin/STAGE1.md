# Centre Admin agent, stage 1 notes (by hand)

Job: month end for the tutoring centre. Check every lesson is marked and stop with a list if any are not; total the
billable hours per student; prepare each statement; flag anything unusual. Nothing is saved or given to a parent
without the owner's approval. A weekly job (unmarked lessons, makeups owed, free slots, a drafted message per parent)
is added once month end works.

## Session 1: read-only pass, 2026-11-27 (a Friday, last teaching day of the billing month)

Connectors: the scheduler (lessons and attendance) and billing (plans, charges, payments, statements).

Steps taken, in order:
1. Scheduler `month_summary` for the month. It lists the weeks that belong to the month (a week belongs to the month of
   its Wednesday) and, per student, lessons scheduled, attended, missed with and without credit, unmarked, billable
   hours and the makeup balance.
2. Billing `list_billing_students`: each student's plan (hourly, monthly, quarterly), rate or fee, and current balance.
3. Billing `month_overview` for the month being closed and for the month after it.

Checks, and what each one caught:
- **Unmarked lessons.** The only unmarked lessons were the ones on today's date that had not been taught yet. Rule for
  the skill: split unmarked lessons into "before today" (a real gap: stop and list them) and "today or later" (not a
  gap yet; say the month cannot be closed until they are marked).
- **Which month a charge belongs to.** The centre bills in advance: a month's charges are entered and its statements
  given in the first days of that month. The next month's charges were already in the ledger while the current month
  was still running. Rule: month end verifies charges that already exist before it generates anything; `generate_month`
  is only for students whose charge is missing, and only after a dry run.
- **"Balance" is not "overdue".** A student's current balance includes next month's advance charge. Rule: never report
  a balance as money owed without splitting it by month with `month_overview`; overdue means a closing balance on a
  month whose statement was already given.
- **Billed hours against delivered hours.** For hourly students the month's charge is rate times planned hours plus the
  supply fee. Delivered (billable) hours from the scheduler can differ from the planned hours that were billed, in both
  directions. Rule: show the difference per student next to the makeup balance and let the owner decide; never adjust a
  charge or a makeup balance to make them match.
- **Students with lessons but no billing plan.** Students marked inactive during the month can still have billable
  hours in it. Rule: list them and ask; do not create a plan or a charge.

Mistakes and near-misses to design out:
- Reading the total "owed to the centre" as a debt figure. Most of it was next month's charges, not yet due.
- Assuming the billing tool's hourly model (bill the hours after they happen) matches how the centre bills (in advance,
  on planned hours). Confirm the basis with the owner before any charge is generated.

Still to do with the owner before stage 2:
- How statements reach parents today, step by step.
- Confirm the billing basis for the coming month (in advance on planned hours, or the past month's delivered hours).
- Walk one statement end to end (`get_statement`, the document link, `mark_statement_given`) in dry-run.
- Close the month once the last day's lessons are marked, and note what changes.

## Session 2: next month's fee notes saved to the admin portal, 2026-11-29

Where things stand: every lesson in the month being closed is marked. The coming month's charges were already in the
ledger. Fee notes are now saved as drafts in the admin portal (billing connector `save_fee_note`) and wait there for his
approval. Nothing was approved, marked sent or sent to a parent.

Steps, in order:
1. Billing `month_overview` for the month being closed and for the next month; scheduler `month_summary` for the month
   being closed.
2. Read his fee spreadsheet (Drive, the current school year's income calculations, one tab per month). **This is the
   source of truth for hours and fees, and its columns are the note format**: lessons per week, total lessons, hourly
   rate, supply fee, additional fees with their note (balance owed, credit, renewal), total due.
3. Check each row's total due against the ledger (`get_statement`). All matched this time.
4. `save_fee_note` per family: dry run on the first one, then saved. Siblings paired in billing get ONE note covering
   all of them, with a subtotal per child and the family total.
5. Students with an open question are held back and asked about, not saved.

Mistakes to design out:
- Read his past chats for the note format before asking him. He had already said where it was and was angry to be
  asked again. Order to look in: the fee spreadsheet's tab for the month, his memory notes in Jarvis, then ask.
- Two siblings were saved one after the other: the second save overwrote the first family note. Rule: check siblings
  first (dry run shows `students`), write one combined note per family, never one per child.
- Earlier rehearsal runs had no billing connector attached and made estimates. Rule: if billing or the scheduler is not
  attached, stop and say so; never estimate fees.
- A previous balance is carried by the ledger. Show it as a line in the note; never add a charge for it.
- Rehearsal runs only ever wrote to the Jarvis queue, so he saw nothing in the portal. He wants every run's notes to show
  up under each student in the portal. Drafts there are safe: they need his approval before anything is sent.

Open: one student's hours for next month (the ledger and sheet still show the full month; he ruled half). One student's
subscription renewal covers part of the month, so that note is $0 with an explanation; confirm that's how he wants it.

### Session 2, corrections from the owner (same day)
- Notes need a friendly, varied greeting; the month's notice goes at the top; each child's weekly schedule goes under
  the money (from the scheduler timetable); makeup hours owed are shown; lessons are written as "lessons × hours".
- Two students are on discounted rates; the admin connector holds no discount field, so the rate must come from him.
- The timetable can disagree with the billed weekly hours; those notes are held and asked about.
- He spells it "center" in anything sent out.
