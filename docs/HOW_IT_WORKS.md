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

Try it:

```
npm run sample -- /tmp/demo
npm run lowball -- run --repo /tmp/demo --test "npm test" --job "Users are logged out after a few seconds"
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

`reserve` and `settle` are already in the loop, around every model call and every retry. In this milestone a simple spending cap ($0.25) sits behind them. The real meter comes in milestone 2.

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
