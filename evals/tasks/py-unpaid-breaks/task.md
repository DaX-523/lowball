---
title: Shifts with an unpaid break
kind: feature
language: python
test: python3 -m pytest -q
base: rota
needsTests: yes
---
Long shifts have a break that we do not pay. Add it:

- A `Shift` gets the field `break_minutes`. It is 0 if nobody says otherwise. A break below 0, or one that is as long as the shift or longer, is a `RotaError`.
- `shift.paid_minutes` is the length of the shift without the break. `shift.minutes` stays as it is, and so do the rules and the plan on the wall.
- The normal rate is paid for the paid minutes only, and `minutes` on a payslip counts those. The extra for late hours, Sundays and holidays does not change: it is paid for the whole shift, as if there was no break.
- The forecast costs the same as the payroll will pay, give or take a cent for rounding.
- In CSV files the column is called `Break`, in minutes. A file can leave it out. A cell that is not a whole number is a `RotaError`.

A break is a normal part of a shift, so it has to be there wherever the other fields of a shift are. Files that were saved before this still have to load.
