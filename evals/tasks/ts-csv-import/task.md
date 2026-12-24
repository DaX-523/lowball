---
title: Contacts with a line break in the note are imported wrong
kind: bug
language: typescript
test: npm test
---
When a note in the contact file has a line break in it, the import cuts the contact in two. The first half gets a short note and the rest turns up as an error or as a strange extra contact. Excel puts such notes in quotes, so the file itself is fine.

The note must arrive complete, with its line break. The line numbers in the error list must still be lines of the file: the line where the bad contact starts.
