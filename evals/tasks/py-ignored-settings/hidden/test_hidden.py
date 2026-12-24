import pytest

from app.settings import DEFAULTS, SettingsError, load_settings


def test_zero_false_and_empty_in_the_file_are_used():
    settings = load_settings({"retries": 0, "cache": False, "prefix": ""}, {})
    assert settings["retries"] == 0
    assert settings["cache"] is False
    assert settings["prefix"] == ""


def test_the_same_in_a_section():
    settings = load_settings({"http": {"timeout": 0, "verify": False, "proxies": 0}}, {})
    assert settings["http"] == {"timeout": 0, "verify": False, "proxies": 0}


def test_null_still_means_the_default():
    assert load_settings({"retries": None, "cache": None, "http": None}, {}) == DEFAULTS
    assert load_settings({"http": {"verify": None}}, {})["http"]["verify"] is True


@pytest.mark.parametrize("text", ["false", "0", "no", "off", "FALSE", "No"])
def test_the_environment_can_turn_things_off(text):
    settings = load_settings({"cache": True}, {"APP_CACHE": text, "APP_HTTP_VERIFY": text})
    assert settings["cache"] is False
    assert settings["http"]["verify"] is False


@pytest.mark.parametrize("text", ["true", "1", "yes", "on", "On"])
def test_the_environment_can_turn_things_on(text):
    assert load_settings({"cache": False}, {"APP_CACHE": text})["cache"] is True


def test_other_words_are_refused():
    with pytest.raises(SettingsError, match="APP_CACHE"):
        load_settings({}, {"APP_CACHE": "maybe"})
    with pytest.raises(SettingsError, match="APP_HTTP_VERIFY"):
        load_settings({}, {"APP_HTTP_VERIFY": "2"})


def test_an_empty_variable_is_not_set():
    assert load_settings({"cache": False, "retries": 0}, {"APP_CACHE": "", "APP_RETRIES": ""})["cache"] is False


def test_numbers_from_the_environment():
    settings = load_settings({"retries": 5}, {"APP_RETRIES": "0", "APP_HTTP_TIMEOUT": "0.5"})
    assert settings["retries"] == 0
    assert settings["http"]["timeout"] == 0.5
