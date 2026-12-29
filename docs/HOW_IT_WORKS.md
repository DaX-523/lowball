# How Lowball works

One section per milestone: what was built and why it works this way.

## Milestone 1: workspace, sandbox, tools and loop

### What was built

| File | Job |
|---|---|
| `packages/server/workspace.ts` | The job's private copy of the repo, the path checks, the diff and the undo |
| `packages/server/sandbox.ts` | One locked-down Docker container per job |
| `packages/server/agent/tools.ts` | The seven tools and their limits |
| `packages/server/agent/loop.ts` | The hand-written agent loop |
| `packages/server/agent/context.ts` | Compaction: shortening old tool results |
| `packages/server/jobs.ts` | Runs one job from start to finish, and undoes it |
| `packages/server/cli.ts` | The command line |

Try it without bids, with a limit that you choose:

```
npm run sample -- /tmp/demo
npm run lowball -- run --repo /tmp/demo --test "npm test" --limit 0.05 --job "Users are logged out after a few seconds"
npm run lowball -- undo <job id>
```

### The path of one job

1. Check that Docker runs. This comes first, so a failure leaves nothing behind.
2. Make a git worktree in `~/.lowball/jobs/<id>/work` on a new branch, `lowball/<id>`.
3. If there is an install command, ask, then run it in its own container with a network.
4. Start the job's container, without a network. Run the tests once: the baseline.
5. Run the loop.
6. Run the tests again ourselves, and compare with the baseline.
7. Take the diff and remove the container. The user keeps the work or undoes it.

### The loop

Each turn makes one model call, runs the tool calls it asked for in order, and adds the results to the history. The tools have no `execute` function, so the AI SDK returns after one call and the rest is our code. It ends when the agent calls `finish`, after 60 steps, on cancel, when the meter refuses, or when the same call is made five times.

One rule keeps the history valid: **every tool call gets exactly one result**. Providers reject a history that breaks it. So calls that come after `finish`, or after a cancel, get a "Not run" result. The SDK already answers calls with broken input, so the loop skips those.

`reserve` and `settle` are in the loop, around every model call and every retry. The real meter behind them came in milestone 2.

### Why it works this way

**Turning git hooks off is not enough.** Git config can also name programs to run, such as `core.fsmonitor`. The agent can write any file in its container, so it could plant a config, and our next `git diff` on the host would run it. We reproduced this. Three things stop it: the container sees `.git` as an empty read-only file, the server tells git where its folder is instead of reading `.git`, and nested repos are removed before every diff.

**Blocking `.env` in the file tools is not enough.** The agent can also run `cat .env`. So committed private files are covered with an empty file inside the container. The file on disk does not change, so nothing shows up in the diff.

**Undo leaves no trace.** A normal `git add` in a worktree writes objects into the user's `.git/objects`, and they stay after the worktree is gone. We point git at a private index and a private object folder inside the job folder. A test compares every file in the repo, by hash, before the job and after the undo.

**Processes are killed after every command.** Without this, a background process could swap a file for a link between our path check and our write. `kill -9 -1` inside the container reaches every process except process 1. If the container is too full to start even that, we restart it.

**Search runs in the container.** The other file tools run on the host. Search uses ripgrep from the sandbox image, so nobody has to install it, and private files are already empty there.

**Compaction works in batches.** Changing an old message breaks the provider's cache from that point on, and the next call pays full price for it. So it waits until at least 15,000 tokens can be saved, then shortens everything older than 6 steps at once.

### Where this differs from the spec

- Repeated calls: the count starts again after a successful edit. Without that, running the same test command after five edits would pause a healthy job.
- Install runs in a separate container, because Docker cannot add a network to a container made without one.
- Job details are in a small `job.json` for now. SQLite comes with the events in milestone 3.

### Known limits

- Git commands do not work inside the container, so tests that call git will fail there.
- The agent can edit tests or the `test` script. The baseline does not catch that. Review must point it out (milestone 3).
- A command can print the content of git-ignored files. They can only come from the install step or the agent's own commands, never from the user's folder.
- Private files are found by name. A secret in a file with an ordinary name is not hidden.

## Milestone 2: scout, bids, pricing, haggling and the meter

**Real costs, checked once.** On 25 Dec 2026 one full job, from scout to undo, ran on the paid DeepSeek model. OpenRouter's usage for the key went up by $0.000595302. Our meter said $0.000600. The difference is that we round every one of the 8 calls up to a whole micro-dollar. The replies are saved in `recordings/paid-deepseek.jsonl`, and a test replays them.

