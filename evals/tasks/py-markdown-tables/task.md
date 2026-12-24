---
title: Support tables in the Markdown converter
kind: feature
language: python
test: python3 -m pytest -q
---
Add tables to `to_html` in `docs/markdown.py`:

```
| Name | Price |
|:-----|------:|
| Tea  | 3     |
```

must become

```
<table>
<tr><th style="text-align:left">Name</th><th style="text-align:right">Price</th></tr>
<tr><td style="text-align:left">Tea</td><td style="text-align:right">3</td></tr>
</table>
```

- A block is a table if its second line only has cells made of dashes, with an optional colon at either end, and has as many cells as the first line. Otherwise it stays a paragraph.
- `:--` is left, `--:` is right and `:-:` is center. Without a colon there is no style attribute.
- The `|` at the start and at the end of a line can be left out.
- Bold, code and escaping work in cells as they do elsewhere. `\|` in a cell is a plain `|`.
- A row with too few cells is filled up with empty ones. Extra cells are dropped.
