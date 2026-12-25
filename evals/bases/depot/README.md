# Depot

Runs a small warehouse: a catalog, stock, orders, parcels, returns and invoices. It has no dependencies and needs Node 24, which runs the TypeScript files directly.

```
npm test
npm run depot -- demo.json report
```

## How it fits together

| File | What it does |
|---|---|
| `src/depot.ts` | Builds everything and connects it. Start here |
| `src/catalog.ts`, `src/customers.ts` | What we sell, and to whom |
| `src/discounts.ts`, `src/tax.ts`, `src/pricing.ts` | What an order costs |
| `src/stock.ts` | What is on the shelves, and what is held for orders |
| `src/status.ts`, `src/orders.ts` | The life of an order |
| `src/shipments.ts`, `src/returns.ts` | Parcels out, and parcels back |
| `src/invoices.ts`, `src/messages.ts` | What the customer gets to read |
| `src/reports.ts`, `src/csv.ts` | What the office gets to read |
| `src/permissions.ts`, `src/api.ts` | Who may do what, over HTTP-like requests |
| `src/audit.ts`, `src/events.ts` | A log of everything that happened |
| `src/store.ts` | Saves all of it to one JSON file, and loads it again |

## Rules

- Money is in whole cents. Amounts are rounded in `src/money.ts`, and refunds in `src/refunds.ts`. Nothing else rounds.
- A module never changes the data of another one. It calls it, or listens to an event.
- Errors that a caller can fix are a `DepotError` with a code.
