import pytest

from blog.articles import ArticleStore


def test_create_uses_the_defaults():
    article = ArticleStore().create("Hello", status="published")
    assert article["status"] == "published"
    assert article["settings"]["comments"] is True


def test_duplicate_is_a_draft():
    store = ArticleStore()
    first = store.create("Hello", status="published", tags=["news"])
    copy = store.duplicate(first["id"])
    assert copy["title"] == "Copy of Hello"
    assert copy["status"] == "draft"
    assert copy["tags"] == ["news"]


def test_unknown_fields_are_refused():
    with pytest.raises(ValueError, match="Unknown fields: colour"):
        ArticleStore().create("Hello", colour="red")
