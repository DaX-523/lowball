import pytest

from shipping.shipping import cost, days, label


def test_post():
    assert cost("post", 1.2, "DE") == 600
    assert cost("Post", 1.2, "FR") == 1500
    assert days("post", "DE") == 3
    assert label("post", 42) == "POST-00000042"


def test_bike_stays_in_the_country():
    with pytest.raises(ValueError, match="only delivers in DE"):
        cost("bike", 1, "FR")


def test_unknown_carrier():
    with pytest.raises(ValueError, match="Unknown carrier: Owl"):
        cost("Owl", 1, "DE")
