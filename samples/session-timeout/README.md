# Sessions

A small in-memory session store for a login service.

- `createStore(config)` makes a store. `config.timeoutMinutes` says how long a session lasts without activity.
- `store.login(user, now)` starts a session and returns its token.
- `store.touch(token, now)` keeps a session alive.
- `store.userFor(token, now)` returns the user, or `null` if the session has expired.

All times are in milliseconds, as `Date.now()` returns them.
