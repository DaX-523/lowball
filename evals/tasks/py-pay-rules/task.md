---
title: Put the rules for extra pay in one place
kind: refactor
language: python
test: python3 -m pytest -q
base: rota
---
When late hours, Sundays and holidays pay more, and how much, is written down three times: in `rota/payroll.py`, `rota/forecast.py` and `rota/report.py`. Last year we changed only two of them. Change this:

- `rota/rates.py` has the list `RULES`. Each entry is a `Rule(name, percent, applies)`, where `applies(moment)` says if the minute that starts at this `datetime` gets the extra. The names are `evening`, `night`, `sunday` and `holiday`, in this order.
- `rates.best(moment)` returns the rule with the highest percent that applies, or `None`.
- The payroll, the forecast and the office table use these rules and know none themselves. If somebody appends a rule to `RULES`, or takes one out, all three have to follow without any other change. The office table then has a column for each rule, after `normal` and in the order of the list.

Everything else stays exactly the same: every amount, every table, and the functions that the tests use.
