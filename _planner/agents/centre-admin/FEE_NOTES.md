# Fee note rules (from the owner's own instructions, 2026-11-29)

Source of numbers: the owner's fee spreadsheet tab for the month and the billing ledger. They must agree; if they do not,
ask. Never invent a charge, credit, payment, rate or attendance record. Never silently settle a conflict.

## Format (WhatsApp, no emojis, plain student names, only the lines that apply)

Order of every note: greeting, the month's notice, makeup hours owed, the money, the schedule, payment line, closing.
Greeting: ONE greeting for every family in a month, changed each month (e.g. "Hello, happy December!").

Hourly:
```
<This month's greeting>

*<Notice title>:* <the month's notice, if any>

Makeup lessons owed: <n> hours (we will book these with you)      (only if the balance is positive)

For the period of <first lesson date> – <last lesson date> (<n> weeks):

<Student>
- <lessons> lessons × <hours per lesson> hours = <hours> hours
- <hours> hours × $<rate>/hr = $<amount>
- Supply fee: $<supply>
- Previous credit: -$<x>            (or "Balance owed from <month>: $<x>")

*Total: $<total>*

<Student>'s schedule:
Monday → 5:00–6:00 PM
Thursday → 5:00–6:00 PM
(<makeup lesson date and time>, if one is booked)

Payment can be made by cash or e-transfer to <the centre's e-transfer address>

Please let me know if there are any questions or concerns.
```
Subscription: "For <Month Year>:" then "- Monthly subscription: $<fee>", extra hours itemized at the agreed rate,
supply fee and credits as separate lines. A quarterly plan names the quarter.
Siblings (paired in billing): one note per family, each child listed with their own *Total*, then *Grand Total*.
A revision is always the complete message.

## Rules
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
A student with no fixed slot: "Flexible, <n> hours per week".

## Discretionary credits
He sometimes credits missed lessons instead of making them up (illness, family trouble, too many to make up). Only he
decides this; the agent may suggest it as a question when a student's missed hours are unusually high. When he does:
- Add the credit to the month the lessons were missed (billing `add_charge` type credit, dry run first, his yes).
- If that month is unpaid, the note shows that month as billed for lessons attended only
  ("November: 6 lessons attended × 1 hour × $35 = $210"), with one short plain line on what was done
  ("The 4 missed lessons in November have been credited."). If it was paid, show it as "Credit: -$<x>".
- Those hours are then not owed as makeups; the Makeup Balance agent adjusts the balance, not this one.
The note must read clearly to a parent with no explanation from him.

## Notices
Some months carry a notice on every note (holidays, long weekends, closures). It goes at the TOP, right after the
greeting, as one short general paragraph; families affected by a short week are told makeups will be arranged, not named one by one.
The notice for each month comes from him (ask in the last week of the month if none is given).
