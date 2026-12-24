import { randomUUID } from 'node:crypto';
import { readConfig } from './config.js';
import { isPast } from './time.js';

export function createStore(options) {
  const { timeout, maxSessions } = readConfig(options);
  const sessions = new Map();

  function live(token, now) {
    const session = sessions.get(token);
    if (!session) return null;
    if (isPast(session.expiresAt, now)) {
      sessions.delete(token);
      return null;
    }
    return session;
  }

  return {
    login(user, now = Date.now()) {
      if (sessions.size >= maxSessions) sessions.delete(sessions.keys().next().value);
      const token = randomUUID();
      sessions.set(token, { user, expiresAt: now + timeout });
      return token;
    },
    touch(token, now = Date.now()) {
      const session = live(token, now);
      if (session) session.expiresAt = now + timeout;
      return session !== null;
    },
    userFor(token, now = Date.now()) {
      return live(token, now)?.user ?? null;
    },
  };
}
