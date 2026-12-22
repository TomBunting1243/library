

import type {App, TFile} from 'obsidian';
import {stringValue} from './lens';
import {validGrade} from './media-lens-schemas';
import {LEGACY_MEDIA_FOLDERS} from './media-folders';
import {withoutBom} from './note-bom';
import {resolveProperty} from './props';
import type {TmdbDetails, TmdbSeason} from './providers/types';
import {fetchTvReplay, planTvImport} from './tv-import';
import {consistentTvNumbers, isScopedTvPath, tvEpisodeLinks, tvImportSeriesIdentity} from './tv-import-scope';
import {stripTvLegacyControls} from './tv-layout';
import type {createTvModel} from './tv-model';
import {tvIdentity} from './tv-schema';
import {GUIDE_FIELDS, patchTvNote, splitTvNote, tvGuideDiff, tvToday, type TvDocument, type TvWritePlan} from './tv-writer';

type Model = Pick<ReturnType<typeof createTvModel>, 'showOf' | 'seasonsOf' | 'seasonNumber'>;
export interface GuideDeps {app: App; model: Model; tmdb: {details(kind: 'tv', id: number): Promise<TmdbDetails>; season(id: number, n: number): Promise<TmdbSeason>}}
/** Only Library Save needs the exact original images, including unchanged notes and their BOM. */
export interface TvGuidePlan extends TvWritePlan {readonly reviewed?: ReadonlyMap<TFile, string>}

const ambiguous = () => new Error('Library: check the TV guide and its season numbers');

export class TvGuideOwnershipError extends Error {
    constructor(message = 'The TV guide changed or a season’s show link is unclear. Check the notes and reopen the guide.') {super(message);}
}

/** One synchronous check of the current collection. Only short or missing links need a roster check.
 * A resolved basename alone cannot prove ownership when two notes share it. */
export function guideSeasonCheck(app: App, show: TFile, root = LEGACY_MEDIA_FOLDERS.tv) {
    const {vault, metadataCache} = app;
    const path = show.path, link = path.slice(0, -3), folder = path.slice(0, path.lastIndexOf('/'));
    const flat = folder === root, directory = flat ? link : folder;
    let uniqueName: boolean | undefined, soleShow: boolean | undefined;
    const hasLink = (fm: Record<string, unknown>) => (fm.Show != null && fm.Show !== '') || (fm.Series !== undefined && fm.Series !== true);
    return (season: TFile, fm: Record<string, unknown>, prior?: Record<string, unknown>) => {
        if (show.path !== path || vault.getFileByPath(path) !== show || vault.getFileByPath(season.path) !== season
            || !season.path.startsWith(directory + '/')) {
            throw new TvGuideOwnershipError();
        }
        const matches = (target: string) => {
            if (target === link) return true;
            if (target !== show.basename || metadataCache.getFirstLinkpathDest(target, season.path) !== show) return false;
            return uniqueName ??= !vault.getMarkdownFiles().some(file => file !== show && file.basename === target
                && isScopedTvPath(root, file.path, vault.configDir));
        };
        // Legacy seasons can use a one-item Show list and a boolean Series marker.
        const links = {Show: fm.Show === '' ? undefined : fm.Show ?? undefined, Series: fm.Series === true ? undefined : fm.Series};
        if (!tvEpisodeLinks(links, flat || (prior !== undefined && hasLink(prior)), matches)) throw new TvGuideOwnershipError();
        if (!hasLink(fm)) {
            // A nested guide without a link can only inherit the one show in its own folder.
            soleShow ??= !vault.getMarkdownFiles().some(file => file !== show && file.path.slice(0, file.path.lastIndexOf('/')) === folder
                && isScopedTvPath(root, file.path, vault.configDir) && tvImportSeriesIdentity(metadataCache.getFileCache(file)?.frontmatter ?? {}, file.path));
            if (!soleShow) throw new TvGuideOwnershipError();
        }
    };
}

