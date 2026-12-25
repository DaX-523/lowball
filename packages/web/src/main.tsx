import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './app.tsx';
import { live } from './live.ts';
import { Start } from './start.tsx';
import { setDriver } from './store.ts';
import './style.css';

setDriver(live, { recorded: false });
createRoot(document.getElementById('root')!).render(<StrictMode><App start={<Start />} /></StrictMode>);
