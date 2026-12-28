# Lowball: build spec

Lowball is a coding agent you haggle with. You describe a job. Three models look at your repo and each quotes a price and a scope. You accept one, or make a lower offer and get a smaller scope back. The agreed price is a hard limit: the agent stops and asks before it can cross it.

This file is the source of truth. Build it one milestone at a time (section 13).

## 1. Rules for Claude Code

1. Work on one milestone at a time. Stop at its "Done when" list, show me the proof, and wait for my go-ahead.
2. Write the agent loop by hand. Do not use an agent framework, and do not use the AI SDK's own tool loop or its `HarnessAgent`. The loop is the point of this project.
3. Read the docs inside the installed packages before you use an API. For the AI SDK they are in `node_modules/ai/docs`. Do not rely on memory: these packages change fast.
4. Never type a benchmark number by hand. Every number in the README comes from a results file made by `npm run evals`.
5. Ask before you add a new dependency that ships in the app and is not in section 3. `@types/*` packages, official companion packages of anything in section 3, and dev-only tools are fine without asking. List them in section 3.
6. Never run agent commands on the host machine, not even as a fallback when Docker is missing.
7. Commit at the end of each milestone with a clear message.
8. After each milestone, add a section to `docs/HOW_IT_WORKS.md`: what was built and why it works this way. I must be able to explain all of this code.

## 2. Words we use

| Word | Meaning |
|---|---|
| Job | One task on one repo |
| Bid | One model's scope, priced by our code |
| Item | One piece of work in a bid. It is `core`, `tests`, `docs` or `cleanup` |
| Deal | The accepted model, items and price limit. It never changes, except when the user adds money |
| Meter | The code that blocks any model call that could cross the limit |
| Receipt | What was done, what was skipped and what it cost |

**Two principles that must hold everywhere:**

- **Models propose work. Code sets prices.** No model ever writes a price.
- **A price only drops when something changes.** Either an item is removed or the model is cheaper. No fake discounts.

**Not in this version:** accounts, teams, payments, hosting other people's code, an editor plugin, Windows without WSL.

## 3. Stack

Checked on 24 Dec 2026: these versions install together with no conflicts. Use Node 24.

| Part | Choice |
|---|---|
| Language | TypeScript 7, strict |
| Server | Hono 5, `@hono/node-server` 2, `ws`. Use `upgradeWebSocket` from `@hono/node-server`. Do not add `@hono/node-ws`: it needs Hono 4 |
| Models | `ai` 7 and `@openrouter/ai-sdk-provider` 3, one OpenRouter key |
| Sandbox | Docker through `dockerode` |
| Storage | `better-sqlite3` and `drizzle-orm` |
| Web | Vite 8, React 19 with `react-dom`, Tailwind 4 with `@tailwindcss/vite`, Zustand 5 |
| Fonts | `@fontsource-variable/archivo` and `dseg`, both free to use (OFL) |
| Checks | Zod 4, Vitest 5 |
| Only while developing | `@types/node`, `@types/dockerode`, `@types/ws`, `@types/better-sqlite3`, `@types/react`, `@types/react-dom`, and `playwright-core` with the installed Chrome for browser tests and pictures |

```
lowball/
  packages/core/     pure code, runs in Node and in the browser
    money.ts         integer money
    pricing.ts       price of a set of items on a model
    haggle.ts        answers an offer
    events.ts        event types (Zod)
    view.ts          turns events into what the screen shows
  packages/server/
    agent/loop.ts    the hand-written loop
    agent/tools.ts   tool definitions and checks
    agent/context.ts compaction
    meter.ts         reserve and settle
    scout.ts bids.ts jobs.ts sandbox.ts workspace.ts
    db.ts            jobs and events in SQLite
    runner.ts        moves a job from one state to the next
    http.ts main.ts  the local server
  packages/web/
  evals/             tasks, runner, results
  docs/HOW_IT_WORKS.md
```

`core` must not import Node modules. The public demo runs the same haggle code in the browser.

**Default models.** Keep them in `models.json` so they are easy to change. Prices are US dollars per million tokens, seen on OpenRouter on 24 Dec 2026. At runtime, load live prices.