export async function buildTvGuidePlan({app, model, tmdb}: GuideDeps, file: TFile, seasonOnly: boolean,
    options: {library?: boolean; active?: () => boolean; root?: string} = {}): Promise<TvGuidePlan> {
    const checkActive = () => {
        if (options.active?.() === false) throw new Error('Library: this TV guide update is no longer active');
    };
    checkActive();
    const fm = (f: TFile) => app.metadataCache.getFileCache(f)?.frontmatter ?? {};
    const localMismatch = (message?: string) => options.library ? new TvGuideOwnershipError(message) : message ? new Error(message) : ambiguous();
    const show = seasonOnly ? model.showOf(file) : file;
    if (!show) throw localMismatch('Show unavailable');
    const showPath = show.path, stored = fm(show), id = Number(stored.tmdb_id);
    if (!Number.isSafeInteger(id) || id <= 0) throw localMismatch('This show has no TMDB ID');
    // Pin the note images before awaiting the provider. A local edit during refresh must
    // invalidate Save rather than silently become input to a different guide.
    const currentSeasons = model.seasonsOf(show), byNumber = new Map<number, TFile>();
    for (const season of currentSeasons) {
        const n = Number(model.seasonNumber(season));
        if (!Number.isSafeInteger(n) || n < 0 || byNumber.has(n)) throw localMismatch();
        byNumber.set(n, season);
    }
    if (seasonOnly && !currentSeasons.includes(file)) throw localMismatch();
    const before: TvDocument[] = [], reviewed = options.library ? new Map<TFile, string>() : undefined;
    const seasons = new Map<TFile, Record<string, unknown>>();
    for (const existing of seasonOnly ? [file] : [show, ...currentSeasons]) {
        const path = existing.path;
        if (reviewed && app.vault.getFileByPath(path) !== existing) throw localMismatch();
        const source = reviewed ? await app.vault.adapter.read(path).catch(() => {throw localMismatch();}) : await app.vault.read(existing);
        checkActive();
        if (existing.path !== path || (reviewed && app.vault.getFileByPath(path) !== existing)) throw localMismatch();
        reviewed?.set(existing, source);
        const content = withoutBom(source);
        let fields: Record<string, unknown>;
        try {fields = splitTvNote(content).fm;}
        catch (error) {throw reviewed ? localMismatch() : error;}
        if (existing === show) {
            if (Number(fields.tmdb_id) !== id) throw localMismatch();
        } else {
            const {kind, seasonNumber} = tvIdentity(fields, path);
            if (kind !== 'tv-season' || seasonNumber === null || byNumber.get(seasonNumber) !== existing
                || !consistentTvNumbers(fields, path, seasonNumber)) throw localMismatch();
            if (reviewed) seasons.set(existing, fields);
        }
        before.push({path, content});
    }
    if (reviewed) {
        if (show.path !== showPath || app.vault.getFileByPath(showPath) !== show || Number(fm(show).tmdb_id) !== id) {
            throw new TvGuideOwnershipError();
        }
        const owns = guideSeasonCheck(app, show, options.root);
        for (const [season, fields] of seasons) {
            if (model.showOf(season) !== show) throw new TvGuideOwnershipError();
            const cached = fm(season);
            owns(season, cached);
            owns(season, fields, cached);
        }
    }
    const includeSpecials = byNumber.has(0);
    // The replay calls its progress hook immediately before each regular season request.
    checkActive();
    const replay = await fetchTvReplay(tmdb, id, checkActive);
    checkActive();
    if (includeSpecials) {
        replay.seasons.push(await tmdb.season(id, 0));
        checkActive();
    }
    if (replay.details.id !== id) throw ambiguous();
    // fetchTvReplay requests regular seasons in summary order. The explicit
    // specials request comes last, even when TMDB lists Season 0 first.
    const summaries = replay.details.seasons ?? [];
    const expected = summaries.filter(summary => summary.season_number > 0);
    if (includeSpecials) expected.push(...summaries.filter(summary => summary.season_number === 0));
    if (expected.length !== replay.seasons.length) throw ambiguous();
    const wrongShow = (row: object) => 'show_id' in row && row.show_id != null && row.show_id !== id;
    const seen = new Set<number>(), seasonIds = new Set<number>(), episodeIds = new Set<number>();
    const claimId = (ids: Set<number>, value: number | undefined) => {
        if (value === undefined) return;
        if (!Number.isSafeInteger(value) || value <= 0 || ids.has(value)) throw ambiguous();
        ids.add(value);
    };
    for (const [i, season] of replay.seasons.entries()) {
        const summary = expected[i], {season_number: n, episodes} = season;
        if (!summary || !Number.isSafeInteger(n) || n < 0 || seen.has(n) || n !== summary.season_number
            || wrongShow(summary) || wrongShow(season)) throw ambiguous();
        // Some replays lack IDs. A supplied summary ID requires matching proof
        // in the response, and one provider ID cannot name two different seasons.
        if (summary.id !== undefined && season.id !== summary.id) throw ambiguous();
        claimId(seasonIds, season.id);
        seen.add(n);
        const numbers = new Set<number>();
        for (const episode of episodes) {
            const number = episode.episode_number;
            if (!Number.isSafeInteger(number) || number <= 0 || numbers.has(number) || wrongShow(episode)
                || (episode.season_number != null && episode.season_number !== n)
                || ('season_id' in episode && episode.season_id != null && episode.season_id !== season.id)) throw ambiguous();
            // Markdown keeps the numbered slot but drops the provider ID. Check
            // ownership across the entire series, including specials, before rendering.
            claimId(episodeIds, episode.id);
            numbers.add(number);
        }
    }
    // A refresh carries the existing completion input through the import planner's Add guard.
    // tvGuideDiff retains only provider fields, so even absent grades and dates stay absent on disk.
    const status = stringValue(stored.Status ?? 'Watching');
    const completed = options.library && status === 'Completed' ? {grade: validGrade(stored.Rating), date: stringValue(stored['Date Completed'] ?? '')} : undefined;
    const fresh = planTvImport(replay, {includeSpecials, status, today: tvToday(), ...(completed ? {completed} : {})});
    const canonicalShow = fresh.documents.find(d => splitTvNote(d.content).fm.Series === true)!;
    const canonicalFolder = canonicalShow.path.slice(0, canonicalShow.path.lastIndexOf('/')), actualFolder = show.parent!.path;
    const mapped = fresh.documents.map(doc => {
        const seasonNumber = Number(stringValue(splitTvNote(doc.content).fm.Season ?? '').split('/')[0]), existing = byNumber.get(seasonNumber);
        return {path: doc === canonicalShow ? show.path : existing?.path ?? doc.path.replace(canonicalFolder, () => actualFolder), content: stripTvLegacyControls(doc.content.replaceAll(canonicalShow.path.slice(0, -3), () => show.path.slice(0, -3)))};
    }).filter(doc => !seasonOnly || doc.path === file.path);
    if (new Set(mapped.map(doc => doc.path)).size !== mapped.length) throw ambiguous();
    const plan = tvGuideDiff(before, options.library ? keepLibraryFormat(before, mapped) : mapped);
    return reviewed ? {...plan, reviewed} : plan;
}

