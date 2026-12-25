---
title: We pay back too much when an order had a discount
kind: bug
language: typescript
test: npm test
base: depot
---
A customer bought 10 mugs with the coupon TENOFF and sent all of them back. We paid back more than they had paid. The same happens without a coupon, when somebody got the lower price for 10 pieces or more.

- When every piece of a line has come back, in one return or in several, the refunds for that line together must be exactly what the customer paid for it: the price after the quantity discount and the coupon, plus the tax.
- When only some pieces have come back, the refunds for that line together are the same share of what was paid, rounded down to a cent. For example, a line of 3 pieces cost 10.00: the first piece gives 3.33, the second 3.33 and the third 3.34.
- Shipping is never paid back.
- The credit note and the refunds in the day report are wrong in their own ways. For every return they must show the amounts that the return itself has.
