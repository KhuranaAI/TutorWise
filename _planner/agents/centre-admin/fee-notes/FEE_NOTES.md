# Fee note rules (from the owner's own instructions, 2026-11-29)

Source of numbers: the owner's fee spreadsheet tab for the month and the billing ledger. They must agree; if they do not,
ask. Never invent a charge, credit, payment, rate or attendance record. Never silently settle a conflict.

## Format (WhatsApp, no emojis, plain student names, only the lines that apply)

Order of every note: greeting, the month's notice, makeup hours owed, the money, the schedule, payment line, closing.
Greeting: ONE greeting for every family in a month, changed each month (e.g. "Hello, happy December!").

Every note (his November note is the model):
```
Hi <parent first name, if on file>, <this month's greeting>! Here's <Student>'s fee breakdown for <Month>.

*<Notice title>:* <the month's notice, key dates in *bold*>

<Subscription and quarterly plans only, in a month with closures or a short week: one line reassuring them the
 month still has its full 4 weeks of lessons, e.g. "Your subscription still includes a full *4 weeks* of lessons in
 December; any lesson that falls in the short week will be made up.">

*Makeup lessons owed: <n> hours* (we will book these with you)        (only if positive; always this plural wording)

*<Student> – <Month> Fee Note*
*Period: <first lesson date> – <last lesson date>, <year>*

<hours> hours × $<rate> = $<amount>            (hourly: hours × rate, never "lessons × hours")
Monthly subscription: $<fee>                   (subscription instead)
Supply fee: $<supply>
<Month> credit (<n> lessons): -$<x>            (each credit on its own line, saying what it is for)

*<Earlier month> balance (unpaid):*            (own subsection, only if an earlier month is unpaid)
<hours> hours <attended, if rebilled> × $<rate> = $<amount>
Supply fee: $<supply>
<Month> credit (<n> lessons): -$<x>
*<Earlier month> balance: $<x>*

*Total Due: $<total>*                         (this month + earlier balance)

*<Student>'s weekly schedule:*
Monday → 5:00–6:00 PM
Thursday → 5:00–6:00 PM

Payment can be made by cash or e-transfer to <the centre's e-transfer address>

Please let me know if there are any questions or concerns.
```
Bold (single asterisks, WhatsApp) every key detail: notice title and dates, makeup hours, the note title, the period,
the total, schedule headings. Siblings: one note, each child's lines labelled with their name, one *Total Due*.
Parent first name comes from the admin portal's parent record; if none, "Hi," and list it as missing in the run summary.
The greeting is the same for every family in a month and changes each month.
Extra hours are itemized at the agreed rate. A quarterly plan names the quarter.
A revision is always the complete message.

## Rules
- Every correction the owner makes while reviewing notes becomes a rule in this file, so he never has to repeat it.
- Makeup lessons owed (positive balance) go on every note, whatever the plan.
- Extra hours (negative makeup balance: the student did more hours than their plan covers) are billed. Hourly plans:
  at their hourly rate. Monthly and quarterly plans: at the plan's hourly equivalent, rounded up to the next dollar
  (monthly fee ÷ hours per month; e.g. $450 for 8 h = $56.25, billed $57/h). On the note, under the subscription
  line: "Extra hours (<month>): <n> hour(s) × $<rate> = $<x>". Add the charge to the current month (`add_charge`
  tuition with hours, dry run, his yes). Tell the Makeup Balance helper those hours are settled.
- Standing discounts on record: one quarterly student keeps 10% off, worked as 2 × the 2-a-week quarterly price
  for 4 hours a week. Show it as "Quarterly subscription (4 hours/week): $<full>" then "Discount (10%): -$<x>".
- Registration $65 (once, only if unpaid), assessment $35 (only when applicable), supplies $10 a month unless the
  student has an exception. Never add a fee he has not authorized.
- No family has a sibling discount at present. Sibling discount 5% only where agreed; it applies to tuition, before supply fees; show original, discount, final.
  Never carry a one-time discount forward.
- A pending makeup is not money. Deduct only an established credit; say how many makeup lessons remain if any.
  Never double-count a makeup or a credit. A previous balance is a line in the note, never a new charge.
- Subscriptions are not recalculated from attendance unless he asks for a prorated amount.
- A fee note is not a receipt; never mark paid without a confirmed payment.
- Verify before saving: period, hours, rate, extras, no duplicate one-time fees, supply fee, discounts, credits and
  balances, each child's total, grand total = sum. Use the tool's ledger check.

Spelling: "center", not "centre", in anything parents read. Times in 12-hour format with PM/AM.
A student with no fixed slot: "Flexible, <n> hours per week". A student he has marked as having no weekly schedule
(a standing instruction in Jarvis `instr`, e.g. "<student> has no weekly schedule"): leave the schedule section off.
He adds or removes these himself from the agent's Talk tab; always read `instr` before drafting.

## Rebilling a month for hours attended
When he decides a student pays only for hours attended (illness, family trouble, too many missed to make up), the
earlier month is rebilled, not credited: void that month's tuition charge and add one for the hours attended (billing
`void_entry` + `add_charge`, dry run first, his yes). The note then shows that month in its own subsection with the
attended hours, and no makeups for those lessons. Tell the Makeup Balance agent the hours are settled.

## Discretionary credits
He sometimes credits missed lessons instead of making them up (illness, family trouble, too many to make up). Only he
decides this; the agent may suggest it as a question when a student's missed hours are unusually high. When he does:
- Add the credit to the month the lessons were missed (billing `add_charge` type credit, dry run first, his yes).
- The note shows it as its own line: "<Month> credit (<n> lessons): -$<x>", next to the "<Month> balance" line if
  that month is unpaid.
- A credit settles the makeups: when he credits a student's missed lessons, no makeup line goes on the note; the Makeup Balance agent adjusts the balance, not this one.
The note must read clearly to a parent with no explanation from him.

## Notices
Some months carry a notice on every note (holidays, long weekends, closures). It goes at the TOP, right after the
greeting, as one short general paragraph; families affected by a short week are told makeups will be arranged, not named one by one.
The notice for each month comes from him (ask in the last week of the month if none is given).
