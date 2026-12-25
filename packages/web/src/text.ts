/** A long job starts with a line that says what it is about. */
export const titleOf = (job: string) => job.split('\n', 1)[0]!;