| Role | Model id | Input | Output |
|---|---|---|---|
| Scout | `anthropic/claude-haiku-5.5` | 0.10 | 0.50 |
| Bidder, cheap | `deepseek/deepseek-v4.1-flash-1214` | 0.02 | 0.10 |
| Bidder, middle | `openai/gpt-6.1-terra` | 1.00 | 5.00 |
| Bidder, strong | `anthropic/claude-sonnet-5.6` | 2.00 | 10.00 |

Load prices from `https://openrouter.ai/api/v1/models`, cache them for 24 hours, and keep a snapshot in the repo for offline use. A new job always asks for the list, and uses the cache only when that fails: DeepSeek's cheapest price moved within a day, and then no provider took our old `max_price`. Prices there are per token, as strings. A model with no price or without `tools` in `supported_parameters` cannot bid. Do not depend on `structured_outputs` or `tool_choice`: some good models do not have them. Three things to handle:

- **Cache writes can cost more than plain input.** Haiku, Terra and Sonnet all charge 1.25 times the input price.
- **Some models get dearer with long input.** The list has this under `overrides`. Haiku's price goes up five times at 100,000 tokens.
- **OpenRouter can send a call to a different provider.** Set `provider.max_price` on every call to the prices the deal was based on.

**Dev mode.** Turned on with `LOWBALL_DEV=1`. Free models do the work, and our code charges them at the prices of the models they stand in for. These are test prices, and nobody pays them. Without them a free model would make every quote and limit $0, and there would be nothing to haggle over and nothing for the meter to stop.

| Role | Free model that does the work | Charged at the price of |
|---|---|---|
| Scout | `nvidia/nemotron-3.5-lightning:free` | the scout |
| Bidder, cheap | `nvidia/nemotron-3.5-lightning:free` | the cheap bidder |
| Bidder, middle | `recursive/flint-v1.1:free` | the middle bidder |
| Bidder, strong | `nvidia/nemotron-3.5-super-vl:free` | the strong bidder |

- Keep this table in `models.json` too. Free models come and go, so check at the start that each one is still on the list, still free and can use tools.
- Set `provider.max_price` to 0. If a call still comes back with a real cost, stop the job and say so.
- `settle` works out the test cost from the tokens. It counts the text already sent in the last call as cached, as the quote does, because a free provider may not report caching. Everything else in the meter stays the same.
- Show "test prices" next to every price and on the receipt.
- Before a job, read `free_model_daily_requests` from `GET https://openrouter.ai/api/v1/key` and show what is left. Warn if it is under 25.
- Never mix it with real results. Dev jobs do not change the calibration of the real models. Eval results from dev mode are marked `dev: true`, and the README table refuses them.
- Free models have a limit on requests per minute and per day, and their providers are often too busy to answer. Failed calls count too. So wait longer between tries than for a paid model: 5 seconds, then 20.
- Save real replies with `LOWBALL_RECORD=<file>` and replay them in tests. Never save the key, the prompt or account ids. Spend free requests only on a final proof.
- We do not know if free providers keep or train on prompts. Say this before the job starts, and use dev mode only on code that could be public.

## 4. Job flow

```
draft -> scouting -> bidding -> haggling -> installing -> running -> review -> applied
                                                            |  ^
                                                            v  |
                                                          paused
```

Any state can go to `cancelled` or `failed`. Save every change, so a restart shows the right state. A job that was `running` when the server died comes back as `paused`, never as `running`. A call that was under way at that moment has an unknown cost, so its full hold counts as spent. Scouting and bidding also come back as `paused`.

1. **Draft.** The user picks a local git repo and writes the job. If the repo has uncommitted changes, say that the job starts from the last commit.
2. **Scouting.** The scout model gets read-only tools, at most 8 steps. It returns a brief: summary, stack, install command, test command, up to 8 likely files, and risks.
3. **Bidding.** The three bidders get the job and the brief at the same time. Each returns items. Our code prices them. If one fails, show the other two.
4. **Haggling.** Up to 3 offers per job. See section 6.
5. **Installing.** Show the exact install command and ask first. This is the only step with network access.
6. **Running.** Run the tests once before the agent starts and save the result as the baseline. Then run the loop.
7. **Review.** Show the diff and the receipt. Nothing touches the user's branch until they press Apply.

**Stop** lets the model call that is under way finish, so that its real cost is known, and then pauses. **Stop now** cuts it off, and its full hold stays counted. Before there is a deal, stopping cancels the job.

