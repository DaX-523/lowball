---
title: New York sales land on the wrong day in summer
kind: bug
language: typescript
test: npm test
---
In the daily report, the New York shop has sales on the wrong day for more than half of the year. A sale at half past midnight on 2 July is counted for 1 July. In winter it is right. The Kolkata shop is always right. Auckland has the same problem at other times of the year.

Every sale must count for the day it was in the shop, on the clock on the wall there.
