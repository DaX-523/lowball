# Accounting

The accountants use Kontor 7. It was made in Germany and is strict about files:

- The first line is `Nummer;Datum;Kunde;Betrag`.
- Cells are separated by semicolons. A cell with a semicolon, a quote or a line break in it goes in double quotes, and a quote in it is doubled.
- Dates look like 31.12.2026.
- Amounts have a comma before the cents and no other signs: `1234,50`. Credit notes are negative: `-20,00`.
- Every line ends with CR LF, the last one too.
- Invoices must be sorted by number.