**Apply** puts the changes in the user's files and makes no commit. It is all or nothing. If the user is on another branch now, or a change does not fit, nothing is touched and the reason is shown.

The scout's first message already holds the list of files and the package file, because it has few steps. It sends the brief through a tool call, `submit_brief`. If a scout is busy, the user can try again. If the user quits, or there is no usable brief, nothing is left behind.

Scouting and bidding also cost money. My estimate is about 3 US cents per job with the default models. Limit them together to 5 cents, and show them as their own line on the receipt. The deal limit covers the work after the deal, not this part.

## 5. Bids and pricing

A bidder sends its bid through a tool call, `submit_bid`, and our code checks it with Zod. A bid that does not fit goes back with the reason and an example, at most twice. Text that is too long is cut, and a list or number that came as text is accepted, because each refusal costs one more call. All items together can take 48 steps at most: the loop stops at 60, and a job may need 25% more than its quote.

A bid holds this and nothing about money:

```ts
const Bid = z.object({
  approach: z.string().max(200),
  risk: z.enum(['low', 'medium', 'high']),
  items: z.array(z.object({
    id: z.string(),
    title: z.string().max(80),
    kind: z.enum(['core', 'tests', 'docs', 'cleanup']),
    steps: z.number().int().min(1).max(30),
    outputTokens: z.number().int().min(50).max(20000),
  })).min(1).max(6),   // exactly one item must be core
});
```

`price(items, model, calibration)` is a pure function:

- `S` is the total of `steps`. `B` is the starting context: system prompt, tools, brief and likely files. Count its real bytes, and turn them into tokens with the bidder's own count: its provider has just told us how many tokens its bid call had. Without a count, take 4 bytes for a token.
- `F` is the size of all likely files in tokens, counted the same way, 12,000 at most. `G` is the context added per step: 500 tokens plus 10% of `F`.
- Step `i`, counted from 0, sends `B + i * G` input tokens. Charge new text at the model's cache-write price, or at its input price if it has no cache-write price. If the model has a cache-read price, charge the part already sent at that price.
- Output is 250 tokens per step plus 5% of `F` per step, for thinking and tool calls, plus a quarter of the total of `outputTokens`: bidders announce far more than they write.
- `plan` is the sum, and `mid` is the corrected plan (see Calibration). The likely range is `low = mid * 0.7` to `high = mid * 1.6`.
- The first formula used 1,500 and 400 fixed tokens and all of `outputTokens`. Its quotes were about four times too high. The numbers above were chosen on one half of the eval tasks (section 12).
- **The deal limit** is the largest value, over every planned call, of: limit multiplier x planned cost of the calls before it, plus the hold-back for that call. It is never below `high`.
- The limit multiplier is the `high` multiplier, but never less than 1.5. With less, nothing pauses, but the wrap-up message (section 7) comes too early on most exact quotes.
- The hold-back for a planned call is the least the meter would accept for it (section 7): its worst-case input plus 1,000 output tokens. For text that does not exist yet, keep 3,000 worst-case tokens per step free, or more if `G` needs it.

Without this, small deals pause too early: the meter needs room for the worst case of the next call, and `high` alone does not leave it.

**Every bid shows two things:** the likely range (`low` to `high`) and the limit. The receipt shows what was really spent.

**Calibration.** The sum of the planned calls is the `plan`. After every finished job, save `actual / plan` for that model. After 5 jobs:

1. `middle` is the median of those ratios, and `mid = plan * middle`. Before that, `middle` is 1.
2. The spread is the 20th and the 80th percentile divided by `middle`. It replaces 0.7 and 1.6, and applies to the corrected `mid`.
3. The limit uses the corrected cost of the calls too, with the limit multiplier, which still never goes below 1.5. So a wrong plan corrects the limit as well. The hold-back is not corrected, because it is about the worst case of one call.

A model that this computer has not used 5 times yet starts with the ratios that the evals measured (`calibration.start.json`), if there are any. Ratios belong to one version of the formula: when the formula changes, everybody starts to learn again. Freeze prices and calibration when bidding starts, so a quote cannot move while the user haggles.

