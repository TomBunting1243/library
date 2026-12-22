import type {IndexedSuggestionRow, LibraryEditorSuggestion} from './editor-suggest';
import {byLastEngaged} from './engaged';
import {fold, stringValue} from './lens';

/** Match tv-model's existing subnote signals: cachedRows can still contain legacy seasons. */
function isTitle({medium, row}: IndexedSuggestionRow): boolean {
    if (medium !== 'tv') return true;
    const fm = row.frontmatter, tags = (Array.isArray(fm.tags) ? fm.tags : [fm.tags]).map(String);
    const type = stringValue(fm.Type ?? '').trim().toLowerCase();
    return !['tv-season', 'tv-episode'].includes(type) && !/ - S\d{2}E\d{2}/u.test(row.file.basename)
        && !/^S\d+E\d+$/iu.test(stringValue(fm.Code ?? '').trim()) && !tags.includes('TV/Season')
        && !/\(Season \d+\)( \(Folio\))?$/u.test(row.file.basename) && !(fm.Show && fm.Season !== undefined);
}

export function idleSuggestions(rows: readonly IndexedSuggestionRow[], recents: readonly string[], activePath: string | null,
    inLibrary: (entry: IndexedSuggestionRow) => boolean = entry => entry.row.file.path.startsWith('Library/')): {items: LibraryEditorSuggestion[]; recentCount: number} {
    const eligible = rows.filter(isTitle).filter(inLibrary).filter(({medium, row}) => ['movie', 'tv', 'book', 'game'].includes(medium) && row.file.path !== activePath);
    const byPath = new Map(eligible.map(entry => [entry.row.file.path, entry]));
    const selected: IndexedSuggestionRow[] = [], seen = new Set<string>();
    const add = (entry: IndexedSuggestionRow | undefined) => {
        if (!entry || seen.has(entry.row.file.path)) return;
        seen.add(entry.row.file.path); selected.push(entry);
    };
    for (const path of recents) {add(byPath.get(path)); if (selected.length === 5) break;}
    const recentCount = selected.length;
    const motion = eligible.filter(({medium, row}) => (medium === 'tv' && row.frontmatter.Status === 'Watching') || (medium === 'book' && row.frontmatter.Status === 'Reading') || (medium === 'game' && row.frontmatter.Status === 'In Progress')).sort((a, b) => byLastEngaged(a.row, b.row));
    for (const entry of motion) {add(entry); if (selected.length === recentCount + 10) break;}
    const identity = ({row}: IndexedSuggestionRow) => JSON.stringify([fold(row.title), typeof row.year === 'string' || typeof row.year === 'number' ? String(row.year).trim() : '']);
    const counts = new Map<string, number>();
    for (const entry of selected) counts.set(identity(entry), (counts.get(identity(entry)) ?? 0) + 1);
    return {items: selected.map(entry => ({kind: 'link', ...entry, ...(counts.get(identity(entry))! > 1 ? {parentFolder: entry.row.file.path.split('/').at(-2)} : {})})), recentCount};
}
