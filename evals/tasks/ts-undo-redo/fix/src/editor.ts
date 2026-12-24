export type EditorOptions = { text?: string; onChange?: (text: string) => void };

/** `removed` was replaced by `added` at `at`. That is enough to go both ways. */
type Step = { at: number; removed: string; added: string };

const MAX_STEPS = 100;

export class Editor {
  #text: string;
  readonly #onChange: (text: string) => void;
  #done: Step[] = [];
  #undone: Step[] = [];
  /** True while the last step is typing that can still grow. */
  #typing = false;

  constructor(options: EditorOptions = {}) {
    this.#text = options.text ?? '';
    this.#onChange = options.onChange ?? (() => {});
  }

  get text(): string {
    return this.#text;
  }

  get canUndo(): boolean {
    return this.#done.length > 0;
  }

  get canRedo(): boolean {
    return this.#undone.length > 0;
  }

  insert(at: number, text: string): void {
    this.#check(at);
    this.#change(at, at, text);
  }

  /** Removes the text from `from` up to, but not including, `to`. */
  remove(from: number, to: number): void {
    this.#check(from);
    this.#check(to);
    if (to < from) throw new RangeError('to comes before from');
    this.#change(from, to, '');
  }

  undo(): boolean {
    const step = this.#done.pop();
    if (!step) return false;
    this.#undone.push(step);
    this.#typing = false;
    this.#replace(step.at, step.added.length, step.removed);
    return true;
  }

  redo(): boolean {
    const step = this.#undone.pop();
    if (!step) return false;
    this.#done.push(step);
    this.#typing = false;
    this.#replace(step.at, step.removed.length, step.added);
    return true;
  }

  #change(from: number, to: number, text: string): void {
    if (from === to && text === '') return;
    this.#remember({ at: from, removed: this.#text.slice(from, to), added: text });
    this.#replace(from, to - from, text);
  }

  #remember(step: Step): void {
    this.#undone = [];
    const oneCharacter = step.removed === '' && [...step.added].length === 1;
    const last = this.#done.at(-1);
    if (oneCharacter && this.#typing && last && step.at === last.at + last.added.length) {
      last.added += step.added;
      return;
    }
    this.#typing = oneCharacter;
    this.#done.push(step);
    if (this.#done.length > MAX_STEPS) this.#done.shift();
  }

  #replace(at: number, length: number, text: string): void {
    this.#text = this.#text.slice(0, at) + text + this.#text.slice(at + length);
    this.#onChange(this.#text);
  }

  #check(position: number): void {
    if (!Number.isInteger(position) || position < 0 || position > this.#text.length) {
      throw new RangeError(`${position} is not a position in the text`);
    }
  }
}
