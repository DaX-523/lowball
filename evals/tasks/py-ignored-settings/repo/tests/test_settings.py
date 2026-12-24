import pytest

from app.settings import DEFAULTS, SettingsError, load_settings


def test_uses_the_defaults():
    assert load_settings({}, {}) == DEFAULTS


def test_the_environment_wins():
    settings = load_settings({"retries": 5, "http": {"timeout": 9.0}}, {"APP_RETRIES": "7"})
    assert settings["retries"] == 7
    assert settings["http"] == {"timeout": 9.0, "verify": True, "proxies": 1}


def test_names_what_is_wrong():
    with pytest.raises(SettingsError, match="Unknown setting: http.speed"):
        load_settings({"http": {"speed": 1}}, {})
    with pytest.raises(SettingsError, match="APP_RETRIES must be a int, not 'many'"):
        load_settings({}, {"APP_RETRIES": "many"})
