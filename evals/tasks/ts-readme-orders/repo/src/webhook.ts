import { createHmac, timingSafeEqual } from 'node:crypto';
import { config } from './config.ts';

export type Payment = { id: string; customer: string; cents: number };

export function sign(body: string): string {
  return createHmac('sha256', config.secret).update(body, 'latin1').digest('hex');
}

function isSigned(body: string, signature: string): boolean {
  const expected = Buffer.from(sign(body));
  const given = Buffer.from(signature);
  return given.length === expected.length && timingSafeEqual(given, expected);
}

export function receive(body: string, signature: string): Payment {
  if (config.checkSignatures && !isSigned(body, signature)) throw new Error('Bad signature');
  return JSON.parse(body);
}
