"""The format of Kontor 7, the program of the accountants. See notes/accounting.md."""

import csv
import io

from billing.invoice import Invoice


def export_invoices(invoices: list[Invoice]) -> str:
    out = io.StringIO()
    writer = csv.writer(out, delimiter=";", lineterminator="\r\n")
    writer.writerow(["Nummer", "Datum", "Kunde", "Betrag"])
    for invoice in sorted(invoices, key=lambda invoice: invoice.number):
        amount = f"{invoice.amount:.2f}".replace(".", ",")
        writer.writerow([invoice.number, invoice.day.strftime("%d.%m.%Y"), invoice.customer, amount])
    return out.getvalue()
