# Formula

A small spreadsheet without a screen. It reads formulas like `=ROUND(SUM(B2:B9) * 1.2, 2)`, checks them, works them out, and works out again what depends on a cell that has changed. It has no dependencies and needs Node 24.

```
npm test
npm run formula -- prices.csv        works out every cell and prints the sheet
npm run docs                         writes docs/reference.md
```

## From text to a value

| Step | File |
|---|---|
| Text to tokens | `src/tokens.ts` |
| Tokens to a tree | `src/parser.ts`, `src/ast.ts` |
| All operators in one table, with how tightly they bind | `src/operators.ts` |
| Finds mistakes before anything runs | `src/check.ts` |
| Makes the tree smaller, so that large sheets are faster | `src/simplify.ts` |
| Works out the value | `src/evaluate.ts`, `src/values.ts` |
| All functions | `src/functions/` |
| Tree back to tidy text | `src/format.ts` |
| Cells, and what depends on what | `src/sheet.ts`, `src/references.ts` |
| Mistakes with a line, a column and a marker | `src/errors.ts` |
| Colours for an editor, and the sheet as text | `src/highlight.ts`, `src/table.ts` |

## Values

A cell holds a number, a text, TRUE or FALSE, nothing, or an error such as `#DIV/0!`. An error is a value like the others: it goes through every formula that uses it, except where a function says otherwise.

`docs/reference.md` is made from the code. Do not edit it by hand.

## Style of the code

- One mistake, one message in plain words, with the place where it is.
- Tables such as `src/operators.ts` and `src/functions/` say what exists. The other files read them.
- Every function has an example in `test/functions.test.ts`.
