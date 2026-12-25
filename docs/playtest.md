# Playtest, 25 Dec 2026

A fresh agent used the screens in Chrome as a first-time user. It had not seen the code or the docs, and was told only that Lowball is "a coding agent you haggle with". The model replies were recorded, so nothing was paid.

- **Session 1**, 1280 px wide: fix a bug, with a test, for less than the first price. Reload in the middle, apply, and check the repo.
- **Session 2**, phone size and partly by keyboard: take the middle bid. Its token counts were raised on purpose, so the job reached its limit.
- **After that:** wrong folder, strange offers, rupees, Back, old jobs, stopping, throwing work away.

It ran six jobs and got the bug fixed in both repos. `git status` showed exactly what the screen had promised.

## What was wrong, and what we did

| # | What the tester saw | What changed |
|---|---|---|
| 1 | **`0,03` in "Raise the limit by" raised the limit by 3 dollars.** `0,02` as an offer became $2.00 | An amount with a comma is refused, in the browser and in the command line. The pause screen shows the new limit before the click |
| 2 | After "Apply" or "Throw away" nothing on the screen said what had happened. The heading was far up | Every new screen starts at its top. The buttons and their result are in one panel next to the changes |
| 3 | The boxes on a bid looked like "included or not". The only explanation was at the bottom of the page | The list says "This price includes", the box says "Lock" or "Locked", and the rules stand above the bids |
| 4 | Nobody could haggle with the cheapest bidder in dollars: every number was "under $0.01" | Limits and offers have up to 4 decimals. The likely cost still says "under $0.01" |
| 5 | At the limit it was not clear what each choice does, or how much money is missing | Each choice says what it does and what happens to the files. The panel says how much is left, and how much one more reply needs at least |
| 6 | The job asked for a test, and one bid had none, without a word about it | A bid says "No tests in this bid. Others have that." |
| 7 | The offers are shared by all bidders, a price that is too high used one up, a new answer replaced the old deal, and the answer was out of view | The form says so, such an offer is refused for free, every earlier deal can still be taken, and the page moves to the answer |
| 9 | A long wrong path made the page wider than the phone, and the error was under the wrong field | It wraps, and stands next to the folder field |
| 10 | "Your files have changed since this job started" was not true, and raw git errors followed | It names the files that are in the way and says what to do |
| 11 | "No deal" cancelled at once, and the end did not say what the bids had cost | It asks once more, and the end shows the cost |
| 12 | The step bar covered half of the note about uncommitted changes | The note is under the bar |
| 13 | A limit was $0.06 on the bid and 0.0515 on the meter. The receipt was off by one in the last digit. "Money is getting short" stayed after adding money | The same digits everywhere, always rounded up. The total adds up what is shown. The message goes away |
| 14 | An agreed item was not done, and only the receipt said so | It is said at the top of the review too |
| 15 | Unclear words: "Held for this call", "Not reported", "was likely to cost", "Changed src/time.js (did not work)", and "5 cents at most" next to "test prices" | New words for each. A bid's description is not cut in the middle any more. An exchange rate of 0 goes back to the last good one |

## What we left as it is

- **8. On a cheap deal, scouting and bids cost far more than the work:** $0.0177 against $0.0004. That is true, and the bids page now says it before the haggling starts. Asking three models has a price of its own. A cheaper way, such as asking only one bidder for a small job, is a decision about the product.
- **6, second half.** An offer dropped the test and kept the README item, because the test did not fit in the offer and the README did. That is the rule in section 6 of the spec. "Lock" is the answer to it.
- **Code in the diff has no fixed-width font.** The spec wants one font for everything. See `DECISIONS.md`.

## What worked, so do not change it by accident

- Nothing in the user's files changed before "Apply", and "Apply" made no commit.
- "Tests before: fail. After: pass. Lowball ran them, not the agent." This was the main reason to trust the result.
- The receipt is honest, including "Not done".
- Haggling is clear when it works, and the answer to a silly offer is a good one.
- Reload, Back, opening an old job, and Stop then Carry on all worked.
- The keyboard was enough to send a job, take a deal, choose at a pause and apply.

Would it use Lowball again? "Yes. The untouched files, the independent test run and the honest receipt won me over."

The same agent did not check the fixes. The browser tests now cover numbers 1, 2, 5, 7 and 9.