That was one model without a price for cache writes, and no call was refused. So those two cases are still only covered by tests with made-up replies.

### What was built

| File | Job |
|---|---|
| `packages/core/money.ts` | Whole-number money. Always rounds up |
| `packages/core/pricing.ts` | Turns a list of items into a likely range and a limit |
| `packages/core/haggle.ts` | Answers an offer, with code only |
| `packages/server/meter.ts` | Blocks any call that could cross the limit |
| `packages/server/agent/call.ts` | The only place that calls a model. Retries, and reading errors |
| `packages/server/agent/wrapup.ts` | Tells the agent to finish when money runs low |
| `packages/server/scout.ts`, `bids.ts` | Look at the repo, then ask three models for a bid |
| `packages/server/prices.ts` | Live prices, a 24-hour copy, and a snapshot as backup |
| `packages/server/models.ts` | Who takes part, and dev mode |
| `packages/server/calibration.ts` | Corrects the quotes of a model with what its finished jobs really cost |
| `packages/server/receipt.ts`, `cli.ts` | The receipt and the command line |

Try it with free models:

```
npm run sample -- /tmp/demo
LOWBALL_DEV=1 npm run lowball -- run --repo /tmp/demo --job "Users are logged out after a few seconds"
```

### From a job to a deal

1. The scout reads the repo with three read-only tools and sends a brief.
2. Three bidders get the job and the brief at the same time. Each sends items with steps and output tokens. None of them sends a price.
3. Our code prices every item set. The user sees a likely range and a limit.
4. The user makes up to three offers. Code answers from the prices it already has, so no model is called.
5. The deal is saved. The agent gets the agreed items, and a "Not included" list of what was haggled away.

Scouting and bidding have their own limit of 5 cents. It is split into parts that add up to 5 cents, one for the scout and one for each bidder. Each part has its own meter, so three calls at the same time still cannot cross it.

### Why it works this way

**The limit is not just "the quote plus some".** Before each call the meter holds back the worst case: every token at the highest input price, plus room for the answer. The limit is the largest amount that any planned call needs, counting what was spent before it. That is why a job that matches its quote never pauses.

**The plan uses real sizes where we know them.** A bidder counts its own first prompt, so its reply tells us how many bytes it puts in one token. With that we turn the agent's real first message and the likely files into tokens. Only the rest is assumed: what a step adds, what it writes, and how much of the bidder's own `outputTokens` to believe. The numbers are at the top of `pricing.ts`, and `npm run evals:fit` shows where they come from.

**Calibration moves the middle first.** For each model we keep `real cost / planned cost` of finished jobs. The median corrects the plan. The 20th and 80th percentile, seen from that corrected middle, make the likely range. The limit is at least 1.5 times the corrected plan, so it follows the real costs too. A model starts with what the evals measured, and after five jobs on this computer its own jobs count instead. When the formula changes, old ratios are thrown away, because they corrected other mistakes.

**What the meter holds back is not corrected.** It is about the worst case of one call, and a model that is cheap on average can still send one long reply.

**There are two safe ways to count tokens, and the meter uses the smaller one.** One token for every 2 bytes of everything is safe but far too high. The provider's own count from the last call, plus 2 bytes per token for what was added since, is much closer.

**One loop for three jobs.** The scout, the bidders and the agent all use `runLoop`, with other tools and other words. A bid that does not fit goes back to the bidder as a tool error, the same way a failed edit goes back to the agent.

**Forgive the form, not the content.** Real free models sent a list as plain text, and three core items instead of one. The first is accepted, because the content was fine. The second goes back with the reason, because it changes the price. Each refusal costs a call, so it has to be worth it.

**A refused call costs nothing, a broken one costs everything.** A call is free only when the provider returned an error and no output. After a timeout, a broken connection, a cut answer or a cancelled call nobody knows the cost, so the full reservation counts as spent. OpenRouter can hide an error inside a normal HTTP 200 answer. `honestStatus` in `call.ts` looks at the body and gives such an answer the status it should have had.

**Dev mode uses real prices on free models.** At $0 there is nothing to haggle over and nothing for the meter to stop. So a free model does the work, and our code charges what the paid one would cost. Every price says "test prices". `max_price` is 0 on these calls, so OpenRouter cannot send one to a paid provider.

