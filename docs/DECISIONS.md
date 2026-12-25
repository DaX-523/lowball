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

## Milestone 4: evals

The owner decided on 25 Dec 2026: "Half" becomes "Haggled", the middle bidder gets its own lowest price, and the limit is $5 for everything together. Also: the full result may count for both modes when nothing was dropped, new jobs always load the price list, the README compares Full and Haggled once more on only the tasks where something was dropped, and every result keeps the prices it was made with.

| Decision | Why | What the other way would be |
|---|---|---|
| The strong bidder bids too, although no mode takes its bid | The cost of scouting and bids is then what a user really pays | Leave it out and save the cost of its bid |
| When haggling has nothing to drop, the full result counts for both modes | It is the same deal, so a second run would only cost money. The README says on how many tasks this happened | Run it again and measure luck |
| All quotes use the starting range (0.7 to 1.6), not what earlier jobs taught | Otherwise a quote would depend on the order of the tasks | Learn during the run |
| The agent gets the repo's own test command from `task.md`, and nothing is installed | A user knows this command. A wrong guess of the scout would test something else | Trust the scout |
| A pause at the limit keeps the work so far, and the hidden tests decide | Nobody is there to add money. This is in the spec | Count it as failed |
| Agent work that makes the hidden tests hang counts as failed | It is wrong work. A broken sandbox is not, so that stops the run | Leave the task out |
| Results belong to one version of the code. After a change, all 20 run again, with a reason | Half old and half new results prove nothing | Go on with a mix |
| A limit on requests that starts again within about a minute is waited for. A longer one pauses at once | The first pilot stopped because of this. OpenRouter lets a new account send 20 requests a minute to one model | Send fewer requests, which would slow down everybody without this limit |
| The prices and the plan stay as they are, although the quotes turned out far too high | Changing them during the evals would make the results worthless. The owner decides afterwards | Tune them and run again |

### Changes to the tasks before the first run

A fresh reviewer solved all 20 tasks a second way and ran the hidden tests on that. These were changed, and no model had seen any task yet:

| Task | What was wrong | Change |
|---|---|---|
| ts-stuck-error | A test wanted a second load after ten minutes, even if the first was still running. Nothing said so | Both ways pass |
| ts-log-report | `averageMs` had to be rounded in the JSON. The task did not say it | The task says it |
| py-carriers | With an unknown carrier and no weight, only one of two errors was accepted. "Postage" counted as the name of a carrier | Tested with a known carrier, and whole words only |
| ts-no-callbacks | Asking for a user and their orders at once was refused | The task says that orders wait for the user |
| py-shared-tags | A store that hands out copies was refused | The README of the repo says that it hands out the articles themselves |
| ts-one-money | The reference fix changed how amounts below zero look, although nothing may change. An amount in a comment was refused | The fix is right now, a test checks it, and comments do not count |
| py-lost-cent | A wrong way to break ties was accepted | One more test |

The reviewer also found things that a task asks for and no hidden test checks, such as adding a test, or changing the wrong visible test in py-wrong-test. These stay: hidden tests only measure if the code does what was asked.
