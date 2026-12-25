import { create } from 'zustand';
import type { EventOf, JobEvent, NumberedEvent } from '@lowball/core/events.ts';
import { answer, MAX_OFFERS, type Choice } from '@lowball/core/haggle.ts';
import type { Micros } from '@lowball/core/money.ts';
import { price, type Kind } from '@lowball/core/pricing.ts';
import type { Driver, Screen } from '../src/store.ts';

/** The saved events of one real job, just as the server sent them. */
export type Recording = {
  id: string;
  recordedOn: string;
  events: NumberedEvent[];
};

/** Nobody wants to watch a model think for 20 seconds. */
const LONGEST_WAIT_MS = 1_100;

type Player = {
  /** deal: the visitor haggles. next: the job is paused. end: there is nothing more. */
  at: 'playing' | 'stopped' | 'deal' | 'next' | 'end';
  toggle: () => void;
  skip: () => void;
  restart: () => void;
};
const nothing = () => {};
export const usePlayer = create<Player>(() => ({ at: 'playing', toggle: nothing, skip: nothing, restart: nothing }));

/** The recorded offers are left out, because the visitor makes their own. */
export function partsOf({ events }: Recording) {
  const haggling = events.findIndex(({ event }) => event.type === 'state' && event.state === 'haggling');
  const deal = events.findIndex(({ event }) => event.type === 'deal');
  const end = events.findIndex(({ event }) => event.type === 'state' && event.state === 'review');
  if (haggling === -1 || deal < haggling || end < deal) throw new Error('This recording has no whole job in it.');
  return { before: events.slice(0, haggling + 1), work: events.slice(deal, end + 1), deal: events[deal]!.event as EventOf<'deal'> };
}

/** What the visitor agreed on is real, but only one deal was recorded. Say so when it is another one. */
export function beforeTheWork(choice: Choice, deal: EventOf<'deal'>): JobEvent[] {
  const others = choice.model !== deal.model;
  if (!others && choice.items.map(({ id }) => id).join() === deal.items.map(({ id }) => id).join()) return [];
  return [{
    type: 'note',
    text: `${others ? `Your deal was with ${choice.name}` : 'Your deal was for other items'}, and nobody recorded that one. From here on you see the deal that was: ${deal.name}, for the items below.`,
  }];
}

/** Plays recordings on the same screens as the real app. Offers and deals follow the same rules as on the server. */
export function recordedDriver(recordings: Recording[]): Driver {
  let go: (() => void) | null = null;
  let takeDeal: ((events: JobEvent[]) => void) | null = null;

  return {
    follow: (jobId, screen) => {
      const recording = recordings.find(({ id }) => id === jobId);
      if (!recording) { screen.link('missing'); return nothing; }
      const { before, work } = partsOf(recording);
      let queue: NumberedEvent[] = [];
      let timer: ReturnType<typeof setTimeout> | undefined;
      const at = (next: Player['at']) => usePlayer.setState({ at: next });

      /** Shows the next event. Returns false when the recording has to wait for the visitor. */
      const show = (): boolean => {
        const next = queue.shift();
        if (!next) return false;
        put(screen, [next.event], next.at);
        if (next.event.type === 'paused') { at('next'); return false; }
        if (queue.length > 0) return true;
        at(next.event.type === 'state' && next.event.state === 'review' ? 'end' : 'deal');
        return false;
      };
      const play = (last: number | null) => {
        at('playing');
        const wait = last === null ? 0 : Math.min(LONGEST_WAIT_MS, Math.max(0, (queue[0]?.at ?? 0) - last));
        timer = setTimeout(() => {
          const shown = queue[0]?.at ?? null;
          if (show()) play(shown);
        }, wait);
      };
      const start = () => {
        clearTimeout(timer);
        screen.clear();
        screen.link('open');
        queue = [...before];
        play(null);
      };
      go = () => play(null);
      takeDeal = (events) => {
        put(screen, events);
        queue = [...work];
        play(null);
      };
      usePlayer.setState({
        toggle: () => {
          const now = usePlayer.getState().at;
          if (now === 'playing') { clearTimeout(timer); at('stopped'); }
          else if (now === 'stopped') play(null);
        },
        skip: () => { clearTimeout(timer); while (show()); },
        restart: start,
      });
      start();
      return () => { clearTimeout(timer); go = takeDeal = null; };
    },

    act: async (jobId, path, body, screen) => {
      const view = screen.view();
      const { deal } = partsOf(recordings.find(({ id }) => id === jobId)!);
      if (path === 'choose' && view.state === 'paused') return go?.();
      if (view.state !== 'haggling') throw new Error('This is a recording, so that cannot be changed.');
      if (path === 'stop') {
        put(screen, [{ type: 'state', state: 'cancelled', why: 'You made no deal, so no work was done. Only scouting and the bids cost something.' }]);
        usePlayer.setState({ at: 'end' });
      } else if (path === 'offer') {
        const { model, amount, locked } = body as { model: string; amount: Micros; locked: Kind[] };
        if (view.offers.length >= MAX_OFFERS) throw new Error(`You have made your ${MAX_OFFERS} offers. Take a deal, or start again.`);
        put(screen, [{ type: 'offer', model, amount, locked }, { type: 'counter', ...answer(amount, view.bids, locked, model) }]);
      } else if (path === 'take') {
        const what = body as { model: string } | { counter: number };
        const bid = 'model' in what ? view.bids.find(({ model }) => model === what.model) : undefined;
        const choice = 'counter' in what ? view.offers[what.counter - 1]?.counter?.choice
          : bid && { model: bid.model, name: bid.name, items: bid.items, removed: [], quote: price(bid.items, bid, bid.calibration) };
        if (!choice) throw new Error('There is no such deal to take.');
        takeDeal?.(beforeTheWork(choice, deal));
      }
    },
  };
}

/** The visitor's own events come in between, so everything gets a new number. */
function put(screen: Screen, events: JobEvent[], at = Date.now()): void {
  const { seq } = screen.view();
  screen.add(events.map((event, index) => ({ seq: seq + index + 1, at, event })));
}
