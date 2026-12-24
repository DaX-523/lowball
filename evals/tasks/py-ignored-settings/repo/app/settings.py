class SettingsError(Exception):
    pass


DEFAULTS = {
    "cache": True,
    "retries": 3,
    "prefix": "app-",
    "http": {"timeout": 2.5, "verify": True, "proxies": 1},
}


def load_settings(file_values, env, defaults=DEFAULTS, path=()):
    """Merges the defaults, the values from the settings file and the environment."""
    unknown = set(file_values) - set(defaults)
    if unknown:
        raise SettingsError(f"Unknown setting: {'.'.join([*path, sorted(unknown)[0]])}")

    settings = {}
    for key, default in defaults.items():
        if isinstance(default, dict):
            settings[key] = load_settings(file_values.get(key) or {}, env, default, (*path, key))
            continue
        value = file_values.get(key) or default
        name = "_".join(["APP", *path, key]).upper()
        if env.get(name):
            value = convert(name, env[name], type(default))
        settings[key] = value
    return settings


def convert(name, text, wanted):
    try:
        return wanted(text)
    except ValueError:
        raise SettingsError(f"{name} must be a {wanted.__name__}, not {text!r}") from None
