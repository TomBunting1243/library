/** Device-local TV airing snapshot and calendar rules. No runtime or Obsidian dependency. */
export type EpisodeRef = {s: number; e: number; date: string};
export type Furthest = {s: number; e: number | null};
export interface AiringEntry {status: string; next: EpisodeRef | null; last: EpisodeRef | null; counts: Record<string, number>; seen: Furthest | null;}
export interface AiringStore {v: 1; day: string; checkedAt: number; shows: Record<string, AiringEntry>;}
/** Local calendar day, shared with Home without loading its dashboard code. */
export const dayKey = (date: Date): string => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
const calendarDay = (date: Date) => Date.UTC(date.getFullYear(), date.getMonth(), date.getDate());
export const daysFrom = (date: string, today: Date): number => (Date.parse(`${date}T00:00:00Z`) - calendarDay(today)) / 864e5;

export function newOf(entry: AiringEntry, today: Date): {kind: 'episodes'; n: number} | {kind: 'season'; season: number} | null {
    const {last, seen, counts} = entry;
    if (!last || !seen || last.s === 0 || !Number.isFinite(daysFrom(last.date, today)) || daysFrom(last.date, today) < -90) return null;
    if (last.s === seen.s && seen.e !== null && last.e > seen.e) return {kind: 'episodes', n: last.e - seen.e};
    if (last.s === seen.s + 1 && (seen.e === null || seen.e >= counts[String(seen.s)])) return {kind: 'season', season: last.s};
    return null;
}
export function upcomingOf(entry: AiringEntry, today: Date): EpisodeRef | null {
    const next = entry.next;
    if (!next) return null;
    const days = daysFrom(next.date, today);
    return days >= 0 && days <= (next.e === 1 ? 180 : 30) ? next : null;
}
