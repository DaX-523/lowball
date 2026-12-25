import { useEffect, useRef, useState, type FormEvent } from 'react';
import type { EventOf } from '@lowball/core/events.ts';
import { answer, MAX_OFFERS } from '@lowball/core/haggle.ts';
import { parseAmount } from '@lowball/core/money.ts';
import { price as quoteFor, type Kind } from '@lowball/core/pricing.ts';
import type { JobView } from '@lowball/core/view.ts';
import { TestPrices, useMoney } from './money.tsx';
import { ActionError, Route, SureButton } from './parts.tsx';
import { useLowball } from './store.ts';

type Bid = EventOf<'bid'>;

/** In dev mode a name is "Flint (for GPT-6.1 Terra)". */
export function nameOf(name: string): { short: string; standsFor: string | null } {
  const match = /^(.*?) \(for (.*)\)$/.exec(name);
  return { short: match?.[1] ?? name, standsFor: match?.[2] ?? null };
}

export function Scouting({ view }: { view: JobView }) {
  const { act, sending, recorded } = useLowball();
  const bidding = view.state === 'bidding';
  return (
    <div className="grid gap-8">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-[clamp(2rem,5vw,3.5rem)]">{bidding ? 'Asking for bids' : 'Scouting the repo'}</h1>
          <p className="mt-2 max-w-[60ch] text-lg">{bidding ? 'Three models read the brief and send what they would do. Our code sets the prices.' : 'One cheap model looks around and writes a short brief for the bidders. It can only read.'}</p>
        </div>
        {!recorded && <button className="button" disabled={sending} onClick={() => void act('stop', { now: true })}>Stop</button>}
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
        <SureButton label="No deal" sure="Yes, cancel the job" disabled={sending} onSure={() => void act('stop', { now: false })} />
      </div>
      <Brief view={view} />
      <ul className="grid max-w-[78ch] gap-1 border-l-5 border-ink pl-4 text-lg">
        <li>A price covers all the work listed under it. The limit is the most that work can cost.</li>
        <li>If you offer less, some of the work is dropped. Lock what you must keep.</li>
        <li>Scouting and these bids have cost {money.limit(view.quoteCost)}. That is paid apart from the deal. <TestPrices /></li>
      </ul>
      <ActionError />
      <div className="panel">
        <div className={`grid divide-y-4 divide-ink md:divide-x-4 md:divide-y-0 ${['', '', 'md:grid-cols-2', 'md:grid-cols-3'][view.bids.length] ?? 'md:grid-cols-3'}`}>
          {view.bids.map((entry) => (
            <BidCard key={entry.model} bid={entry} others={view.bids} chosen={entry.model === chosen} choose={() => setPicked(entry.model)} locked={locked} lock={lock} />
          ))}
        </div>
        {bid && <OfferForm key={chosen} view={view} bid={bid} locked={locked} />}
      </div>
      {view.noBids.map(({ name, why }) => <p key={name}><strong>No bid from {name}.</strong> {why}</p>)}
    </div>
  );
}

