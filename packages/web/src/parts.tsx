import { useState, type ReactNode } from 'react';
import type { FileChange } from '@lowball/core/events.ts';
import { plannedSteps, type JobView, type Step } from '@lowball/core/view.ts';
import { TestPrices, useMoney } from './money.tsx';
import { useLowball } from './store.ts';

// ---------------------------------------------------------------- the meter

const off = (text: string) => text.replace(/\d/g, '8');

/** The only dark thing on the screen. */
export function Meter({ meter, sign }: { meter: NonNullable<JobView['meter']>; sign: string }) {
  const { exact, symbol } = useMoney();
  const row = (label: string, amount: number, size: string) => (
    <div>
      <dt className="text-paper">{label}</dt>
      <dd className="mt-1.5">
        <span className={`digits ${size}`} data-off={off(exact(amount))} aria-hidden="true">{exact(amount)}</span>
        <span className="sr-only">{symbol}{exact(amount)}</span>
      </dd>
    </div>
  );
  return (
    <section aria-label="Meter" className="border-4 border-ink bg-meter p-5 text-paper">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
        <span className="wide font-bold text-cab">{sign}</span>
        <span className="flex items-center gap-2 text-cab"><TestPrices onDark />{symbol === '$' ? 'dollars' : 'rupees'}</span>
      </div>
      <dl className="grid gap-5">
        {row('Spent', meter.spent, 'text-[clamp(3rem,14vw,4.25rem)]')}
        <div className="flex flex-wrap justify-between gap-4">
          {row('Limit', meter.limit, 'text-3xl')}
          {row('Set aside for this reply', meter.reserved, 'text-3xl')}
        </div>
      </dl>
    </section>
  );
}

// ---------------------------------------------------------------- the progress bar

const MOST_SQUARES = 60;

/** One dark square for each step, up and down in turn, like the strip along the side of a cab. */
export function CheckerStrip({ view }: { view: JobView }) {
  const done = view.steps.at(-1)?.n ?? 0;
  const planned = plannedSteps(view);
  const columns = Math.min(MOST_SQUARES, Math.max(planned, done));
  // Big squares for a short job, small ones for a long job, so the strip fits on a phone.
  const size = columns <= 12 ? 'size-4.5 sm:size-7' : columns <= 24 ? 'size-3.5 sm:size-5' : 'size-3 sm:size-4';
  return (
    <div role="progressbar" aria-label="Steps" aria-valuemin={0} aria-valuemax={columns} aria-valuenow={done} aria-valuetext={`Step ${done} of about ${planned}`} className="flex flex-wrap gap-y-1.5 pl-0.5">
      {Array.from({ length: columns }, (_, index) => (
        <span key={index} className={`-ml-0.5 grid border-2 border-ink ${index < done ? 'bg-paper' : ''}`}>
          {[0, 1].map((half) => (
            <span key={half} className={`${size} ${index < done && index % 2 === half ? 'bg-ink' : ''}`} />
          ))}
        </span>
      ))}
    </div>
  );
}

// ---------------------------------------------------------------- the route

/** What it did, and what it tried when it did not work. */
const VERBS: Record<string, [did: string, tried: string]> = {
  list_files: ['Listed files in', 'Tried to list files in'], read_file: ['Read', 'Tried to read'], search: ['Searched for', 'Tried to search for'],
  edit_file: ['Changed', 'Tried to change'], write_file: ['Wrote', 'Tried to write'], run_command: ['Ran', 'Ran'],
  finish: ['Finished', 'Tried to finish'], submit_brief: ['Sent the brief', 'Tried to send the brief'],
};

function ToolLine({ step }: { step: Step }) {
  const verb = step.tool && VERBS[step.tool]?.[step.ok === false ? 1 : 0];
  const cutOff = step.ok === false && /^(Not run|Stopped)/.test(step.preview);
  const rest = verb ? step.summary.slice(step.tool!.length).trim() : step.summary;
  const detail = step.tool === 'list_files' && (rest === '.' || rest === '') ? 'the whole repo' : rest;
  const line = (
    <>
      {verb && <span className="font-bold">{verb} </span>}
      <span className="break-words">{detail}</span>
      {step.ok === false && <span className="font-bold"> ({cutOff ? 'stopped before it was done' : step.tool === 'run_command' ? 'it failed' : 'did not work'})</span>}
      {step.ok === null && <span className="text-ink"> (working)</span>}
    </>
  );
  if (!step.preview || step.tool === 'finish' || step.tool === 'submit_brief') return <p>{line}</p>;
  return (
    <details>
      <summary className="list-inside">{line}</summary>
      <pre className="mt-1 max-h-60 overflow-auto border-l-4 border-ink bg-paper p-3 font-sans text-sm break-words whitespace-pre-wrap" tabIndex={0}>{step.preview}</pre>
    </details>
  );
}

/** One stop for each reply. A reply can call several tools. */
export function Route({ steps, working, empty }: { steps: Step[]; working: boolean; empty: string }) {
  const stops = Object.values(Object.groupBy(steps, (step) => step.n)) as Step[][];
  if (stops.length === 0) return <p>{empty}</p>;
  return (
    <ol className="route">
      {stops.map((tools, index) => (
        <li key={tools[0]!.n} className="stop" data-now={working && index === stops.length - 1}>
          {tools[0]!.text && tools[0]!.tool && <p className="mb-1">{tools[0]!.text}</p>}
          {tools.map((step, at) => <ToolLine key={at} step={step} />)}
        </li>
      ))}
    </ol>
  );
}

