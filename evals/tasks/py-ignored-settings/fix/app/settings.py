class SettingsError(Exception):
    pass


DEFAULTS = {
    "cache": True,
    "retries": 3,
    "prefix": "app-",
    "http": {"timeout": 2.5, "verify": True, "proxies": 1},
}

TRUE = {"true", "1", "yes", "on"}
FALSE = {"false", "0", "no", "off"}


def load_settings(file_values, env, defaults=DEFAULTS, path=()):
    """Merges the defaults, the values from the settings file and the environment."""
    unknown = set(file_values) - set(defaults)
    if unknown:
        raise SettingsError(f"Unknown setting: {'.'.join([*path, sorted(unknown)[0]])}")

    settings = {}
    for key, default in defaults.items():
        value = file_values.get(key)
        if isinstance(default, dict):
            settings[key] = load_settings({} if value is None else value, env, default, (*path, key))
            continue
        # Only null means "use the default". 0, false and an empty text are real values.
        if value is None:
            value = default
        name = "_".join(["APP", *path, key]).upper()
        if env.get(name):
            value = convert(name, env[name], type(default))
        settings[key] = value
    return settings


def convert(name, text, wanted):
    if wanted is bool:
        # bool("false") is True, because the text is not empty.
        word = text.strip().lower()
        if word in TRUE:
            return True
        if word in FALSE:
            return False
        raise SettingsError(f"{name} must be true or false, not {text!r}")
    try:
        return wanted(text)
    except ValueError:
        raise SettingsError(f"{name} must be a {wanted.__name__}, not {text!r}") from None
