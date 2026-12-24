# Order list

`listOrders(store, { limit, cursor })` returns one page of orders, newest first, and a `next` cursor for the page after it. `next` is null on the last page.

Orders are added and deleted while people go through the pages. That must not hide or repeat any other order.
