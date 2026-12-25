import type { NumberedEvent } from '@lowball/core/events.ts';
import { post, socketUrl } from './api.ts';
import type { Driver } from './store.ts';

/** The real thing: events come over a WebSocket, and clicks go to the server. */
export const live: Driver = {
  follow: (jobId, screen) => {
    let socket: WebSocket | null = null;
    let retry: ReturnType<typeof setTimeout> | undefined;
    let left = false;
    const connect = (tries: number) => {
      // The number of the last event we saw, so nothing is missed and nothing comes twice.
      const mine = new WebSocket(socketUrl(jobId, screen.view().seq));
      socket = mine;
      let waiting: NumberedEvent[] = [];
      mine.onopen = () => { tries = 0; screen.link('open'); };
      mine.onmessage = ({ data }) => {
        waiting.push(JSON.parse(String(data)) as NumberedEvent);
        // A reload brings hundreds of events at once. Show them together.
        if (waiting.length === 1) queueMicrotask(() => {
          const events = waiting;
          waiting = [];
          if (!left) screen.add(events);
        });
      };
      mine.onclose = ({ code }) => {
        if (left) return;
        if (code === 4004) return screen.link('missing');
        screen.link('lost');
        retry = setTimeout(() => connect(tries + 1), Math.min(500 * 2 ** tries, 8_000));
      };
    };
    connect(0);
    return () => {
      left = true;
      clearTimeout(retry);
      socket?.close();
    };
  },
  act: async (jobId, path, body) => { await post(`jobs/${jobId}/${path}`, body); },
};
