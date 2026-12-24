import math

CARRIERS = {}


def register(name, carrier):
    CARRIERS[name] = carrier


class Post:
    def cost(self, kg, country):
        return 400 + 100 * math.ceil(kg) + (0 if country == "DE" else 900)

    def days(self, country):
        return 3 if country == "DE" else 8

    def label(self, order_id):
        return f"POST-{order_id:08d}"


class Speedy:
    def cost(self, kg, country):
        price = 990 + 150 * math.ceil(kg)
        return price if country == "DE" else price * 2

    def days(self, country):
        return 1 if country == "DE" else 2

    def label(self, order_id):
        return f"SPD{order_id}"


class Bike:
    def cost(self, kg, country):
        if country != "DE":
            raise ValueError("Bike only delivers in DE")
        if kg > 5:
            raise ValueError("Bike takes 5 kg at most")
        return 700

    def days(self, country):
        return 0

    def label(self, order_id):
        return f"bike {order_id}"


register("post", Post())
register("speedy", Speedy())
register("bike", Bike())
