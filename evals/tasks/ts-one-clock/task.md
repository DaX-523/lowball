---
title: Give the depot one clock
kind: refactor
language: typescript
test: npm test
base: depot
---
Five files ask the computer for the time, so nobody can test what happens after 30 days. Change this:

- `new Depot({ now })` takes a function that returns the time in milliseconds. Without it, the depot uses `Date.now`.
- Every time that the depot saves or compares comes from this function: on orders, parcels, returns, stock movements and in the audit log.
- In `src/`, only `src/depot.ts` may still mention `Date.now`, and nothing may call `new Date()` without a time.

Nothing else may change. `Depot` keeps its other options, and the saved file and all messages stay as they are.
