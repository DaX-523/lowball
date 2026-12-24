---
title: Make it easy to add a carrier
kind: refactor
language: python
test: python3 -m pytest -q
---
To add a carrier, we have to change three functions in `shipping/shipping.py`, and we always forget one. Change this:

- Each carrier becomes one object with the methods `cost(kg, country)`, `days(country)` and `label(order_id)`.
- `shipping/carriers.py` keeps them in a dictionary called `CARRIERS`, by name in small letters.
- `register(name, carrier)`, in the same file, adds one. After that, `cost`, `days` and `label` in `shipping/shipping.py` must work for it without any other change.

`shipping/shipping.py` must not name any carrier after that. What the three functions return, and the errors they raise, must stay exactly the same for the carriers we have.
