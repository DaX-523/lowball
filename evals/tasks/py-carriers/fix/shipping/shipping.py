from shipping.carriers import CARRIERS


def cost(carrier, kg, country):
    """The price in cents."""
    if kg <= 0:
        raise ValueError("A parcel must weigh something")
    return _find(carrier).cost(kg, country)


def days(carrier, country):
    """How many days it takes."""
    return _find(carrier).days(country)


def label(carrier, order_id):
    """The text on the label."""
    return _find(carrier).label(order_id)


def _find(name):
    try:
        return CARRIERS[name.lower()]
    except KeyError:
        raise ValueError(f"Unknown carrier: {name}") from None