/** Respect Library spellings and links. A chosen alias also owns its slot when the canonical field is absent.
 *  Episode still sizes are retained at their original guide positions, independently of images elsewhere. */
const FILL_ONLY = new Set(['Cover', 'Banner', 'Title', 'Show']);
const IMAGE = /https:\/\/image\.tmdb\.org\/t\/p\/[a-z0-9]+\/([A-Za-z0-9_-]+\.(?:jpg|png))/gu;
const same = (a: unknown, b: unknown) => {
    const norm = (v: unknown) => (Array.isArray(v) ? v.map(stringValue).join(', ') : stringValue(v ?? ''))
        .replace(/\[\[(?:[^|\]]*\|)?([^\]]+)\]\]/gu, '$1').replace(IMAGE, '$1').replace(/\s+/gu, ' ').trim().toLowerCase();
    return norm(a) === norm(b);
};
export function keepLibraryFormat(before: readonly TvDocument[], fresh: readonly TvDocument[]): TvDocument[] {
    const prior = new Map(before.map(doc => [doc.path, doc.content]));
    return fresh.map(doc => {
        const old = prior.get(doc.path);
        if (old === undefined) return doc;
        const a = splitTvNote(old).fm, b = splitTvNote(doc.content).fm, keep: Record<string, unknown> = {};
        for (const key of GUIDE_FIELDS) {
            if (!Object.hasOwn(b, key)) continue;
            const blank = a[key] === undefined || a[key] === null || a[key] === '';
            const chosen = FILL_ONLY.has(key) && (!blank || resolveProperty(a, key).present.some(spelling => spelling !== key));
            if (chosen || (!blank && same(a[key], b[key]))) keep[key] = a[key];
        }
        return {...doc, content: patchTvNote(doc.content, keep)};
    });
}