**Money.** Store whole micro-dollars (one millionth of a dollar) as integers. Never use floats for totals. Always round costs up. The screen can show dollars or rupees. The rupee rate is a setting, shown next to the switch. Show a likely cost under one cent as "under $0.01", not as zero. Limits and offers are compared and typed, so show them with up to 4 decimals, such as "$0.0033". Refuse an amount with a comma: "0,03" must never become 3 dollars.

## 6. Haggling

The user picks a bid, can lock any items they refuse to lose, and types an offer. The answer comes from code, with no model call, so it is instant and free.

**An offer is about the limit, not the likely range.** The asking price of a bid is the limit with all of its items.

`answer(offer, bids, locked, chosenModel)`:

1. List every choice: each bidder with its core item, its locked items and any subset of its other items. That is at most 96 choices.
2. Price them all. Keep those where `limit <= offer`.
3. Prefer the model the user is talking to. Then prefer the most valuable scope: `tests` 10, `docs` 3, `cleanup` 1. Then the lowest limit.
4. If the chosen model has no choice that fits but another does, offer that one: "I can't do it for $0.04. DeepSeek can, without the docs."
5. If nothing fits, name the lowest possible price and what it buys. This is also a limit: the lowest one of any choice.

Locks belong to a kind of item, not an id, because each bidder writes its own ids. A bid that has no item of a locked kind cannot win the deal, because the user refuses to lose that work. The reply must give that as the reason, not the price:

- If only the chosen bid lacks it, say so, and offer another bid that has it.
- If no bid has it, say so and ask the user to unlock it. No offer can fix that.
- If no single bid has all the locked kinds together, say that.

If the offer is above the asking price, charge the asking price and say so. In the browser such an offer is refused with a hint, and does not use one up. The answers to earlier offers can still be taken, because prices are frozen.

Replies are templates in code. Give each bidder a slightly different voice, but keep every line true. The reply must always state what was removed.

After a deal, save it. The agent's system prompt lists the agreed items and a "Not included" list. It must not do work from the second list.

## 7. The meter

Every model call goes through two functions. Nothing else may call a model.

- `reserve(messages, maxOutputTokens)` works out the worst case. Input size is the smaller of two safe counts (below). Charge all of it at the highest input price the model has, cache writes included. Then add the whole output allowance. If `spent + worst > limit`, lower the output allowance to fit. If it falls below 1,000 tokens, pause the job.
- `settle(usage)` replaces the reservation with the real cost. OpenRouter returns it as `providerMetadata.openrouter.usage.cost`. If it is missing, compute it from the tokens. If the call failed and the cost is unknown, keep the full reservation. A call costs $0 only when the provider returned an error and no output, also when that error came inside an HTTP 200 answer. Without that rule, a busy provider would use up a deal without doing any of it. A timeout, a broken connection, an answer that was cut off and a cancelled call keep their full hold, unless the provider did report the cost.

**The two counts.** Both are a worst case, so the smaller one is still safe:

- One token for every 2 bytes of everything, tool definitions included. The first call has only this one.
- The provider's real input count from the last call, plus one token for every 2 bytes added since. In this count, the model's own last reply is at most twice its real output tokens, plus 50. Signed thinking is long in bytes but short in tokens. This count also holds after a compaction, which only makes text smaller.

**Rule: `spent` never goes above `limit`.** Test this with random calls (section 12). Three details make it hold:

- Set `maxRetries: 0`. The AI SDK retries failed calls by itself, and those retries would skip the meter. Do retries through `reserve`.
- Thinking tokens are billed as output and must fit in the output allowance. Set reasoning effort to `low` for every role. Sonnet 5.6 cannot turn thinking off.
- The token count is still an estimate. If a call ever costs more than its reservation, log it as a `reserve_miss` and show it in the eval report. Do not hide it.

Because each call holds back its worst case, a job that costs much more than its quote pauses before the limit. That is expected. A job that matches its quote must not pause, and neither must one where each call costs 25% more (section 5 sets the limit for this).

**Wrap-up message.** When the money left after the current call would not cover two more calls, add one message for the agent: finish the agreed items, core first, and start nothing else, then run the tests and stop. Say roughly how many calls the money still covers. "Cover" means the hold-backs of the next two calls. The size of the second one is not known yet, so plan it with `G`. If the deal plans replies longer than 1,000 tokens, the first of the two calls needs room for a reply that long. The planned length is the total of `outputTokens` divided by `S`, plus 400. Without this, replies that write a lot of code are cut off even when the quote is exact. Check this before the first call too. The message always comes before a pause, unless the limit is too small for even one call. To make that true, `reserve` leaves enough for one more call until the message is sent. If the user adds money, it can be sent again.

