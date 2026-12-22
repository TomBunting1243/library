import {bookIdentity} from './book-update-source';
import {bookProviderIdentities, canonicalOpenLibraryKey, comparableBookId} from './book-provider-identities';
import {GRADES} from './media-lens-schemas';
import {stringValue} from './lens';

export type CheckupRule = 'number-grade' | 'graded-unfinished' | 'duplicate' | 'no-poster' | 'no-banner';
export interface CheckNote {path: string; kind: string; title: string; year: string; fm: Record<string, unknown>; hub: boolean;}
export interface CheckItem {rule: CheckupRule; paths: string[];}
export const CHECKUP_RULES: readonly CheckupRule[] = ['number-grade', 'graded-unfinished', 'duplicate', 'no-poster', 'no-banner'];
const value = (v: unknown): string => stringValue(v ?? '').trim();
export const checkupGrade = (v: unknown): string => value(v).replace(/−/gu, '-');
const letter = (v: unknown): boolean => GRADES.includes(checkupGrade(v));
const MEDIA = new Set(['movie', 'tv-show', 'book', 'game']);

/** Recover identity before display titles lose their filename year. Watch/add dates are not release years. */
export function checkupYear(note: Omit<CheckNote, 'year'> & {year?: string}): string {
    const yearOf = (v: unknown): string => value(v).match(/^(\d{4})(?:$|-\d{2}(?:-|$))/u)?.[1] ?? '';
    for (const candidate of [note.year, note.fm.Year, note.fm['Publish Year'], note.fm['Release Year'], note.fm['First Aired']]) {
        const year = yearOf(candidate); if (year) return year;
    }
    const filenameYear = note.path.replace(/\.md$/iu, '').match(/\((\d{4})\)\s*$/u)?.[1];
    if (filenameYear) return filenameYear;
    const titleYear = note.title.match(/\((\d{4})\)\s*$/u)?.[1];
    if (titleYear) return titleYear;
    for (const key of ['First Aired', 'Release Date', 'release_date', 'first_air_date', 'Publish Date', 'Publication Date', 'Date Published']) {
        const year = yearOf(note.fm[key]); if (year) return year;
    }
    return '';
}

export function checkupNote(note: Omit<CheckNote, 'year'> & {year?: string}): CheckNote {
    return {...note, year: checkupYear(note), title: note.title.replace(/\s*\(\d{4}\)\s*$/u, '')};
}

