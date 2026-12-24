export type Note = {
  id: number;
  title: string;
  body: string;
  tags: string[];
  /** Milliseconds since 1970. */
  changedAt: number;
};
