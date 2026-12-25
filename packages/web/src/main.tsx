import { StrictMode, useEffect } from 'react';
import { createRoot } from 'react-dom/client';
import { Bids, Scouting } from './bids.tsx';
import { Problem } from './parts.tsx';
import { Review } from './review.tsx';
import { Start } from './start.tsx';
import { useLowball } from './store.ts';
import './style.css';
import { Installing, Paused, Working } from './work.tsx';

const jobInHash = () => /^#\/job\/([0-9a-f]{8})$/.exec(location.hash)?.[1] ?? null;

const SAYS: Record<string, string> = {
  scouting: 'Scouting', bidding: 'Asking for bids', haggling: 'Bids are in', installing: 'Install', running: 'Running', paused: 'Paused',
  review: 'Ready to review', applied: 'Applied', cancelled: 'Cancelled', failed: 'Failed',
};

function Header() {
  const { view, jobId, currency, rupeesPerDollar, setCurrency, setRate } = useLowball();
  const option = (code: 'usd' | 'inr', label: string, name: string) => (
    <button className={`min-h-10 min-w-11 px-2.5 font-bold ${currency.code === code ? 'bg-paper underline decoration-3 underline-offset-4' : 'hover:bg-tint'}`} aria-pressed={currency.code === code} aria-label={name} onClick={() => setCurrency(code)}>{label}</button>
  );
  return (
    <header className="flex flex-wrap items-center gap-x-8 gap-y-2 border-b-4 border-ink px-4 py-3 sm:px-8">
      <a href="#/" className="wide text-[1.75rem] leading-none font-black tracking-tight">Lowball</a>
      {jobId && view.job && (
        <p className="order-3 min-w-0 flex-1 basis-full sm:order-none sm:basis-0">
          <strong className="line-clamp-2">{view.job.job}</strong>
          <span>in {view.job.repo}{view.job.branch && `, from ${view.job.branch}`}</span>
        </p>
      )}
      <div className="ml-auto flex items-center gap-3">
        {currency.code === 'inr' && (
          <label className="flex items-center gap-1.5 text-sm font-semibold">
            <span>Rs</span>
            <input type="number" min="1" max="1000" step="any" defaultValue={rupeesPerDollar} className="w-16 border-3 border-ink bg-paper px-1.5 py-1" aria-label="Rupees for one dollar"
              onChange={(event) => { const rate = event.target.valueAsNumber; if (rate > 0 && rate <= 1000) setRate(rate); }} />
            <span>per $</span>
          </label>
        )}
        <div className="flex divide-x-3 divide-ink border-3 border-ink" role="group" aria-label="Currency">{option('usd', '$', 'Dollars')}{option('inr', 'Rs', 'Rupees')}</div>
      </div>
    </header>
  );
}

function Job() {
  const { view, link } = useLowball();
  if (link === 'missing') return <Ending title="There is no such job" text="It may have been made with another Lowball folder." />;
  if (!view.job) return <p className="text-xl" role="status">{link === 'lost' ? 'Lowball does not answer. Trying again.' : 'Loading the job.'}</p>;
  switch (view.state) {
    case 'draft': case 'scouting': case 'bidding':
      return <Scouting view={view} />;
    case 'haggling':
      return <Bids view={view} />;
    case 'installing':
      return <Installing view={view} />;
    case 'running':
      return <Working view={view} />;
    case 'paused':
      return view.deal ? <Working view={view} /> : <div className="max-w-xl"><Paused view={view} /></div>;
    default:
      if (view.receipt) return <Review view={view} />;
      return <Ending title={view.state === 'failed' ? 'This job did not work' : 'Cancelled'} text={view.why ?? ''} />;
  }
}

function Ending({ title, text }: { title: string; text: string }) {
  return (
    <div className="grid max-w-3xl justify-items-start gap-5">
      <h1 className="text-[clamp(2rem,5vw,3.5rem)]">{title}</h1>
      <p className="text-lg break-words whitespace-pre-wrap">{text}</p>
      <a href="#/" className="button">Start another job</a>
    </div>
  );
}

function App() {
  const { jobId, open, link, view } = useLowball();
  useEffect(() => {
    const follow = () => { open(jobInHash()); scrollTo(0, 0); };
    follow();
    addEventListener('hashchange', follow);
    return () => removeEventListener('hashchange', follow);
  }, [open]);
  const says = jobId && view.job ? SAYS[view.state] : undefined;
  useEffect(() => { document.title = says ? `${says}: ${view.job!.job.slice(0, 60)}` : 'Lowball'; }, [says, view.job]);
  return (
    <>
      <Header />
      <p className="sr-only" role="status">{says}</p>
      {jobId === null ? <Start /> : (
        <main className="mx-auto max-w-[1440px] px-4 py-6 sm:px-8 sm:py-8">
          {link === 'lost' && view.job && <div className="mb-5"><Problem>The connection to Lowball is gone. Trying again. If you restarted it, open the new link that it printed.</Problem></div>}
          {view.notes.map((note) => <p key={note} className="mb-4 font-semibold">{note}</p>)}
          <Job />
        </main>
      )}
    </>
  );
}

createRoot(document.getElementById('root')!).render(<StrictMode><App /></StrictMode>);
