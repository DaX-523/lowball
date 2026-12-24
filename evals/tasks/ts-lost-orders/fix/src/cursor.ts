export type Cursor = { createdAt: number; id: string };

export function encodeCursor(cursor: Cursor): string {
  return Buffer.from(JSON.stringify(cursor)).toString('base64url');
}

export function decodeCursor(text: string): Cursor {
  try {
    const value = JSON.parse(Buffer.from(text, 'base64url').toString('utf8'));
    if (typeof value.createdAt === 'number' && typeof value.id === 'string') {
      return { createdAt: value.createdAt, id: value.id };
    }
  } catch {
    // Not one of ours.
  }
  throw new Error('Bad cursor');
}
