export type EditorOptions = { text?: string; onChange?: (text: string) => void };

export class Editor {
  #text: string;
  readonly #onChange: (text: string) => void;

  constructor(options: EditorOptions = {}) {
    this.#text = options.text ?? '';
    this.#onChange = options.onChange ?? (() => {});
  }

  get text(): string {
    return this.#text;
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

  #change(from: number, to: number, text: string): void {
    if (from === to && text === '') return;
    this.#text = this.#text.slice(0, from) + text + this.#text.slice(to);
    this.#onChange(this.#text);
  }

  #check(position: number): void {
    if (!Number.isInteger(position) || position < 0 || position > this.#text.length) {
      throw new RangeError(`${position} is not a position in the text`);
    }
  }
}
