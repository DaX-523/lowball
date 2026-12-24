import { minutes } from './time.js';

export function readConfig({ timeoutMinutes = 30, maxSessions = 1000 } = {}) {
  if (!(timeoutMinutes > 0)) throw new RangeError('timeoutMinutes must be above zero');
  return { timeout: minutes(timeoutMinutes), maxSessions };
}
