import pytest

from shop.stock import NotEnoughStock, Stock


def test_counts():
    stock = Stock()
    stock.add("tea", 5)
    stock.remove("tea", 2)
    assert stock.count("tea") == 3
    assert stock.count("coffee") == 0


def test_cannot_remove_more_than_there_is():
    stock = Stock()
    stock.add("tea", 1)
    with pytest.raises(NotEnoughStock, match="Only 1 of tea left"):
        stock.remove("tea", 2)
    with pytest.raises(ValueError):
        stock.remove("tea", 0)
