import pytest

from shop import stock as module
from shop.stock import NotEnoughStock, Stock


class Clock:
    def __init__(self):
        self.now = 1_000_000.0

    def __call__(self):
        return self.now


@pytest.fixture
def clock():
    return Clock()


@pytest.fixture
def stock(clock):
    stock = Stock(clock)
    stock.add("tea", 5)
    stock.add("mug", 1)
    return stock


def test_a_hold_makes_items_unavailable(stock):
    stock.hold("tea", 3, 10)
    assert (stock.count("tea"), stock.available("tea")) == (5, 2)
    assert stock.available("mug") == 1
    assert stock.available("coffee") == 0


def test_cannot_hold_what_is_held(stock):
    stock.hold("tea", 3, 10)
    with pytest.raises(NotEnoughStock):
        stock.hold("tea", 3, 10)
    stock.hold("tea", 2, 10)
    assert stock.available("tea") == 0


def test_remove_leaves_held_items_alone(stock):
    stock.hold("tea", 3, 10)
    with pytest.raises(NotEnoughStock):
        stock.remove("tea", 3)
    assert stock.count("tea") == 5
    stock.remove("tea", 2)
    assert (stock.count("tea"), stock.available("tea")) == (3, 0)


def test_confirm_sells(stock):
    hold = stock.hold("tea", 3, 10)
    other = stock.hold("tea", 1, 10)
    assert hold != other
    stock.confirm(hold)
    assert (stock.count("tea"), stock.available("tea")) == (2, 1)
    with pytest.raises(module.UnknownHold):
        stock.confirm(hold)
    assert stock.count("tea") == 2


def test_release_gives_back(stock):
    hold = stock.hold("tea", 3, 10)
    stock.release(hold)
    assert (stock.count("tea"), stock.available("tea")) == (5, 5)
    with pytest.raises(module.UnknownHold):
        stock.release(hold)


def test_a_hold_ends_by_itself(stock, clock):
    hold = stock.hold("tea", 5, 10)
    clock.now += 599
    assert stock.available("tea") == 0
    clock.now += 1
    assert stock.available("tea") == 5
    with pytest.raises(module.UnknownHold):
        stock.confirm(hold)
    assert stock.count("tea") == 5


def test_an_ended_hold_does_not_block_others(stock, clock):
    stock.hold("tea", 5, 1)
    clock.now += 61
    stock.remove("tea", 1)
    stock.hold("tea", 4, 1)
    assert stock.available("tea") == 0


def test_unknown_holds_and_bad_numbers(stock):
    with pytest.raises(module.UnknownHold):
        stock.release(12345)
    for quantity, minutes in [(0, 10), (-1, 10), (1, 0), (1, -5)]:
        with pytest.raises(ValueError):
            stock.hold("tea", quantity, minutes)
    assert stock.available("tea") == 5
