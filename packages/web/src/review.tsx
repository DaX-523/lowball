import type { Receipt as ReceiptData } from '@lowball/core/events.ts';
import type { JobView } from '@lowball/core/view.ts';
import { TestPrices, useMoney } from './money.tsx';
import { ActionError, Diff, Mark, SureButton } from './parts.tsx';
import { useLowball } from './store.ts';

const STATUS = { done: 'Done', partial: 'Partly done', not_done: 'Not done', not_reported: 'The agent did not say' };
const TOOL: Record<string, string> = {
  list_files: 'listed files', read_file: 'read a file', search: 'searched', edit_file: 'changed a file', write_file: 'wrote a file', run_command: 'ran a command', finish: 'finished',
};

export function Review({ view }: { view: JobView }) {
  const { act, sending, recorded } = useLowball();
  const { receipt, diff, state, job } = view;
  if (!receipt) return null;
  const open = state === 'review';
  const changed = (diff?.files.length ?? 0) > 0;
  const branch = job?.branch;
  const missed = receipt.items.filter((item) => item.status !== 'done');
  return (
    <div className="grid gap-7">
      <div>
        <h1 className="text-[clamp(2rem,5vw,3.5rem)]">
          {state === 'applied' ? `Applied to ${branch ?? 'your files'}` : state === 'cancelled' ? 'Thrown away' : receipt.endedEarly ? 'Stopped early. Look at what is there' : 'Look it over'}
        </h1>
        <p className="mt-2 max-w-[68ch] text-lg">{open ? receipt.summary ?? receipt.endedEarly : view.why}</p>
        {open && missed.length > 0 && (
          <p className="mt-2 max-w-[68ch] text-lg font-bold">You agreed on this too, and it is not done: {missed.map((item) => item.title).join(', ')}.</p>
        )}
        {view.notes.map((note) => <p key={note} className="mt-2 max-w-[68ch] font-semibold">{note}</p>)}
      </div>
      <div className="grid items-start gap-7 lg:grid-cols-[minmax(0,1fr)_27rem] lg:gap-9">
        <div className="order-2 min-w-0 lg:order-1">
          <h2 className="sr-only">Changes</h2>
          <Diff diff={diff} empty={<p>No files were changed.</p>} />
        </div>
        <div className="order-1 grid gap-5 lg:order-2">
          <section className="panel grid gap-3 p-5" aria-label="What now">
            <Mark good={receipt.tests.after}>{receipt.tests.verdict}</Mark>
            <ActionError />
            {recorded ? (
              <>
                <p>In the real app you now press "Apply to my branch" or "Throw away". Until then, the user's own files stay as they were.</p>
                <a href="#/" className="button button-main">See another job</a>
              </>
            ) : open ? (
              <>
                <button className="button button-main wide min-h-14 text-lg" disabled={sending || !changed} onClick={() => void act('apply')}>Apply to my {branch ? 'branch' : 'files'}</button>
                <p>{changed ? `This changes your files${branch ? ` on ${branch}` : ''}. It does not make a commit.` : 'There is nothing to apply.'}</p>
                <SureButton label="Throw away" sure="Yes, throw it away" disabled={sending} onSure={() => void act('throw-away')} />
              </>
            ) : (
              <>
                <p className="font-bold">{state === 'applied' ? `Applied. The changes are in your files${branch ? ` on ${branch}` : ''}.` : 'Thrown away. Nothing was changed in your files.'}</p>
                <a href="#/" className="button">Start another job</a>
              </>
            )}
          </section>
          <Receipt receipt={receipt} />
        </div>
      </div>
    </div>
  );
}

function Receipt({ receipt }: { receipt: ReceiptData }) {
  const { exact, symbol, range } = useMoney();
  const { tests } = receipt;
  // The amounts are rounded for the screen. Adding up what is shown keeps the receipt right to the last digit.
  const digits = exact(0).length - 2;
  const shown = (amount: number) => Number(exact(amount));
  const row = (label: string, amount: number, strong = false) => (
    <div className={`receipt-row ${strong ? 'text-xl font-extrabold' : ''}`}><dt>{label}</dt><dd className="whitespace-nowrap">{symbol}{amount.toFixed(digits)}</dd></div>
  );
  const said = (passed: boolean | null) => (passed === null ? 'not run' : passed ? 'pass' : 'fail');
  return (
    <section className="panel grid gap-4 p-5" aria-labelledby="receipt">
      <div className="flex items-center justify-between gap-3"><h2 id="receipt" className="text-2xl">Receipt</h2><TestPrices /></div>
      <ul className="tear grid gap-3 pt-4">
        {receipt.items.map(({ title, status, note }) => (
          <li key={title}>
            <Mark good={status === 'done' ? true : status === 'partial' || status === 'not_reported' ? null : false}>{STATUS[status]}</Mark>
            <span className="block pl-7">{title}</span>
            {note && <span className="block pl-7 text-soft">{note}</span>}
          </li>
        ))}
        {receipt.notIncluded.map((title) => (
          <li key={title}><Mark good={null}>Left out of the deal</Mark><span className="block pl-7">{title}</span></li>
        ))}
      </ul>
      <div className="tear pt-4">
        <Mark good={tests.after}>{tests.verdict}</Mark>
        <p className="pl-7">Tests before: {said(tests.before)}. After: {said(tests.after)}. Lowball ran them, not the agent.</p>
      </div>
      <dl className="tear grid gap-1 pt-4">
        {row('Scouting and bids', shown(receipt.quoteCost))}
        {row('Work', shown(receipt.workCost))}
        {row('Total', shown(receipt.quoteCost) + shown(receipt.workCost), true)}
        {row('Limit for the work', shown(receipt.limit))}
        {row('Left of the limit', shown(receipt.limit) - shown(receipt.workCost))}
      </dl>
      {receipt.likely && <p>The estimate for the work was {range(receipt.likely)}.</p>}
      <p className="tear pt-4">
        {receipt.steps} {receipt.steps === 1 ? 'step' : 'steps'}. The agent {Object.entries(receipt.tools).map(([name, count]) => `${TOOL[name] ?? name}${count > 1 ? ` ${count} times` : ''}`).join(', ') || 'used no tools'}.
      </p>
      {receipt.testPrices && <p>Free models did this, and nothing was charged. The amounts show what the paid models would cost.</p>}
      {receipt.reserveMisses > 0 && <p className="font-bold">{receipt.reserveMisses} calls cost more than the meter held back (reserve_miss).</p>}
    </section>
  );
}
