import { useEffect, useState, type FormEvent } from 'react';
import { get, post, type JobLine, type RepoLine, type Setup } from './api.ts';
import { nameOf } from './bids.tsx';
import { useMoney, type Money } from './money.tsx';
import { Problem } from './parts.tsx';

const STATE: Record<JobLine['state'], string> = {
  draft: 'Starting', scouting: 'Scouting', bidding: 'Waiting for bids', haggling: 'Ready to haggle', installing: 'Waiting for your yes',
  running: 'Running', paused: 'Paused', review: 'Ready to review', applied: 'Applied', cancelled: 'Cancelled', failed: 'Failed',
};

/** What is left of the limits for paid jobs. `stop` means that no job can start now. */
function leftToday(limits: Setup['limits'], money: Money): { stop: boolean; says: string } | null {
  if (!limits) return null;
  const { jobs, jobsLeft, nextJobAt, moneyLeft } = limits;
  const all = money.limit(limits.money);
  if (nextJobAt !== null) {
    const when = new Date(nextJobAt).toLocaleString('en-GB', { weekday: 'long', hour: '2-digit', minute: '2-digit' });
    return { stop: true, says: `You have used your ${jobs} paid ${jobs === 1 ? 'job' : 'jobs'} for 24 hours. The next one can start on ${when}.` };
  }
  if (moneyLeft === 0) return { stop: true, says: `You have spent your ${all} for 24 hours. Try again later.` };
  return { stop: false, says: `You can start ${jobsLeft} more paid ${jobsLeft === 1 ? 'job' : 'jobs'} in these 24 hours, and spend ${money.limit(moneyLeft)} of ${all}.` };
}

/** Loads once, and says so when it cannot. */
function useLoaded<T>(path: string): { data: T | null; error: string | null } {
  const [result, setResult] = useState<{ data: T | null; error: string | null }>({ data: null, error: null });
  useEffect(() => {
    let gone = false;
    get<T>(path).then((data) => !gone && setResult({ data, error: null }), (error: Error) => !gone && setResult({ data: null, error: error.message }));
    return () => { gone = true; };
  }, [path]);
  return result;
}

