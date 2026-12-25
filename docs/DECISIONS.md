# Small decisions

Choices that the spec left open and that were made without asking. Newest part last. Each one can be changed. Bigger ones are in `lowball-spec.md`, and problems a tester found are in `docs/playtest.md`.

## Milestone 3, 25 Dec 2026

| Decision | Why | What the other way would be |
|---|---|---|
| "Apply" changes the user's files and makes no commit | They can look at it with their own tools and undo it with git | Commit to the branch with a message of ours |
| "Apply" refuses when the user is on another branch than at the start | The work was made for that branch | Apply to whatever branch is open |
| "Stop" waits for the running reply, "Stop now" does not | The provider bills the reply either way. Waiting tells us the real cost | One button that always cuts off |
| A hold with an unknown cost stays counted for good | It is the only amount that is surely enough | Ask OpenRouter for the real cost later |
| After a restart a job waits for the user | Going on costs money | Go on by itself |
| The rupee rate starts at 93 and is typed in by hand | It was 92.95 on this day, and a rate service would be one more thing that can fail | Load a rate every day |
| The meter shows 4 decimals, prices show 2 | One step often costs less than a cent, so a meter with 2 decimals would stand still | The same digits everywhere |
| A tick locks a kind of item in all bids at once | The spec says that locks belong to a kind, and each bidder writes its own items | A lock for each bid |
| The diff uses pale yellow, plus and minus signs, and a line through removed text | Green is kept for "done or passed", and red for the meter | Green and red as in most tools |
| Code in the diff is set in Archivo, not in a fixed-width font | The spec says Archivo for everything, and that it must not look like a terminal | Add a fixed-width font for code |

"Apply", "Stop" and the hold with an unknown cost were confirmed by the owner on 25 Dec 2026.

## After the playtest, 25 Dec 2026

| Decision | Why | What the other way would be |
|---|---|---|
| Refuse every amount with a comma | `1,500` and `0,03` cannot both be read safely, and a wrong guess costs money | Guess from the number of digits |
| Limits have up to 4 decimals, the likely cost keeps "under $0.01" | A user cannot haggle over a number that is hidden | Hide small limits too, as the spec first said |
| The answers to all three offers stay open | Prices are frozen, so an old answer is still true | Only the last answer counts |
| In the browser, an offer at or above the limit is refused and stays free | It can only be a mistake. The command line still answers it, as section 6 says | Let it use up an offer |
| A new job loads the price list, even when the saved copy is under 24 hours old | On 25 Dec DeepSeek's cheapest price changed within hours. Our old one became the `max_price`, so every provider refused the job. The list is free and takes under a second. The saved copy is for the start page and for when the list cannot be loaded | Use the copy for the full 24 hours, as the spec first said |
| Wrong key, no credit and "no provider at this price" pause the job | The work so far is fine, and its limit is still true | Fail the job, as before, and lose paid work |
| `LOWBALL_MODEL` and `LOWBALL_CAP` for the browser version | The command line had `--model` and `--cap` already, and a paid test needs both | Only the command line can do it |
