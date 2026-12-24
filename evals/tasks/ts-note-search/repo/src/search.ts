import type { Note } from './notes.ts';

export function searchNotes(notes: Note[], query: string): Note[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  return notes
    .filter((note) => {
      const text = `${note.title}\n${note.body}`.toLowerCase();
      return words.every((word) => text.includes(word));
    })
    .sort((a, b) => b.changedAt - a.changedAt);
}
