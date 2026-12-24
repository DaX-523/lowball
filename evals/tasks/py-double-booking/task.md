---
title: Two meetings in the same room at the same time
kind: bug
language: python
test: python3 -m pytest -q
---
Someone booked the big room from 9:00 to 17:00 although there was already a meeting from 10:00 to 11:00. Both were confirmed.

Two meetings in one room must never overlap, no matter how they got there. Meetings right after each other, such as 10:00 to 11:00 and 11:00 to 12:00, are fine and must stay possible.
