from decimal import Decimal


def split(total: Decimal, weights: list[int]) -> list[Decimal]:
    """Divides `total` by weight. The shares are in the order of `weights` and add up to `total`."""
    if any(weight < 0 for weight in weights):
        raise ValueError("A weight cannot be negative")
    whole = sum(weights)
    if whole == 0:
        raise ValueError("Nobody is there to pay")

    # Whole cents and whole remainders, so nothing is lost on the way.
    cents = int(total * 100)
    parts = [divmod(cents * weight, whole) for weight in weights]
    shares = [share for share, _ in parts]
    left = cents - sum(shares)
    # sorted() keeps the order of the list for people who lost the same.
    for index in sorted(range(len(parts)), key=lambda i: -parts[i][1])[:left]:
        shares[index] += 1
    return [Decimal(share).scaleb(-2) for share in shares]
