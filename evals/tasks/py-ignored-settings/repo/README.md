# Settings

Settings come from three places. The last one wins:

1. the defaults in `app/settings.py`
2. the settings file (JSON). `null` means: use the default
3. environment variables, such as `APP_RETRIES` or `APP_HTTP_TIMEOUT`. An empty variable counts as not set

Run the tests with `python3 -m pytest -q`.
