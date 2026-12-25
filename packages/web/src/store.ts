import { create } from 'zustand';
import type { NumberedEvent } from '@lowball/core/events.ts';
import { USD, type Currency } from '@lowball/core/money.ts';
import { addEvents, EMPTY_VIEW, type JobView } from '@lowball/core/view.ts';

/** Where the events of a job come from, and where a click goes: the server, or a recording. */
export type Driver = {
  /** Shows a job until the returned function is called. */
  follow: (jobId: string, screen: Screen) => () => void;
  /** Sends one click. The answer comes back as events. Throws with words for the user. */
  act: (jobId: string, path: string, body: unknown, screen: Screen) => Promise<void>;
};
export type Link = 'loading' | 'open' | 'lost' | 'missing';
export type Screen = {
  view: () => JobView;
  add: (events: NumberedEvent[]) => void;
  /** Starts again with nothing on the screen. Only a recording does this. */
  clear: () => void;
  link: (link: Link) => void;
};

type State = {
  jobId: string | null;
  /** Built from the events of the job and nothing else. */
  view: JobView;
  link: Link;
  /** Why the last click did not work. */
  error: string | null;
  sending: boolean;
  /** This is a recording, so there is nothing to stop, to pay or to apply. */
  recorded: boolean;
  currency: Currency;
  rupeesPerDollar: number;

  open: (jobId: string | null) => void;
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

let driver: Driver;
let leave: (() => void) | null = null;

/** Once, before the first screen. */
export function setDriver(next: Driver, options: { recorded: boolean }): void {
  driver = next;
  useLowball.setState({ recorded: options.recorded });
}

export const useLowball = create<State>((set, now) => {
  /** What a driver may change. It goes quiet when the user has moved on to another job. */
  const screenOf = (jobId: string): Screen => {
    const mine = (change: () => void) => { if (now().jobId === jobId) change(); };
    return {
      view: () => now().view,
      add: (events) => mine(() => set({ view: addEvents(now().view, events) })),
      clear: () => mine(() => set({ view: EMPTY_VIEW, error: null })),
      link: (link) => mine(() => set({ link })),
    };
  };

  return {
    jobId: null, view: EMPTY_VIEW, link: 'loading', error: null, sending: false, recorded: false,
    currency: currencyOf(localStorage.getItem(CODE), savedRate), rupeesPerDollar: savedRate,

    open: (jobId) => {
      if (jobId === now().jobId) return;
      leave?.();
      leave = null;
      set({ jobId, view: EMPTY_VIEW, link: 'loading', error: null });
      if (jobId) leave = driver.follow(jobId, screenOf(jobId));
    },
    act: async (path, body) => {
      const { jobId, sending } = now();
      if (sending || !jobId) return false;
      set({ sending: true, error: null });
      try {
        await driver.act(jobId, path, body, screenOf(jobId));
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
