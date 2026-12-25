import type { EventOf, FileChange, JobEvent, JobState, NumberedEvent, Receipt, TestReport } from './events.ts';

export type Step = {
  n: number;
  tool: string | null;
  summary: string;
  /** What the model said with it. */
  text: string | null;
  /** null while it is still running. */
  ok: boolean | null;
  preview: string;
};

/** What the screen shows. It is built from events only, so the same events always give the same screen. */
export type JobView = {
  seq: number;
  job: EventOf<'job'> | null;
  state: JobState;
  why: string | null;
  notes: string[];
  brief: EventOf<'brief'>['brief'] | null;
  /** What the scout did. The agent's own steps are apart from these. */
  scoutSteps: Step[];
  bids: EventOf<'bid'>[];
  noBids: Array<{ name: string; why: string }>;
  quoteCost: number;
  offers: Array<{ offer: EventOf<'offer'>; counter: EventOf<'counter'> | null }>;
  deal: EventOf<'deal'> | null;
  install: EventOf<'install'> | null;
  steps: Step[];
  waiting: EventOf<'waiting'> | null;
  wrapUp: number | null;
  meter: { spent: number; reserved: number; limit: number } | null;
  stopping: EventOf<'stopping'> | null;
  paused: EventOf<'paused'> | null;
  tests: { before: TestReport; after: TestReport | undefined } | null;
  diff: { patch: string; files: FileChange[] } | null;
  receipt: Receipt | null;
};

export const EMPTY_VIEW: JobView = {
  seq: 0, job: null, state: 'draft', why: null, notes: [], brief: null, scoutSteps: [], bids: [], noBids: [], quoteCost: 0, offers: [],
  deal: null, install: null, steps: [], waiting: null, wrapUp: null, meter: null, stopping: null, paused: null, tests: null, diff: null, receipt: null,
};

/** Steps before the deal are the scout's. After it, they are the agent's. */
const stepList = (view: JobView): 'steps' | 'scoutSteps' => (view.deal ? 'steps' : 'scoutSteps');

function apply(view: JobView, event: JobEvent): JobView {
  switch (event.type) {
    case 'job':
      return { ...view, job: event };
    case 'state':
      return {
        ...view, state: event.state, why: event.why ?? null, waiting: null, stopping: null,
        paused: event.state === 'paused' ? view.paused : null,
      };
    case 'note':
      return { ...view, notes: [...view.notes, event.text] };
    case 'brief':
      return { ...view, brief: event.brief };
    case 'bid':
      return { ...view, bids: [...view.bids.filter((bid) => bid.model !== event.model), event] };
    case 'no_bid':
      return { ...view, noBids: [...view.noBids.filter((bid) => bid.name !== event.name), event] };
    case 'quoted':
      return { ...view, quoteCost: event.spent };
    case 'offer':
      return { ...view, offers: [...view.offers, { offer: event, counter: null }] };
    case 'counter':
      return { ...view, offers: view.offers.map((entry, index) => (index === view.offers.length - 1 ? { ...entry, counter: event } : entry)) };
    case 'deal':
      return { ...view, deal: event, meter: { spent: 0, reserved: 0, limit: event.limit } };
    case 'install':
      return { ...view, install: event };
    case 'step': {
      const list = stepList(view);
      const step: Step = { n: event.n, tool: event.tool ?? null, summary: event.summary, text: event.text ?? null, ok: event.tool ? null : true, preview: '' };
      return { ...view, waiting: null, [list]: [...view[list], step] };
    }
    case 'tool_result': {
      const list = stepList(view);
      // Tools run one after the other, so a result belongs to the first step that has none.
      const at = view[list].findIndex((step) => step.ok === null);
      return { ...view, [list]: view[list].map((step, index) => (index === at ? { ...step, ok: event.ok, preview: event.preview } : step)) };
    }
    case 'waiting':
      return { ...view, waiting: event };
    case 'wrap_up':
      return { ...view, wrapUp: event.calls };
    case 'meter':
      return {
        ...view, meter: { spent: event.spent, reserved: event.reserved, limit: event.limit },
        // With more money, "money is getting short" is not true any more.
        wrapUp: view.meter && event.limit > view.meter.limit ? null : view.wrapUp,
      };
    case 'diff':
      return { ...view, diff: { patch: event.patch, files: event.files } };
    case 'stopping':
      return { ...view, stopping: event };
    case 'paused':
      return {
        ...view, state: 'paused', paused: event, waiting: null, stopping: null,
        // A step without a result will not get one any more.
        steps: view.steps.map((step) => (step.ok === null ? { ...step, ok: false, preview: 'Stopped before it was done' } : step)),
      };
    case 'checked':
      return { ...view, tests: { before: event.before, after: event.after } };
    case 'receipt':
      return { ...view, receipt: event.receipt };
  }
}

/** Adds events to a view. An event that is already in it changes nothing, so a reconnect can send too many. */
export function addEvents(view: JobView, events: NumberedEvent[]): JobView {
  let next = view;
  for (const { seq, event } of events) if (seq > next.seq) next = { ...apply(next, event), seq };
  return next;
}

/** How many steps the deal was planned to take. */
export const plannedSteps = (view: JobView): number => view.deal?.items.reduce((sum, item) => sum + item.steps, 0) ?? 0;
