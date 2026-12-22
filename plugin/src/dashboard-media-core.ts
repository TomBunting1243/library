import {stringValue} from './lens';
import type {Medium} from './media-lens-schemas';

export const MEDIA_NOUNS: Readonly<Record<Medium, [string, string]>> = {
    movie: ['movie', 'movies'],
    tv: ['show', 'shows'],
    book: ['book', 'books'],
    game: ['game', 'games'],
};

export const clean = (value: unknown): string => stringValue(value ?? '').trim();

const LETTER_GRADES = new Set(['A+', 'A', 'A-', 'B+', 'B', 'B-', 'C+', 'C', 'C-', 'D+', 'D', 'D-', 'F']);
export const letterGrade = (value: unknown): string => { const grade = clean(value).replace(/−/gu, '-'); return LETTER_GRADES.has(grade) ? grade : ''; };
/** media-pages.js names: link aliases (or the note name), without "N/A" and "Unknown". */
export function names(value: unknown, {target = false} = {}): string[] {
    const list: unknown[] = Array.isArray(value) ? value : stringValue(value ?? '').split(/,(?![^[]*\]\])/u);
    return list.map(clean).map(entry => {
        const link = entry.match(/^\[\[([^\]|]+)(?:\|([^\]]+))?\]\]$/u);
        if (!link) return entry;
        return clean(target ? link[1].split('/').pop() : (link[2] || link[1].split('/').pop()));
    }).filter(entry => entry && entry.toUpperCase() !== 'N/A' && entry !== 'Unknown');
}
