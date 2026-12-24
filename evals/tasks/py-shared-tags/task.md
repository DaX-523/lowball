---
title: A tag on one article shows up on others
kind: bug
language: python
test: python3 -m pytest -q
---
When an editor adds a tag to one article, the tag sometimes shows up on other articles too. It happens with new articles and with articles that were made with "duplicate". The same goes for the settings of an article, such as `settings["comments"]`.

A change to one article must never change another one.
