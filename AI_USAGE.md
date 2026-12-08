# AI usage

I used GitHub Copilot to interpret the assignment, scaffold the Node.js application, implement the booking rules, and draft the tests and documentation.

One generated approach could have treated the in-memory availability check as sufficient for concurrency. I reviewed the simultaneous-request requirement and added a serialized mutation queue, then verified it with a 50-request test and runnable demonstration.

I reviewed the source-data corrections and documented the assumptions in `DATA_ISSUES.md` and `DECISIONS.md`. I should be able to explain and adjust these choices during the follow-up.
