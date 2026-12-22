import {stringValue} from './lens';
import {movieViewCount} from './watch-dates';
import type {TFile} from 'obsidian';
import type {MediaRow} from './lens-index';
import {peopleOf, historyOrder} from './people-history';
import type {ConnectionKind} from './connections-core';
export interface Curation {pinned: TFile[]; hidden: TFile[];}
export interface ConnectionStrip {key: string; head: string; name?: ReturnType<typeof peopleOf>[number]; person?: boolean; history: MediaRow[]; titles: TFile[];}
export type ConnectionSort = 'grades' | 'count' | 'newest' | 'title';
export function yearOf(fm: Record<string, unknown>, kind: ConnectionKind): string {
    const keys = kind === 'movie' ? ['Year'] : kind === 'tv-show' ? ['First Aired', 'First Air Date', 'Year'] : kind === 'book' ? ['Publish Year', 'Year'] : ['Release Year', 'Year'];
    const value = keys.map(key => fm[key]).find(v => v !== undefined && v !== null && v !== '');
    return /^\d{4}/u.exec(stringValue(value ?? ''))?.[0] ?? '';
}
export function countOf(f: Record<string, unknown>, kind: ConnectionKind): number | null {
    if (kind === 'movie') return movieViewCount(f);
    if (kind === 'game') {
        const raw = f['In Progress Count'];
        if (!['number', 'string'].includes(typeof raw) || String(raw).trim() === '') return null;
        const value = Number(raw); return Number.isSafeInteger(value) && value >= 0 ? value : null;
    }
    return Math.max(Number(f.TimesCompleted) || 0, kind === 'book' ? 0 : Number(f.plex_play_count) || 0, f['Date Completed'] ? 1 : 0);
}
export function stripDefaults(fm: Record<string, unknown>, kind: ConnectionKind): Array<{key: string; head: string; name?: ReturnType<typeof peopleOf>[number]; person?: boolean}> {
    const out: ReturnType<typeof stripDefaults> = [];
    const people = kind === 'movie' ? 'Director' : kind === 'tv-show' ? 'Created By' : kind === 'book' ? 'Author' : '';
    if (people) for (const name of peopleOf(fm[people]).slice(0, 2)) out.push({key: people, name, person: kind !== 'book', head: `${kind === 'book' ? 'More by' : 'More from'} ${name.name}`});
    const field = kind === 'movie' ? 'Starring' : kind === 'tv-show' ? 'Network' : kind === 'game' ? 'Franchise' : '';
    const name = peopleOf(fm[field])[0];
    if (name) out.push({key: field, name, person: field === 'Starring', head: field === 'Franchise' ? `The ${name.name} series` : `${field === 'Network' ? 'More on' : 'More with'} ${name.name}`});
    const year = yearOf(fm, kind);
    if (year) out.push({key: 'year', head: `Also from ${year}`});
    return out;
}
/** A scope is supplied only after both the index and the vault confirm membership. */
export function buildStrips(file: MediaRow, kind: ConnectionKind, rows: readonly MediaRow[], curation: Curation, selected?: ReadonlyMap<TFile, MediaRow>): ConnectionStrip[] {
    // eslint-disable-next-line library/words -- the Library folder name, used only to build a path
    const root = kind === 'movie' ? 'Movies' : kind === 'tv-show' ? 'TV' : kind === 'book' ? 'Books' : 'Video Games';
    if (selected && !selected.has(file.file)) return [];
    const excluded = new Set([file.file.path, ...curation.hidden.map(f => f.path), ...curation.pinned.map(f => f.path)]);
    const eligible = rows.filter(row => !excluded.has(row.file.path) && (selected ? selected.has(row.file) :
        row.file.path.startsWith(`Library/${root}/`) && stringValue(row.frontmatter.Type ?? '').toLowerCase() === (kind === 'tv-show' ? 'tv' : kind)
        && (kind !== 'tv-show' || row.frontmatter.Series === true)));
    const out: ConnectionStrip[] = curation.pinned.length ? [{key: 'pinned', head: 'Pinned', history: [], titles: curation.pinned}] : [];
    for (const def of stripDefaults(file.frontmatter, kind)) {
        const history = eligible.filter(row => def.key === 'year' ? yearOf(row.frontmatter, kind) === yearOf(file.frontmatter, kind) : peopleOf(row.frontmatter[def.key]).some(p => p.key === def.name?.key));
        if (history.length) out.push({...def, history, titles: history.map(row => row.file)});
    }
    return out;
}
export function sortStrip(titles: readonly TFile[], sort: ConnectionSort, kind: ConnectionKind, fm: (f: TFile) => Record<string, unknown>): TFile[] {
    const title = (f: TFile) => stringValue(fm(f).Title ?? f.basename);
    if (sort === 'grades') return historyOrder(titles, f => ({...fm(f), Year: yearOf(fm(f), kind)}));
    return [...titles].sort((a, b) => (sort === 'count' ? (countOf(fm(b), kind) ?? -1) - (countOf(fm(a), kind) ?? -1) : sort === 'newest' ? Number(yearOf(fm(b), kind)) - Number(yearOf(fm(a), kind)) : 0) || title(a).localeCompare(title(b)));
}
