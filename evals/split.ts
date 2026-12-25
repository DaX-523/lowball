import type { Task } from './tasks.ts';

/**
 * The numbers in the price formula are fitted on one half of the tasks and checked on the other.
 * The halves were fixed by these two rules before anything was measured.
 */
export type Half = 'fit' | 'check';

/** All tasks on one hard repo are in the same half, so the check never sees a repo that the fit has seen. */
const FIT_BASES = ['depot', 'query'];

/** Easy tasks: sorted by kind, language and id, and then taken in turns. */
export function splitTasks(tasks: Task[]): Record<string, Half> {
  const order = (task: Task) => [task.kind, task.language, task.id].join(' ');
  const easy = tasks.filter((task) => task.level === 'easy').toSorted((a, b) => (order(a) < order(b) ? -1 : 1));
  const halves: Record<string, Half> = Object.fromEntries(easy.map(({ id }, index) => [id, index % 2 === 0 ? 'fit' : 'check']));
  for (const { id, base } of tasks) if (base) halves[id] = FIT_BASES.includes(base) ? 'fit' : 'check';
  return halves;
}
