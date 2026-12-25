---
title: Night shifts are handled wrong in four places
kind: bug
language: python
test: python3 -m pytest -q
base: rota
---
Since the bar is open all night, we have shifts such as 22:00 to 06:00. A shift like that ends on the next day, and so does one that ends at midnight. The plan on the wall and the forecast are right, but these are not:

- **Double work.** Bo works from Monday 22:00 to 06:00. We could still give Bo a shift on Tuesday from 05:00 to 09:00. That has to be an `overlap`, whichever of the two shifts comes first into the plan.
- **Rest.** After that night we could give Bo a shift on Tuesday at 12:00, only 6 hours later. The 11 hours of rest count from the real end of the shift.
- **Pay.** The hours after midnight are paid as if they were on the day before. A shift from Saturday 22:00 to 06:00 has 2 hours at the night rate and 6 hours at the Sunday rate. The same goes for the night before and the night after a public holiday.
- **Phone calendar.** The end of a night shift is before its start.

Shifts that end before midnight are right, and must stay that way.
