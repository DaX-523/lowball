---
title: Add the operator ??
kind: feature
language: typescript
test: npm test
base: formula
needsTests: yes
---
People write `IFERROR(A1, 0)` and `IF(ISBLANK(A1), 0, A1)` all the time. Add an operator for both: `A1 ?? 0` gives the left side, or the right side if the left side is empty or an error.

- An empty text is a value, so `"" ?? 1` gives the empty text. So are 0 and FALSE.
- An error on the right side only matters when the right side is used. If both sides are errors, the result is the one on the right.
- `??` binds weaker than every other operator, and several of them go from left to right: `A1 ?? B1 + 1 ?? 0` is `(A1 ?? (B1 + 1)) ?? 0`.
- The value can be of any type, so `check` says `any`. A range does not fit on either side, as with the other operators.

It has to work everywhere the other operators do: in cells, in `--eval` and `--tidy`, and in the reference.
