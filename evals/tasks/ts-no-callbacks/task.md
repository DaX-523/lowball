---
title: Replace callbacks with promises
kind: refactor
language: typescript
test: npm test
---
Change `src/users.ts` and `src/dashboard.ts` from callbacks to promises. `src/store.ts` belongs to another team, so leave it as it is.

- `getUser(store, id)` and `getOrders(store, id)` give a promise and take no callback.
- The same goes for `dashboard(store, ids)`.
- Update the tests in `test/` to match.

Nothing else may change: same results in the same order, and the same error messages. Users must still be loaded at the same time and not one after the other, because the dashboard is slow otherwise. The orders of a user are still only asked for once that user is found. The log must still get its line only when everything went well.
