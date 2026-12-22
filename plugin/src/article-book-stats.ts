import {marginsIn} from './margins-model';
import {passageText} from './margin-note-span';
import {highlightsIn, type Highlight} from './slotbox-note';
import {prepareArticleBookMargins, type ArticleBookMargins} from './article-book-margins';

export interface ArticleBookSource extends ArticleBookMargins {
    readonly words: number;
    readonly supported: boolean;
}
/** Full passage prose excluding personal annotations. */
export function keptQuoteText(text: string): string {
    return passageText(text.split(/\r?\n/u))
        .replace(/\(?\[View Highlight\]\([^)]*\)\)?/giu, '')
        .replace(/\(Location\s+\d+(?:\s*[-–]\s*\d+)?\)/giu, '')
        .replace(/\^[-\w]+\s*$/gmu, '')
        .replace(/!\[\[[^\]]*\]\]|!\[[^\]]*\]\([^)]*\)/gu, '')
        .replace(/\[\[([^\]|]+)(?:\|([^\]]+))?\]\]/gu, (_m, target: string, label: string | undefined) => label ?? target)
        .replace(/\[([^\]]*)\]\([^)]*\)/gu, '$1')
        .replace(/<[^>]*>/gu, '')
        .replace(/(\*{1,3}|_{1,3}|~~|==|`{1,3})(?=\S)([\s\S]*?\S)\1/gu, '$2')
        .replace(/\s+/gu, ' ').trim();
}
/** The render pass can supply its existing highlights; the census parses them once. */
export function prepareArticleBookSource(text: string, highlights: readonly Highlight[] = highlightsIn(text)): ArticleBookSource {
    const lines = text.replace(/\r\n?/gu, '\n').split('\n');
    const notes = marginsIn(text, highlights);
    const words = highlights.reduce((total, highlight) => total + keptQuoteText(lines.slice(highlight.lineStart, highlight.lineEnd + 1).join('\n'))
        .split(/\s+/u).filter(word => /[\p{L}\p{N}]/u.test(word)).length, 0);
    // The existing parser deliberately does not parse alternate export headings.
    // Such a source must not silently contribute zero to a successful census.
    const supported = !lines.some(line => /^##\s+.*highlights/iu.test(line) && !/^##\s+Highlights\s*$/iu.test(line));
    return {...prepareArticleBookMargins(highlights, notes), words, supported};
}

export interface RankSource {readonly path: string; readonly book: boolean; readonly highlights: number; readonly notes: number;}
export interface CensusForRanks {readonly status: string; readonly sources: readonly RankSource[];}
export function marginRank(path: string, census: CensusForRanks): string | null {
    if (census.status !== 'complete') return null;
    const source = census.sources.find(row => row.path === path);
    if (!source) return null;
    const metric = (row: RankSource) => source.book ? row.highlights : row.notes;
    const population = census.sources.filter(row => row.book === source.book && (!row.book || row.highlights > 0));
    const value = metric(source);
    if (value <= 0) return null;
    const rank = 1 + population.filter(row => metric(row) > value).length;
    const suffix = rank % 100 >= 11 && rank % 100 <= 13 ? 'th' : ({1: 'st', 2: 'nd', 3: 'rd'} as Record<number, string>)[rank % 10] ?? 'th';
    return `${population.filter(row => metric(row) === value).length > 1 ? 'Joint ' : ''}${rank}${suffix} of ${population.length.toLocaleString('en-US')}${source.book ? population.length === 1 ? ' book' : ' books' : ''}`;
}
export interface ArticleBookStat {label: string; value: number; rank?: string;}
const calendarDay = (value: unknown): number | null => {
    if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}(?:$|T)/u.test(value)) return null;
    const date = value.slice(0, 10), day = Date.parse(date + 'T00:00:00Z');
    return Number.isFinite(day) && new Date(day).toISOString().slice(0, 10) === date ? day / 86400000 : null;
};
/** Display data only: no article grade or Reader fields, and no zero-value stat. */
export function articleBookStats(path: string, book: boolean, source: ArticleBookSource, fm: Record<string, unknown>, census: CensusForRanks): ArticleBookStat[] {
    const member = census.sources.find(row => row.path === path);
    const rank = source.supported && member?.book === book && member.highlights === source.all.length && member.notes === source.notes.filter(note => note.note.trim()).length ? marginRank(path, census) : null;
    const rows: ArticleBookStat[] = [
        {label: 'Highlights', value: source.all.length, ...(book && rank ? {rank} : {})},
        {label: 'Notes', value: source.notes.filter(note => note.note.trim()).length, ...(!book && rank ? {rank} : {})},
        {label: 'Words kept', value: source.words},
    ];
    if (book) {
        const raw = fm.Pages, pages = typeof raw === 'number' || typeof raw === 'string' && raw.trim() ? Number(raw) : NaN;
        if (Number.isFinite(pages) && pages > 0) rows.push({label: 'Per 100 pages', value: Math.round(source.all.length / pages * 100)});
    } else {
        const published = calendarDay(fm['Date Published']), read = calendarDay(fm['Date Last Read']);
        if (published !== null && read !== null) rows.push({label: 'Published to read', value: read - published});
    }
    return rows.filter(row => Number.isFinite(row.value) && row.value > 0);
}
/** Host integration boundary: already loaded Markdown + original highlights + shared census. */
export function prepareArticleBookPage(text: string, highlights: readonly Highlight[], path: string, book: boolean, fm: Record<string, unknown>, census: CensusForRanks): {margins: ArticleBookSource; stats: ArticleBookStat[]} {
    const margins = prepareArticleBookSource(text, highlights);
    return {margins, stats: articleBookStats(path, book, margins, fm, census)};
}