export function Start() {
  const setup = useLoaded<Setup>('setup');
  const jobs = useLoaded<JobLine[]>('jobs');
  const [repo, setRepo] = useState('');
  const [job, setJob] = useState('');
  const [found, setFound] = useState<RepoLine | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [folderError, setFolderError] = useState<string | null>(null);
  const [sending, setSending] = useState(false);

  const look = async (path: string) => {
    setFound(null);
    setFolderError(null);
    if (!path.trim()) return;
    try {
      setFound(await get<RepoLine>(`repo?path=${encodeURIComponent(path.trim())}`));
    } catch (reason) {
      setFolderError((reason as Error).message);
    }
  };
  const begin = async (event: FormEvent) => {
    event.preventDefault();
    setSending(true);
    setError(null);
    try {
      const { id } = await post<{ id: string }>('jobs', { repo, job });
      location.hash = `/job/${id}`;
    } catch (reason) {
      setError((reason as Error).message);
      setSending(false);
    }
  };

  const { data } = setup;
  const left = leftToday(data?.limits ?? null, useMoney());
  return (
    <main className="mx-auto grid max-w-[1320px] gap-10 px-4 py-8 sm:px-8 lg:grid-cols-[minmax(0,7fr)_minmax(0,4fr)] lg:gap-14 lg:py-14">
      <div>
        <h1 className="text-[clamp(2.5rem,7vw,5.25rem)] leading-[0.95] font-black">Describe the job. Then haggle.</h1>
        <p className="mt-5 max-w-[56ch] text-xl">Three models look at your repo and send a price. Take one, or offer less and get less. The limit you agree on is never crossed.</p>
        <form className="panel mt-8 grid gap-5 p-5 sm:p-7" onSubmit={begin}>
          <div>
            <label htmlFor="repo" className="font-bold">Folder of your git repo</label>
            <input id="repo" className="field mt-1.5" list="repos" value={repo} required autoComplete="off" spellCheck={false}
              placeholder="/Users/you/projects/shop" aria-describedby="repo-says"
              aria-invalid={folderError !== null} onChange={(event) => { setRepo(event.target.value); setFound(null); setFolderError(null); }} onBlur={() => void look(repo)} />
            <datalist id="repos">{data?.repos.map((path) => <option key={path} value={path} />)}</datalist>
            <p id="repo-says" className="mt-1.5 min-h-6 [overflow-wrap:anywhere]" role="status">
              {folderError && <strong>{folderError}</strong>}
              {found && <>Found {found.name}, {found.branch ? `on branch ${found.branch}` : 'with no branch checked out'}. </>}
              {found?.dirty && <strong>It has uncommitted changes. The job starts from the last commit, without them.</strong>}
            </p>
          </div>
          <div>
            <label htmlFor="job" className="font-bold">What should be done?</label>
            <textarea id="job" className="field mt-1.5 min-h-32 resize-y" value={job} required placeholder="Users are logged out after a few seconds" onChange={(event) => setJob(event.target.value)} />
          </div>
          {error && <Problem>{error}</Problem>}
          {left?.stop && !error && (
            <p role="status" className="border-4 border-ink bg-tint p-3 font-semibold [overflow-wrap:anywhere]">{left.says} To change this, set LOWBALL_JOBS_A_DAY or LOWBALL_DAY_LIMIT in .env and start Lowball again.</p>
          )}
          <div className="flex flex-wrap items-center gap-x-5 gap-y-3">
            <button className="button button-main wide min-h-14 px-7 text-lg" disabled={sending || !data || left?.stop}>{sending ? 'Making a copy of the repo' : 'Get bids'}</button>
            <p className="max-w-[46ch]">{data?.testPrices ? 'Nothing is charged: free models do the work.' : 'Scouting and bids cost 5 cents at most. The work costs extra, and you agree on that limit first.'} Your files stay as they are until you apply the work.{left && !left.stop && <strong> {left.says}</strong>}</p>
          </div>
        </form>
      </div>

      <div className="grid content-start gap-10">
        <section aria-labelledby="who">
          <h2 id="who" className="text-2xl">Who sees your code</h2>
          {setup.error && <div className="mt-3"><Problem>{setup.error}</Problem></div>}
          {!data && !setup.error && <p className="mt-3">Loading the models.</p>}
          {data && (
            <>
              <p className="mt-3">Code from the repo is sent through OpenRouter to these models. Files such as .env, keys, and anything that git ignores are never sent.</p>
              <ul className="mt-3 border-t-4 border-ink">{data.models.map(({ name, role }) => {
                const { short, standsFor } = nameOf(name);
                return (
                  <li key={role + name} className="border-b-2 border-ink py-1.5">
                    <strong>{short}</strong> {role === 'scout' ? 'looks around first' : 'sends a bid'}{standsFor && <>, in place of {standsFor}</>}
                  </li>
                );
              })}</ul>
              {data.testPrices && (
                <p className="mt-3">These are free models, and all prices are test prices: what the paid models would cost. We do not know if the free ones keep what you send, so use code that could be public.</p>
              )}
              {data.free && (
                <p className="mt-3 font-semibold">
                  {data.free.remaining} of {data.free.limit} free requests are left today.
                  {data.free.remaining < 25 && ' That is few, so a job may pause before it is done.'}
                </p>
              )}
              {data.notes.map((note) => <p key={note} className="mt-3 font-semibold">{note}</p>)}
            </>
          )}
        </section>
        <section aria-labelledby="earlier">
          <h2 id="earlier" className="text-2xl">Earlier jobs</h2>
          {jobs.error && <p className="mt-3">{jobs.error}</p>}
          {!jobs.data && !jobs.error && <p className="mt-3">Loading your jobs.</p>}
          {jobs.data?.length === 0 && <p className="mt-3">None yet. The first one starts on this page.</p>}
          {jobs.data && jobs.data.length > 0 && (
            <ul className="mt-3 border-t-4 border-ink">
              {jobs.data.slice(0, 8).map(({ id, job: title, repo: name, state }) => (
                <li key={id} className="border-b-2 border-ink">
                  <a href={`#/job/${id}`} className="block py-2.5 hover:bg-tint">
                    <span className="line-clamp-2 font-bold underline underline-offset-4">{title}</span>
                    <span>{STATE[state]}, in {name}</span>
                  </a>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </main>
  );
}
