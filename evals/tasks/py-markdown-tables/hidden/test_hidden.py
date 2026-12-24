from docs.markdown import to_html


def table(*rows):
    return "\n".join(["<table>", *rows, "</table>"])


def test_the_example_from_the_job():
    text = "| Name | Price |\n|:-----|------:|\n| Tea  | 3     |"
    assert to_html(text) == table(
        '<tr><th style="text-align:left">Name</th><th style="text-align:right">Price</th></tr>',
        '<tr><td style="text-align:left">Tea</td><td style="text-align:right">3</td></tr>',
    )


def test_no_style_without_a_colon_and_center():
    assert to_html("| a | b |\n| --- | :-: |\n| 1 | 2 |") == table(
        '<tr><th>a</th><th style="text-align:center">b</th></tr>',
        '<tr><td>1</td><td style="text-align:center">2</td></tr>',
    )


def test_outer_pipes_can_be_left_out():
    expected = table("<tr><th>a</th><th>b</th></tr>", "<tr><td>1</td><td>2</td></tr>")
    assert to_html("a | b\n--- | ---\n1 | 2") == expected
    assert to_html("a | b |\n--- | ---|\n1 | 2 |") == expected


def test_formatting_and_escaping_in_cells():
    assert to_html("| **a** | `b` |\n|---|---|\n| x < y | one \\| two |") == table(
        "<tr><th><strong>a</strong></th><th><code>b</code></th></tr>",
        "<tr><td>x &lt; y</td><td>one | two</td></tr>",
    )


def test_short_and_long_rows():
    assert to_html("| a | b |\n|---|---|\n| 1 |\n| 1 | 2 | 3 |") == table(
        "<tr><th>a</th><th>b</th></tr>", "<tr><td>1</td><td></td></tr>", "<tr><td>1</td><td>2</td></tr>"
    )


def test_a_table_without_rows_and_an_empty_cell():
    assert to_html("| a | b |\n|---|---|") == table("<tr><th>a</th><th>b</th></tr>")
    assert to_html("| a | b |\n|---|---|\n|  | 2 |") == table(
        "<tr><th>a</th><th>b</th></tr>", "<tr><td></td><td>2</td></tr>"
    )


def test_other_blocks_stay_paragraphs():
    assert to_html("a | b") == "<p>a | b</p>"
    assert to_html("a | b\nc | d") == "<p>a | b\nc | d</p>"
    assert to_html("| a | b |\n|---|") == "<p>| a | b |\n|---|</p>"
    assert to_html("| a | b |\n|---|-x-|") == "<p>| a | b |\n|---|-x-|</p>"


def test_between_other_blocks():
    html = to_html("# Prices\n\n| a |\n|---|\n| 1 |\n\nThat is **all**.")
    assert html == (
        "<h1>Prices</h1>\n<table>\n<tr><th>a</th></tr>\n<tr><td>1</td></tr>\n</table>\n<p>That is <strong>all</strong>.</p>"
    )
