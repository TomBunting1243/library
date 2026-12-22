import {reviewProse} from './tv-writer';
import {reviewContentRange} from './review-order';
import type {Medium} from './media-lens-schemas';

export interface ReviewEntry {path: string; kind: string; medium: Medium; title: string; grade: string; date: string; text: string; small: 'quick-note' | 'episode' | null; label: string;}
/** A note with a damaged boundary has no safe Review excerpt. */
export function documentReview(content: string): {title: string; text: string} | undefined {
    try {
        const range = reviewContentRange(content);
        if (range) return {title: range.title, text: content.slice(range.after, range.end)};
    } catch {
        // Omit a review when the document cannot establish a single range.
    }
}

/** Shared raw/precleaned review contract: remove controls, retain images for expanded Markdown. */
export function reviewText(section: string): string {
    return reviewProse(section).split(/\r?\n/u).filter(line => !/^\s*(?:\*\*\*|---|___)\s*$/u.test(line) && !/^\s*- \[[ xX]\]/u.test(line))
        .flatMap(line => /^Comments::/u.test(line) ? [line.replace(/^Comments::\s*/u, '')] : /^[A-Za-z][\w ]*::/u.test(line) ? [] : [line]).join('\n').trim();
}
export function bookFinished(section: string): string {return /^finishedDate::\s*(\d{4}-\d{2}-\d{2})\s*$/mu.exec(section)?.[1] ?? '';}
export function previewText(text: string): string {
    return text.replace(/!\[\[[^\]]*\]\]/gu, '').replace(/!\[[^\]]*\]\([^\n]*?\)/gu, '')
        .replace(/\[\[([^\]|]+)(?:\|([^\]]+))?\]\]/gu, (_, target: string, label: string | undefined) => label ?? target.split('#')[0].split('/').pop() ?? '')
        .replace(/\[([^\]]+)\]\([^)]*\)/gu, '$1').replace(/<[^>]*>/gu, '')
        .replace(/(^|\n)\s*(?:#{1,6}\s+|>\s*|[-*+]\s+)/gu, '$1').replace(/[*_~=`]/gu, '').replace(/\s+/gu, ' ').trim();
}
/** Timeline projection only: remove a whole grade line, never a leading word such as “A forceful”. */
export function reviewPreviewProse(text: string, grade: string): string {
    const normalize = (value: string) => value.trim().replace(/−/gu, '-');
    const wanted = normalize(grade);
    return previewText(text.split(/\r?\n/u).filter(line => !wanted || normalize(previewText(line)) !== wanted).join('\n'));
}
export interface ReviewFilter {medium: string; grade: string; year: string; query: string; small: boolean;}
export function filtered(entries: ReviewEntry[], filter: ReviewFilter): ReviewEntry[] {
    const words = filter.query.toLocaleLowerCase().trim().split(/\s+/u).filter(Boolean);
    return entries.filter(entry => (filter.small || !entry.small) && (!filter.medium || entry.medium === filter.medium) && (!filter.grade || entry.grade === filter.grade)
        && (!filter.year || entry.date.slice(0, 4) === filter.year) && words.every(word => entry.text.toLocaleLowerCase().includes(word)))
        .sort((a, b) => b.date.localeCompare(a.date) || a.title.localeCompare(b.title));
}
export function byYear(entries: ReviewEntry[]): Array<{year: string; entries: ReviewEntry[]}> {
    const groups = new Map<string, ReviewEntry[]>();
    for (const entry of filtered(entries, {medium: '', grade: '', year: '', query: '', small: true})) {
        const year = entry.date.slice(0, 4) || 'No date';
        const group = groups.get(year) ?? []; group.push(entry); groups.set(year, group);
    }
    return [...groups].map(([year, entries]) => ({year, entries})).sort((a, b) => a.year === 'No date' ? 1 : b.year === 'No date' ? -1 : b.year.localeCompare(a.year));
}
export function archivePick(entries: ReviewEntry[], random: () => number): ReviewEntry | null {
    const candidates = entries.filter(entry => !entry.small && previewText(entry.text).split(/\s+/u).length >= 30);
    return candidates[Math.min(candidates.length - 1, Math.max(0, Math.floor(random() * candidates.length)))] ?? null;
}
