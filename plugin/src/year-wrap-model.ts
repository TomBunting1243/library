import type {Finish} from './home-model';
import {fmOf, letterGrade} from './dashboard-media';
import {gradeScore, storedRank, yearOf} from './year-model';
import {reviewText} from './reviews-model';

export interface WrapTotals {movie: number; tv: number; book: number; game: number;}
export const yearFinishes = (all: Finish[], year: number): Finish[] => all.filter(entry => entry.date.startsWith(`${year}-`));
export function wrapTotals(finishes: Finish[], year: number): WrapTotals {
    const totals: WrapTotals = {movie: 0, tv: 0, book: 0, game: 0};
    for (const finish of yearFinishes(finishes, year)) totals[finish.medium]++;
    return totals;
}
export function numberOnes(finishes: Finish[], year: number): Finish[] {
    const grade = (entry: Finish) => gradeScore(letterGrade(fmOf(entry.row).Rating)) ?? -1;
    const rank = (entry: Finish) => yearOf(entry.medium, fmOf(entry.row)) === year ? storedRank(fmOf(entry.row)['Year Rank']) : null;
    return (['movie', 'tv', 'book', 'game'] as const).flatMap(medium => {
        const entries = yearFinishes(finishes, year).filter(entry => entry.medium === medium && grade(entry) >= 0);
        entries.sort((a, b) => (rank(a) ?? Infinity) - (rank(b) ?? Infinity) || grade(b) - grade(a) || b.date.localeCompare(a.date) || a.row.file.path.localeCompare(b.row.file.path));
        return entries.slice(0, 1);
    });
}
export function busiestMonth(finishes: Finish[]): {key: string; finishes: Finish[]} | null {
    const months = new Map<string, Finish[]>();
    for (const entry of finishes) {const key = entry.date.slice(0, 7); months.set(key, [...(months.get(key) ?? []), entry]);}
    const top = [...months].sort(([a, x], [b, y]) => y.length - x.length || a.localeCompare(b))[0];
    return top ? {key: top[0], finishes: top[1]} : null;
}
export function firstAndLast(finishes: Finish[]): {first: Finish; last: Finish} | null {
    if (finishes.length < 2) return null;
    // Ascending chronology puts a month-only finish after its dated finishes, without parsing it as a day.
    const key = (entry: Finish) => entry.date.length === 7 ? `${entry.date}-32` : entry.date;
    const sorted = [...finishes].sort((a, b) => key(a).localeCompare(key(b)) || a.row.file.path.localeCompare(b.row.file.path) || (b.movieHistoryIndex ?? 0) - (a.movieHistoryIndex ?? 0));
    return {first: sorted[0], last: sorted[sorted.length - 1]};
}
export function wrapYears(all: Finish[], year: number, today: Date): {earlier: number | null; later: number | null} {
    const years = [...new Set(all.map(entry => Number(entry.date.slice(0, 4))))].filter(value => value <= today.getFullYear()).sort((a, b) => a - b);
    return {earlier: years.filter(value => value < year).at(-1) ?? null, later: years.find(value => value > year) ?? null};
}
export interface CandidateLine {path: string; title: string; line: string;}
export function candidateLines(entries: Array<{path: string; title: string; text: string; date: string}>): CandidateLine[] {
    return [...entries].sort((a, b) => b.date.localeCompare(a.date) || a.title.localeCompare(b.title)).flatMap(entry =>
        // Same sentence boundaries as a punctuation lookbehind, compatible with older WebKit.
        (reviewText(entry.text).match(/[\s\S]+?(?:[.!?](?=\s)|$)/gu) ?? []).flatMap(line => {
            line = line.trim(); const words = line.split(/\s+/u).length;
            return words >= 6 && words <= 40 ? [{path: entry.path, title: entry.title, line}] : [];
        }));
}