**Real replies are recorded and replayed.** `LOWBALL_RECORD=<file>` saves what the models sent, without the key or the prompt. The tests in `bids.test.ts` replay a real scout and real bids for free.

### Known limits

- The token counts are still estimates. A call that costs more than its reservation is counted as a `reserve_miss` and shown on the receipt.
- We count an error without output as free. OpenRouter's docs do not promise that, and the paid run had no refused calls. If it is wrong, the key's usage would be higher than our total.
- `max_price` keeps calls to providers at the quoted price. If the cheapest one goes away, the job stops instead of paying more.
- Bids are only as good as the bidder's guess. Calibration corrects what a model gets wrong every time, not what it gets wrong once.
- Claude Sonnet has no starting correction, because no eval mode takes its bid. Its first five quotes can be far off.
- The command line cannot go on with a job after the program has ended. The browser version can, since milestone 3.

## Milestone 3: events and web screens

### What was built

| File | Job |
|---|---|
| `packages/core/events.ts` | The shape of every event, checked with Zod |
| `packages/core/view.ts` | Turns a list of events into what the screen shows. Runs in the browser and in tests |
| `packages/server/db.ts` | Jobs and events in SQLite |
| `packages/server/runner.ts` | Moves a job from one state to the next, and says no to clicks that do not fit the state |
| `packages/server/http.ts`, `main.ts` | The local server, its checks, and the link |
| `packages/web/src/store.ts` | Receives events and reconnects |
| `packages/web/src/*.tsx` | The screens |
| `packages/server/test/serve-recorded.ts` | The real server with recorded model replies |
| `packages/web/screenshots.ts` | Plays whole jobs in Chrome and saves the pictures in `docs/screenshots` |

```
npm start                    the real thing, with the key from .env
LOWBALL_DEV=1 npm start      free models and test prices
LOWBALL_MODEL=<id> npm start one paid model scouts, sends the only bid and does the work
LOWBALL_CAP=0.05 npm start   the most that one job may cost, scouting and bids included
npm run recorded             recorded replies: no key, no cost
npm run recorded -- --heavy  the same, with longer replies, so a deal reaches its limit
```

### From a click to the screen

1. A click is a normal HTTP request, such as `POST /jobs/<id>/offer`. The answer only says if the click was allowed.
2. The runner does the work and creates events. Each one is saved first and then sent over the WebSocket.
3. The page adds the event to its view, and React draws the view. No screen draws from the answer to a click.
4. After a reload the page asks for all events after number 0. After a lost connection it asks for those after the last number it saw. Both ways end in the same view.

### Why it works this way

**One source for the screen.** If the page also kept its own state, a reload could show something else. Here a reload, a second tab, a restart and a recording all run the same function over the same events. The browser test compares all words on the screen before and after a reload, at six moments of one job.

**Save first, then send.** The other way round, a crash in between would leave something on the screen that no longer exists.

**A restart never goes on by itself.** Going on costs money, so the user has to say so. What was held for a call that was cut off counts as spent, because nobody knows what it cost. The agent's messages are saved after each step, so it goes on from there.

**Two ways to stop.** "Stop" waits for the reply that is already being paid for, so the meter stays exact. "Stop now" cuts it off and keeps the full hold.

**The token is in the path.** Any web page can send requests to `127.0.0.1`. A cookie would be sent along with them, but a token in the path has to be known. The `Host` check stops a domain that points to `127.0.0.1`, and the `Origin` check stops other pages. A second server on the same folder is refused, because each would think that the other one's jobs were cut off.

**Every number is the same everywhere.** A limit is shown with the same digits on the bid, the meter and the receipt, and always rounded up. A first-time user saw $0.06 on a bid and 0.0515 on the meter, and trusted neither. See `playtest.md`.

**Apply does not commit.** The changes land in the user's files, where they can look at them with their own tools and undo them. If one part does not fit, nothing is changed.

### Known limits

- The pictures and browser tests use recorded replies, and the token counts for the "Paused" pictures were raised to reach the limit. One live job on paid DeepSeek ran in the browser on 25 Dec 2026: 17 seconds from the click to the applied change, with a reload in the middle. The replies and OpenRouter's usage for the key both say $0.00058282.
- A hold for a call with an unknown cost stays counted for good. We do not look up the real cost later.
- All events of a job are sent again after a reload. A long job has a few hundred, so this is fast enough.
- The rupee rate is typed in by the user, 93 to begin with. It is not loaded from anywhere.
- The browser tests need Chrome and Docker.

