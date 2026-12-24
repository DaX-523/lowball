from docs.markdown import to_html


def test_headings_and_paragraphs():
    assert to_html("# Title\n\nSome **bold** text\nand `code`.\n") == (
        "<h1>Title</h1>\n<p>Some <strong>bold</strong> text\nand <code>code</code>.</p>"
    )


def test_escapes_html():
    assert to_html("a < b & c") == "<p>a &lt; b &amp; c</p>"
