import type {App, TFile} from 'obsidian';
import {movieViewCount} from './watch-dates';

export type PeopleMedium = 'movie' | 'tv' | 'book';
export interface PersonHistory {name: string; key: string; path: string; titles: TFile[]; seen: number; grades: string[];}
export const PEOPLE_FIELD: Record<PeopleMedium, string> = {movie: 'Director', tv: 'Created By', book: 'Author'};
const ROOT: Record<PeopleMedium, string> = {movie: 'Library/Movies/', tv: 'Library/TV/', book: 'Library/Books/'};
const GRADES = ['F', 'D-', 'D', 'D+', 'C-', 'C', 'C+', 'B-', 'B', 'B+', 'A-', 'A', 'A+'];
const letterGrade = (value: unknown): string => {const grade = typeof value === 'string' ? value.trim().replace(/−/gu, '-') : ''; return GRADES.includes(grade) ? grade : '';};
export function peopleOf(value: unknown): Array<{key: string; name: string; target: string}> {
    const entries = (Array.isArray(value) ? value : [value]).flatMap(v => typeof v === 'string' ? v.split(/,(?![^[]*\]\])/u) : []);
    const out = new Map<string, {key: string; name: string; target: string}>();
    for (const raw of entries) {
        const text = raw.trim();
        if (/^(?:n\/a|unknown)$/iu.test(text)) continue;
        const link = /^\[\[([^\]|]+)(?:\|([^\]]+))?\]\]$/u.exec(text);
        const target = (link?.[1] ?? text).trim().replace(/\.md$/u, ''), base = target.split('/').pop() ?? '';
        const name = (link?.[2] ?? base).trim(), key = base.toLowerCase();
        if (!key || /^(?:n\/a|unknown)$/iu.test(key) || /^(?:n\/a|unknown)$/iu.test(name)) continue;
        if (!out.has(key)) out.set(key, {key, name, target});
    }
    return [...out.values()];
}
export function historyLine(person: Pick<PersonHistory, 'seen' | 'grades'>, medium: PeopleMedium | 'game'): string {
    const verb = medium === 'book' ? 'read' : medium === 'game' ? 'played' : 'seen';
    if (!person.seen) return `None ${verb}`;
    const head = `${person.seen} ${verb}`, grades = person.grades.map(letterGrade).filter(Boolean);
    if (!grades.length) return head;
    const sorted = [...grades].sort((a, b) => GRADES.indexOf(a) - GRADES.indexOf(b));
    const counts = new Map<string, number>();
    for (const grade of grades) counts.set(grade, (counts.get(grade) ?? 0) + 1);
    const majority = [...counts].find(([, count]) => count >= grades.length / 2);
    if (grades.length >= 3 && majority) return `${head} · mostly ${majority[0]}`;
    return `${head} · ${sorted[0]}${sorted[0] === sorted[sorted.length - 1] ? '' : ' to ' + sorted[sorted.length - 1]}`;
}
export function historyOrder(titles: readonly TFile[], fm: (file: TFile) => Record<string, unknown>): TFile[] {
    const rows = titles.map(file => ({file, data: fm(file)}));
    return rows.sort((a, b) => {
        const ad = a.data.Status === 'Completed', bd = b.data.Status === 'Completed';
        if (ad !== bd) return ad ? -1 : 1;
        if (ad) {const grade = GRADES.indexOf(letterGrade(b.data.Rating)) - GRADES.indexOf(letterGrade(a.data.Rating)); if (grade) return grade;}
        return (Number(b.data.Year) || 0) - (Number(a.data.Year) || 0) || (typeof a.data.Title === 'string' ? a.data.Title : a.file.basename).localeCompare(typeof b.data.Title === 'string' ? b.data.Title : b.file.basename);
    }).map(row => row.file);
}
export class PeopleIndex {
    private maps = new Map<PeopleMedium, Map<string, PersonHistory>>();
    constructor(private app: App) {}
    invalidate(): void {this.maps.clear();}
    of(key: string, medium: PeopleMedium): PersonHistory | null {
        let map = this.maps.get(medium);
        if (!map) {
            map = new Map();
            for (const file of this.app.vault.getMarkdownFiles()) {
                if (file.name === 'RESUME_SESSION.md' || !file.path.startsWith(ROOT[medium])) continue;
                const fm = this.app.metadataCache.getFileCache(file)?.frontmatter;
                if (!fm || String(fm.Type ?? '').toLowerCase() !== medium || (medium === 'tv' && fm.Series !== true)) continue;
                for (const person of peopleOf(fm[PEOPLE_FIELD[medium]])) {
                    const path = this.app.metadataCache.getFirstLinkpathDest(person.target, file.path)?.path ?? '';
                    const row = map.get(person.key) ?? {...person, path, titles: [], seen: 0, grades: []};
                    if (!row.path && path) row.path = path;
                    row.titles.push(file);
                    if (medium === 'movie' ? movieViewCount(fm) > 0 : fm.Status === 'Completed') {
                        row.seen++;
                        const grade = letterGrade(fm.Rating);
                        if (grade) row.grades.push(grade);
                    }
                    map.set(person.key, row);
                }
            }
            this.maps.set(medium, map);
        }
        return map.get(key.toLowerCase()) ?? null;
    }
}
/** The add sheets share the plugin's cached local index; picking never writes. */
export function peopleHistoryFact(app: App, value: unknown, medium: PeopleMedium | 'game'): Array<[string, string]> {
    const plugin = (app as App & {plugins?: {getPlugin(id: string): {peopleHistoryFact?(value: unknown, medium: PeopleMedium | 'game'): Array<[string, string]>} | undefined}}).plugins?.getPlugin('jack-library');
    return plugin?.peopleHistoryFact?.(value, medium) ?? [];
}