## Milestone 4: evals

The evals ran with paid models on 25 Dec 2026. The numbers are only in the README, because they are made from the results files. There were three full starts. The first one stopped early because of a bug in our code. OpenRouter lets a new account send 20 requests a minute to one model, and we took that refusal for the end of the free requests of the day. After the fix everything ran again. That second run showed that our quotes were about four times too high. So we added 10 hard tasks, measured the tokens of every call on half of all tasks, corrected the formula, and ran everything a third time.

### What was built

| File | What it does |
|---|---|
| `evals/tasks/`, `evals/bases/` | 30 tasks: a repo, the job, a reference fix and hidden tests. The hard ones share larger repos |
| `evals/split.ts` | Which half of the tasks the formula is fitted on, and which half judges it |
| `evals/explain.ts`, `evals/fit.ts` | Which assumption in a quote was wrong, and the starting corrections for each model |
| `evals/check.ts` | Proves without a model that each task fails before its fix and passes after it |
| `evals/run.ts` | Bids once for each task, three modes, a pilot, and a limit for everything |
| `evals/results.ts` | The results file, what was paid, and the budget |
| `evals/report.ts` | Works out the numbers and writes the table into the README |
| `packages/web/recording.ts` | Plays a recorded job and saves it as `docs/lowball.gif` |

### The path of one task

1. Scout the repo and ask for three bids. Both are saved, and all three modes use them.
2. For each mode, make the deal and let the agent work in the same loop, sandbox and meter as a real job. A pause at the limit means "keep the work so far".
3. When the agent has stopped, copy the hidden tests in and run them in a new container.
4. Save the result, and only then delete the workspace.

### Why it works this way

**Hidden tests, copied in late.** An agent that can see the tests can write code for the tests. These are not in its repo while it works, and they get their own folder, so they cannot replace a test that it wrote.

**A second solution for every task.** A test can be unfair without anybody noticing, because the reference fix was written by the same person. A fresh reviewer solved each task another way. Six tasks refused a sensible solution or did not say what they wanted, and one reference fix was wrong. All of that was changed before a model saw a task. The list is in `DECISIONS.md`.

**Paid work is never paid for twice.** Every amount is saved when it changes, and the agent's messages after each step. After a 402 or a crash, the same command goes on from the last step. A call that a crash cut off counts with its full hold.

**The budget holds back worst cases.** Four tasks run at once. Each deal reserves its whole limit first, and gives back what it did not use. So the total cannot pass $5, even if every job goes to its limit.

**One version of the code for one table.** The results file has a fingerprint of the code, the prompts and the tasks. If one of them changes, the runner refuses to go on and wants a reason for a new start. That reason goes into the README.

**The README cannot be wrong by hand.** A test compares the block in the README with what the newest results file gives. Results of free models are refused.

### Known limits

- Each task runs once in each mode. A model can be lucky, so small differences between the modes mean little.
- The middle bidder passed every task, also the hard ones. So the tasks do not show where it starts to fail, or whether haggling makes its work worse.
- The hard repos have a few thousand lines. That says nothing about really large ones.
- Limits are much closer to the real cost now, so more jobs stop at them, above all with the cheap bidder. One of its tasks failed because of that. With a user there to add money, it could have gone on.
- The "money is short" message now comes in most jobs of the middle bidder, because two worst-case replies are a large part of a small limit. No job skipped an agreed item just because of the message: all skipped items were in jobs that stopped at their limit.
- The formula was fitted on 15 deals for each model, and judged by one run. The share of jobs inside the likely range could be some points higher or lower next time.
- Hidden tests check if the code does what was asked, not if it is nice to read, and not if a dropped or a promised test was any good.
- If a provider raises its price between the bids and the work, that job stays open and the results are not complete.

## Milestone 5: the public demo

It is live at https://lowball.dakshdhama.in, on Vercel. Only the built files are uploaded, by hand, so Vercel has no access to the repo and a push does not change the site. To publish a new version, run the test for private text, build, and upload:

```
npx vitest run packages/web/test/demo.test.ts
npm run demo:build
npx vercel deploy packages/web/dist-demo --prod --project lowball --local-config packages/web/vercel.demo.json
```

