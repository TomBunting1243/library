import type {App, TFile} from 'obsidian';
import {movieViewCount} from './watch-dates';

// File menus are synchronous. Reuse only a table check made for these exact
// file stats by a header or Page actions. Never retain note text or infer a
// viewing from a heading alone.
const checks = new WeakMap<TFile, {version: string; watched: boolean}>();
export const movieVersion = (file: TFile) => [file.path, file.stat.mtime, file.stat.size].join('\n');

export function recordMovieTable(file: TFile, version: string, watched: boolean): void {
    if (movieVersion(file) === version) checks.set(file, {version, watched});
}

export function movieLogLabel(app: App, file: TFile, status: string, fm: Record<string, unknown>): string {
    if (status === 'Completed' || movieViewCount(fm) > 0) return 'Log rewatch…';
    const check = checks.get(file);
    if (check?.version === movieVersion(file)) return check.watched ? 'Log rewatch…' : 'Log watch…';
    const headings = app.metadataCache.getFileCache(file)?.headings;
    return !headings || headings.some(h => (h.level === 2 || h.level === 3) && /^(?:Rewatches|Completion History)$/u.test(h.heading.trim()))
        ? 'Log viewing…' : 'Log watch…';
}
