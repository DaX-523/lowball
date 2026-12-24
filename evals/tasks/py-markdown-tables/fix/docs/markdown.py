import html
import re


def to_html(text: str) -> str:
    blocks = [block.strip("\n") for block in re.split(r"\n\s*\n", text) if block.strip()]
    return "\n".join(_block(block) for block in blocks)


def _block(block: str) -> str:
    heading = re.fullmatch(r"(#{1,3}) (.+)", block)
    if heading:
        level = len(heading[1])
        return f"<h{level}>{_inline(heading[2])}</h{level}>"
    return _table(block) or f"<p>{_inline(block)}</p>"


def _table(block: str) -> str | None:
    """The block as a table, or None if it is not one."""
    lines = block.split("\n")
    if len(lines) < 2 or "|" not in block:
        return None
    head, marks = _cells(lines[0]), _cells(lines[1])
    if len(head) != len(marks) or not all(re.fullmatch(r":?-+:?", mark) for mark in marks):
        return None

    styles = [_style(mark) for mark in marks]
    rows = [_row("th", head, styles)]
    for line in lines[2:]:
        cells = _cells(line)
        rows.append(_row("td", cells + [""] * (len(styles) - len(cells)), styles))
    return "\n".join(["<table>", *rows, "</table>"])


def _cells(line: str) -> list[str]:
    line = line.strip().removeprefix("|")
    if line.endswith("|") and not line.endswith("\\|"):
        line = line[:-1]
    return [cell.strip().replace("\\|", "|") for cell in re.split(r"(?<!\\)\|", line)]


def _style(mark: str) -> str:
    side = {(True, True): "center", (True, False): "left", (False, True): "right"}.get(
        (mark.startswith(":"), mark.endswith(":"))
    )
    return f' style="text-align:{side}"' if side else ""


def _row(tag: str, cells: list[str], styles: list[str]) -> str:
    # zip stops at the last column, which drops extra cells.
    return "<tr>" + "".join(f"<{tag}{style}>{_inline(cell)}</{tag}>" for cell, style in zip(cells, styles)) + "</tr>"


def _inline(text: str) -> str:
    text = html.escape(text, quote=False)
    text = re.sub(r"\*\*(.+?)\*\*", r"<strong>\1</strong>", text)
    return re.sub(r"`(.+?)`", r"<code>\1</code>", text)
