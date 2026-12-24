from shipping.carriers import CARRIERS


def cost(carrier, kg, country):
    if kg <= 0:
        raise ValueError("A parcel must weigh something")
    return _find(carrier).cost(kg, country)


def days(carrier, country):
    return _find(carrier).days(country)


def label(carrier, order_id):
    return _find(carrier).label(order_id)


def _find(name):
    if name.lower() not in CARRIERS:
        raise ValueError(f"Unknown carrier: {name}")
    return CARRIERS[name.lower()]
