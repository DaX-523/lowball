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

## Fixing the quotes, 25 Dec 2026

The owner decided on 25 Dec 2026: correct the middle estimate first, then the range and the limit. Fit on one half of the tasks and judge by the other. Add 10 harder tasks. $5 stays the limit for all eval runs together.

| Decision | Why | What the other way would be |
|---|---|---|
| The halves were fixed before anything was measured, and all tasks on one hard repo are in the same half | Otherwise the check would see a repo that the fit has seen | Split at random |
| Several hard tasks share one repo of about 2,000 lines | 10 different repos of that size would mostly be filler | One repo for each task |
| The hold-back in the limit is not corrected by calibration | It is about the worst case of one call. A model that is cheap on average can still send one long reply | Correct it too, and pause more often |
| Ratios are saved with the version of the formula, and older ones are forgotten | A ratio to another plan means nothing | Mix them, and learn wrong numbers |
| A model starts with what the evals measured, until this computer has 5 jobs of its own | The first quotes were the worst ones | Start from the plain formula |
| Round numbers in the formula, not the ones with the smallest error | 15 deals of each model are few. The best row of a search over hundreds of settings would fit luck | Take the best row |
| The formula has the same numbers for every model, and one correction for each | A model without any data then still gets a fair first quote | Fit every number for every model |
| A step keeps 3,000 worst-case tokens free, although it is now planned with fewer | Real steps are uneven: one tool result can be 20 times bigger than the next | Make it smaller, for lower limits and more pauses |
| Claude Sonnet starts without a correction | No eval mode takes its bid, so nothing was measured. Its first quotes can be wrong by a factor of two | Pay for a run with it |

### Changes to the hard tasks before the first run

A fresh reviewer solved all 10 tasks, passed all hidden tests at the first try, and found none unfair. For three bug tasks it had seen the fixed code in a sibling repo first, so there "first try" says little. No model had seen any of these tasks before these changes:

| Task | What was wrong | Change |
|---|---|---|
| ts-one-clock | A folder inside `src/` crashed one test. The text said six files, and it is five | The test reads folders too, and the text says five |
| py-null-comparisons | `30 BETWEEN 99 AND NULL` is FALSE in SQL. No text said so. A sentence about sorting NULL was wrong, and BETWEEN is only wrong without an index | The README and the text say it right |
| ts-refund-too-much | The text said that the credit note was wrong in its own way. It only repeats the wrong formula. The README said that one file rounds, but refunds are rounded in another | Both corrected |
| ts-partial-shipments | Nothing said what the HTTP route should do | The text says that it stays as it is |
| py-unpaid-breaks | The text did not say what a break of "soon" in a CSV file is, or that a cent may be off. The reference fix failed on digits such as "²" | The text says both, and the fix is right |
| py-pay-rules | The reference fix did not add the new file to the table in the README | It does now |

## Milestone 5: the public demo, 25 Dec 2026

| Decision | Why | The other way |
|---|---|---|
| The demo uses the screens of the app, fed by a recording | What a visitor sees is the real product, and there is one set of screens to look after | A separate page that only looks like it |
| Offers made in a recording are left out | The visitor makes their own, and three is the most for one job | Play them, and let nobody haggle |
| A deal that was not recorded leads to the one that was, and the page says so | The price of any deal is real, but its work never happened | Only allow the recorded deal, or act as if it ran |
| Buttons that do something real are gone, not switched off | A visitor cannot stop, pay or apply anything | Show them and explain on a click |
| The contacts and refund jobs are the first runs that got a deal. For a pause at the limit, the parcels job was recorded again with the full task text | With one sentence as the job, none of seven cheap jobs reached its limit. With the full text both did, and the first of them is used | Show no pause, or act one out |
| The waits between events are cut to about a second, and the page says so | Nobody watches a model think for 20 seconds | Real time |
| The jobs use repos from the evals, with shorter words for the job | There is no private code in them, and a visitor reads one sentence | A repo of our own, or the long task texts |

## Publishing the demo, 27 Dec 2026

| Decision | Why | The other way |
|---|---|---|
| The demo is always built with `NODE_ENV=production` | A development build of React has the folder names of this computer in it. A test found that | Trust the shell that builds it |
| The test for private text looks at the files that get published, not only at the recordings | The build could add something | Check the recordings only |
| The picture of a shared link is made from the built page and a recorded job | Its fonts, colours and numbers stay true | Draw it by hand |
| Vercel hosts it | `dakshdhama.in` is already there, the free plan covers a personal site, and the page is only files | GitHub Pages, which needs a public repo on a free plan |
| The built files are uploaded by hand, and the project is not connected to GitHub | Vercel gets no access to the private repo, and nothing goes public by accident with a push | Publish on every push |

## Safety limits, 28 Dec 2026

| Decision | Why | The other way |
|---|---|---|
| 2 paid jobs and $0.50 in any 24 hours, changed only by a setting | One or two runs is what the owner asked for. A button on the page could be clicked by mistake | A higher limit, or a switch on the page |
| A rolling 24 hours | A calendar day allows a double share around midnight | Reset at 00:00 |
| The evals do not use the daily limit | They have `EVAL_LIMIT_USD`, and one run is 90 jobs | Count them too, and raise the limit for each run |
| The evals were not run again | The limits change no prompt, tool or price. A new run costs about $2 | Run them again for a new fingerprint |
| The site is limited by a rule at the host, not in the page | The page is only files. A counter in the browser is gone with a new window | A server only for counting, which costs money itself |
| The site may be shown in a frame on `dakshdhama.in` only | The portfolio may want to show it | No frames at all |
| The portfolio video has captions and no sound | It can play by itself on a page, and nobody has to listen | A voice |
| The six-second preview shows an offer, the smaller deal and the meter, and plays the work much faster than it was | A project card gets one look, and haggling is what the project is about | The first seconds of the long video |

## A cleaner history, 28 Dec 2026

| Decision | Why | The other way |
|---|---|---|
| Personal notes were taken out of old versions of two documents, so every commit has a new number | They have nothing to do with the project. No code, test or result in any commit changed | Leave them there |
| The commit numbers in the four results files were changed by a script to the new ones | A number that leads nowhere helps nobody. The fingerprint of the code in each file is the same as before | Keep the old numbers |

