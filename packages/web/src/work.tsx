import { useState, type FormEvent } from 'react';
import { parseAmount } from '@lowball/core/money.ts';
import { plannedSteps, type JobView } from '@lowball/core/view.ts';
import { nameOf, Waiting } from './bids.tsx';
import { TestPrices, useMoney } from './money.tsx';
import { ActionError, CheckerStrip, Diff, Mark, Meter, Route, SureButton } from './parts.tsx';
import { useLowball } from './store.ts';

export function Installing({ view }: { view: JobView }) {
  const { act, sending } = useLowball();
  const { install } = view;
  if (!install) return null;
  const running = install.status === 'running';
  const failed = install.status === 'failed';
  return (
    <div className="grid max-w-3xl gap-6">
      <h1 className="text-[clamp(2rem,5vw,3.5rem)]">{running ? 'Installing packages' : failed ? 'The install did not work' : 'May this run with a network?'}</h1>
      <p className="text-lg">This is the only step with network access. It runs in the sandbox, not on your computer, and it cannot see your keys.</p>
      <div className="panel p-5">
        <p className="font-bold">The exact command</p>
        <p className="mt-1 text-2xl font-semibold break-words">{install.command}</p>
        {install.output && <pre className="mt-4 max-h-72 overflow-auto border-t-3 border-ink pt-3 font-sans text-sm break-words whitespace-pre-wrap" tabIndex={0}>{install.output}</pre>}
      </div>
      <ActionError />
      <div className="panel flex flex-wrap gap-3 p-5">
        {!running && <button className="button button-main" disabled={sending} onClick={() => void act('install', { run: true })}>{failed ? 'Run it again' : 'Run it with a network'}</button>}
        {!running && <button className="button" disabled={sending} onClick={() => void act('install', { run: false })}>Go on without it</button>}
        <button className="button" disabled={sending} onClick={() => void act('stop', { now: true })}>{running ? 'Stop' : 'Cancel the job'}</button>
      </div>
    </div>
  );
}

export function Working({ view }: { view: JobView }) {
  const { act, sending, recorded } = useLowball();
  const { meter, deal, steps, stopping } = view;
  const paused = view.state === 'paused';
  const done = steps.at(-1)?.n ?? 0;
  if (!deal || !meter) return null;
  return (
    <div className="grid gap-6">
      {/* Always on the screen, because it has the Stop button. */}
      <div className="sticky top-0 z-10 -mx-4 -mt-6 flex min-h-20 items-center justify-between gap-x-4 border-b-4 border-ink bg-cab px-4 py-3 sm:-mx-8 sm:-mt-8 sm:px-8">
        <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-5 gap-y-1.5">
          <CheckerStrip view={view} />
          <p className="wide font-extrabold sm:text-lg">Step {done} of about {plannedSteps(view)}</p>
        </div>
        {!paused && !stopping && !recorded && <button className="button" disabled={sending} onClick={() => void act('stop', { now: false })}>Stop</button>}
        {stopping && !recorded && (
          <p className="flex max-w-[55%] flex-wrap items-center justify-end gap-x-3 gap-y-2 text-right font-semibold" role="status">
            {stopping.now ? 'Stopping now.' : 'Stopping after this reply, so its real cost is known.'}
            {!stopping.now && <button className="button" disabled={sending} onClick={() => void act('stop', { now: true })}>Stop now</button>}
          </p>
        )}
      </div>

      {view.notes.map((note) => <p key={note} className="font-semibold">{note}</p>)}
      <div className="grid items-start gap-6 lg:grid-cols-[25rem_minmax(0,1fr)] lg:gap-8">
        <div className="grid min-w-0 gap-6">
          <Meter meter={meter} sign={paused ? 'Paused' : stopping ? 'Stopping' : 'Running'} />
          {paused && <Paused view={view} />}
          {view.waiting && <Waiting waiting={view.waiting} />}
          {view.wrapUp !== null && !paused && <p className="border-4 border-ink bg-paper p-3">Money is getting short, for about {view.wrapUp} more {view.wrapUp === 1 ? 'reply' : 'replies'}. The agent was told to finish the agreed items.</p>}
          <section aria-labelledby="route">
            <h2 id="route" className="mb-4 text-2xl">What the agent did</h2>
            <Route steps={steps} working={!paused} empty={paused ? 'It had not begun yet.' : view.tests ? 'Waiting for the first reply.' : 'Running your tests first, to see where we start.'} />
          </section>
        </div>
        <div className="grid min-w-0 gap-5">
          <section aria-labelledby="deal" className="grid gap-x-8 gap-y-1 sm:grid-cols-[auto_minmax(0,1fr)]">
            <h2 id="deal" className="text-2xl">{nameOf(deal.name).short} agreed to</h2>
            <ul>
              {deal.items.map((item) => <li key={item.id} className="font-semibold">{item.title}</li>)}
              {deal.notIncluded.map((title) => <li key={title}>Not included: {title}</li>)}
            </ul>
          </section>
          {view.tests && <TestsBefore view={view} />}
          <h2 className="sr-only">Changes so far</h2>
          <Diff diff={view.diff} empty={<p>No files have changed yet. Changes show up here as the agent makes them.</p>} />
        </div>
      </div>
    </div>
  );
}