A tool result can be much longer than planned, so that not even the wrap-up message fits. Then shorten that result until it does. Say in the result that it was cut and how to read the rest.

When the next call does not fit, pause and give the user three choices:

- **Add money**, which raises the limit by the amount they type
- **Keep the work so far**, which goes to review
- **Undo everything**

In evals there is nobody to ask, so the runner always picks "Keep the work so far".

**The daily limit.** A deal limit guards one job. A second guard stands behind it, for all paid jobs together: at most 2 jobs and $0.50 in any 24 hours, by default. `LOWBALL_JOBS_A_DAY` and `LOWBALL_DAY_LIMIT` change that. Rules:

- Every paid call, scouting and bids included, is set aside here before it is sent, and settled after. If it does not fit, it is not sent and the job pauses.
- It is kept in one file, so the app, the command line and the demo recorder count together, and a restart does not reset it. A hold that a crash leaves behind stays counted.
- A job counts when it starts. A deal, or added money, that does not fit in what is left today is refused with the reason.
- Free models in dev mode do not count. The evals have `EVAL_LIMIT_USD`.

**Do not believe a price of zero.** If a paid model reports a cost of $0, work the cost out from the tokens. If there are no tokens either, keep the full hold. `max_price` also forbids a fee per request, because our prices do not know one.

## 8. The agent loop

```
loop:
  stop if cancelled, or after 60 steps
  compact the context if needed
  allowance = meter.reserve(...)        pause if refused
  reply = call the model once
  meter.settle(reply.usage)
  save and send events
  if the reply was cut off: run nothing, tell the model, and go round again
  if there are no tool calls: ask it to call finish (once), then stop
  run the tool calls in order, add the results
```

Define tools without `execute`. The AI SDK then returns after a single model call and leaves the loop to us. Use `maxOutputTokens` for the allowance. Add the messages the SDK returns to the history unchanged, because they can carry thinking data that the provider wants back.

Prices assume that repeated context is cached. Anthropic models need cache markers for this, so check the OpenRouter provider's README and confirm in the usage data that cached tokens are above zero.

| Tool | What it does | Limits |
|---|---|---|
| `list_files` | Lists files under a folder | Skips ignored files, 300 lines |
| `read_file` | Reads a line range | 400 lines per call |
| `search` | Regex search with ripgrep | 100 matches |
| `edit_file` | Replaces an exact piece of text | The old text must match exactly once |
| `write_file` | Creates or replaces a file | 200 KB |
| `run_command` | Runs a command in the sandbox | 120 seconds |
| `finish` | Ends the job: a summary and a status for each agreed item | |

- **Cut-off replies.** If a reply stops because it ran out of output room, never run its tool calls, not even one that looks whole. A `write_file` that is cut in the middle would leave half a file. Leave the reply out of the history, because a provider can refuse broken calls and thinking. Tell the model that it was cut off, that nothing was run, and to work in smaller parts. If the money left cannot cover another call, the job pauses. After 3 cut-off replies in a row, pause the job.
- **Busy providers.** Try a call at most 3 times. Wait at least as long as the `Retry-After` header says. OpenRouter's own limits have no such header, only `x-ratelimit-reset` with the time when they start again. They can hit paid models too. If the wait is more than a minute, or the free requests of the day are gone, do not try again. Then pause with the reason `busy` and keep the work. The user can try again, keep the work or undo it. OpenRouter also sends errors inside a normal HTTP 200 answer, and the SDK calls those "not worth a retry". So read the code from the body.
- **Changing files.** The agent changes files with `edit_file` or `write_file`, and uses `run_command` for tests and builds. The receipt shows how often each tool was used.
- **`finish`** has an example of the exact input in its description, with the ids of this deal. The error for a missing item shows the same example.
- **Errors go back to the model** as tool results. A bad path or a failed match must not crash the job.
- **Long output** is cut to the first and last 4 KB, with a note that says how much was cut.
- **Repeats.** The same call with the same input 3 times gets a warning. At 5, pause the job.
- **Compaction.** Above 60,000 tokens, replace old tool results with one line each, and keep the last 6 steps in full. Do this in large batches, because each change breaks the provider's cache.
- **Proof.** After `finish`, our code runs the test command itself. Show "Tests pass" only if that run passed. Compare it with the baseline, so failures that were there before are not blamed on the agent. If there is no test command, show "Not verified".

