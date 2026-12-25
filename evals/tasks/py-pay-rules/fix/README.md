# Rota

Plans the shifts of a small team: who works when, whether that is allowed, what it costs, and what everybody gets paid. It needs Python 3.11 and nothing else. The tests need pytest.

```
python3 -m pytest -q
python3 -m rota.cli team.json week 2027-03-01
```

## Where things are

| File | What it does |
|---|---|
| `rota/model.py` | People and shifts |
| `rota/timeutil.py`, `rota/holidays.py` | Times, weeks and public holidays |
| `rota/schedule.py` | The plan: add, move, swap and remove shifts |
| `rota/rules.py` | What the law and the contracts allow |
| `rota/absences.py` | Holidays and sick days of people |
| `rota/demand.py`, `rota/planner.py` | How many people we need, and a first draft of a plan |
| `rota/rates.py` | When late hours, Sundays and holidays pay more, and how much |
| `rota/payroll.py` | What people get paid |
| `rota/forecast.py`, `rota/report.py` | What a week will cost, and its hours |
| `rota/templates.py` | A normal week, to start from |
| `rota/fairness.py`, `rota/wishes.py` | Who gets the shifts that nobody likes, and what people would like |
| `rota/swaps.py`, `rota/notify.py` | People swap shifts, and hear about changes |
| `rota/csvio.py`, `rota/calendar_export.py` | Shifts from and to other programs |
| `rota/store.py` | One JSON file with everything |

## Words

- A **day** is a `date`. A **time** is a whole number of minutes since midnight, so 22:00 is 1320.
- **Money** is a whole number of cents.
- A **week** starts on Monday, and its name is the date of that Monday.
- A rule that is broken is a `Problem`, not an exception. Some problems only warn.

## Style

- A module does one thing and has a docstring that says what.
- The schedule is the only place that changes shifts. Everybody else calls it.
- Problems are texts that a manager understands, with names, days and hours.
- Every field of a shift is saved, exported and imported. The tests in `tests/test_files.py` look after that.
