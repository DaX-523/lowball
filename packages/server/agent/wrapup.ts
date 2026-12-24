import type { ModelMessage, ToolModelMessage } from 'ai';
import type { Meter } from '../meter.ts';

type ToolResult = Extract<ToolModelMessage['content'][number], { type: 'tool-result' }>;

const wrapUpMessage = (calls: number): ModelMessage => ({
  role: 'user',
  content:
    `The money for this job is running out. It covers about ${calls} more ${calls === 1 ? 'reply' : 'replies'} from you, this one included. ` +
    'Finish the agreed items, core first, and start nothing else. Run the tests, then call finish.',
});

/**
 * Adds the wrap-up message if the money left does not cover two more calls.
 * If the newest tool results are so long that not even this message fits, they are shortened first.
 * Returns null when nothing was added: the money is fine, or it is too little for any call.
 */
export function wrapUpIfLow(meter: Meter, messages: ModelMessage[]): { calls: number; shortened: boolean } | null {
  if (!meter.outlook(messages).low) return null;
  const longest = wrapUpMessage(99);
  let shortened = false;
  for (let tries = 0; tries < 5; tries++) {
    const over = meter.overflow([...messages, longest]);
    if (over <= 0) break;
    // The meter counts one token for every 2 bytes.
    // If a normal cut was not enough, keep only one short line of each result.
    if (!shortenNewest(messages, tries < 2 ? over * 2 : Infinity)) return null;
    shortened = true;
  }
  if (meter.overflow([...messages, longest]) > 0) return null;
  const calls = Math.max(1, meter.outlook([...messages, longest]).calls);
  messages.push(wrapUpMessage(calls));
  return { calls, shortened };
}

/** Cuts at least this many bytes from the results that no model has seen yet, longest first. */
function shortenNewest(messages: ModelMessage[], bytes: number): boolean {
  const from = messages.findLastIndex((message) => message.role === 'assistant') + 1;
  if (from === 0) return false;
  const reply = messages[from - 1]!;
  const inputs = new Map<string, unknown>();
  if (reply.role === 'assistant' && typeof reply.content !== 'string') {
    for (const part of reply.content) if (part.type === 'tool-call') inputs.set(part.toolCallId, part.input);
  }

  const results = messages.slice(from).flatMap((message) =>
    message.role === 'tool' ? message.content.filter((part): part is ToolResult => part.type === 'tool-result') : []);
  const texts = results.flatMap((part) =>
    (part.output.type === 'text' || part.output.type === 'error-text') ? [{ part, text: part.output.value }] : []);
  texts.sort((a, b) => Buffer.byteLength(b.text) - Buffer.byteLength(a.text));

  const shorter = new Map<ToolResult, string>();
  let need = bytes;
  for (const { part, text } of texts) {
    if (need <= 0) break;
    const size = Buffer.byteLength(text);
    const next = shortenResult(part.toolName, inputs.get(part.toolCallId), text, size - need);
    const saved = size - Buffer.byteLength(next);
    if (saved <= 0) continue;
    shorter.set(part, next);
    need -= saved;
  }
  if (shorter.size === 0) return false;

  for (let index = from; index < messages.length; index++) {
    const message = messages[index]!;
    if (message.role !== 'tool') continue;
    messages[index] = {
      ...message,
      content: message.content.map((part) => {
        const value = part.type === 'tool-result' ? shorter.get(part) : undefined;
        return part.type === 'tool-result' && value !== undefined && 'value' in part.output
          ? ({ ...part, output: { ...part.output, value } } as ToolResult)
          : part;
      }),
    };
  }
  return true;
}

const NOTE_BYTES = 200;
const TINY_NOTE = '[Cut, because money is low. Make this call again to read it.]';

/** Makes a result shorter, and says in it that it was cut and how to read the rest. */
export function shortenResult(tool: string, input: unknown, text: string, maxBytes: number): string {
  if (maxBytes === -Infinity) return text.length > TINY_NOTE.length ? TINY_NOTE : text;
  const room = Math.max(0, maxBytes - NOTE_BYTES);
  if (Buffer.byteLength(text) <= Math.max(maxBytes, NOTE_BYTES)) return text;

  if (tool === 'run_command') {
    // The first line is the exit code, and errors are usually at the end.
    const head = startOf(text, Math.floor(room / 4));
    const tail = endOf(text, room - Math.floor(room / 4));
    const first = text.split('\n', 1)[0]!.slice(0, 60);
    return `${head || first}\n[Cut here, because money is low. To read the rest, run the command again and pick lines with grep, head or tail.]\n${tail}`;
  }

  const kept = startOf(text, room);
  const lines = kept.slice(0, kept.lastIndexOf('\n') + 1);
  if (tool === 'read_file') {
    const last = /(\d+)\t[^\n]*\n$/.exec(lines)?.[1];
    const asked = (input as { start?: unknown } | undefined)?.start;
    const next = last ? Number(last) + 1 : typeof asked === 'number' ? asked : 1;
    return `${lines}[Cut here, because money is low. To read the rest, call read_file with start ${next}.]`;
  }
  const how =
    tool === 'search' ? ' To see the rest, use a narrower pattern or a smaller folder.'
    : tool === 'list_files' ? ' To see the rest, list a smaller folder.'
    : ' To see the rest, make the call again and ask for less.';
  return `${lines}[Cut here, because money is low.${how}]`;
}

/** Cutting bytes can split a character. The broken piece is dropped. */
const startOf = (text: string, bytes: number) => Buffer.from(text).subarray(0, bytes).toString('utf8').replace(/\ufffd+$/, '');
const endOf = (text: string, bytes: number) =>
  bytes <= 0 ? '' : Buffer.from(text).subarray(-bytes).toString('utf8').replace(/^\ufffd+/, '');
