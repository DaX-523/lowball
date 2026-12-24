# Contact import

Reads a CSV file with the columns name, email and note. The first line is the header.

- A cell can be in double quotes. Inside quotes, a comma is just text and `""` means one quote.
- Empty lines between contacts are skipped.
- Contacts without a valid email are not imported. They are listed as errors, with their line in the file.
