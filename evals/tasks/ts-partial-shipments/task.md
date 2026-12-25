---
title: Send an order in several parcels
kind: feature
language: typescript
test: npm test
base: depot
needsTests: yes
---
Today everything in an order has to leave in one parcel. The packers want to send a part now and the rest later.

- `shipments.ship(orderId, lines)` takes an optional list of `{ sku, quantity }` and sends only these pieces. Without a list, everything that has not left yet goes into the parcel. The HTTP route stays as it is: it never sends a list.
- There is a new order status, `partly_shipped`. A packed order gets it when a part has left and something is still open. When the last piece has left, the order becomes `shipped`. Calling `ship` for a `partly_shipped` order sends more of it.
- A `partly_shipped` order cannot be cancelled.
- An order becomes `delivered` when everything has left and every parcel has arrived. A parcel can arrive while other pieces are still here. Then the status stays as it is.
- An empty list, a product that is not in the order, a product that is in the list twice, a quantity that is not a whole number above 0, or more pieces than are still open: that is a `DepotError` with the code `invalid`, and nothing changes.

The new status has to work everywhere in the depot where the others do. In the overview it belongs to `under_way`. The packers and the manager may set it, as with `shipped`. The customer gets one message when the first part leaves, with the subject `A part of your order O1 is on its way`, and the usual ones after that.