function BidCard({ bid, others, chosen, choose, locked, lock }: { bid: Bid; others: Bid[]; chosen: boolean; choose: () => void; locked: Kind[]; lock: (kind: Kind) => void }) {
  const { act, sending } = useLowball();
  const money = useMoney();
  const { short, standsFor } = nameOf(bid.name);
  const missing = KINDS.filter((kind) => others.some((other) => has(other, kind)) && !has(bid, kind));
  return (
    <article className="flex min-w-0 flex-col p-5 sm:p-6" aria-label={`Bid from ${bid.name}`}>
      <h2 className="text-2xl">{short}</h2>
      {standsFor && <p>stands in for {standsFor}</p>}
      <p className="wide mt-5 text-[clamp(1.75rem,2.6vw,2.375rem)] leading-tight font-extrabold tracking-tight">{money.range(bid)}</p>
      <p className="flex flex-wrap items-center gap-2 text-lg"><span>Limit: <strong>{money.limit(bid.limit)}</strong></span><TestPrices /></p>
      <p className="mt-4">{bid.approach}</p>
      <p className="mt-2 font-semibold">{{ low: 'Low', medium: 'Medium', high: 'High' }[bid.risk]} risk</p>
      <h3 className="mt-5 text-lg">This price includes</h3>
      <ul className="mt-2 mb-6 border-t-2 border-ink">
        {bid.items.map((item) => (
          <li key={item.id} className="flex items-start justify-between gap-3 border-b-2 border-ink py-2.5">
            <span className="min-w-0 break-words">{item.title}</span>
            {item.kind === 'core' ? <span className="flex-none text-soft">Always stays</span> : (
              <label className="flex flex-none items-center gap-2 font-semibold">
                <input type="checkbox" className="lock" aria-label={`Lock: ${item.title}`} checked={locked.includes(item.kind)} onChange={() => lock(item.kind)} />
                {locked.includes(item.kind) ? 'Locked' : 'Lock'}
              </label>
            )}
          </li>
        ))}
        {missing.length > 0 && <li className="border-b-2 border-ink py-2.5 font-semibold">No {missing.map((kind) => NAMES[kind]).join(' and no ')} in this bid. Others have {missing.length === 1 ? 'that' : 'them'}.</li>}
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

const KINDS: Kind[] = ['tests', 'docs', 'cleanup'];
const NAMES: Record<Kind, string> = { core: 'main work', tests: 'tests', docs: 'docs', cleanup: 'cleanup' };
const has = (bid: Bid, kind: Kind) => bid.items.some((item) => item.kind === kind);

function OfferForm({ view, bid, locked }: { view: JobView; bid: Bid; locked: Kind[] }) {
  const { act, sending } = useLowball();
  const money = useMoney();
  const [text, setText] = useState('');
  const [wrong, setWrong] = useState<string | null>(null);
  const left = MAX_OFFERS - view.offers.length;
  const reply = useRef<HTMLDivElement>(null);
  const asked = useRef(false);
  // The answer stands under the form, so bring it into view. Not after a reload, when old answers come in.
  useEffect(() => {
    if (asked.current) reply.current?.scrollIntoView({ block: 'nearest' });
    asked.current = false;
  }, [view.offers.length]);
  const send = async (event: FormEvent) => {
    event.preventDefault();
    const amount = parseAmount(text, money.currency);
    if (!amount) return setWrong(`Type an amount such as ${money.currency.code === 'usd' ? '0.05' : '4.50'}, with a point and no commas.`);
    // Paying the full price is not an offer, so it does not use one up.
    if (amount >= quoteFor(bid.items, bid, bid.calibration).limit && locked.every((kind) => has(bid, kind))) {
      return setWrong(`That is not less than the limit of ${money.limit(bid.limit)}. For that you can take the whole deal.`);
    }
    asked.current = true;
    if (await act('offer', { model: bid.model, amount, locked })) setText('');
    else asked.current = false;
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
              placeholder={`less than ${money.limit(bid.limit).replace(money.symbol, '')}`} aria-invalid={wrong !== null} aria-describedby="offer-says" onChange={(event) => { setText(event.target.value); setWrong(null); }} />
          </div>
        </div>
        <button className="button" disabled={sending || left === 0 || !text.trim()}>Make an offer</button>
        <p id="offer-says" className="flex min-h-12 items-center gap-2 font-semibold" role="status">
          {wrong ?? (left === 0 ? 'No offers left. Take a deal, or choose "No deal".' : `${left} ${left === 1 ? 'offer' : 'offers'} left for this job, whoever you ask`)}
          <TestPrices />
        </p>
        <p className="basis-full">You haggle over the limit, not over the likely cost.</p>
      </form>
      <div ref={reply} className="scroll-m-6"><Reply view={view} /></div>
    </section>
  );
}

/** The last answer, and every deal that came out of an offer. Prices do not move, so all of them can still be taken. */
function Reply({ view }: { view: JobView }) {
  const { act, sending } = useLowball();
  const money = useMoney();
  const last = view.offers.at(-1);
  if (!last?.counter) return null;
  const deals = view.offers.flatMap(({ counter }, index) => (counter?.choice ? [{ number: index + 1, choice: counter.choice }] : []));
  const newest = last.counter.choice ? deals.pop() : undefined;
  const take = (number: number) => <button className="button button-main" disabled={sending} onClick={() => void act('take', { counter: number })}>Take this deal</button>;
  const speaker = nameOf(view.bids.find((bid) => bid.model === last.offer.model)?.name ?? '').short;
  // The saved answer is in dollars. In rupees, the same code says the same thing again.
  const line = money.currency.code === 'usd' ? last.counter.line : answer(last.offer.amount, view.bids, last.offer.locked, last.offer.model, money.currency).line;
  return (
    <div className="mt-5 grid gap-4 border-t-3 border-ink pt-5 lg:grid-cols-[minmax(0,1fr)_auto] lg:items-end">
      <div aria-live="polite">
        <p className="font-semibold">You offered {speaker} {money.limit(last.offer.amount)}. The answer: <TestPrices /></p>
        <blockquote className="mt-1.5 max-w-[68ch] text-xl leading-snug font-semibold">“{line}”</blockquote>
      </div>
      {newest && (
        <div className="grid gap-2">
          <p>{nameOf(newest.choice.name).short}, limit <strong>{money.limit(newest.choice.quote.limit)}</strong> <TestPrices /></p>
          {take(newest.number)}
        </div>
      )}
      {deals.length > 0 && (
        <div className="lg:col-span-2">
          <h3 className="text-lg">You can still take an earlier answer</h3>
          <ul className="mt-2 border-t-2 border-ink">
            {deals.map(({ number, choice }) => (
              <li key={number} className="flex flex-wrap items-center justify-between gap-3 border-b-2 border-ink py-2.5">
                <span className="min-w-0 flex-1 basis-60">{nameOf(choice.name).short}, limit <strong>{money.limit(choice.quote.limit)}</strong> <TestPrices />: {choice.items.map((item) => item.title).join(', ')}</span>
                {take(number)}
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