export function duplicateKeys(note: CheckNote): string[] {
    if (note.hub || !MEDIA.has(note.kind)) return [];
    const keys: string[] = [], prefix = note.kind + ':';
    if (note.kind === 'book') {
        // Conflicting or malformed properties must not fall back to a title match.
        try {
            const fields = {...note.fm};
            for (const key of ['Open Library Key', 'open_library_key', 'Open Library URL', 'URL', 'release_date_source']) {
                const path = canonicalOpenLibraryKey(fields[key]);
                if (path) fields[key] = 'https://openlibrary.org' + path;
            }
            const {work, edition, isbn} = bookIdentity(fields);
            for (const raw of [fields['Google Books ID'], fields.google_books_id]) {
                if (raw != null && typeof raw !== 'string' && typeof raw !== 'number') return [];
            }
            const legacy = bookProviderIdentities(note.fm).filter(id => id.startsWith('google:'));
            if (legacy.length > 1) return [];
            if (edition) keys.push(prefix + 'edition:' + edition);
            if (isbn) keys.push(prefix + comparableBookId('isbn:' + isbn));
            if (work) keys.push(prefix + 'work:' + work);
            if (legacy.length) keys.push(prefix + legacy[0]);
        } catch {return [];}
    } else for (const key of ['Google Books ID', 'ISBN 13', 'IGDB ID', 'tmdb_id']) {
        const id = value(note.fm[key]);
        if (id) keys.push(prefix + key + ':' + id);
    }
    let title = note.title.replace(/\s*\(\d{4}\)\s*$/u, '');
    const full = title.toLowerCase().replace(/["'‘’“”]/gu, '').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
    if (note.kind === 'book') title = title.split(/:| — | – | - |- /u)[0];
    title = title.toLowerCase().replace(/["'‘’“”]/gu, '').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
    if (title) keys.push(prefix + 'title:' + title + (note.kind === 'book' ? '' : ':' + checkupYear(note)));
    // Q2 explicitly includes a missing subtitle delimiter: retain the punctuation-normalized full title too.
    if (note.kind === 'book' && full && full !== title) keys.push(prefix + 'title:' + full);
    return keys;
}

export function checkRule(rule: CheckupRule, notes: CheckNote[], marked: (path: string) => ReadonlySet<string>): CheckItem[] {
    const eligible = notes.filter(note => !note.hub);
    if (rule === 'duplicate') {
        const parents = eligible.map((_, i) => i);
        const byField = new Map(['edition', 'isbn', 'work', 'google', 'title'].map(field => [field, new Map<string, number[]>()] as const));
        const identities = eligible.map(() => new Map<string, string>());
        const root = (i: number): number => {while (parents[i] !== i) {parents[i] = parents[parents[i]]; i = parents[i];} return i;};
        for (const [i, note] of eligible.entries()) for (const key of duplicateKeys(note)) {
            const field = note.kind === 'book' ? key.split(':')[1] : 'title';
            if (field !== 'title') identities[i].set(field, key);
            const buckets = byField.get(field)!;
            const bucket = buckets.get(key) ?? [];
            bucket.push(i);
            buckets.set(key, bucket);
        }
        // Resolve precise matches first. Never let a common work or title bridge
        // conflicting editions, even transitively through a note missing IDs.
        for (const buckets of byField.values()) {
            for (const members of buckets.values()) {
                if (members.length < 2) continue;
                const roots = members.map(root);
                const combined = new Map<string, string>();
                let conflict = false;
                for (const index of roots) for (const [name, id] of identities[index]) {
                    if (combined.has(name) && combined.get(name) !== id) conflict = true;
                    combined.set(name, id);
                }
                if (conflict) continue;
                for (const index of roots) parents[index] = roots[0];
                identities[roots[0]] = combined;
            }
        }
        const groups = new Map<number, string[]>();
        eligible.forEach((note, i) => {const key = root(i); if (!groups.has(key)) groups.set(key, []); groups.get(key)!.push(note.path);});
        return [...groups.values()].filter(paths => paths.length > 1 && !paths.some(path => marked(path).has('checkup:' + rule))).map(paths => ({rule, paths}));
    }
    return eligible.filter(note => {
        if (marked(note.path).has('checkup:' + rule)) return false;
        const fm = note.fm;
        switch (rule) {
            case 'number-grade': return (MEDIA.has(note.kind) || note.kind === 'tv-season') && value(fm.Rating) !== '' && !letter(fm.Rating);
            case 'graded-unfinished': return MEDIA.has(note.kind) && letter(fm.Rating) && ['Index', 'Queue', 'Backlog'].includes(value(fm.Status));
            case 'no-poster': return ['movie', 'tv-show', 'book'].includes(note.kind) && !value(fm.display_cover) && !value(fm.Cover);
            case 'no-banner': return note.kind === 'movie' && !value(fm.display_banner) && !value(fm.Banner);
        }
    }).map(note => ({rule, paths: [note.path]}));
}

export function checkup(notes: CheckNote[], marked: (path: string) => ReadonlySet<string>): Record<CheckupRule, CheckItem[]> {
    return Object.fromEntries(CHECKUP_RULES.map(rule => [rule, checkRule(rule, notes, marked)])) as Record<CheckupRule, CheckItem[]>;
}

export function holdsWords(facts: {words: number; highlights: number; grade: string}): boolean {
    return facts.words > 0 || facts.highlights > 0 || letter(facts.grade);
}

export interface LinkSpan {start: number; end: number; link: string; alias?: string;}
/** Replace complete cached link tokens from the end, keeping all bytes outside those tokens. */
export function repointed(text: string, spans: LinkSpan[], target: string): string {
    let edge = text.length;
    for (const span of [...spans].sort((a, b) => b.start - a.start)) {
        if (span.start < 0 || span.end > edge || span.end <= span.start) throw Error('Library: link positions changed; check again');
        const raw = text.slice(span.start, span.end), suffix = span.link.match(/[#^].*$/u)?.[0] ?? '';
        const wiki = /^!?\[\[/u.test(raw), markdown = /^!?\[/u.test(raw) && !wiki;
        const alias = span.alias ?? (wiki ? raw.match(/\|([\s\S]*?)\]\]$/u)?.[1] : undefined) ?? span.link.replace(/\.md(?=#|$)/u, '');
        const url = encodeURI(target + suffix).replace(/\(/gu, '%28').replace(/\)/gu, '%29');
        const inline = /^(!?\[[\s\S]*?\])\(([\s\S]*)\)$/u.exec(raw);
        const reference = /^(!?\[[^\]]*\])(?:\[[^\]]*\])?$/u.exec(raw);
        if (markdown && !inline && !reference) throw Error('Library: link positions changed; check again');
        const title = inline?.[2].match(/\s+(?:"[^"]*"|'[^']*'|\([^)]*\))$/u)?.[0] ?? '';
        const next = wiki ? `${raw.startsWith('!') ? '!' : ''}[[${target}${suffix}|${alias}]]`
            : markdown ? `${(inline ?? reference)![1]}(${url}${title})` : `[[${target}${suffix}|${alias}]]`;
        text = text.slice(0, span.start) + next + text.slice(span.end); edge = span.start;
    }
    return text;
}
