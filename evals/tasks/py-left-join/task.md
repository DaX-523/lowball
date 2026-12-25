---
title: Add LEFT JOIN
kind: feature
language: python
test: python3 -m pytest -q
base: query
needsTests: yes
---
We can only see teams that have players. Add `LEFT JOIN`, and `LEFT OUTER JOIN`, which means the same:

- Every row of the left side is in the result. If no row of the right side fits, it is there once, and all columns of the right side are NULL.
- `ON` only decides which rows of the right side fit. A row of the left side is never lost because of `ON`, also if the condition is only about the left side.
- `WHERE` comes after the join, so it can remove such rows, or look for them with `IS NULL`.
- It can be mixed with other joins in one statement. They go from left to right.
- `EXPLAIN` shows it as `Left join on ...`.

The rules in the README hold for this too. `left` and `outer` are keywords from now on, so they cannot be names without quotes any more.
