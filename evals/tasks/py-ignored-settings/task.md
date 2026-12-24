---
title: Settings that are 0 or false are ignored
kind: bug
language: python
test: python3 -m pytest -q
---
`retries: 0` and `cache: false` in the settings file do nothing. The app still uses the defaults, 3 and true. An empty `prefix` has the same problem.

Environment variables are wrong in another way: `APP_CACHE=false` turns the cache on.

For true-or-false settings, the variable can be `true`, `1`, `yes` or `on`, and `false`, `0`, `no` or `off`, in capital letters or not. Anything else must raise a `SettingsError` that names the variable.
