import math


def cost(carrier, kg, country):
    """The price in cents."""
    name = carrier.lower()
    if kg <= 0:
        raise ValueError("A parcel must weigh something")
    if name == "post":
        price = 400 + 100 * math.ceil(kg)
        if country != "DE":
            price += 900
        return price
    elif name == "speedy":
        # Speedy charges for at least 2 kg.
        price = 990 + 150 * math.ceil(max(kg, 2))
        if country != "DE":
            price *= 2
        return price
    elif name == "bike":
        if country != "DE":
            raise ValueError("Bike only delivers in DE")
        if kg > 5:
            raise ValueError("Bike takes 5 kg at most")
        return 700
    raise ValueError(f"Unknown carrier: {carrier}")


def days(carrier, country):
    """How many days it takes."""
    name = carrier.lower()
    if name == "post":
        return 3 if country == "DE" else 8
    elif name == "speedy":
        return 1 if country == "DE" else 2
    elif name == "bike":
        if country != "DE":
            raise ValueError("Bike only delivers in DE")
        return 0
    raise ValueError(f"Unknown carrier: {carrier}")


def label(carrier, order_id):
    """The text on the label."""
    name = carrier.lower()
    if name == "post":
        return f"POST-{order_id:08d}"
    elif name == "speedy":
        return f"SPD{order_id}"
    elif name == "bike":
        return f"bike {order_id}"
    raise ValueError(f"Unknown carrier: {carrier}")
