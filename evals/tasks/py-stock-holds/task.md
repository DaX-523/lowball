---
title: Hold stock while a customer pays
kind: feature
language: python
test: python3 -m pytest -q
---
Customers pay for things that someone else buys in the same minute. Add holds to `Stock` in `shop/stock.py`:

- `hold(sku, quantity, minutes)` sets items aside and gives back an id for the hold. It raises `NotEnoughStock` if fewer are available.
- `available(sku)` is what can still be sold: the count without everything that is on hold.
- `confirm(hold_id)` sells the items: they leave the stock and the hold is gone.
- `release(hold_id)` ends the hold and the items are available again.
- A hold ends by itself when its minutes are over. From that moment on, its items are available again.
- `confirm` and `release` raise `UnknownHold` for a hold that has ended or never existed.

`remove` must not take items that are on hold. `count` stays what is on the shelf, with held items. A quantity or a time that is not above 0 raises `ValueError`. Use the clock that `Stock` already gets.
