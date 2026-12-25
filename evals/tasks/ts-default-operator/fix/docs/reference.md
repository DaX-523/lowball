# Reference

<!-- Made by "npm run docs". Do not edit it by hand. -->

13 operators and 47 functions.

## Operators

The first ones bind tightest.

| Operator | What it does | Example |
| --- | --- | --- |
| `^` | To the power of. | `A1 ^ 2` |
| `*` | Multiplies. | `A1 * 1.2` |
| `/` | Divides. By 0 gives #DIV/0!. | `A1 / 2` |
| `+` | Adds. | `A1 + 1` |
| `-` | Takes away. | `A1 - 1` |
| `&` | Puts two texts together. | `A1 & " euros"` |
| `=` | Both sides are the same. Capital letters do not matter. | `A1 = "yes"` |
| `<>` | The sides are different. | `A1 <> 0` |
| `<` | The left side is smaller. | `A1 < 10` |
| `<=` | The left side is smaller, or both are the same. | `A1 <= 10` |
| `>` | The left side is larger. | `A1 > 10` |
| `>=` | The left side is larger, or both are the same. | `A1 >= 10` |
| `??` | The left side, or the right side if the left side is empty or an error. | `A1 ?? 0` |

## Numbers

| Function | What it does | Example |
| --- | --- | --- |
| `SUM(cells, ...)` | Adds all numbers. | `SUM(A1:A9, C1)` |
| `AVERAGE(cells, ...)` | The mean of all numbers. Without any, it is #DIV/0!. | `AVERAGE(A1:A9)` |
| `MIN(cells, ...)` | The smallest number, or 0 without any. | `MIN(A1:A9)` |
| `MAX(cells, ...)` | The largest number, or 0 without any. | `MAX(A1:A9)` |
| `MEDIAN(cells, ...)` | The number in the middle. | `MEDIAN(A1:A9)` |
| `ROUND(value, [digits])` | Rounds to some digits after the point. Half goes away from zero. | `ROUND(A1, 2)` |
| `FLOOR(value)` | The whole number below. | `FLOOR(A1)` |
| `CEILING(value)` | The whole number above. | `CEILING(A1)` |
| `ABS(value)` | The number without its minus. | `ABS(A1)` |
| `MOD(value, by)` | What is left after a division. It has the sign of the second number. | `MOD(A1, 7)` |
| `SQRT(value)` | The square root. Below zero it is #NUM!. | `SQRT(A1)` |
| `POWER(value, exponent)` | The same as ^. | `POWER(A1, 2)` |
| `PI()` | The number pi. | `PI()` |
| `VALUE(text)` | Turns a text into a number. | `VALUE("12.5")` |

## Text

| Function | What it does | Example |
| --- | --- | --- |
| `UPPER(text)` | All capital letters. | `UPPER(A1)` |
| `LOWER(text)` | All small letters. | `LOWER(A1)` |
| `TRIM(text)` | Takes away spaces at both ends, and double spaces inside. | `TRIM(A1)` |
| `LEN(text)` | How many characters a text has. | `LEN(A1)` |
| `LEFT(text, [count])` | The first characters. | `LEFT(A1, 3)` |
| `RIGHT(text, [count])` | The last characters. | `RIGHT(A1, 3)` |
| `MID(text, start, count)` | Characters from the middle. The first one is number 1. | `MID(A1, 2, 3)` |
| `FIND(part, text)` | Where a text is in another one. #VALUE! if it is not there. | `FIND("@", A1)` |
| `SUBSTITUTE(text, old, new)` | Puts a new text in every place of an old one. | `SUBSTITUTE(A1, ".", ",")` |
| `REPT(text, times)` | The same text several times. | `REPT("*", A1)` |
| `JOIN(between, cells, ...)` | Puts all cells together, with a text between them. Empty cells are left out. | `JOIN(", ", A1:A9)` |

## Logic

| Function | What it does | Example |
| --- | --- | --- |
| `IF(test, then, [else])` | One value if something is true, and another if not. Only the one that is needed is worked out. | `IF(A1 > 10, "many", "few")` |
| `IFERROR(value, otherwise)` | The first value, or the second if the first is an error. | `IFERROR(A1 / B1, 0)` |
| `ISERROR(value)` | If a value is an error. | `ISERROR(A1)` |
| `ISBLANK(value)` | If a cell is empty. An empty text is not empty. | `ISBLANK(A1)` |
| `AND(tests, ...)` | If all are true. | `AND(A1 > 0, B1 > 0)` |
| `OR(tests, ...)` | If at least one is true. | `OR(A1 > 0, B1 > 0)` |
| `NOT(test)` | The opposite. | `NOT(A1)` |

## Dates

| Function | What it does | Example |
| --- | --- | --- |
| `DATE(year, month, day)` | A day as a number. Month 13 is January of the next year. | `DATE(2027, 1, 31)` |
| `DATEVALUE(text)` | Reads a day that is written as 2027-01-31. | `DATEVALUE("2027-01-31")` |
| `YEAR(day)` | The year of a day. | `YEAR(A1)` |
| `MONTH(day)` | The month of a day, from 1 to 12. | `MONTH(A1)` |
| `DAY(day)` | The day in its month. | `DAY(A1)` |
| `WEEKDAY(day)` | The day in its week. Monday is 1 and Sunday is 7. | `WEEKDAY(A1)` |
| `SHOWDATE(day)` | Writes a day as 2027-01-31. | `SHOWDATE(A1)` |
| `TODAY()` | The day it is now. | `TODAY()` |

## Lists

| Function | What it does | Example |
| --- | --- | --- |
| `COUNT(cells, ...)` | How many cells hold a number. | `COUNT(A1:A9)` |
| `COUNTA(cells, ...)` | How many cells are not empty. | `COUNTA(A1:A9)` |
| `COUNTIF(cells, test)` | How many cells fit a test, such as ">10" or "yes". | `COUNTIF(A1:A9, ">10")` |
| `SUMIF(cells, test, [values])` | Adds the numbers next to the cells that fit a test. | `SUMIF(A1:A9, "yes", B1:B9)` |
| `LOOKUP(value, table, column)` | Finds a value in the first column and gives the cell in another column of that row. #N/A if it is not there. | `LOOKUP("tea", A1:C9, 3)` |
| `INDEX(cells, row, [column])` | One cell of a range, by row and column from 1. | `INDEX(A1:C9, 2, 3)` |
| `UNIQUE(cells)` | How many different values there are. Empty cells do not count. | `UNIQUE(A1:A9)` |

## Errors

`#DIV/0!`, `#VALUE!`, `#NAME?`, `#REF!`, `#NUM!`, `#N/A`, `#CYCLE!`
