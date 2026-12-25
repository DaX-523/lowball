---
title: Add --json and --slow to the log report
kind: feature
language: typescript
test: npm test
---
Add two options to the command line tool in `src/cli.ts`. They can stand before or after the file name, and can be used together.

- `--json` prints a JSON array instead of the table: `[{ "path": "/", "requests": 2, "averageMs": 15 }]`, in the same order as the table. `averageMs` is rounded, as in the table.
- `--slow <ms>` only shows paths with an average of at least that many milliseconds. It compares the exact average, not the rounded one that we print.

Mistakes go to stderr with exit code 2, and nothing goes to stdout:

- `Unknown option --foo`
- `--slow needs a number` if the number is missing or is not a number from 0 up

Without the new options the output must stay exactly as it is.
