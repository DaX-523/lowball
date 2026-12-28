import { answer } from '@lowball/core/haggle.ts';
import { titleOf } from '../src/text.ts';
import { nameOf } from '../src/bids.tsx';
import { useMoney } from '../src/money.tsx';
import { useLowball } from '../src/store.ts';
import { JOBS } from './jobs.ts';
import { partsOf, usePlayer, type Recording } from './player.ts';

const SAYS: Record<ReturnType<typeof usePlayer.getState>['at'], string> = {
  playing: 'Real models did this earlier, and the waiting is cut short. Nothing runs now, and nothing is charged.',
  stopped: 'The recording is on hold.',
  deal: 'Your turn. The bids are recorded, but the haggling is live: the same code that runs in Lowball answers you on this page.',
  next: 'The job stopped here until its user decided what to do.',
  end: 'This is the end of the recording.',
};

/** Above every job, so nobody takes a recording for the real thing. */
export function Bar({ recordings }: { recordings: Recording[] }) {
  const { at, toggle, skip, restart } = usePlayer();
  const jobId = useLowball((state) => state.jobId);
  const recording = recordings.find(({ id }) => id === jobId);
  if (!recording) return null;
  const running = at === 'playing' || at === 'stopped';
  return (
    <aside aria-label="Recording" className="flex flex-wrap items-center justify-between gap-x-8 gap-y-3 border-b-4 border-ink bg-paper px-4 py-3 sm:px-8">
      <p className="min-w-0 flex-1 basis-80"><strong className="wide font-extrabold">Recorded job, {recording.recordedOn}.</strong> <span role="status">{SAYS[at]}</span></p>
      <div className="flex gap-2">
        {running && <button className="button px-3 sm:px-4.5" onClick={toggle}>{at === 'playing' ? 'Hold' : 'Play'}</button>}
        {running && <button className="button px-3 sm:px-4.5" onClick={skip}>Skip ahead</button>}
        <button className="button px-3 sm:px-4.5" onClick={restart}>Start again</button>
      </div>
    </aside>
  );
}

/** One offer and its answer, worked out here and now from recorded bids. The first bid that has work to drop is a good one to show. */
function Exchange({ recordings }: { recordings: Recording[] }) {
  const { currency, limit } = useMoney();
  for (const recording of recordings) {
    const { before, deal } = partsOf(recording);
    const bids = before.flatMap(({ event }) => (event.type === 'bid' ? [event] : []));
    const bid = bids.find(({ model }) => model === deal.model)!;
    const offer = Math.floor(bid.limit * 0.8);
    const { kind, line } = answer(offer, bids, [], bid.model, currency);
    if (kind !== 'less') continue;
    return (
      <figure className="grid gap-3 border-l-5 border-ink pl-5 text-lg">
        <p>{nameOf(bid.name).short} asks for {limit(bid.limit)} at most. You offer <strong>{limit(offer)}</strong>.</p>
        <blockquote className="text-2xl leading-snug font-semibold">“{line}”</blockquote>
      </figure>
    );
  }
  return null;
}

const LINK = 'inline-flex min-h-11 items-center underline decoration-3 underline-offset-4 hover:bg-tint';

function Maker() {
  return (
    <footer className="border-t-4 border-ink">
      <div className="mx-auto flex max-w-[1320px] flex-wrap items-center gap-x-10 gap-y-1 px-4 py-6 text-lg sm:px-8">
        <p className="wide font-extrabold">Built by Daksh Dhama</p>
        <a className={LINK} href="https://dakshdhama.in">dakshdhama.in</a>
        <a className={LINK} href="https://github.com/DaX-523/lowball">Code on GitHub</a>
      </div>
    </footer>
  );
}

export function DemoStart({ recordings }: { recordings: Recording[] }) {
  const { limit, exact, symbol } = useMoney();
  return (<>
    <main className="mx-auto grid max-w-[1320px] gap-10 px-4 py-8 sm:px-8 lg:gap-14 lg:py-14">
      <div className="grid gap-x-14 gap-y-8 lg:grid-cols-[minmax(0,7fr)_minmax(0,5fr)] lg:items-end">
        <div>
          <h1 className="text-[clamp(2.5rem,7vw,5.25rem)] leading-[0.95] font-black">Haggle with a coding agent.</h1>
          <p className="mt-5 max-w-[56ch] text-xl">Three models look at a repo and say what they would do. Lowball sets the prices. Take one, or offer less and get less. The limit you agree on is never crossed.</p>
        </div>
        <Exchange recordings={recordings} />
      </div>
      <section aria-labelledby="pick">
        <h2 id="pick" className="text-3xl">Pick a recorded job and make your own offer</h2>
        <ul className="panel mt-5 divide-y-4 divide-ink">
          {recordings.map((recording) => {
            const { before, deal, work } = partsOf(recording);
            const job = before.map(({ event }) => event).find((event) => event.type === 'job')!;
            const receipt = work.map(({ event }) => event).find((event) => event.type === 'receipt')!.receipt;
            return (
              <li key={recording.id}>
                <a href={`#/job/${recording.id}`} className="grid gap-x-10 gap-y-3 p-5 hover:bg-tint sm:p-7 lg:grid-cols-[minmax(0,1fr)_20rem] lg:items-end">
                  <span className="grid gap-2">
                    <span className="wide text-2xl leading-tight font-extrabold underline decoration-3 underline-offset-4">{titleOf(job.job)}</span>
                    <span className="max-w-[68ch] text-lg">{JOBS.find(({ id }) => id === recording.id)?.about}</span>
                  </span>
                  <span className="grid gap-0.5 lg:border-l-4 lg:border-ink lg:pl-6">
                    <span>Recorded with <strong>{deal.name}</strong></span>
                    <span>Limit {limit(receipt.limit)}, work {symbol}{exact(receipt.workCost)}</span>
                    <span>{receipt.tests.verdict}</span>
                  </span>
                </a>
              </li>
            );
          })}
        </ul>
      </section>
      <section aria-labelledby="real" className="grid max-w-[68ch] gap-3 text-lg">
        <h2 id="real" className="text-3xl">What is real here</h2>
        <p>The jobs were done by paid models, and these are the events that Lowball saved. Every price, every step and every change is from that run.</p>
        <p>The haggling happens now. No model answers you, here or in the real app: code does, so it is instant and free.</p>
        <p>This page has no server behind it, and nothing you type leaves your browser.</p>
      </section>
    </main>
    <Maker />
  </>);
}
