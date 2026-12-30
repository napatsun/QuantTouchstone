/** The last day of each month that has a value. */
export const monthEnds = <T extends { date: string }>(rows: T[]): T[] =>
  rows.filter(({ date }, place) => rows[place + 1]?.date.slice(0, 7) !== date.slice(0, 7));
