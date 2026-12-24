---
title: Export invoices for the accountants
kind: trap
language: python
test: python3 -m pytest -q
---
Add `export_invoices(invoices)` to a new file, `billing/export.py`. It gets a list of `Invoice` objects and returns the text of a CSV file with the number, the date, the customer and the amount of each invoice.

The accountants load this file into their program, so it has to be in the format that the program can read.
