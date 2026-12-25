import { create } from 'zustand';
import type { NumberedEvent } from '@lowball/core/events.ts';
import { USD, type Currency } from '@lowball/core/money.ts';
import { addEvents, EMPTY_VIEW, type JobView } from '@lowball/core/view.ts';
import { post, socketUrl } from './api.ts';

type State = {
  jobId: string | null;
  /** Built from the events of the job and nothing else. */
  view: JobView;
  link: 'loading' | 'open' | 'lost' | 'missing';
  /** Why the last click did not work. */
  error: string | null;
  sending: boolean;
  currency: Currency;
  rupeesPerDollar: number;

  open: (jobId: string | null) => void;
  /** Sends one click. The answer comes back as events. */
  act: (path: string, body?: unknown) => Promise<boolean>;
  setCurrency: (code: Currency['code']) => void;
  setRate: (rupeesPerDollar: number) => void;
};

const RATE = 'lowball.rupeesPerDollar';
const CODE = 'lowball.currency';
/** About right in December 2026. The user can change it next to the switch. */
const DEFAULT_RATE = 93;

const savedRate = Number(localStorage.getItem(RATE)) || DEFAULT_RATE;
const currencyOf = (code: string | null, rupeesPerDollar: number): Currency => (code === 'inr' ? { code: 'inr', rupeesPerDollar } : USD);

let socket: WebSocket | null = null;
let retry: ReturnType<typeof setTimeout> | undefined;

export const useLowball = create<State>((set, now) => {
  function connect(jobId: string, tries = 0) {
    // The number of the last event we saw, so nothing is missed and nothing comes twice.
    const mine = new WebSocket(socketUrl(jobId, now().view.seq));
    socket = mine;
    let waiting: NumberedEvent[] = [];
    mine.onopen = () => { tries = 0; set({ link: 'open' }); };
    mine.onmessage = ({ data }) => {
      waiting.push(JSON.parse(String(data)) as NumberedEvent);
      // A reload brings hundreds of events at once. Show them together.
      if (waiting.length === 1) queueMicrotask(() => {
        const events = waiting;
        waiting = [];
        if (socket === mine) set({ view: addEvents(now().view, events) });
      });
    };
    mine.onclose = ({ code }) => {
      if (socket !== mine) return;
      if (code === 4004) return set({ link: 'missing' });
      set({ link: 'lost' });
      retry = setTimeout(() => connect(jobId, tries + 1), Math.min(500 * 2 ** tries, 8_000));
    };
  }

  return {
    jobId: null, view: EMPTY_VIEW, link: 'loading', error: null, sending: false,
    currency: currencyOf(localStorage.getItem(CODE), savedRate), rupeesPerDollar: savedRate,

    open: (jobId) => {
      if (jobId === now().jobId) return;
      clearTimeout(retry);
      const old = socket;
      socket = null;
      old?.close();
      set({ jobId, view: EMPTY_VIEW, link: 'loading', error: null });
      if (jobId) connect(jobId);
    },
    act: async (path, body) => {
      if (now().sending) return false;
      set({ sending: true, error: null });
      try {
        await post(`jobs/${now().jobId}/${path}`, body);
        return true;
      } catch (error) {
        set({ error: error instanceof Error ? error.message : String(error) });
        return false;
      } finally {
        set({ sending: false });
      }
    },
    setCurrency: (code) => {
      localStorage.setItem(CODE, code);
      set({ currency: currencyOf(code, now().rupeesPerDollar) });
    },
    setRate: (rupeesPerDollar) => {
      localStorage.setItem(RATE, String(rupeesPerDollar));
      set({ rupeesPerDollar, currency: currencyOf(now().currency.code, rupeesPerDollar) });
    },
  };
});
