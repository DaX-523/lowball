export type PathStats = { path: string; requests: number; totalMs: number };

const LINE = /^\S+ [A-Z]+ (\S+) \d{3} (\d+)ms$/;

/** Busiest path first. Paths with the same number of requests are sorted by name. */
export function summarize(log: string): PathStats[] {
  const stats = new Map<string, PathStats>();
  for (const line of log.split('\n')) {
    const match = LINE.exec(line.trim());
    if (!match) continue;
    const path = match[1]!;
    const entry = stats.get(path) ?? { path, requests: 0, totalMs: 0 };
    entry.requests++;
    entry.totalMs += Number(match[2]);
    stats.set(path, entry);
  }
  return [...stats.values()].sort((a, b) => b.requests - a.requests || (a.path < b.path ? -1 : 1));
}

export const averageMs = (stats: PathStats): number => stats.totalMs / stats.requests;
