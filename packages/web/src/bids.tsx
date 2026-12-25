import { useState, type FormEvent } from 'react';
import type { EventOf } from '@lowball/core/events.ts';
import { answer, MAX_OFFERS } from '@lowball/core/haggle.ts';
import { parseAmount } from '@lowball/core/money.ts';
import type { Kind } from '@lowball/core/pricing.ts';
import type { JobView } from '@lowball/core/view.ts';
import { TestPrices, useMoney } from './money.tsx';
import { ActionError, Route } from './parts.tsx';
import { useLowball } from './store.ts';

type Bid = EventOf<'bid'>;

/** In dev mode a name is "Flint (for GPT-6.1 Terra)". */
export function nameOf(name: string): { short: string; standsFor: string | null } {
  const match = /^(.*?) \(for (.*)\)$/.exec(name);
  return { short: match?.[1] ?? name, standsFor: match?.[2] ?? null };
}

export function Scouting({ view }: { view: JobView }) {
  const { act, sending } = useLowball();
  const bidding = view.state === 'bidding';
  return (
    <div className="grid gap-8">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-[clamp(2rem,5vw,3.5rem)]">{bidding ? 'Asking for bids' : 'Scouting the repo'}</h1>
          <p className="mt-2 max-w-[60ch] text-lg">{bidding ? 'Three models read the brief and send what they would do. Our code sets the prices.' : 'One cheap model looks around and writes a short brief for the bidders. It can only read.'}</p>
        </div>
        <button className="button" disabled={sending} onClick={() => void act('stop', { now: true })}>Stop</button>
      </div>
      <ActionError />
      {view.waiting && <Waiting waiting={view.waiting} />}
      {view.brief ? <Brief view={view} /> : <Route steps={view.scoutSteps} working empty="The scout is reading the list of files." />}
      {bidding && (
        <div className="panel grid divide-y-4 divide-ink md:grid-cols-3 md:divide-x-4 md:divide-y-0">
          {view.job?.bidders.map(({ model, name }) => (
            <div key={model} className="p-5 sm:p-6">
              <h2 className="text-2xl">{nameOf(name).short}</h2>
              <p className="mt-3">Working out a bid.</p>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

export function Waiting({ waiting }: { waiting: EventOf<'waiting'> }) {
  return <p role="status" className="border-4 border-ink bg-paper p-3">{waiting.why} Trying again in {waiting.seconds} seconds. That was try {waiting.attempt} of 3.</p>;
}

function Brief({ view }: { view: JobView }) {
  const { brief } = view;
  if (!brief) return null;
  return (
    <details>
      <summary className="max-w-[78ch] text-lg"><span className="font-bold">What the scout found. </span>{brief.summary}</summary>
      <dl className="mt-3 grid max-w-[78ch] gap-2 border-l-5 border-ink pl-4">
        <div><dt className="inline font-bold">Stack: </dt><dd className="inline">{brief.stack}</dd></div>
        <div><dt className="inline font-bold">Tests: </dt><dd className="inline">{brief.testCommand ?? 'none found, so the work cannot be checked'}</dd></div>
        <div><dt className="inline font-bold">Install: </dt><dd className="inline">{brief.installCommand ?? 'nothing to install'}</dd></div>
        <div><dt className="inline font-bold">Likely files: </dt><dd className="inline break-words">{brief.likelyFiles.join(', ') || 'none named'}</dd></div>
        {brief.risks.map((risk) => <div key={risk}><dt className="inline font-bold">Risk: </dt><dd className="inline">{risk}</dd></div>)}
      </dl>
    </details>
  );
}

export function Bids({ view }: { view: JobView }) {
  const { act, sending } = useLowball();
  const money = useMoney();
  const last = view.offers.at(-1);
  // Until the user clicks, these follow the last offer. After a reload the offers arrive a moment after the bids.
  const [picked, setPicked] = useState<string | null>(null);
  const [ticked, setTicked] = useState<Kind[] | null>(null);
  const chosen = picked ?? last?.offer.model ?? view.bids[Math.min(1, view.bids.length - 1)]?.model ?? '';
  // Locks belong to a kind of item, so a tick in one bid is a tick in all of them.
  const locked = ticked ?? last?.offer.locked ?? [];
  const lock = (kind: Kind) => setTicked(locked.includes(kind) ? locked.filter((entry) => entry !== kind) : [...locked, kind]);
  const bid = view.bids.find((entry) => entry.model === chosen);

  return (
    <div className="grid gap-7">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <h1 className="text-[clamp(2rem,5vw,3.5rem)]">{view.bids.length === 1 ? 'One bid is in' : `${['No', 'One', 'Two', 'Three'][view.bids.length] ?? view.bids.length} bids are in`}</h1>
        <button className="button" disabled={sending} onClick={() => void act('stop', { now: false })}>No deal</button>
      </div>
      <Brief view={view} />
      <ActionError />
      <div className="panel">
        <div className={`grid divide-y-4 divide-ink md:divide-x-4 md:divide-y-0 ${['', '', 'md:grid-cols-2', 'md:grid-cols-3'][view.bids.length] ?? 'md:grid-cols-3'}`}>
          {view.bids.map((entry) => (
            <BidCard key={entry.model} bid={entry} chosen={entry.model === chosen} choose={() => setPicked(entry.model)} locked={locked} lock={lock} />
          ))}
        </div>
        {bid && <OfferForm key={chosen} view={view} bid={bid} locked={locked} />}
      </div>
      <p>
        Tick an item to lock it. An offer never drops locked work. The limit is the most the work can cost. Scouting and these bids cost {money.price(view.quoteCost)} on top. <TestPrices />
      </p>
      {view.noBids.map(({ name, why }) => <p key={name}><strong>No bid from {name}.</strong> {why}</p>)}
    </div>
  );
}

function BidCard({ bid, chosen, choose, locked, lock }: { bid: Bid; chosen: boolean; choose: () => void; locked: Kind[]; lock: (kind: Kind) => void }) {
  const { act, sending } = useLowball();
  const money = useMoney();
  const { short, standsFor } = nameOf(bid.name);
  return (
    <article className="flex min-w-0 flex-col p-5 sm:p-6" aria-label={`Bid from ${bid.name}`}>
      <h2 className="text-2xl">{short}</h2>
      {standsFor && <p>stands in for {standsFor}</p>}
      <p className="wide mt-5 text-[clamp(1.75rem,2.6vw,2.375rem)] leading-tight font-extrabold tracking-tight">{money.range(bid)}</p>
      <p className="flex flex-wrap items-center gap-2 text-lg"><span>Limit: <strong>{money.price(bid.limit)}</strong></span><TestPrices /></p>
      <p className="mt-4">{bid.approach}</p>
      <p className="mt-2 font-semibold">{{ low: 'Low', medium: 'Medium', high: 'High' }[bid.risk]} risk</p>
      <ul className="mt-5 mb-6 border-t-2 border-ink">
        {bid.items.map((item) => {
          const core = item.kind === 'core';
          return (
            <li key={item.id} className="border-b-2 border-ink">
              <label className="flex gap-3 py-2.5">
                <input type="checkbox" className="lock" checked={core || locked.includes(item.kind)} disabled={core} onChange={() => lock(item.kind)} />
                <span className="min-w-0 break-words">{item.title}{core && <span className="block text-soft">Always included</span>}</span>
              </label>
            </li>
          );
        })}
      </ul>
      <div className="mt-auto grid gap-3">
        <button className="button button-main" disabled={sending} onClick={() => void act('take', { model: bid.model })}>Take this deal</button>
        <label className="flex min-h-12 items-center gap-3 font-semibold">
          <input type="radio" name="bidder" className="lock" checked={chosen} onChange={choose} />
          Haggle with {short}
        </label>
      </div>
    </article>
  );
}

function OfferForm({ view, bid, locked }: { view: JobView; bid: Bid; locked: Kind[] }) {
  const { act, sending } = useLowball();
  const money = useMoney();
  const [text, setText] = useState('');
  const [wrong, setWrong] = useState(false);
  const left = MAX_OFFERS - view.offers.length;
  const send = async (event: FormEvent) => {
    event.preventDefault();
    const amount = parseAmount(text, money.currency);
    setWrong(!amount);
    if (amount && (await act('offer', { model: bid.model, amount, locked }))) setText('');
  };
  const { short } = nameOf(bid.name);
  return (
    <section className="border-t-4 border-ink bg-tint p-5 sm:p-6" aria-label="Haggling">
      <form onSubmit={send} className="flex flex-wrap items-end gap-3">
        <div className="min-w-0 flex-1 basis-60 sm:max-w-sm">
          <label htmlFor="offer" className="font-bold">Your offer to {short}</label>
          <div className="mt-1.5 flex items-stretch border-3 border-ink bg-paper focus-within:outline-4 focus-within:outline-offset-3 focus-within:outline-ink">
            <span className="grid place-items-center border-r-3 border-ink px-3 font-bold" aria-hidden="true">{money.symbol.trim()}</span>
            <input id="offer" className="min-h-12 w-full min-w-0 px-3 outline-none" inputMode="decimal" autoComplete="off" value={text} disabled={left === 0}
              placeholder={`less than ${money.price(bid.limit).replace(money.symbol, '')}`} aria-invalid={wrong} aria-describedby="offer-says" onChange={(event) => { setText(event.target.value); setWrong(false); }} />
          </div>
        </div>
        <button className="button" disabled={sending || left === 0 || !text.trim()}>Make an offer</button>
        <p id="offer-says" className="flex min-h-12 items-center gap-2 font-semibold" role="status">
          {wrong ? `Type an amount, such as ${money.currency.code === 'usd' ? '0.05' : '4.50'}.` : left === 0 ? 'No offers left. Take a deal, or choose "No deal".' : `${left} ${left === 1 ? 'offer' : 'offers'} left`}
          <TestPrices />
        </p>
      </form>
      <Reply view={view} />
    </section>
  );
}

/** The last answer, and the last deal that can still be taken. An offer that nobody could take does not cancel it. */
function Reply({ view }: { view: JobView }) {
  const { act, sending } = useLowball();
  const money = useMoney();
  const last = view.offers.at(-1);
  if (!last?.counter) return null;
  const open = view.offers.findLast((entry) => entry.counter?.choice)?.counter?.choice;
  const speaker = nameOf(view.bids.find((bid) => bid.model === last.offer.model)?.name ?? '').short;
  // The saved answer is in dollars. In rupees, the same code says the same thing again.
  const line = money.currency.code === 'usd' ? last.counter.line : answer(last.offer.amount, view.bids, last.offer.locked, last.offer.model, money.currency).line;
  return (
    <div className="mt-5 grid gap-4 border-t-3 border-ink pt-5 lg:grid-cols-[minmax(0,1fr)_auto] lg:items-end">
      <div aria-live="polite">
        <p className="font-semibold">You offered {speaker} {money.price(last.offer.amount)}. The answer: <TestPrices /></p>
        <blockquote className="mt-1.5 max-w-[68ch] text-xl leading-snug font-semibold">“{line}”</blockquote>
      </div>
      {open && (
        <div className="grid gap-2">
          <p>{nameOf(open.name).short}, limit <strong>{money.price(open.quote.limit)}</strong> <TestPrices /></p>
          <button className="button button-main" disabled={sending} onClick={() => void act('take', { counter: true })}>Take this deal</button>
        </div>
      )}
    </div>
  );
}
