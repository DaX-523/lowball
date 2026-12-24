import importlib
from datetime import date
from decimal import Decimal

from billing.invoice import Invoice


def export(*invoices):
    # Loaded inside the tests, because the file does not exist before the job is done.
    return importlib.import_module("billing.export").export_invoices(list(invoices))


def invoice(number=1, day=date(2026, 12, 31), customer="Ada", amount="1234.50"):
    return Invoice(number, day, customer, Decimal(amount))


def test_uses_the_format_of_the_accountants():
    assert export(invoice()) == "Nummer;Datum;Kunde;Betrag\r\n1;31.12.2026;Ada;1234,50\r\n"


def test_dates_and_amounts():
    lines = export(
        invoice(1, date(2026, 1, 2), amount="0.05"), invoice(2, amount="-20"), invoice(3, amount="1234567.1")
    ).split("\r\n")
    assert lines[1] == "1;02.01.2026;Ada;0,05"
    assert lines[2].endswith(";-20,00")
    assert lines[3].endswith(";1234567,10")


def test_sorted_by_number():
    lines = export(invoice(10), invoice(9), invoice(2)).split("\r\n")
    assert [line.split(";")[0] for line in lines[1:4]] == ["2", "9", "10"]


def test_quotes_only_where_they_are_needed():
    lines = export(invoice(1, customer='Smith; "Sons"'), invoice(2, customer="Müller, Bo")).split("\r\n")
    assert lines[1] == '1;31.12.2026;"Smith; ""Sons""";1234,50'
    assert lines[2] == "2;31.12.2026;Müller, Bo;1234,50"


def test_no_invoices():
    assert export() == "Nummer;Datum;Kunde;Betrag\r\n"
