---
title: Orders go missing between pages
kind: bug
language: typescript
test: npm test
---
On busy days some orders never show up in the order list, whichever page we open. It happens when several orders have the same time. The importer often writes ten or more with the same time.

Going through all the pages must show every order exactly once, for any page size, newest first. Old `next` links do not have to keep working after this change.
