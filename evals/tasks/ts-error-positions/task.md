---
title: Mistakes in long formulas are marked in the wrong place
kind: bug
language: typescript
test: npm test
base: formula
---
Our accountants write formulas over several lines, with tabs and comments. The line and column that we show are often wrong, and the marker is below something else. They have found three cases, and in each one something different is wrong:

1. A comment comes before the mistake. In `1 + /* tax */ * 2` the mistake is the second `*`, but we say column 7. It is column 15. The colours in the editor (`highlight`) are wrong after a comment too.
2. The mistake is in a cell, on the second line or later. Then the column is one too high. On the first line it is right: the `=` is column 1 there.
3. There are tabs before the mistake. The marker line must have a tab in each place where the line above it has one, and spaces everywhere else, so that the marker is right for any width of a tab. A tab still counts as one column.

Lines and columns count from 1. Any mix of these cases has to work too. The messages themselves, and mistakes in short formulas, stay as they are.
