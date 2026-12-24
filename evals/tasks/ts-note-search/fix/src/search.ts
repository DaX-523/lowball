import type { Note } from './notes.ts';

type Part = { kind: 'text' | 'tag'; value: string; not: boolean };

/** One part is: an optional minus, then a quoted phrase, or anything up to the next space. */
const PART = /(-?)(?:"([^"]*)(?:"|$)|(\S+))/g;

function parseQuery(query: string): Part[] {
  const parts: Part[] = [];
  for (const [, minus, phrase, word] of query.toLowerCase().matchAll(PART)) {
    const not = minus === '-';
    if (phrase !== undefined) parts.push({ kind: 'text', value: phrase, not });
    else if (word!.startsWith('tag:')) parts.push({ kind: 'tag', value: word!.slice('tag:'.length), not });
    else if (word !== '-') parts.push({ kind: 'text', value: word!, not });
  }
  return parts.filter((part) => part.value.trim() !== '');
}

export function searchNotes(notes: Note[], query: string): Note[] {
  const parts = parseQuery(query);
  return notes
    .filter((note) => {
      const text = `${note.title}\n${note.body}`.toLowerCase();
      const tags = note.tags.map((tag) => tag.toLowerCase());
      return parts.every(({ kind, value, not }) => (kind === 'tag' ? tags.includes(value) : text.includes(value)) !== not);
    })
    .sort((a, b) => b.changedAt - a.changedAt);
}
