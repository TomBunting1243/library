import {stringValue} from './lens';
import {clean, letterGrade} from './dashboard-media-core';
import {moment as obsidianMoment, type App, type TAbstractFile, TFile, TFolder} from 'obsidian';
import type momentFactory from 'moment';
import type {createPageCore} from './page-core';
import {tableUnderText,countUnderText,premiseProperty,premiseText,researchText} from './page-records';

const moment = obsidianMoment as unknown as typeof momentFactory;
const PREVIEW_ROOT = 'Projects/Library System/Media Pages';
function year(value: unknown): string {return stringValue(value ?? '').match(/(18|19|20)\d{2}/u)?.[0] ?? '';}
function minutes(value: unknown): number | null {
    if (typeof value === 'number') return value;
    const text = clean(value), h = text.match(/(\d+)\s*h/iu), m = text.match(/(\d+)\s*m/iu);
    return h || m ? Number(h?.[1] ?? 0) * 60 + Number(m?.[1] ?? 0) : Number(text) || null;
}
export function runtimeText(value: unknown): string {
    const total = minutes(value);
    return !total ? '' : total >= 60 ? `${Math.floor(total / 60)}h ${total % 60}m` : `${total}m`;
}
/** The script already delegates these reads to page-core on a running plugin. Keep those exact implementations. */
export type PageCoreModel = Pick<ReturnType<typeof createPageCore>, 'fmOf' | 'names' | 'linkPath' | 'sourceOf' | 'isPreview' | 'resource' | 'kindOf' | 'showOf' | 'seasonsOf' | 'seasonNumber' | 'seasonOfEpisode' | 'episodesOf' | 'episodeNumberOf' | 'showProgress' | 'isAired' | 'parseDossier' | 'dossierRange'>;

/** Read-only page data. This module has no DOM, navigation, sheet, Markdown-layout or note-writing operations. */
export function createPageModel(app: App, core: PageCoreModel) {
    const {fmOf, names, linkPath, sourceOf, resource} = core;
    const dateCache = new Map<string, momentFactory.Moment>();
    const textCache = new Map<string, {stamp: string; promise: Promise<string>}>();
    function formatDate(value: unknown): string {
        const text = clean(value).slice(0, 10);
        if (!/^\d{4}-\d{2}-\d{2}$/u.test(text)) return text;
        let date = dateCache.get(text);
        if (!date) {
            date = moment(text, 'YYYY-MM-DD');
            if (dateCache.size >= 128) dateCache.delete(dateCache.keys().next().value!);
            dateCache.set(text, date);
        }
        date.locale(moment.locale());
        return date.format(date.year() === moment().year() ? 'D MMM' : 'D MMM YYYY');
    }
    async function readText(file: TFile | null): Promise<string> {
        if (!file) return '';
        const stamp = `${file.stat?.mtime}:${file.stat?.size}`, hit = textCache.get(file.path);
        if (hit?.stamp === stamp) return hit.promise;
        const promise = app.vault.cachedRead(file).catch((error: unknown) => {textCache.delete(file.path); throw error;});
        textCache.delete(file.path); textCache.set(file.path, {stamp, promise});
        while (textCache.size > 48) textCache.delete(textCache.keys().next().value!);
        return promise;
    }
    function filesIn(folder: string): TFile[] {
        const node = app.vault.getAbstractFileByPath(folder.replace(/\/$/u, '')), out: TFile[] = [];
        const visit = (current: TAbstractFile | null) => {
            if (!current) return;
            if (current instanceof TFile && current.extension === 'md') out.push(current);
            else if (current instanceof TFolder) for (const child of current.children) visit(child);
        };
        visit(node); return out;
    }
    // page-core owns the instanceof TFile link boundary and marker-only source reads.
    const isPreview = (file: TFile | null): boolean => Boolean(file && core.isPreview(file));
    function previewIndex(): Map<string, TFile> {
        const map = new Map<string, TFile>();
        for (const file of filesIn(PREVIEW_ROOT)) {
            const source = linkPath(fmOf(file).jack_preview_of, file.path);
            if (source) map.set(source.path, file);
        }
        return map;
    }
    function previewPathFor(source: TFile): string {
        const folders: Record<string, string> = {movie: 'Movies', 'tv-show': 'TV', 'tv-season': 'TV', 'tv-episode': 'TV', book: 'Books', game: 'Games', article: 'Articles', podcast: 'Podcasts'};
        const folder = folders[core.kindOf(source)] ?? 'Other';
        const safe = source.basename.replace(/[\\/:*?"<>|#^[\]]/gu, '').trim();
        return `${PREVIEW_ROOT}/${folder}/${safe} (Folio).md`;
    }
    function resolveForContext(target: TFile | null, context: TFile, index = previewIndex()): TFile | null {
        if (!target) return null;
        return isPreview(context) ? index.get(target.path) ?? target : target;
    }
    function coverCandidates(file: TFile): string[] {
        const source = sourceOf(file), fm = fmOf(source), candidates: string[] = [];
        for (const raw of [fm.display_cover, fm.Cover, fm.poster_url, fm.Image, fm.image].flatMap(value => Array.isArray(value) ? value as unknown[] : [value])) {
            const resolved = resource(raw, source.path);
            if (resolved && !candidates.includes(resolved)) candidates.push(resolved);
            if (candidates.length >= 8) break;
        }
        return candidates;
    }
    const coverOf = (file: TFile): string => coverCandidates(file)[0] ?? '';
    const tableUnder = async (file: TFile, heading: string): Promise<string[][]> => tableUnderText(await readText(file), heading);
    const countUnder = async (file: TFile, heading: string, pattern: RegExp): Promise<number> => countUnderText(await readText(file), heading, pattern);
    const premiseOf = async (file: TFile): Promise<string> => premiseProperty(fmOf(file)) || premiseText(await readText(file));
    const researchOf = async (file: TFile): Promise<{date: string; items: number} | null> => researchText(await readText(file));
    const {kindOf, showOf, seasonsOf, seasonNumber, seasonOfEpisode, episodesOf, episodeNumberOf, showProgress, isAired, parseDossier, dossierRange} = core;
    return {kindOf, showOf, seasonsOf, seasonNumber, seasonOfEpisode, episodesOf, episodeNumberOf, showProgress, isAired, parseDossier, dossierRange, clean, letterGrade, fmOf, names, linkPath, year, formatDate, minutes, runtimeText, isPreview, sourceOf, previewIndex, previewPathFor, resolveForContext,
        resource, coverCandidates, coverOf, readText, filesIn, tableUnder, countUnder, premiseOf, researchOf};
}
export type PageModel = ReturnType<typeof createPageModel>;
