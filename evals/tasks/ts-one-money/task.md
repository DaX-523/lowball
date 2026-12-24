---
title: Put the money code in one place
kind: refactor
language: typescript
test: npm test
---
`invoice.ts`, `receipt.ts` and `refund.ts` each have their own copy of the code that formats money and works out tax. Move it to a new file, `src/money.ts`, and use it in all three. It must export:

- `formatMoney(cents, currency)`, for example `formatMoney(123456, 'EUR')` gives `€1,234.56`
- `taxOn(cents, percent)`, which gives the tax in cents

After that, the three files must not format or round money themselves: no `toFixed`, `Math.round` or `toLocaleString` in them. What they print must stay exactly the same, also where the copies differ.
