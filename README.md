# Lowball

A coding agent you haggle with: three models bid on your job, you take a bid or offer less, and the price you agree on is a hard limit.

![A recorded job: three bids, an offer of $0.19, the work with a running meter, and the review](docs/lowball.gif)

*A recorded job. Free models did this one, so its prices are test prices.*

There is no live demo yet.

## Results

20 small tasks, half TypeScript and half Python: 8 bugs, 6 features, 3 refactors and 3 traps. Hidden tests decide if a task is passed. They are copied in only after the agent has stopped. Every task was checked first: its hidden tests fail before a reference fix and pass after it.

- **Full:** the middle bidder does its whole bid, at its asking price.
- **Haggled:** the same bidder gets its own lowest price and drops what does not fit.
- **Cheapest:** the cheap bidder does its whole bid, at its asking price.

<!-- Made by npm run evals:readme. Do not edit by hand. -->

There are no results yet. A full run needs credit on OpenRouter, and this table is only ever made from a results file of paid models.

<!-- End of the results -->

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
npm run lowball -- run --repo <folder> --job "<what to do>"      the same in the command line
```

```
npm test                         needs Docker, and Chrome for the screens
npm run evals:check              checks the 20 tasks, without a model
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

## Known limits

- The limit holds as long as the input is not larger than our count of it, which allows for one token for every 2 bytes. A call that still costs more than was held for it is logged and counted in the results.
- Each call holds back its worst case, so a job can pause a little before its limit.
- For a very small job, scouting and three bids can cost more than the work.
- If a call breaks off and nobody knows what it cost, its full hold stays counted.
- If the cheapest provider raises its price after a deal, the job pauses, because the deal was made at the old one.
- One user on one computer. No accounts, and no Windows without WSL.
