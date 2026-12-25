---
title: Reports are wrong when values are missing
kind: bug
language: python
test: python3 -m pytest -q
base: query
---
Some of our players have no age and no team yet, so those cells are NULL. The README says how NULL works, but several reports do not follow it:

- `SELECT name FROM players WHERE NOT team = 1` also shows players without a team. So do `team <> 1` inside a `NOT`, and `team NOT IN (1, NULL)`, which should show nobody at all. `age BETWEEN 20 AND 30` shows players without an age, when there is no index on `age`.
- `COUNT(age)` counts players without an age, `AVG(age)` is too low because of them, and `MIN(age)` is NULL.
- Since we have an index on `age`, `WHERE age < 30` shows players without an age too. Without the index it does not.
- If we join two tables on `a.city = b.city`, the rows without a city are joined with each other.

There are several causes, in different files. Whatever the README says about NULL has to be true at the end, with and without an index, and with and without the optimizer.
