from tests.helpers import league


def steps(sql, optimized=True):
    return [row[0] for row in league(optimized).query(f"EXPLAIN {sql}")]


def test_a_plan_as_it_is_written():
    assert steps("SELECT p.name FROM players p JOIN teams t ON p.team = t.id WHERE t.city = 'Graz' ORDER BY p.age LIMIT 1", optimized=False) == [
        "Skip 0, take 1",
        "  Columns name",
        "    Sort by p.age",
        "      Filter t.city = 'Graz'",
        "        Inner join on p.team = t.id",
        "          Scan players as p",
        "          Scan teams as t",
    ]


def test_filters_go_below_a_join():
    assert steps("SELECT p.name FROM players p JOIN teams t ON p.team = t.id WHERE t.city = 'Graz' AND p.wage > 2 * 300") == [
        "Columns name",
        "  Inner join on p.team = t.id",
        "    Filter p.wage > 600",
        "      Scan players as p",
        "    Filter t.city = 'Graz'",
        "      Scan teams as t",
    ]


def test_uses_an_index_if_there_is_one():
    assert steps("SELECT name FROM players WHERE id = 3") == ["Columns name", "  Scan players by index, id = 3"]
    assert steps("SELECT name FROM players WHERE wage > 5 AND 30 > age") == ["Columns name", "  Filter players.wage > 5", "    Scan players by index, age < 30"]
    assert steps("SELECT name FROM players WHERE age BETWEEN 20 AND 30")[1] == "  Scan players by index, 20 <= age <= 30"
    assert steps("SELECT name FROM players WHERE age >= 20")[1] == "  Scan players by index, 20 <= age"
    assert steps("SELECT name FROM players WHERE wage = 5")[1:] == ["  Filter players.wage = 5", "    Scan players"]


def test_conditions_that_are_always_true_go_away():
    assert steps("SELECT name FROM teams WHERE 1 = 1") == ["Columns name", "  Scan teams"]
    assert steps("SELECT team FROM players GROUP BY team HAVING COUNT(1 + 1) > 1")[1:] == [
        "  Filter COUNT(1 + 1) > 1", "    Work out COUNT(1 + 1) for each players.team", "      Scan players",
    ]


def test_a_select_without_a_table():
    assert steps("SELECT 1") == ["Columns 1", "  One row"]
