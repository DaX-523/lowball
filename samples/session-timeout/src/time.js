export const seconds = (n) => n * 1000;
export const minutes = (n) => n * 60;
export const hours = (n) => minutes(n * 60);

export function isPast(moment, now) {
  return now >= moment;
}
