# Lowball

**[Try the live demo: lowball.dakshdhama.in](https://lowball.dakshdhama.in)**

A coding agent you haggle with: three models bid on your job, you take a bid or offer less, and the price you agree on is a hard limit.

![A recorded job: three bids, an offer below the limit, the work with a running meter, and the review](docs/lowball.gif)

*A recorded job. Free models did this one, so its prices are test prices.*

The live demo plays three recorded jobs, and you can haggle with their bids. No model runs in it, and nothing is charged. `npm run demo` shows the same page on your own computer.

Built with [Claude Code](https://claude.com/claude-code).

## Results

30 tasks, half TypeScript and half Python. 20 are easy: small repos with 8 bugs, 6 features, 3 refactors and 3 traps. 10 are hard: repos of 2,000 lines or more with 4 bugs, 4 features and 2 refactors, and each fix changes 3 to 6 files. Hidden tests decide if a task is passed. They are copied in only after the agent has stopped. Every task was checked first: its hidden tests fail before a reference fix and pass after it.

- **Full:** the middle bidder does its whole bid, at its asking price.
- **Haggled:** the same bidder gets its own lowest price and drops what does not fit.
- **Cheapest:** the cheap bidder does its whole bid, at its asking price.

<!-- Made by npm run evals:readme. Do not edit by hand. -->

All 30 tasks were run again, because the quotes were corrected and 10 hard tasks were added. The results before are in [run-2.json](evals/results/run-2.json).

|  | Full | Haggled | Cheapest |
| --- | --- | --- | --- |
| Deal | GPT-6.1 Terra, the whole bid | GPT-6.1 Terra, its own lowest price | DeepSeek Flash, the whole bid |
| **Tasks passed** | **30 of 30** | **30 of 30** | **27 of 30** |
| Cost per task | $0.0315 | $0.0226 | $0.0108 |
| … scouting and bids | $0.0091 | $0.0091 | $0.0091 |
| … the work | $0.0225 | $0.0136 | $0.0018 |
| Cost per passed task | $0.0315 | $0.0226 | $0.012 |
| Times the limit was crossed | 0 | 0 | 0 |
| Calls that cost more than was held for them | 0 | 0 | 0 |
| Jobs that paused | 0 of 30 | 1 of 30 | 6 of 30 |
| … because of the limit | 0 | 1 | 6 |
| Jobs that got the "money is short" message | 27 of 30 | 29 of 30 | 11 of 30 |
| … and then skipped an agreed item | 0 of 27 | 1 of 29 | 6 of 11 |
| Agreed items skipped after the message | 0 of 72 | 1 of 29 | 18 of 35 |
| … of those, in jobs that stopped at their limit | 0 of 0 | 1 of 1 | 18 of 18 |
| Agreed items skipped without the message | 0 of 9 | 0 of 1 | 0 of 57 |

All three modes used the same scouting and bids, so that part was paid once. **Haggled is cheaper partly because it does less:** it dropped 34 tests items and 17 docs items on 30 tasks. The hidden tests do not check those.

**Easy and hard tasks**, cost per task

| Tasks | Mode | Passed | Scouting and bids | Work | Together | Limit | Paused | "Money is short" |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 20 easy | Full | **20 of 20** | $0.008 | $0.014 | $0.0219 | $0.0348 | 0 of 20 | 19 of 20 |
| 20 easy | Haggled | **20 of 20** | $0.008 | $0.0077 | $0.0157 | $0.0239 | 0 of 20 | 20 of 20 |
| 20 easy | Cheapest | **19 of 20** | $0.008 | $0.0008 | $0.0088 | $0.0015 | 2 of 20 | 5 of 20 |
| 10 hard | Full | **10 of 10** | $0.0112 | $0.0396 | $0.0508 | $0.0911 | 0 of 10 | 8 of 10 |
| 10 hard | Haggled | **10 of 10** | $0.0112 | $0.0252 | $0.0364 | $0.0567 | 1 of 10 | 9 of 10 |
| 10 hard | Cheapest | **8 of 10** | $0.0112 | $0.0036 | $0.0148 | $0.0048 | 4 of 10 | 6 of 10 |

**Full against Haggled, only on the 30 tasks where something was dropped** (this time, all of them). Haggled does less work here, so a lower cost is not the same job for less money.

|  | Full | Haggled |
| --- | --- | --- |
| **Tasks passed** | **30 of 30** | **30 of 30** |
| Agreed items | 81 | 30 |
| Cost per task | $0.0315 | $0.0226 |
| … of that, the work | $0.0225 | $0.0136 |
| Work per agreed item | $0.0084 | $0.0136 |
| Cost per passed task | $0.0315 | $0.0226 |
| Limit per task | $0.0535 | $0.0348 |

**Quote against real cost**, only on the 15 tasks that the price formula was not fitted on

| Model | Deals | Estimates together | Real cost together | Middle deal | Inside the likely range | Used of the limit, middle deal |
| --- | --- | --- | --- | --- | --- | --- |
| GPT-6.1 Terra | 30 | $0.5029 | $0.5107 | the same | 16 of 30 | 37% |
| DeepSeek Flash | 15 | $0.0237 | $0.0252 | 8% less | 9 of 15 | 54% |

Together, 25 of 45 jobs (56%) cost what the likely range said. The aim was 60%.

**The first quotes were about four times too high.** In the first full run ([run-2.json](evals/results/run-2.json), 20 easy tasks), the estimate of the middle job was 4.2x its real cost, and only 2 of 60 jobs cost what the likely range said.

To find out why, the first formula was measured again on 15 tasks, with the tokens of every call saved ([measure-1.json](evals/results/measure-1.json)). For the middle job:

| What the formula assumed | GPT-6.1 Terra: assumed | real | estimate, if only this had been right | DeepSeek Flash: assumed | real | estimate, if only this had been right |
| --- | --- | --- | --- | --- | --- | --- |
| Tokens written per step | 875 | 243 | 2.2x | 641 | 712 | 1.9x |
| Steps | 9 | 8 | 2.8x | 10 | 6 | 1.0x |
| Tokens in the first prompt | 4,049 | 2,139 | 3.9x | 4,057 | 2,931 | 1.6x |
| Tokens added per step | 1,500 | 467 | 3.3x | 1,500 | 1,089 | 1.8x |
| **All of it** | 4.1x | 1.0x | 1.0x | 1.6x | 1.0x | 1.0x |

What changed after that, using only these tasks:

- **Real sizes where we know them.** The tokens of the first prompt come from the bidder's own count, not from a guess of 4 bytes per token. A step adds 500 tokens and 10% of the likely files, instead of 1,500 for every repo.
- **Less writing.** A step writes 250 tokens and 5% of the likely files, plus 25% of what the bidder announced. Before, it was 400 plus all of it.
- **The middle is corrected first.** For each model, the estimate is multiplied by the median of real cost divided by plan. The likely range and the limit are then set around that number, so the limit comes down too.

**Tasks that failed in at least one mode:** 3 of 30.

| Task | Full | Haggled | Cheapest |
| --- | --- | --- | --- |
| [py-unpaid-breaks](evals/tasks/py-unpaid-breaks/task.md), hard | passed | passed | **failed**: 1 of 13 hidden tests fail |
| [ts-csv-import](evals/tasks/ts-csv-import/task.md) | passed | passed | **failed**: 5 of 6 hidden tests fail. The next call could cross the limit. |
| [ts-default-operator](evals/tasks/ts-default-operator/task.md), hard | passed | passed | **failed**: 1 of 10 hidden tests fail |

Made from [run-3.json](evals/results/run-3.json), run on 2026-12-25 with the code of commit `48b3b37`. Every deal, with its prices and the tokens of each call, is in that file. Our meter counted $1.41, and OpenRouter charged $1.40.

<!-- End of the results -->

What these tables cannot show:

- Each task ran once in each mode, so a small difference can be luck. When a mode passes every task, the table does not show where it would start to fail.
- Hidden tests check the core of a job. They do not check the tests or docs that haggling dropped, so a haggled job can pass and still give you less.
- The "money is short" message comes when the money left may not cover two more replies in the worst case. In a small deal that is early on, so many jobs get it. Where agreed items were skipped after it, the table says how many of them were in jobs that then stopped at their limit.

## Run it

You need Node 24, Docker and git. On Windows, use WSL.

```
npm install
npm run recorded         recorded replies: no key, no cost. It prints a link to open
```

For real jobs, put a key from [OpenRouter](https://openrouter.ai/settings/keys) into `.env`:

```
OPENROUTER_API_KEY=...
```

```
npm start                        opens on 127.0.0.1 and prints a link with a secret token
LOWBALL_DEV=1 npm start          free models at test prices, nothing is charged
LOWBALL_CAP=0.05 npm start       the most that one job may cost, scouting and bids included
LOWBALL_JOBS_A_DAY=5 npm start   paid jobs in 24 hours, 2 by default
LOWBALL_DAY_LIMIT=1 npm start    dollars in 24 hours, for all paid jobs together, 0.50 by default
npm run lowball -- run --repo <folder> --job "<what to do>"      the same in the command line
```

```
npm run demo                     the page with recorded jobs: no server, no key, no cost
npm test                         needs Docker, and Chrome for the screens
npm run evals:check              checks the 30 tasks, without a model
npm run evals -- --dev --tasks ts-wrong-day      one task with free models
npm run evals                    the table above. It costs real money and stops at EVAL_LIMIT_USD, 5 by default
```

## How haggling and the meter work

1. A cheap model scouts the repo and writes a short brief. Then three models bid. A bid is a list of items with the work each one needs: the core of the job, and maybe tests, docs or cleanup.
2. **Models propose work, and code sets prices.** No model ever writes a price. Code works out what the planned calls cost, shows a likely range, and sets the limit.
3. You offer less, and code answers at once, without a model. **A price only drops when something changes:** an item is left out, or a cheaper model does the work. You can lock what you must keep.
4. Before each model call, the meter holds back the most that this call can cost. If that does not fit into what is left, the call is not made and the job pauses. Then you add money, keep the work so far, or undo everything.
5. The agent works in its own copy of the repo. Afterwards our code runs your tests, not the agent. Your files change only when you press "Apply to my branch", and nothing is committed.

**Quotes are estimates. The limit is what is guaranteed.** A job can cost less than its quote, or stop at its limit before it is done. The limit of a deal does not cover scouting and bids. They have their own limit of 5 cents and their own line on the receipt.

More about how it is built and why: [docs/HOW_IT_WORKS.md](docs/HOW_IT_WORKS.md).

## Safety

- Commands of the agent run in a Docker container without a network, without your environment variables and without your key. Lowball never runs them on your computer directly.
- Packages are installed only after you have seen the exact command and said yes. That is the only step with a network.
- **Code from your repo goes to the model providers.** `.env` files, key files and everything that git ignores are never sent.
- Text in a repo can hold orders for the agent. It is told to ignore them, and the sandbox and the path checks hold even if it does not. Read the changes before you apply them. Files that can run code later are marked.
- The server listens only on `127.0.0.1` and wants a secret token, so other web pages cannot use it.
- **All paid jobs share one daily limit:** 2 jobs and $0.50 in any 24 hours. The app and the command line count together, and a restart does not reset it. Money is set aside before each call, so a crash cannot hide what was spent. The evals have their own limit.
- The public demo has no server and no key and calls no model. A visitor cannot spend anything.

## Known limits

- The limit holds as long as the input is not larger than our count of it, which allows for one token for every 2 bytes. A call that still costs more than was held for it is logged and counted in the results.
- Each call holds back its worst case, as if the provider remembered nothing of the job. So a job pauses before its limit, and with a lot of code in its context it can pause with a good part of the money left.
- Quotes start from what the evals measured for a model. After five finished jobs on your computer, they follow what your own jobs cost. Claude Sonnet did no work in the evals, so its first quotes are the least certain.
- For a very small job, scouting and three bids can cost more than the work.
- If a call breaks off and nobody knows what it cost, its full hold stays counted.
- If the cheapest provider raises its price after a deal, the job pauses, because the deal was made at the old one.
- The daily limit was added after the evals. It changes no prompt, tool or price, so they were not run again.
- The daily limit lives on your computer. Only a limit on the key itself, set at OpenRouter, also holds when somebody else gets the key.
- One user on one computer. No accounts, and no Windows without WSL.

## Licence

[MIT](LICENSE). The fonts, Archivo and DSEG, have their own licence, the SIL Open Font License.
