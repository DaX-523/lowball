import { createInterface } from 'node:readline/promises';
import { parseArgs } from 'node:util';
import { runJob, undoJob, type JobEvent, type JobResult } from './jobs.ts';
import { defaultModel, openModel } from './models.ts';

const USAGE = `Usage:
  npm run lowball -- run --repo <folder> --job "<what to do>" [options]
  npm run lowball -- undo <job id>

Options for run:
  --test "<command>"      Runs before and after the job, for example "npm test"
  --install "<command>"   Runs once with a network, after you approve it
  --model <id>            An OpenRouter model id. Default: ${defaultModel}`;

async function main(): Promise<void> {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      repo: { type: 'string' },
      job: { type: 'string' },
      test: { type: 'string' },
      install: { type: 'string' },
      model: { type: 'string', default: defaultModel },
    },
  });
  const [command, id] = positionals;

  if (command === 'undo' && id) {
    const ws = await undoJob(id);
    console.log(`Undone. The worktree and the branch ${ws.branch} are gone.`);
    return;
  }
  if (command !== 'run' || !values.repo || !values.job) {
    console.log(USAGE);
    process.exitCode = command ? 1 : 0;
    return;
  }

  const apiKey = process.env.OPENROUTER_API_KEY;
  if (!apiKey) throw new Error('OPENROUTER_API_KEY is not set. Put it in .env in the lowball folder.');

  // The first Ctrl+C stops the agent and still shows the work. The second one quits.
  const cancel = new AbortController();
  process.once('SIGINT', () => {
    console.log('\nStopping. Press Ctrl+C again to quit now.');
    cancel.abort();
  });

  console.log(`Code from this repo will be sent to ${values.model} through OpenRouter.`);
  const result = await runJob({
    repo: values.repo,
    job: values.job,
    testCommand: values.test ?? null,
    installCommand: values.install ?? null,
    confirmInstall: (install) => confirm(`Run this with network access? ${install}`),
    ...openModel(values.model, apiKey),
    signal: cancel.signal,
    onEvent: print,
  });
  report(result);

  if (process.stdin.isTTY && (await confirm('Undo everything?'))) {
    await undoJob(result.ws.id);
    console.log('Undone.');
  } else {
    console.log(`\nThe work is in ${result.ws.work}\nTo undo it: npm run lowball -- undo ${result.ws.id}`);
  }
}

async function confirm(question: string): Promise<boolean> {
  if (!process.stdin.isTTY) return false;
  const prompt = createInterface({ input: process.stdin, output: process.stdout });
  const answer = await prompt.question(`${question} [y/N] `).finally(() => prompt.close());
  return /^y(es)?$/i.test(answer.trim());
}

function print(event: JobEvent): void {
  switch (event.type) {
    case 'note':
      return console.log(`  ${event.text}`);
    case 'baseline':
      return console.log(event.result ? `  Tests before: ${event.result.passed ? 'pass' : 'fail'}` : '  No test command');
    case 'step':
      return console.log(`${String(event.n).padStart(3)}  ${event.summary}`);
    case 'tool_result':
      return event.ok ? undefined : console.log(`     refused: ${event.preview.split('\n')[0]}`);
    case 'usage': {
      const { inputTokens, cachedTokens, outputTokens, cost } = event.usage;
      return console.log(`     ${inputTokens} in (${cachedTokens} cached), ${outputTokens} out, $${(cost ?? 0).toFixed(6)}`);
    }
    case 'wrap_up':
      return console.log(`     Told the agent to wrap up: money for about ${event.calls} more replies`);
    case 'compacted':
      return console.log(`     Shortened old results, about ${event.saved} tokens saved`);
  }
}

function report(result: JobResult): void {
  const { end } = result;
  console.log(`\n${result.patch || 'No files changed.'}`);
  console.log(end.status === 'finished' ? end.report.summary : `Ended early: ${end.status === 'failed' ? end.error : end.reason}`);
  if (end.status === 'finished') {
    for (const item of end.report.items) console.log(`  [${item.status}] ${item.id}${item.note ? `: ${item.note}` : ''}`);
  }
  console.log(`\n${result.verdict}. ${result.files.length} file(s) changed in ${result.steps} steps.`);
  console.log(`Cost reported by OpenRouter: $${(result.spentMicros / 1_000_000).toFixed(6)}`);
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
