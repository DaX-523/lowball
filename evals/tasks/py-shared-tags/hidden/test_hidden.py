from blog.articles import DEFAULTS, ArticleStore


def test_new_articles_do_not_share_tags():
    store = ArticleStore()
    first, second = store.create("One"), store.create("Two")
    store.add_tag(first["id"], "news")
    third = store.create("Three")
    assert store.get(first["id"])["tags"] == ["news"]
    assert second["tags"] == [] and third["tags"] == []


def test_new_articles_do_not_share_settings():
    store = ArticleStore()
    first = store.create("One")
    first["settings"]["comments"] = False
    first["settings"]["share"]["print"] = True
    second = store.create("Two")
    assert second["settings"] == {"comments": True, "share": {"mail": True, "print": False}}


def test_a_duplicate_is_independent():
    store = ArticleStore()
    first = store.create("One", tags=["a"])
    copy = store.duplicate(first["id"])
    store.add_tag(copy["id"], "b")
    copy["settings"]["share"]["mail"] = False
    assert store.get(first["id"])["tags"] == ["a"]
    assert store.get(first["id"])["settings"]["share"]["mail"] is True
    store.add_tag(first["id"], "c")
    assert store.get(copy["id"])["tags"] == ["a", "b"]


def test_a_duplicate_has_the_same_content():
    store = ArticleStore()
    first = store.create("One", status="published", tags=["a"])
    first["settings"]["comments"] = False
    copy = store.duplicate(first["id"])
    assert (copy["title"], copy["status"], copy["tags"]) == ("Copy of One", "draft", ["a"])
    assert copy["settings"]["comments"] is False
    assert copy["id"] != first["id"]


def test_two_articles_made_with_the_same_list():
    store = ArticleStore()
    tags = ["a"]
    first, second = store.create("One", tags=tags), store.create("Two", tags=tags)
    store.add_tag(first["id"], "b")
    assert second["tags"] == ["a"]


def test_the_defaults_never_change():
    store = ArticleStore()
    store.add_tag(store.create("One")["id"], "x")
    assert DEFAULTS["tags"] == []


def test_a_change_to_a_stored_article_is_kept():
    store = ArticleStore()
    article = store.create("One")
    store.add_tag(article["id"], "a")
    store.add_tag(article["id"], "a")
    assert store.get(article["id"])["tags"] == ["a"]
