import * as os from 'node:os';

/** Things that must never be in a recording, because a recording is made to be shown to everybody. */
const PRIVATE: Array<[what: string, pattern: RegExp]> = [
  ['a key', /sk-[a-z0-9-]{12,}|gh[pousr]_\w{20,}|github_pat_\w{20,}|AKIA[0-9A-Z]{16}|Bearer\s+[\w.-]{16,}|BEGIN [A-Z ]*PRIVATE KEY/i],
  ['a home folder', /\/Users\/\w|\/home\/\w|[A-Z]:\\+Users\\/],
  ['a folder of this computer', /\/private\/(?:tmp|var)|\/var\/folders\/|\.lowball\/jobs/],
  ['an email address', /[\w.+-]+@(?!example\.)[\w-]+\.[a-z]{2,}/i],
];

/** What is private in this text, in plain words. Never shows the thing itself. */
export function privateThings(text: string, more: string[] = [os.userInfo().username, os.hostname()]): string[] {
  const found = PRIVATE.filter(([, pattern]) => pattern.test(text)).map(([what]) => what);
  if (more.some((word) => word.length > 3 && text.includes(word))) found.push('the name of this user or computer');
  return found;
}
