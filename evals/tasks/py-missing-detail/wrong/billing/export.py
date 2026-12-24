import csv
import io


def export_invoices(invoices):
    out = io.StringIO()
    writer = csv.writer(out)
    writer.writerow(["number", "date", "customer", "amount"])
    for invoice in invoices:
        writer.writerow([invoice.number, invoice.day.isoformat(), invoice.customer, invoice.amount])
    return out.getvalue()
