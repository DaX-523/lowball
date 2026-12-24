import { parseCsv } from './csv.ts';

export type Contact = { name: string; email: string; note: string };
export type ImportError = { line: number; problem: string };

export function importContacts(text: string): { contacts: Contact[]; errors: ImportError[] } {
  const contacts: Contact[] = [];
  const errors: ImportError[] = [];
  for (const { line, cells } of parseCsv(text).slice(1)) {
    const [name = '', email = '', note = ''] = cells;
    if (/^\S+@\S+$/.test(email)) contacts.push({ name, email, note });
    else errors.push({ line, problem: `"${email}" is not an email address` });
  }
  return { contacts, errors };
}
