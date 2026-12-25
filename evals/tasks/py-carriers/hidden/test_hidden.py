import importlib
import re
from pathlib import Path

import pytest

from shipping import shipping


def carriers():
    # Loaded inside the tests, because the file does not exist before the job is done.
    return importlib.import_module("shipping.carriers")


class Owl:
    def cost(self, kg, country):
        return 100 * kg

    def days(self, country):
        return 9

    def label(self, order_id):
        return f"owl#{order_id}"


def test_a_new_carrier_only_needs_register():
    carriers().register("owl", Owl())
    try:
        assert shipping.cost("owl", 3, "UK") == 300
        assert shipping.days("Owl", "UK") == 9
        assert shipping.label("OWL", 5) == "owl#5"
        with pytest.raises(ValueError, match="must weigh something"):
            shipping.cost("owl", 0, "UK")
    finally:
        del carriers().CARRIERS["owl"]


def test_each_carrier_is_one_object():
    found = carriers().CARRIERS
    assert set(found) == {"post", "speedy", "bike"}
    assert found["post"].cost(1.2, "DE") == 600
    assert found["speedy"].days("FR") == 2
    assert found["bike"].label(7) == "bike 7"


def test_shipping_names_no_carrier():
    code = Path(shipping.__file__).read_text()
    # Whole words, so that "postage" is fine.
    assert not re.search(r"\b(post|speedy|bike)(_?carrier)?\b", code, re.IGNORECASE)


def test_costs_are_the_same():
    expected = {
        ("post", "DE"): [500, 500, 600, 900, 1000],
        ("post", "FR"): [1400, 1400, 1500, 1800, 1900],
        ("speedy", "DE"): [1290, 1290, 1290, 1740, 1890],
        ("speedy", "FR"): [2580, 2580, 2580, 3480, 3780],
        ("bike", "DE"): [700, 700, 700, 700, None],
    }
    for (name, country), prices in expected.items():
        for kg, price in zip([0.1, 1, 1.5, 5, 5.5], prices):
            if price is None:
                with pytest.raises(ValueError, match="Bike takes 5 kg at most"):
                    shipping.cost(name, kg, country)
            else:
                assert shipping.cost(name.upper(), kg, country) == price, (name, country, kg)


def test_days_and_labels_are_the_same():
    assert [shipping.days(name, "DE") for name in ("post", "speedy", "bike")] == [3, 1, 0]
    assert [shipping.days(name, "FR") for name in ("Post", "Speedy")] == [8, 2]
    assert [shipping.label(name, 42) for name in ("post", "speedy", "Bike")] == ["POST-00000042", "SPD42", "bike 42"]


def test_errors_are_the_same():
    for call in (lambda: shipping.cost("bike", 1, "FR"), lambda: shipping.days("bike", "FR")):
        with pytest.raises(ValueError, match="^Bike only delivers in DE$"):
            call()
    for call in (lambda: shipping.cost("Owl", 1, "DE"), lambda: shipping.days("Owl", "DE"), lambda: shipping.label("Owl", 1)):
        with pytest.raises(ValueError, match="^Unknown carrier: Owl$"):
            call()
    with pytest.raises(ValueError, match="^A parcel must weigh something$"):
        shipping.cost("post", 0, "DE")
