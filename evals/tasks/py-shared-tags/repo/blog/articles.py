"""Articles are plain dictionaries, because they are saved as JSON."""

DEFAULTS = {
    "status": "draft",
    "tags": [],
    "settings": {"comments": True, "share": {"mail": True, "print": False}},
}


class ArticleStore:
    def __init__(self):
        self._articles = {}
        self._next_id = 1

    def create(self, title, **fields):
        unknown = set(fields) - set(DEFAULTS)
        if unknown:
            raise ValueError(f"Unknown fields: {', '.join(sorted(unknown))}")
        article = dict(DEFAULTS)
        article.update(fields)
        return self._save(article, title)

    def duplicate(self, article_id):
        old = self.get(article_id)
        article = old.copy()
        article["status"] = "draft"
        return self._save(article, f"Copy of {old['title']}")

    def get(self, article_id):
        return self._articles[article_id]

    def add_tag(self, article_id, tag):
        tags = self.get(article_id)["tags"]
        if tag not in tags:
            tags.append(tag)

    def _save(self, article, title):
        article["id"] = self._next_id
        article["title"] = title
        self._articles[article["id"]] = article
        self._next_id += 1
        return article
