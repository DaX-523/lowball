from decimal import ROUND_HALF_UP, Decimal

CENT = Decimal("0.01")


def split(total: Decimal, weights: list[int]) -> list[Decimal]:
    """Divides `total` by weight. The shares are in the order of `weights`."""
    if any(weight < 0 for weight in weights):
        raise ValueError("A weight cannot be negative")
    whole = sum(weights)
    if whole == 0:
        raise ValueError("Nobody is there to pay")
    return [(total * weight / whole).quantize(CENT, ROUND_HALF_UP) for weight in weights]