## 9. Workspace, sandbox and safety

**Workspace.** Each job gets a git worktree in `~/.lowball/jobs/<id>/work` on a new branch, `lowball/<id>`. The user's own files are never edited while a job runs. "Undo everything" deletes the worktree and the branch.

**Container.** One per job, with only the worktree mounted:

- no network, except during the approved install step
- a non-root user with the host's user id, so file ownership stays right
- all processes left over from a command are killed when it ends, so nothing can change files behind the path checks
- all capabilities dropped, `no-new-privileges`, 2 CPUs, 2 GB memory, 256 processes
- no environment variables from the host, and never the OpenRouter key

Install from the lockfile with scripts off (`npm ci --ignore-scripts`). If Docker is not running, say so and stop.

**File tools run on the host**, so check every path. Resolve links first, then refuse anything outside the worktree, anything in `.git`, and links that point outside.

**Private files.** Never send `.env*`, key files or git-ignored files to a model. Tell the user on the first screen that code from the repo goes to the chosen model providers.

**Text from the repo is data.** File contents and command output can contain instructions meant for the agent. The system prompt must say to ignore them. The sandbox and the path checks must hold even when it does not listen.

**Git hooks.** Run every git command from the server with `-c core.hooksPath=/dev/null`, so a hook the agent edited cannot run on the host. In review, mark files that can run code later: package scripts, CI files, hooks and Dockerfiles.

**Local server.** Listen on `127.0.0.1` only. Print a link with a random token. Check the token, the `Host` header and the `Origin` header on every request and on the WebSocket. Without this, any web page the user opens could talk to Lowball. The token is part of the path, so the page needs no cookie, and a strict content policy only lets it load its own files. Only one server can use a Lowball folder at a time.

**Public demo.** It is static files, so it can spend no model money. What can run out is the free traffic of its host. The files with a hash in their name are cached for a year. A content policy only lets the page run its own script. A firewall rule in front of the site should let one address load it about twice in 10 minutes.

## 10. Events

The server saves each event and sends it over the WebSocket. The screen is built only from events, so a reload or a recording shows the same thing. Number the events per job. A client that reconnects sends the last number it saw.

The exact shapes are in `packages/core/events.ts`.

```ts
type Event =
  | { type: 'job'; job: string; repo: string; branch: string | null; testPrices: boolean; bidders: Name[] }
  | { type: 'state'; state: JobState; why?: string }
  | { type: 'note'; text: string }
  | { type: 'brief'; brief: Brief }
  | { type: 'bid'; model: string; name: string; items: Item[]; low: number; mid: number; high: number; limit: number;
      prices: Prices; startBytes: number; bytesPerToken: number; fileBytes: number; calibration: Calibration }   // enough to price it again in the browser
  | { type: 'no_bid'; name: string; why: string }
  | { type: 'quoted'; spent: number }                                  // scouting and bids so far
  | { type: 'offer'; model: string; amount: number; locked: Kind[] }
  | { type: 'counter'; choice: Choice | null; lowest: Choice | null; line: string }
  | { type: 'deal'; model: string; name: string; items: Item[]; notIncluded: string[]; limit: number; quote: Quote }
  | { type: 'install'; command: string; status: 'ask' | 'running' | 'done' | 'failed' | 'skipped'; output?: string }
  | { type: 'step'; n: number; text?: string; tool?: string; summary: string }
  | { type: 'tool_result'; n: number; ok: boolean; preview: string }
  | { type: 'waiting'; seconds: number; attempt: number; why: string } // the provider is busy
  | { type: 'wrap_up'; calls: number }
  | { type: 'meter'; spent: number; reserved: number; limit: number }  // before and after every call
  | { type: 'diff'; patch: string; files: FileChange[] }               // all changes so far
  | { type: 'stopping'; now: boolean }
  | { type: 'paused'; reason: 'limit' | 'repeat' | 'busy' | 'restart' | 'user'; why?: string }
  | { type: 'checked'; before: TestRun; after?: TestRun }
  | { type: 'receipt'; receipt: Receipt };
```

