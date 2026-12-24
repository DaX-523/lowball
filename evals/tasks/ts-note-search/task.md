---
title: Search notes by phrase and tag, and leave words out
kind: feature
language: typescript
test: npm test
---
Extend `searchNotes` in `src/search.ts`. Today a note is found if its title or body has every word of the query. Add:

- `"exact phrase"`: the words must be next to each other, as written. Capital letters do not matter.
- `tag:work`: the note must have exactly this tag. Capital letters do not matter.
- `-` in front of any of these leaves notes out: `-draft`, `-"to do"`, `-tag:work`.

All parts of the query must fit. A quote that is never closed goes on to the end of the query. A `-` alone, `tag:` alone and `""` are ignored. A query with nothing in it still finds all notes.
