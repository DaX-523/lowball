---
title: Split bills are a cent short
kind: bug
language: python
test: python3 -m pytest -q
---
When three people split a bill of 100.00, each pays 33.33 and one cent is never paid, so the bill stays open. With other amounts we sometimes collect a cent too much.

The shares must always add up to the bill. Round every share down to whole cents. Then give the cents that are left, one each, to the people who lost the most by rounding down. If two people lost the same, the one who comes first in the list gets the cent.