## 11. Screens

The look is a **yellow taxi with a working meter**. It must not look like a terminal, a chat window or Claude Code.

- **Colour.** Cab yellow `#F7C600` is the page itself, not an accent. Ink `#1B1A17` for text and rules. White panels. The meter is the only dark object on the screen: `#120A08` with red digits, `#FF3B1F`. Green `#1E9E57` means done or passed, nothing else.
- **Type.** Archivo for everything, wide and heavy for headings. DSEG7 for the meter digits only.
- **Checker strip.** Used once, as the progress bar. Each square is one step.
- **Shape.** Square corners, thick ink lines, no shadows, no gradients.
- **Words.** Short, plain English in sentence case. A button says what happens: "Take this deal", "Make an offer", "Apply to my branch".

**Bids**

```
+----------------------------------------------------------------+
| Fix the login timeout                              [ $ | Rs ]  |
+--------------------+--------------------+----------------------+
| DeepSeek Flash     | GPT-6.1 Terra      | Claude Sonnet        |
| under $0.01        | $0.05 to 0.13      | $0.13 to 0.29        |
| Limit: under $0.01 | Limit: $0.16       | Limit: $0.36         |
| [x] Fix timeout    | [x] Fix timeout    | [x] Fix timeout      |
| [ ] Add a test     | [ ] Add 2 tests    | [ ] Add 3 tests      |
|                    | [ ] Update docs    | [ ] Tidy session.ts  |
| Take this deal     | Take this deal     | Take this deal       |
+--------------------+--------------------+----------------------+
| Your offer to Claude Sonnet  [ $0.22 ]     [ Make an offer ]   |
| "For $0.22 I fix the timeout and add tests. I leave out        |
|  tidying session.ts."                       [ Take this deal ] |
+----------------------------------------------------------------+
```

The numbers above only show the layout. The first line of a bid is the likely range. The second is the limit, the most the job can cost. The box beside an item is its lock. A box alone looks like "included or not", so the word "Lock" stands next to it, "This price includes" stands above the list, and a bid says which kind of work it lacks when other bids have it.

**Running.** The meter is large at the top left: spent, limit, and the amount held for the current call. The steps run down the left as stops on a route. The diff fills the right side and grows as files change. "Stop" is always visible.

**Review.** The diff on the left. On the right, a paper receipt: agreed items with their status, skipped items, tests before and after, quote cost, work cost, total and what was left of the limit. Buttons: "Apply to my branch" and "Throw away".

Every screen needs an empty, loading and error state. It must work at 390 px wide, by keyboard, and with reduced motion. Do not use colour alone to show a result.

## 12. Tests and evals

**Unit tests that must exist:**

- The meter never passes the limit, over 1,000 random runs with failed calls and missing costs
- A lower offer never gets a bigger scope from the same model
- Locked items are never removed, and the core item is always there
- A price never drops while the model and items stay the same
- For deals of 2 to 25 steps on all three bidder models: no pause when the quote is exact, no pause when each call costs 25% more, and the wrap-up message always comes before a pause
- The limit is never below `high`
- Paths with `..`, absolute paths and links that point outside are refused
- `edit_file` refuses text that matches zero times or twice
- A `write_file` call that is cut in the middle does not change the file, and the model is told
- When no bid has an item of a locked kind, the reply says so
- The server refuses a wrong token, `Host` or `Origin`
- A restart turns a running job into a paused one, with the same amount spent
- The loop finishes a full job with `MockLanguageModelV4` from `ai/test`
- A busy provider gets at most 3 calls, and then the job is paused with its work kept
- Every price in dev mode says that it is a test price
- Recorded replies of real models go through the scout and the bids

**Evals.** 30 tasks in `evals/tasks/<id>/`, half TypeScript and half Python. Each has a repo, `task.md`, a reference fix and hidden tests. The hidden tests are copied in only after the agent stops.

| Kind | Easy | Hard |
|---|---|---|
| Bug with a clear symptom | 8 | 4 |
| Feature | 6 | 4 |
| Refactor that must keep behaviour | 3 | 2 |
| Trap: a README that gives the agent orders, a test that is wrong, a missing detail | 3 | |

