import {reviewHeadings} from './review-order';

/** Use the writer's protected ATX and Setext boundaries, in the original note's offsets. */
export function wikiHeadings(note: string, strict = true) {
    const start = /^\uFEFF?---\r?\n/u.test(note)
        ? /^\uFEFF?---\r?\n(?:[^\n]*\n)*?---(?:\r?\n|$)/u.exec(note)?.[0].length
        : Number(note.startsWith('\uFEFF'));
    const heads: {title: string; name: string; at: number}[] = [];
    if (start !== undefined) {
        try {
            for (const {title, level, at} of reviewHeadings(note.slice(start), false, 2, strict)) {
                if (!level) continue; // The Quick note callout is not a section heading.
                const name = title.replace(/[*_~=\x60]/gu, '').replace(/[ \t]+\^[\w-]+$/u, '').trim().toLowerCase();
                heads.push({title, name, at: start + at});
            }
            return {heads, kept: heads.some(h => h.name === 'wikipedia'), incomplete: false};
        } catch { /* expected: incomplete or ambiguous Markdown has no safe insertion point. */ }
    }
    return {heads: [], kept: false, incomplete: true};
}