interface HistoryPreview {facts?: Array<[string, unknown]>; [key: string]: unknown;}
interface HistorySource {preview?(row: unknown): Promise<HistoryPreview>; [key: string]: unknown;}
interface HistorySheet {id?: string; sources?: Record<string, HistorySource>; [key: string]: unknown;}
/** Keep accepted legacy scripts byte-exact: append the movie fact at the existing picker boundary,
 * after its own preview has loaded the director list. Other sheets retain their original callbacks. */
export function withMovieHistoryPicker<T>(app: App, picker: T): T {
    if (!picker || typeof picker !== 'object' || !('openSheet' in picker) || typeof picker.openSheet !== 'function') return picker;
    const open = picker.openSheet as (app: App, spec: HistorySheet) => unknown;
    return {...picker, openSheet(sheetApp: App, spec: HistorySheet): unknown {
        if (spec.id !== 'movie-add') return open.call(picker, sheetApp, spec);
        const sources = Object.fromEntries(Object.entries(spec.sources ?? {}).map(([key, source]) => {
            const preview = source.preview?.bind(source);
            if (!preview) return [key, source];
            return [key, {...source, preview: async (row: unknown): Promise<HistoryPreview> => {
                const result = await preview(row);
                const director = result.facts?.find(([label]) => label === 'Director' || label === 'Directed by')?.[1];
                const names = (Array.isArray(director) ? director : [director]).map((entry: unknown) => {
                    if (typeof entry === 'string') return entry;
                    if (!entry || typeof entry !== 'object' || !('text' in entry) || typeof entry.text !== 'string') return '';
                    return 'link' in entry && typeof entry.link === 'string' ? `[[${entry.link}|${entry.text}]]` : entry.text;
                });
                const history = peopleHistoryFact(app, names, 'movie');
                return history.length ? {...result, facts: [...(result.facts ?? []), ...history]} : result;
            }}];
        }));
        return open.call(picker, sheetApp, {...spec, sources});
    }};
}
