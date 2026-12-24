---
title: Reminders that repeat every month
kind: feature
language: python
test: python3 -m pytest -q
---
Reminders can repeat every day or every week. Add `"month"`, for rent and other monthly bills.

- A monthly reminder comes on the same day of the month as its first date.
- If a month does not have that day, it comes on the last day of that month. A reminder that starts on 31 January comes on 28 February (29 in a leap year), then on 31 March, then on 30 April.
- `interval` works as it does for days and weeks: `every="month", interval=3` is every third month.
- `until` works as before, and that day is still included.