// ---------------------------------------------------------------- the diff

type Line = { kind: 'add' | 'remove' | 'same' | 'place'; text: string };

/** Splits a git patch into files. The names come from the server, in the same order. */
function linesOf(patch: string): Line[][] {
  return patch.split(/^diff --git .*\n/m).slice(1).map((file) => {
    const start = file.search(/^(@@|Binary files|GIT binary)/m);
    const body = start === -1 ? file : file.slice(start);
    return body.replace(/\n$/, '').split('\n').filter((line) => !line.startsWith('\\ No newline')).map((line): Line => {
      if (start === -1 || !/^[-+ ]/.test(line)) return { kind: 'place', text: line.replace(/^@@ -\d+(?:,\d+)? \+(\d+).*? @@ ?(.*)$/, 'From line $1 $2').trim() };
      return { kind: line[0] === '+' ? 'add' : line[0] === '-' ? 'remove' : 'same', text: line.slice(1) };
    });
  });
}

const LOOK = {
  add: ['+', 'bg-tint', 'Added: '],
  remove: ['−', 'text-soft line-through', 'Removed: '],
  same: ['', '', ''],
  place: ['', 'border-y-2 border-ink font-semibold mt-1 first:mt-0 first:border-t-0', ''],
} as const;

/** The font has no fixed width, so the indent is real space instead of space characters. */
const indentOf = (text: string) => /^[ \t]*/.exec(text)![0].replaceAll('\t', '    ').length;

export function Diff({ diff, empty }: { diff: JobView['diff']; empty: ReactNode }) {
  if (!diff || diff.files.length === 0) return <div className="panel p-6">{empty}</div>;
  const files = linesOf(diff.patch);
  return (
    <div className="grid gap-5">
      {diff.files.map((file, index) => <FileDiff key={file.path} file={file} lines={files[index] ?? []} />)}
    </div>
  );
}

function FileDiff({ file, lines }: { file: FileChange; lines: Line[] }) {
  return (
    <section className="panel min-w-0" aria-label={`Changes in ${file.path}`}>
      <header className="flex flex-wrap items-baseline justify-between gap-x-4 border-b-4 border-ink px-4 py-2.5">
        <h3 className="text-lg break-all">{file.path}</h3>
        <span className="font-semibold">{file.added} added, {file.removed} removed</span>
        {file.runs && (
          <p className="mt-1 w-full border-2 border-ink bg-tint px-2 py-1 font-semibold">This file can run code on your computer later ({file.runs}). Read it before you apply.</p>
        )}
      </header>
      <div className="py-1.5 text-[0.9375rem]">
        {lines.map((line, index) => {
          const [sign, look, spoken] = LOOK[line.kind];
          const indent = line.kind === 'place' ? 0 : indentOf(line.text);
          return (
            <div key={index} className={`flex px-4 ${look}`}>
              {line.kind !== 'place' && <span aria-hidden="true" className="inline-block w-6 flex-none font-bold no-underline">{sign}</span>}
              {spoken && <span className="sr-only">{spoken}</span>}
              <span className="min-w-0 [overflow-wrap:anywhere] whitespace-pre-wrap" style={{ paddingLeft: `${indent * 0.55}em` }}>{line.text.trimStart() || ' '}</span>
            </div>
          );
        })}
      </div>
    </section>
  );
}

// ---------------------------------------------------------------- small things

export function Problem({ children }: { children: ReactNode }) {
  return <p role="alert" className="border-4 border-ink bg-paper p-3 font-semibold [overflow-wrap:anywhere]"><span className="wide font-extrabold">That did not work. </span>{children}</p>;
}

export function ActionError() {
  const error = useLowball((state) => state.error);
  return error ? <Problem>{error}</Problem> : null;
}

/** Asks once more in the page itself, for the clicks that cannot be taken back. */
export function SureButton({ label, sure, onSure, disabled }: { label: string; sure: string; onSure: () => void; disabled?: boolean }) {
  const [asked, setAsked] = useState(false);
  if (!asked) return <button className="button" disabled={disabled} onClick={() => setAsked(true)}>{label}</button>;
  return (
    <span className="flex flex-wrap gap-2" role="group" aria-label={label}>
      <button className="button button-main" autoFocus disabled={disabled} onClick={onSure}>{sure}</button>
      <button className="button" onClick={() => setAsked(false)}>No, go back</button>
    </span>
  );
}

/** A tick and a word together, so the colour is never the only sign. */
export function Mark({ good, children }: { good: boolean | null; children: ReactNode }) {
  return (
    <span className="inline-flex items-start gap-2 font-bold">
      <svg viewBox="0 0 16 16" className={`mt-0.5 size-5 flex-none ${good ? 'text-done' : ''}`} aria-hidden="true">
        <path d="M1 1h14v14H1z" fill={good ? 'currentColor' : 'none'} stroke="currentColor" strokeWidth="2" />
        {good ? <path d="M4 8.5l3 3 5-6.5" fill="none" stroke="#fff" strokeWidth="2.4" />
          : good === false ? <path d="M4.5 4.5l7 7m0-7l-7 7" fill="none" stroke="currentColor" strokeWidth="2.2" />
          : <path d="M4.5 8h7" stroke="currentColor" strokeWidth="2.2" />}
      </svg>
      <span>{children}</span>
    </span>
  );
}
