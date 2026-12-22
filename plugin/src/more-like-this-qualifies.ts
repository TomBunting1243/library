const GOOD = new Set(['A+', 'A', 'A-', 'B+', 'B']);
/** The small static gate; the strip and its merge stay lazy. */
export function qualifies(kind: string, fm: Record<string, unknown>): boolean {
    const rating = typeof fm.Rating === 'string' ? fm.Rating.trim().replace(/−/gu, '-') : '';
    return ['movie', 'tv-show', 'game'].includes(kind) && fm.Status === 'Completed' && GOOD.has(rating);
}
