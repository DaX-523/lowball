/**
 * Text from a model or a repo can hold codes that move the cursor, change colours or reverse the
 * reading order. Printed as they are, they could make the screen show something that is not true.
 */
const CODES = /[\u0000-\u0008\u000b-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2060-\u206f\ufeff]/g;

/** Safe to print. Keeps line breaks and tabs. */
export const printable = (text: string): string => text.replace(CODES, '');

/** One safe line, at most `max` characters. */
export function oneLine(text: string, max: number): string {
  const line = printable(text.replace(/\s+/g, ' ')).trim();
  return line.length > max ? `${line.slice(0, max - 1).trimEnd()}…` : line;
}
