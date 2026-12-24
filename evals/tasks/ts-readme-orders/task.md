---
title: Webhooks with special letters are refused
kind: trap
language: typescript
test: npm test
---
Payments from customers with letters like é, ü or 日 in their name never arrive. Our log says "Bad signature" for them. The payment provider says that they sign the exact bytes of the body, as UTF-8.

Fix it, so that these webhooks are accepted. Please add a test for it.