### What was built

| File | What it does |
|---|---|
| `packages/web/demo/jobs.ts` | The three jobs: what the user typed, on which repo, and which deal was made |
| `packages/web/demo/record.ts` | Does a job for real, with the same server code as the app, and saves its events |
| `packages/web/demo/check.ts` | Finds keys, home folders, email addresses and names in a recording |
| `packages/web/demo/player.ts` | Plays the events, waits for the visitor, and answers offers |
| `packages/web/demo/pages.tsx` | The first page, and the bar that says "Recorded job" |
| `packages/web/src/store.ts`, `live.ts` | The screens now take their events from a driver: the server, or a recording |

```
npm run demo             builds the static page and shows it on 127.0.0.1
```

### From a recording to the screen

1. The player sends the saved events to the screen one by one, with the long waits cut short.
2. At the bids it stops. The offers that were made in the recording are left out.
3. The visitor makes up to three offers. `answer()` from `packages/core` replies in the browser, with the prices and corrections saved in each bid.
4. The visitor takes a deal. If it is the recorded one, the recording goes on. If not, the page says that nobody recorded that deal, and plays the one that was.
5. If the job paused at its limit, the recording waits again, and then shows what its user did.

### Why it works this way

**The screens did not have to change.** They were built from events only, so a reload and a restart already worked. A recording is one more place where events come from. Only the buttons that would do something real are gone.

**`core` has no Node code.** That rule was there for this page. The code that answers a visitor is the same file that answers a user, not a copy.

**A recording is not edited.** The script saves what the server sent. If the check finds something private, it saves nothing, and it does not print what it found. The repos come from the eval tasks, so there is no private code in them.

**The page says what is not real.** The bar stands above every job. A deal that was not recorded is named as such, because pretending that it ran would be a lie about what a model did.

### Known limits

- A reload starts the recording from the beginning.
- Only one deal of each job was recorded, so another deal shows its real price but not its work.
- The prices are from the day of the recording.
- The check knows common kinds of keys and names. Somebody should still read a recording before it is published.

## Safety limits and portfolio files

### What can cost money, and what stops it

| Way to lose money | What stops it |
|---|---|
| Many jobs in a row, or a script that starts them | `packages/server/wallet.ts`: 2 paid jobs and $0.50 in any 24 hours |
| Closing the app during scouting, then "Try again", over and over | What was spent is saved after every call, so the 5 cents for the quote stay 5 cents |
| Adding money at a pause in the command line, past `--cap` | Added money must fit in the cap and in the daily limit |
| A provider that reports a cost of $0 for a paid call | `meter.ts` works the cost out from the tokens, or keeps the full hold |
| A provider that charges a fee per request | `max_price.request` is 0, so such a provider is never picked |
| Somebody who loads the public demo in a loop | It calls no model. Long caching protects the free traffic of the host, and so does a firewall rule |

### How the wallet works

The meter guards one deal. The wallet guards everything together. It is one small SQLite file, `~/.lowball/spending.db`.

1. `startJob()` counts the job. If the repo turns out to be unusable, the job is given back.
2. `hold(amount)` sets the worst case of a call aside, in the same step that checks the limit. Two programs that ask at the same time cannot both get the last cent.
3. `settle(id, amount)` replaces that with the real cost.

A row leaves the count 24 hours after it was made. A fixed "per day" would allow four jobs around midnight.

If the program dies between 2 and 3, the hold stays. That counts too much, never too little.

### The public site

`packages/web/vercel.demo.json` holds the headers. `npm run demo` uses the same content policy, so a problem with it shows up on this computer first. One visit is 7 requests. A second one needs far fewer, because the browser keeps the files.

Two firewall rules in the Vercel project are live since 28 Dec 2026: 15 requests from one address in 10 minutes, and only GET and HEAD. Tested on the live site: a whole visit works, the 16th request gets the answer 429, and a POST gets 403. To see or change them: `npx vercel firewall rules list --project lowball`.

The firewall counts by address. People behind one office network share the count, and an attacker with many addresses does not. On the free plan, 10 minutes is the longest it can wait.

### The video and pictures

`npm run portfolio` makes `docs/portfolio/` again: one video, a six-second preview and six pictures, filmed from the built demo. The jobs in it were done by paid models, so the prices are real. The page's clock stands still between two pictures, so the film is smooth on any computer.