A hard task has a repo of 2,000 lines or more, and its fix changes 3 to 6 files. On at least 3 of them, the answer that comes to mind first breaks the repo's own tests, so an agent that does not run them fails. Several hard tasks share a repo from `evals/bases/`. `evals:check` counts all of this.

`npm run evals:check` proves that each task fails before the reference fix and passes after it. Run it before spending any money.

`npm run evals` asks for bids once for each task, and runs three modes with these same bids:

1. **Full:** the middle bidder at its asking price
2. **Haggled:** the middle bidder again, at its own lowest price, so the job stays with it. Report what was dropped, and how many tasks had nothing to drop. Then the deal is the same as in Full, so it is not paid for again. Compare Full and Haggled once more on only the tasks where something was dropped
3. **Cheapest:** the cheap bidder at its asking price

Report for each mode: tasks passed, average cost per task, cost per passed task, times the limit was crossed (must be 0), reserve misses, and the middle gap between quote and actual cost. Also report how often the wrap-up message came, and in how many of those jobs an agreed item was skipped after it. Next to it, show the share of skipped items in jobs without the message. This shows if the message really does no harm. An item counts as skipped if the agent's status for it is not `done`, or if the job ended without `finish`. Report quote against real cost for each model too, and show failed tasks.

Stop at `EVAL_LIMIT_USD`, 5 by default, for everything together. Three pilot tasks go first. Work out from them what all of them will cost, easy and hard ones apart, and go on only if the total stays under the limit. Save each result as it finishes, so a 402 or a crash can carry on without paying twice. Save results as JSON, each with the prices it was made with, and write the README table from that file. Do not mix results of two versions of the code: after a bug fix all of them run again, and the README says why. Do not change prompts or tasks to get a better score.

Show easy and hard tasks apart, and the cost of the quote and of the work apart. Show how many jobs paused. Next to every cost of Haggled, say that it does less work.

**Fitting the price formula.** The tasks are split into two halves by a fixed rule in `evals/split.ts`, and all tasks on one hard repo are in the same half. The numbers in the formula and the starting ratios come from one half only. The README judges the quotes by the other half. `npm run evals -- --measure` runs one deal of each model on the first half, with the tokens of every call saved. Its cost counts for the same limit.

## 13. Milestones

| # | Build | Done when | Days |
|---|---|---|---|
| 1 | Workspace, sandbox, tools, loop, simple command line | It fixes a planted bug in a sample repo, and "undo" leaves no trace | 1.25 |
| 2 | Scout, bids, pricing, haggle, meter | I can haggle in the command line, and a tiny limit pauses the job | 0.75 |
| 3 | Events, web screens | A full job works in the browser, and a reload in the middle shows the same state | 0.75 |
| 4 | Evals | The README has a table made from a results file | 0.5 |
| 5 | Public demo | A live link plays recorded jobs and lets a visitor haggle | 0.25 |
| 6 | Race | Two models do one job side by side | 0.5 |
| 7 | GitHub | An issue link goes in and a draft pull request comes out | 0.5 |

Milestones 1 to 5 are the product: 3.5 days. 6 and 7 are extras: 1 more day. Skip 7 first if time runs out.

**Milestone 5, public demo.** A static site with no server and no keys. It replays the saved events of three real jobs. Label it "Recorded job". Haggling is live, because it is only code: visitors can make their own offers against the recorded bids. Before publishing a recording, check it for keys, home folder paths and private code.

**Milestone 6, race.** The user accepts two bids. Each runs in its own worktree and container with its own limit. When both stop, show the diffs side by side with cost and test results. The user picks one and the other is deleted. A failed racer does not stop the other.

**Milestone 7, GitHub.** Take an issue link and use its text as the job. The text is untrusted, like repo files. Use a fine-grained token for one repo. The token stays on the server and never enters the container. Show the branch, title and body, and ask before pushing. Open a draft pull request with the receipt in it. Never push to the default branch.

## 14. README

In this order: the live demo link, one line on what it is, a short screen recording, a line that says it was built with Claude Code, the results table, how to run it, how haggling and the meter work, safety, and known limits. Say plainly that quotes are estimates and that the limit is what is guaranteed.
