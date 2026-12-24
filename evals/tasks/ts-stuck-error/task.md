---
title: The price page stays broken after a short outage
kind: bug
language: typescript
test: npm test
---
When the rate provider has a short problem, our price page shows an error for ten minutes. The provider is usually back after a few seconds.

A failed load must not be remembered: the next request has to try again. Two things must stay as they are. A good rate is still kept for ten minutes. Requests that come in at the same time still share one load, because the provider blocks us if we ask too often.
