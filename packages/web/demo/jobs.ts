import type { Kind } from '@lowball/core/pricing.ts';

/** The jobs of the public demo. The repos are the ones from the evals, so no private code is in them. */
export type DemoJob = {
  id: string;
  /** What the user typed. Not there: the whole text of the eval task. */
  job?: string;
  /** Why this job is worth watching, for the first page. */
  about: string;
  /** The eval task with the repo, and what the folder is called in the recording. */
  task: string;
  repo: string;
  /** Whose bid was taken. With offers: which parts of its limit were tried, one after the other, and what was locked. */
  model: string;
  offers?: { parts: number[]; lock: Kind[] };
};

export const JOBS: DemoJob[] = [
  {
    id: 'contacts', task: 'ts-csv-import', repo: 'address-book', model: 'DeepSeek Flash',
    job: 'Contacts with a line break in the note are imported wrong.',
    about: 'A small bug, and the cheapest bid did the whole job.',
  },
  {
    id: 'refund', task: 'ts-refund-too-much', repo: 'depot', model: 'GPT-6.1 Terra', offers: { parts: [0.7, 0.85, 0.95], lock: ['tests'] },
    job: 'We pay back too much when an order had a discount.',
    about: 'A bug in a larger repo. The user offered less, and locked the tests.',
  },
  {
    id: 'parcels', task: 'ts-partial-shipments', repo: 'depot', model: 'DeepSeek Flash',
    about: 'A new feature in many files, for the cheapest bid. The job reached its limit, and its user had to decide.',
  },
];
