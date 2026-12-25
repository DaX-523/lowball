import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from '../src/app.tsx';
import { setDriver } from '../src/store.ts';
import { JOBS } from './jobs.ts';
import { Bar, DemoStart } from './pages.tsx';
import { recordedDriver, type Recording } from './player.ts';
import '../src/style.css';

const files = import.meta.glob<Recording>('./jobs/*.json', { eager: true, import: 'default' });
const recordings = JOBS.flatMap(({ id }) => files[`./jobs/${id}.json`] ?? []);

setDriver(recordedDriver(recordings), { recorded: true });
createRoot(document.getElementById('root')!).render(
  <StrictMode><App start={<DemoStart recordings={recordings} />} bar={<Bar recordings={recordings} />} /></StrictMode>,
);