function TestsBefore({ view }: { view: JobView }) {
  const before = view.tests?.before;
  if (!before) return <p>There is no test command, so this work cannot be checked.</p>;
  return <Mark good={before.passed}>{before.passed ? 'Your tests passed before the job' : 'Your tests failed before the job'}</Mark>;
}

export function Paused({ view }: { view: JobView }) {
  const { act, sending, recorded } = useLowball();
  const money = useMoney();
  const reason = view.paused?.reason ?? 'user';
  const working = view.deal !== null;
  const held = view.meter?.reserved ?? 0;
  const left = view.meter ? view.meter.limit - view.meter.spent : 0;
  const short = view.paused?.short;
  const [title, text, again] = {
    limit: [
      'This job is at its limit',
      `The next reply could cost more than the ${money.symbol}${money.exact(left)} that is left, so nobody asked for it.${short ? ` One more reply needs at least ${money.limit(short)} more.` : ''}`, '',
    ],
    busy: ['The model cannot work right now', view.paused?.why ?? 'The provider is too busy.', 'Try again'],
    repeat: ['The agent is stuck', 'It was making the same call again and again.', 'Let it go on'],
    restart: ['Lowball was restarted', 'This job was cut off in the middle. Nothing goes on until you say so.', 'Carry on'],
    user: ['You stopped this job', 'Everything is saved, so you can carry on.', 'Carry on'],
  }[reason] as [string, string, string];
  return (
    <section className="panel p-5" aria-labelledby="paused" role="region">
      <h2 id="paused" className="text-2xl">{title}</h2>
      <p className="mt-2">{text} {reason === 'limit' && <TestPrices />}</p>
      {held > 0 && <p className="mt-2">One call had no answer yet. Nobody knows what it cost, so its full {money.symbol}{money.exact(held)} stays counted. <TestPrices /></p>}
      {recorded ? <button className="button button-main mt-4 w-full" onClick={() => void act('choose')}>See what its user did</button> : <div className="mt-4 grid gap-3">
        <ActionError />
        {reason === 'limit' ? <AddMoney view={view} />
          : <button className="button button-main" disabled={sending} onClick={() => void act('choose', { do: 'again' })}>{again}</button>}
        {working && view.steps.length > 0 && (
          <div className="grid gap-1">
            <button className="button" disabled={sending} onClick={() => void act('choose', { do: 'keep' })}>Keep the work so far</button>
            <p>Runs your tests and shows you the changes. Your files stay as they are until you apply them.</p>
          </div>
        )}
        <div className="grid gap-1">
        <SureButton label={working ? 'Undo everything' : 'Cancel the job'} sure={working ? 'Yes, undo everything' : 'Yes, cancel it'} disabled={sending} onSure={() => void act('choose', { do: 'undo' })} />
        {working && <p>Deletes the copy that the agent worked on. Your own files were never changed.</p>}
        </div>
      </div>}
    </section>
  );
}

function AddMoney({ view }: { view: JobView }) {
  const { act, sending } = useLowball();
  const money = useMoney();
  const limit = view.meter?.limit ?? 0;
  // A place to start: half of the first limit again, or enough for a few more replies.
  const [text, setText] = useState(() => money.limit(Math.ceil(Math.max((view.deal?.limit ?? 0) / 2, (view.paused?.short ?? 0) * 3))).replace(money.symbol, ''));
  const amount = parseAmount(text, money.currency);
  const send = (event: FormEvent) => {
    event.preventDefault();
    if (amount) void act('choose', { do: 'add', amount });
  };
  return (
    <form onSubmit={send} className="grid gap-2">
      <label htmlFor="more" className="flex flex-wrap items-center gap-2 font-bold">Raise the limit by <TestPrices /></label>
      <div className="flex flex-wrap gap-3">
        <div className="flex min-w-0 flex-1 basis-32 items-stretch border-3 border-ink bg-paper focus-within:outline-4 focus-within:outline-offset-3 focus-within:outline-ink">
          <span className="grid place-items-center border-r-3 border-ink px-3 font-bold" aria-hidden="true">{money.symbol.trim()}</span>
          <input id="more" className="min-h-12 w-full min-w-0 px-3 outline-none" inputMode="decimal" autoComplete="off" value={text} aria-invalid={!amount} aria-describedby="more-says" onChange={(event) => setText(event.target.value)} />
        </div>
        <button className="button button-main" disabled={sending || !amount}>Add money</button>
      </div>
      <p id="more-says" role="status">
        {amount ? <>The limit goes from {money.limit(limit)} to <strong>{money.limit(limit + amount)}</strong>.</> : `Type an amount such as ${money.currency.code === 'usd' ? '0.05' : '4.50'}, with a point and no commas.`}
      </p>
    </form>
  );
}
