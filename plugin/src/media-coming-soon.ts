import type {Lens} from './lens';
import {igdbRequestFor, tmdbRequestFor, type IgdbRow, type TmdbRow} from './media-lens-schemas';

const localDate = (date: Date): string => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
export function comingWindow(now: number): {from: string; to: string} {
    const date = new Date(now), from = localDate(date), day = date.getDate();
    date.setDate(1); date.setMonth(date.getMonth() + 6);
    date.setDate(Math.min(day, new Date(date.getFullYear(), date.getMonth() + 1, 0).getDate()));
    return {from, to: localDate(date)};
}
export function inComingWindow(date: string, now: number): boolean {
    const {from, to} = comingWindow(now);
    return /^\d{4}-\d{2}-\d{2}$/u.test(date) && date >= from && date <= to;
}
export function comingDate(row: TmdbRow | IgdbRow, kind: 'movie' | 'tv' | 'game'): string {
    if (kind === 'game') { const value = (row as IgdbRow).first_release_date; return value ? new Date(value * 1000).toISOString().slice(0, 10) : ''; }
    return (kind === 'movie' ? (row as TmdbRow).release_date : (row as TmdbRow).first_air_date) || '';
}
export function comingMonth(date: string, now: number): string {
    const [year, month] = date.split('-').map(Number);
    return new Date(year, month - 1, 1).toLocaleDateString('en-US', {month: 'long', ...(year === new Date(now).getFullYear() ? {} : {year: 'numeric'})});
}
export function sortComing<T>(rows: readonly T[], date: (row: T) => string): T[] {
    return [...rows].sort((a, b) => date(a).localeCompare(date(b)));
}
export function tmdbComingFor(lens: Lens, genreMap: Record<string, string>, kind: 'movie' | 'tv', now: number, page: number): {endpoint: string; params: Record<string, string>; key: string} {
    const text = String(lens.text || '').trim(), {from, to} = comingWindow(now);
    const params: Record<string, string> = {include_adult: 'false', page: String(page)};
    if (text) params.query = text;
    else {
        const field = kind === 'movie' ? 'primary_release_date' : 'first_air_date';
        params[`${field}.gte`] = from; params[`${field}.lte`] = to; params.sort_by = 'popularity.desc';
        const base = tmdbRequestFor(lens, genreMap, kind);
        if (base.params.with_genres) params.with_genres = String(base.params.with_genres);
    }
    const endpoint = `${text ? 'search' : 'discover'}/${kind}`;
    return {endpoint, params, key: `${endpoint}?${Object.entries(params).sort().map(([key, value]) => `${key}=${value}`).join('&')}`};
}
export function igdbComingFor(lens: Lens, now: number): {body: string; key: string} {
    const {from, to} = comingWindow(now);
    const start = Date.parse(`${from}T00:00:00Z`) / 1000, end = Date.parse(`${to}T00:00:00Z`) / 1000 + 86400;
    const prior = igdbRequestFor(lens, now).body;
    const fieldEnd = prior.indexOf(';', prior.indexOf('fields ')) + 1;
    const fields = prior.slice(prior.indexOf('fields '), fieldEnd);
    const text = String(lens.text || '').trim();
    const search = text ? `search "${text.replace(/"/g, '\\"')}"; ` : '';
    const filters = prior.match(/ where ([^;]+);/u)?.[1]?.split(' & ').filter(part => part.startsWith('(genres.name ') || part.startsWith('(platforms.abbreviation ')) || [];
    const body = `${search}${fields} where ${[...filters, `first_release_date >= ${start}`, `first_release_date < ${end}`].join(' & ')};${text ? '' : ' sort hypes desc;'} limit 50;`;
    return {body, key: `igdb:${body}`};
}
