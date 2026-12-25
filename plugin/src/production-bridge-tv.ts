import {logPulseFor, type LogPulse} from './log-saved-pulse';
import {writeTitleGrade} from './title-grade-write';
import {reconcileMarkdownGrade} from './markdown-grade';
import {TvLogFeedback} from './undo-feedback';
import {checkGrade, titleGrade, type GradeSnapshot} from './title-grade';
import {tvFinishDates} from './tv-finish-dates';
import {MARK_FINISHED, statusLine} from './display-format';
import {validGrade} from './media-lens-schemas';
import {preserveMediaFrontmatter, splitMediaFrontmatter} from './media-frontmatter';




import type {App, TFile} from 'obsidian';
import {stringValue} from './lens';
import {GUIDE_FIELDS, seasonsToComplete, seasonsToRate, splitTvNote, tvToday, type TvWritePlan} from './tv-writer';
import {guideSeasonCheck, TvGuideOwnershipError, type TvGuidePlan} from './tv-guide-plan';
import {withoutBom} from './note-bom';
import {TvFinishModal, TvReviewSheet, TvUpdateSheet} from './tv-sheets';
import {seasonDateError, EpisodePicker, SeasonFlowSheet, SeasonWatchedSheet, TvDatesSheet, type PickerEpisode, type SeasonFlowAnswer} from './tv-season-sheets';
import {currentEpisodeReview, currentDates, datesPatch, tvDateKeys, episodeNoteReview, legacyEpisodeGrade, retireSeasonReview, seasonEpisodeReview, type DatedKind} from './tv-season-review';
import {openQuickNote, saveQuickNote} from './quick-note-modal';
import type {EpisodeActions} from './tv-page-widgets';
import type {HeaderActions} from './page-header';
import type {ProductionBridge} from './production-bridge';
import {ProductionEdits, statusPatch, undoNotice, type ProductionPatch} from './production-edits';
import {captureTvImportScope} from './tv-import-scope';
import {requiresScopedTitle} from './media-edit-scope';
import {tvEpisodeCode, tvIdentity} from './tv-schema';
import {resolveProperty} from './props';
import {seasonCoversEpisode, tvSeasonIsComplete, type Episode as TvEpisode} from './tv-model';
import {captureTvLog, captureTvNote, pinTvLogLocation, tvLoggingKind, type TvLogCapture, type TvLoggingOptions} from './tv-log-scope';
import {episodeUnwatchedPatch, TvReviewRecoveryError, writeTvLog, writeTvReview, type TvLogPatch} from './tv-log-write';
import {captureTvFolderNext} from './tv-folder-next';
import {episodeDateOffer, explicitEpisodeWatch} from './tv-watched-date';
import {chooseEpisodeAction} from './tv-episode-actions';
import {validateTvDate} from './tv-writer-core';

type FM = Record<string, unknown>;
type EpisodeSelection = {scope: TvLogCapture; current: () => boolean};
type WatchProof = {live(): boolean; matches(scope: TvLogCapture): boolean};
const changedEpisode = () => new Error('Library: the TV episode changed or its air date needs review · reopen the page');
function episodeAirDate(guide: string | undefined, own: unknown): string | undefined {
    if (own != null && typeof own !== 'string') return;
    const date = typeof own === 'string' ? own.trim() : '';
    if (date && guide && date !== guide) return;
    const aired = guide || date;
    try {validateTvDate(aired);} catch {return;}
    return aired;
}
interface Episode {note?: TFile | null; season?: TFile | number | string | null; code?: string}
interface SeasonEpisode {n: number; note?: TFile | null; watched?: boolean; aired?: string; title?: string; still?: string; code?: string; grade?: string; favorite?: boolean; reviewText?: string; watchedDate?: string; legacyGrade?: string; legacyDate?: string; legacyText?: string}
export interface TvBridgeDeps {
    app: App;
    edits: ProductionEdits;
    scopedLogging?: TvLoggingOptions;
    /** Feature scout 5: a show moved back to Watching shouldn't read as stalled before its next play. */
    resumed?(file: TFile): void;
    showProgress(show: TFile): Promise<unknown>;
    showOf(file: TFile): TFile | null;
    seasonOfEpisode(file: TFile): TFile | null;
    seasonsOf(show: TFile): TFile[];
    seasonNumber(season: TFile): number | string;
    episodesOf(season: TFile): Promise<readonly SeasonEpisode[]>;
    isAired(episode: SeasonEpisode): boolean;
    /** The TMDB guide diff (provider fields, episode guide lines, overview) for a show or one season. */
    guidePlan(file: TFile, seasonOnly: boolean, scope?: ReturnType<typeof captureTvImportScope>): Promise<TvGuidePlan>;
    /** Canonical media identity (the same rule that admitted the header); legacy notes may have no Type. */
    kindOf(file: TFile): string;
}
/** Dates artwork uses trusted TMDB URLs or Obsidian's vault resource URL, with show fallback. */
export function tvDateImage(app: App, file: TFile, show: TFile | null): string | undefined {
    for (const source of [file, show].filter((value): value is TFile => Boolean(value))) {
        const fm = app.metadataCache.getFileCache(source)?.frontmatter ?? {};
        for (const value of [fm.display_cover, fm.Cover].flat()) {
            if (typeof value !== 'string' || !value.trim()) continue;
            const raw = value.trim();
            if (/^https:\/\/image\.tmdb\.org\/t\/p\//u.test(raw)) return raw;
            if (/^[a-z][a-z0-9+.-]*:/iu.test(raw)) continue;
            const target = raw.replace(/^!?\[\[/u, '').replace(/\]\]$/u, '').split('|')[0].trim();
            const image = app.vault.getFileByPath(target) ?? app.metadataCache.getFirstLinkpathDest(target, source.path);
            if (image) return app.vault.getResourcePath(image);
        }
    }
    return undefined;
}
const TV_KINDS = new Set(['tv-show', 'tv-season', 'tv-episode']);
const SUPPORTED: Record<string, ReadonlySet<string>> = {
    'tv-show': new Set(['setStatus', 'rate', 'favorite', 'tv:continue', 'tv:review-next', 'tv:dates', 'note:note', 'tv:update-series']),
    'tv-season': new Set(['setStatus', 'rate', 'favorite', 'tv:review-next', 'tv:review-pick', 'tv:episode-actions', 'tv:dates', 'tv:update-season', 'tv:season-watched', 'tv:season-abandoned', 'tv:season-finish', 'note:note']),
    'tv-episode': new Set(['rate', 'favorite', 'tv:review', 'tv:watched', 'tv:unwatched']),
};
/** The omissions, stated (G8 contract D): shown in Ops and the QA receipt. */
export const TV_OMITTED: string[] = [];
const GUIDE = new Set(GUIDE_FIELDS);
/** Rule C's repair, enforced at the last moment: an update may change provider fields and body text only, never Status, Rating, dates or anything personal. */
export function guideOnly(before: string, after: string): string[] {
    const a = splitTvNote(before).fm, b = splitTvNote(after).fm;
    return [...new Set([...Object.keys(a), ...Object.keys(b)])].filter(key => !GUIDE.has(key) && JSON.stringify(a[key]) !== JSON.stringify(b[key]));
}

const seasonCount = (count: number): string => count ? ` · ${count} season${count === 1 ? '' : 's'}` : '';
function gradeSaveFailure(error: unknown): never {
    // The writer keeps the path-specific recovery action. Don't report a clean cancellation after partial recovery.
    if (error instanceof AggregateError) throw new AggregateError(error.errors,
        'Library couldn’t confirm every TV change. Check the affected notes before trying again.', {cause: error.cause});
    throw error;
}

export class TvProductionBridge implements ProductionBridge {
    constructor(private readonly deps: TvBridgeDeps) {}
    /** Global Log captures a date-only watch in the default or explicitly selected TV folder. */
    captureNextInFolder(file: TFile): null | {active(): boolean; choose(): Promise<unknown>} {
        const {app, scopedLogging} = this.deps;
        return scopedLogging ? captureTvFolderNext(app, scopedLogging, file, (fm, date) => this.episodeWatchedPatch(fm, date)) : null;
    }
    covers(kind: string, _path?: string): boolean {
        return TV_KINDS.has(kind);
    }
    /** Keep the rendered action tied to its original note and selected folder. */
    scopedTvTarget(file: TFile) {
        const {app, scopedLogging} = this.deps;
        if (!scopedLogging?.active()) return null;
        try {
            const {path} = file;
            const scope = captureTvImportScope(app.vault, scopedLogging.readSelection);
            const checkLocation = pinTvLogLocation(app.vault, scope, file);
            const shown = this.fm(file), kind = tvLoggingKind(shown, path);
            if (!kind) return null;
            // tvIdentity carries the legacy Show link. Current episode notes use Series.
            const evidence = (fm: FM) => JSON.stringify([tvIdentity(fm, path), kind === 'tv-episode' ? fm.Series : null]);
            const identity = evidence(shown);
            return {kind, root: scope.root, check: (frontmatter = this.fm(file)) => {
                if (!scopedLogging.active()
                    || tvLoggingKind(frontmatter, path) !== kind || evidence(frontmatter) !== identity) {
                    throw new Error('Library: the TV note changed');
                }
                scope.checkCurrent();
                checkLocation();
            }};
        } catch {return null;} // An unavailable selection cannot admit logging controls.
    }
    /** Palette and Page actions use the same scoped operations as the header, even when it is hidden. */
    command(file: TFile, action: string, preview: () => HeaderActions): (() => Promise<unknown>) | null {
        const target = this.scopedTvTarget(file);
        if (!target) return null;
        const {kind} = target;
        const eligible = () => {
            if (kind === 'tv-episode' && (action === 'watched' || action === 'unwatched')) {
                const watched = explicitEpisodeWatch(this.fm(file));
                return watched === undefined || watched === (action === 'unwatched');
            }
            if (kind !== 'tv-season') return true;
            const fm = this.fm(file), done = tvSeasonIsComplete(fm);
            if (action === 'season-watched' || action === 'season-mark' || action === 'review-next') return !done;
            if (action === 'season-finish') return done && !titleGrade(fm);
            return true;
        };
        if (!eligible()) return null;
        const route = action === 'season-watched' ? 'season-mark'
            : action === 'review' && kind === 'tv-season' ? 'review-pick' : action;
        const named = kind === 'tv-show' && (action === 'continue' || action === 'review-next');
        const actions = this.actions(preview(), file);
        const cycle = action === 'cycle' && kind === 'tv-show';
        if (!actions.supports?.(cycle ? 'setStatus' : 'tv:' + route, kind, named)) return null;
        const current = () => {
            try {target.check(); return this.deps.app.workspace.getActiveFile() === file;}
            catch {return false;}
        };
        const status = () => stringValue(resolveProperty(this.fm(file), 'Status').value);
        const shown = cycle ? status() : '';
        return async () => {
            target.check();
            if (!current() || !eligible()) throw new Error('Library: reopen the TV note');
            if (cycle) {
                if (status() !== shown) throw new Error('Library: the TV status changed');
                const choices = ['Watching', 'Queue', 'Backlog', 'Index'];
                return actions.setStatus(file, choices[(choices.indexOf(shown) + 1) % choices.length]);
            }
            if (named) {
                const progress = await this.deps.showProgress(file) as import('./tv-model').ShowProgress;
                if (!current()) throw changedEpisode();
                if (action === 'review-next') {
                    for (const {season, episodes} of progress.seasons) {
                        const ungraded = episodes.find(ep => ep.watched && !ep.grade);
                        if (ungraded) return actions.bindTvEpisode!(action, file, season, ungraded, current)();
                    }
                }
                const next = progress.next;
                if (!next) throw new Error(action === 'continue' ? 'Nothing left to watch' : 'No episode to review');
                return actions.bindTvEpisode!(action, file, next.season, next, current)();
            }
            return actions.tv(route, file, current);
        };
    }
    /** A rendered review block retains the selection it was opened under. */
    bindSeasonReview(file: TFile) {
        if (!this.deps.scopedLogging) return file.path.startsWith('Library/TV/') ? {scoped:false, check: () => {}} : null;
        const target = this.scopedTvTarget(file);
        return target?.kind === 'tv-season' ? {scoped:true, check:target.check} : null;
    }
    scopedEpisodeFields(file: TFile, preview: HeaderActions) {
        const target = this.scopedTvTarget(file);
        if (target?.kind !== 'tv-episode') return null;
        const actions = this.actions(preview, file);
        return {
            active: () => {try {target.check(); return true;} catch {return false;}},
            actions: {...actions, supports: (name: string, kind: string) =>
                (name === 'rate' || name === 'favorite') && actions.supports?.(name, kind) === true},
        };
    }
    coversScopedLogging(kind: string, path: string): boolean {
        const file = this.deps.app.vault.getFileByPath(path);
        return TV_KINDS.has(kind) && Boolean(file && this.scopedTvTarget(file)?.kind === kind);
    }
    private fm(file: TFile): FM {return (this.deps.app.metadataCache.getFileCache(file)?.frontmatter ?? {});}
    private title(file: TFile): string {const t = this.fm(file).Title; return typeof t === 'string' && t.trim() ? t.trim() : file.basename;}
    /** Pin what was offered, allowing independent episode edits and appended prose.
     * Recheck the same handles and fields against the bytes inside each forward process. */
    private captureGradeChoice(file: TFile, kind: 'tv-show' | 'tv-season') {
        const {app, scopedLogging} = this.deps, {path, parent} = file;
        const scope = this.scopedTvTarget(file), active = ProductionEdits.sessionGuard(app);
        const choice = (fm: FM) => JSON.stringify([tvIdentity(fm, path), fm.Title, fm.Series, fm.Status, fm.status,
            fm.Rating, fm.rating, fm.Favorite, fm.favorite, fm['Date Aired'], fm['Date Completed']]);
        const original = choice(this.fm(file));
        const checkHandle = () => {
            if (!active() || file.path !== path || file.parent !== parent || app.vault.getFileByPath(path) !== file)
                throw new Error('Library: the TV note moved or was replaced · reopen the action');
        };
        const check = (current?: FM) => {
            checkHandle();
            const fm = current ?? this.fm(file);
            if (scopedLogging && (scope?.kind !== kind || requiresScopedTitle(path, scopedLogging.readSelection))
                || choice(fm) !== original) throw new Error('Library: the TV note changed · reopen the action');
            scope?.check(fm);
        };
        check();
        return {check, checkHandle};
    }
    private seasonFlow(seasons: readonly TFile[], completesShow: boolean, check: (season: TFile, fm?: FM) => void, showDraft = false): Promise<Map<TFile, SeasonFlowAnswer> | null> {
        const {app} = this.deps;
        const offered = new Map<TFile, Map<number, (episode: SeasonEpisode) => boolean>>();
        const eligible = (e: SeasonEpisode) => e.watched || this.deps.isAired(e);
        const changed = () => new Error('Library: the episode changed · reopen the action');
        const episode = async (season: TFile, n: number) => {
            check(season);
            const rows = (await this.deps.episodesOf(season)).filter(e => e.n === n);
            check(season);
            if (rows.length !== 1 || !eligible(rows[0]) || !offered.get(season)?.get(n)?.(rows[0])) throw changed();
            return rows[0];
        };
        return new Promise(resolve => {
            new SeasonFlowSheet(app, {title: completesShow ? 'Rate seasons' : 'Finish season', completesShow, showDraft,
                steps: seasons.map(season => {const fm = this.fm(season), show = this.deps.showOf(season); return {season, title: `Season ${this.deps.seasonNumber(season)}`, subtitle: show ? this.title(show).replace(/\s*\(\d{4}\)$/u, '') : '', image: tvDateImage(app, season, show), grade: validGrade(fm.Rating), favorite: fm.Favorite === true};}),
                episodes: async season => {
                    check(season);
                    const rows = (await this.deps.episodesOf(season)).filter(eligible);
                    check(season);
                    const choices = new Map<number, (episode: SeasonEpisode) => boolean>();
                    for (const {n, note, title, code} of rows) {
                        if (choices.has(n)) throw changed();
                        const path = note?.path;
                        choices.set(n, e => e.note === note && e.note?.path === path && e.title === title && e.code === code);
                    }
                    offered.set(season, choices);
                    return rows.map(e => ({n: e.n, label: `${e.n}. ${e.title ?? `Episode ${e.n}`}`, grade: e.grade ?? '', favorite: e.favorite === true}));
                },
                rate: async (season, n, grade, current, shown) => {
                    const {note} = await episode(season, n);
                    if (!current()) return;
                    if (!note) return this.seasonEpisode(season, n, {grade: grade ?? null}, fm => check(season, fm));
                    const keep = ProductionEdits.forwardGuard(app, note);
                    return writeTitleGrade(app, this.deps.edits, note, grade, grade ? `${this.title(note)} → ${grade}` : `${this.title(note)} · grade cleared`, shown, undefined, source => {
                        if (!current()) throw changed();
                        keep(source);
                        check(season);
                    });
                },
                favorite: async (season, n, on, current) => {
                    const {note} = await episode(season, n);
                    if (!current()) return;
                    return note ? this.deps.edits.edit(note, {Favorite: on}, on ? 'Added to favourites' : 'Removed from favourites')
                        : this.seasonEpisode(season, n, {favorite: on}, fm => check(season, fm));
                },
                review: async (season, n, current) => {
                    const found = await episode(season, n);
                    if (current()) return this.review(season, found, undefined, current);
                },
                done: resolve}).open();
        });
    }
    /** A season's answers as its share of the one write. */
    private seasonItem(season: TFile, complete: boolean, answer?: SeasonFlowAnswer): {file: TFile; patch: ProductionPatch; review?: string} | null {
        const fm = this.fm(season), patch: ProductionPatch = complete ? statusPatch(fm, 'Completed') : {};
        if (answer?.grade) patch.Rating = answer.grade;
        if (answer && answer.favorite !== (fm.Favorite === true)) patch.Favorite = answer.favorite;
        return Object.keys(patch).length || answer?.review.trim() ? {file: season, patch, review: answer?.review} : null;
    }


    private async completeShow(file: TFile, patch: ProductionPatch, review: string, grade: string, show = this.captureGradeChoice(file, 'tv-show'), showDraft = false, logged?: LogPulse): Promise<unknown> {
        show.check();
        const fmOf = (season: TFile) => this.fm(season), seasons = [...this.deps.seasonsOf(file)], today = tvToday();
        const completing = new Set(seasonsToComplete(seasons, fmOf, today));
        const ask = seasonsToRate(seasons, fmOf, today).filter(season => !validGrade(fmOf(season).rating));
        const checks = new Map([[file, show]]);
        for (const season of new Set([...completing, ...ask])) checks.set(season, this.captureGradeChoice(season, 'tv-season'));
        const check = (target: TFile, fm?: FM) => {
            const validate = checks.get(target);
            if (!validate) throw new Error('Library: unexpected season');
            validate.check(fm);
        };
        const answers = ask.length ? await this.seasonFlow(ask, true, check, showDraft) : new Map<TFile, SeasonFlowAnswer>();
        if (!answers) return undefined;
        for (const choice of checks.values()) choice.check();
        const latest = this.deps.seasonsOf(file);
        if (latest.length !== seasons.length || latest.some((season, i) => season !== seasons[i])) throw new Error('Library: the seasons changed · reopen the action');
        const items = seasons.flatMap(season => this.seasonItem(season, completing.has(season), answers.get(season)) ?? []), graded = [...answers.values()].filter(a => a.grade).length;
        const label = `${this.title(file)} → Finished${grade ? ' · ' + grade.replace('-', '−') : ''}${seasonCount(completing.size)}${graded ? ` · ${graded} graded` : ''}`;
        return this.deps.edits.editWithReview(file, patch, review, label, items, undefined, (target, current) => {
            // Earlier writes changed their own fields, but all original handles must still be present.
            for (const choice of checks.values()) choice.checkHandle();
            check(target, splitMediaFrontmatter(current).fm);
        }, logged).catch(gradeSaveFailure);
    }
    /** A Completed season with no grade (skipped, or finished on Plex): its one sheet. */
    private async finishSeason(season: TFile): Promise<unknown> {
        const {check: validate} = this.captureGradeChoice(season, 'tv-season');
        const answer = (await this.seasonFlow([season], false, (_, fm) => validate(fm)))?.get(season);
        if (!answer) return undefined;
        validate();
        const item = this.seasonItem(season, false, answer);
        if (!item) return undefined;
        return this.deps.edits.editWithReview(season, item.patch, item.review ?? '', `Season ${this.deps.seasonNumber(season)}${answer.grade ? ' · ' + answer.grade.replace('-', '−') : ''}`,
            [], undefined, (_, current) => validate(splitMediaFrontmatter(current).fm)).catch(gradeSaveFailure);
    }

    private finish(file: TFile): Promise<unknown> {
        const fm = this.fm(file), {app, edits} = this.deps;
        const kind = this.deps.kindOf(file) === 'tv-show' ? 'tv-show' : 'tv-season';
        const original = this.captureGradeChoice(file, kind);
        // The season sheet also supplies a finish date. A new alias can be hidden by the canonical key.
        const dates = (fields: FM) => JSON.stringify(resolveProperty(fields, 'Date Completed').present.map(key => [key, fields[key]]));
        const offeredDates = dates(fm);
        const validateSeason = (fields: FM) => {
            original.check(fields);
            if (dates(fields) !== offeredDates) throw new Error('Library: the TV note changed · reopen the action');
        };
        const today = tvToday(), initialGrade = validGrade(fm.Rating);
        const {date: initialDate, releaseDate} = tvFinishDates(app, today, kind, fm);
        let show: (() => Promise<unknown>) | undefined;
        return new Promise(resolve => {
            new TvFinishModal(app, {
                title: MARK_FINISHED, itemTitle: this.title(file).replace(/\s*\(\d{4}\)$/u, ''), subtitle: [stringValue(fm.Network ?? ''), fm['Total Seasons'] ? `${stringValue(fm['Total Seasons'])} ${Number(fm['Total Seasons']) === 1 ? 'season' : 'seasons'}` : ''].filter(Boolean).join(' · '), image: tvDateImage(app, file, null),
                year: stringValue(fm['First Aired'] ?? '').slice(0, 4), required: false, withReview: true, date: initialDate, release: releaseDate, grade: initialGrade, primary: MARK_FINISHED,
                save: async ({grade, date, review}) => {
                    const logged = logPulseFor();
                    const patch: ProductionPatch = {...statusPatch(fm, 'Completed'), 'Date Completed': date, ...(grade ? {Rating: grade} : {})};
                    if (kind === 'tv-show') {show = () => this.completeShow(file, patch, review, grade, original, review !== '' || grade !== initialGrade || date !== initialDate, logged); return;}
                    validateSeason(this.fm(file));
                    resolve(await edits.editWithReview(file, patch, review, `${this.title(file)} → Finished${grade ? ' · ' + grade.replace('-', '−') : ''}`,
                        [], undefined, (_, current) => validateSeason(splitMediaFrontmatter(current).fm), logged).catch(gradeSaveFailure));
                },
                saved: () => {if (show) resolve(show());},
                cancel: () => resolve(undefined),
            }).open();
        });
    }
    private uniqueSeason(show: TFile, season: TFile, n: number) {
        const matches = this.deps.seasonsOf(show).filter(s => tvIdentity(this.fm(s), s.path).seasonNumber === n);
        return matches.length === 1 && matches[0] === season;
    }
    /** A named header and a picked row require the same unique, aired episode.
     * The guide can mask the episode note's own title or date. Pin both sources. */
    private pinEpisodeWatch(show: TFile, season: TFile, episode: Partial<TvEpisode>): WatchProof | undefined {
        const {app} = this.deps, note = episode.note, number = episode.n;
        if (!number || episode.ambiguousGuide) return;
        const identity = (item: TFile, fm: FM) => JSON.stringify([tvIdentity(fm, item.path),
            fm.Title, fm.title, fm.Series, fm['Date Aired'], fm.tmdb_id, fm.TMDBId, fm['TMDB ID'], fm.imdb_id, fm.IMDBId]);
        const evidence = (item: TFile) => {
            const path = item.path, shown = identity(item, this.fm(item));
            return (fm = this.fm(item)) => item.path === path && app.vault.getFileByPath(path) === item && identity(item, fm) === shown;
        };
        const sameShow = evidence(show), sameSeason = evidence(season), sameNote = note && evidence(note);
        const own = note ? this.fm(note)['Date Aired'] : undefined;
        const aired = episode.watched ? '' : episodeAirDate(episode.aired, own);
        const n = tvIdentity(this.fm(season), season.path).seasonNumber;
        if (aired === undefined || n === null || episode.code !== tvEpisodeCode(n, number)) return;
        const fields = (ep: Partial<TvEpisode>) => JSON.stringify([ep.code, ep.title, ep.aired, ep.watched, ep.watchedDate]);
        const rendered = fields(episode);
        return {
            live: () => aired <= tvToday() && sameShow() && sameSeason() && (!sameNote || sameNote())
                && this.uniqueSeason(show, season, n),
            matches: scope => {
                const target = scope.episodes.find(ep => ep.n === number);
                const owner = note && scope.episodeNote(note);
                return !!target && !target.ambiguousGuide && target.note === note && fields(target) === rendered
                    && scope.seasonNumber === n && scope.season.file === season && scope.show.file === show
                    && sameShow(scope.show.fm) && sameSeason(scope.season.fm) && (!sameNote || !!owner && sameNote(owner.fm));
            },
        };
    }

    /** Keep the picked episode even when another one is next. A stale row cannot acquire a new owner. */
    bindRowWatch(file: TFile, guide: TFile | undefined, shown: Readonly<TvEpisode>, current: () => boolean, check: (fm?: FM) => void) {
        const {n, note} = shown;
        const season = guide ?? (note && this.deps.seasonOfEpisode(note));
        const show = season && this.deps.showOf(season);
        const proof = show && season && this.pinEpisodeWatch(show, season, shown);
        return async (on: boolean) => {
            const logged = on ? logPulseFor() : undefined;
            check();
            if (file !== (note ?? season) || !proof || !current() || !proof.live()) throw changedEpisode();
            const scope = await this.logCapture(file, note ? 'tv-episode' : 'tv-season');
            if (!scope) throw changedEpisode();
            check(scope.target.fm);
            return this.writeEpisodeWatch(scope, n, on, current, proof, logged);
        };
    }

    private writeEpisodeWatch(scope: TvLogCapture, n: number, on: boolean, current?: () => boolean, rendered?: WatchProof, logged?: LogPulse) {
        const episode = scope.episodes.find(ep => ep.n === n);
        if (!episode || on === episode.watched) throw changedEpisode();
        const owner = episode.note ? scope.episodeNote(episode.note) : scope.season;
        if (!owner || owner !== scope.target || episode.ambiguousGuide || (rendered && !rendered.matches(scope))) throw changedEpisode();
        // Commands need no cached label. Their complete date evidence comes from the same bytes as the patch.
        const aired = on ? episodeAirDate(episode.aired, episode.note ? owner.fm['Date Aired'] : undefined) : '';
        if (aired === undefined) throw changedEpisode();
        const live = () => (!current || current()) && aired <= tvToday()
            && (rendered ? rendered.live() : this.uniqueSeason(scope.show.file, scope.season.file, scope.seasonNumber));
        if (!live()) throw changedEpisode();
        const date = tvToday();
        if (!on && !episode.note) {
            // Only the season's explicit date belongs to this toggle. Never erase it if the row would stay watched.
            const fm = scope.season.fm;
            const seasonDone = seasonCoversEpisode(fm, episode.aired);
            const reason = episode.legacyDate ? 'The review date' : episode.grade ? 'The grade'
                : episode.plays > 0 ? 'The play count' : seasonDone ? 'The season’s Finished status'
                : !Object.hasOwn(fm, 'ep-' + n + '-watched') ? 'Another record' : '';
            if (reason) throw new TvLogFeedback(reason + ' still marks this episode watched. Your history is unchanged. Check the season note.');
        }
        const patch = episode.note
            ? on ? this.episodeWatchedPatch(owner.fm, date) : episodeUnwatchedPatch(owner.fm)
            : {['ep-' + n + '-watched']: on ? date : undefined};
        const title = episode.note ? stringValue(owner.fm.Title ?? episode.note.basename) : `S${scope.seasonNumber} E${n}`;
        return writeTvLog(this.deps.app, scope, [{note: owner, patch}], title + (on ? ' watched' : ' unwatched'), scope.active, {current: live}, on ? logged : undefined);
    }

    actions(preview: HeaderActions, viewFile?: TFile): HeaderActions & Pick<EpisodeActions, 'rowField'> & Required<Pick<HeaderActions, 'favorite'>> {
        const {edits, app} = this.deps;
        const omitted = async (): Promise<never> => {throw new Error('Not available on library notes yet');};
        const today = () => tvToday();
        const kindOf = (file: TFile): string => this.deps.kindOf(file);
        const boundLog = viewFile ? this.scopedTvTarget(viewFile) : null;
        const show = boundLog?.kind === 'tv-show' && viewFile ? viewFile : undefined;
        const showTitle = show && resolveProperty(this.fm(show), 'Title').value;
        const checkShow = (fm: FM = show ? this.fm(show) : {}) => {
            if (!boundLog || !show || fm.Season !== undefined || fm.Show !== undefined || fm['Playlist Kind'] !== undefined
                || (fm.tmdb_id != null && fm.TMDBId != null && stringValue(fm.tmdb_id) !== stringValue(fm.TMDBId))
                || resolveProperty(fm, 'Title').value !== showTitle) throw Error('The show changed. Reopen the note.');
            boundLog.check(fm);
        };
        const playlistAction = async (file: TFile, playlist?: TFile, on?: boolean) => {
            if (file !== show || !this.deps.scopedLogging) return omitted();
            checkShow();
            const path = playlist?.path, modified = playlist?.stat.mtime;
            const {tvTitlePlaylist} = await import('./tv-title-playlist');
            if (playlist && (playlist.path !== path || playlist.stat.mtime !== modified)) throw Error('That playlist changed. Choose it again.');
            return tvTitlePlaylist(app, file, this.deps.scopedLogging, checkShow, playlist, on);
        };
        const nextWatch = () => {
            if (!viewFile || boundLog?.kind !== 'tv-show' || !this.deps.scopedLogging) return null;
            return captureTvFolderNext(app, this.deps.scopedLogging, viewFile, (fm, date) => this.episodeWatchedPatch(fm, date),
                () => undoNotice('No unwatched episode with a confirmed air date is available yet.'));
        };
        const isLog = (name: string) => name === 'season-mark' || name === 'season-watched' || name === 'watched' || name === 'unwatched' || name === 'dates';
        const checkBound = (file: TFile, frontmatter?: FM) => {
            if (!viewFile || !this.deps.scopedLogging) return;
            if (!boundLog || file !== viewFile) throw new Error('Library: this TV logging action is no longer available');
            boundLog.check(frontmatter);
        };
        const folderReview = !!(viewFile && boundLog && (!viewFile.path.startsWith('Library/TV/')
            || requiresScopedTitle(viewFile.path, this.deps.scopedLogging?.readSelection)));
        const personal = (kind?: string) => kind === 'tv-episode' || kind === 'tv-season';
        const shown = personal(boundLog?.kind) && viewFile ? {...this.fm(viewFile)} : undefined;
        let watchedDate: ReturnType<typeof episodeDateOffer>;
        const dateOffer = () => {
            if (!viewFile || boundLog?.kind !== 'tv-episode' || !shown || !this.deps.scopedLogging) return;
            boundLog.check();
            return watchedDate ??= episodeDateOffer(app, this.deps.scopedLogging, viewFile, shown);
        };
        const personalField = async (file: TFile, field: 'Rating' | 'Favorite', value: string | boolean | undefined, label: string, shownGrade?: string, selection?: EpisodeSelection, expected?: GradeSnapshot) => {
            const {scopedLogging} = this.deps;
            const kind = selection ? 'tv-episode' : scopedLogging && (boundLog?.kind ?? kindOf(file));
            if (!scopedLogging || (kind !== 'tv-episode' && kind !== 'tv-season')) {
                if (field === 'Rating') {
                    if (typeof value === 'boolean') throw Error('Unknown grade');
                    const keep = ProductionEdits.forwardGuard(app, file);
                    return writeTitleGrade(app, edits, file, value, label, shownGrade, expected, source => {
                        keep(source);
                        checkBound(file, source === undefined ? undefined : splitMediaFrontmatter(source).fm);
                    });
                }
                return edits.edit(file, {[field]: value}, label);
            }
            const clearing = field === 'Rating' && value === undefined;
            if (!selection) checkBound(file);
            const scoped = await captureTvNote(app, scopedLogging, file, kind, clearing ? 'clear-grade' : 'field');
            const current = scoped.target.fm, own = resolveProperty(current, field);
            if (expected) checkGrade(current, expected, shownGrade);
            if (kind === 'tv-episode' && field === 'Rating' && value && current['Date Aired']) {
                const aired = episodeAirDate(undefined, current['Date Aired']);
                if (!aired || aired > tvToday()) throw changedEpisode();
            }
            if (selection) {
                const owner = selection.scope.episodeNote(file);
                if (!owner || owner.before !== scoped.target.before || !selection.current()
                    || (clearing && scoped.season?.file !== selection.scope.season.file)) throw changedEpisode();
                if (field === 'Rating' && value) {
                    const episode = selection.scope.episodes.find(ep => ep.note === file);
                    if (!episode || (episode.aired && episode.aired > tvToday())) throw changedEpisode();
                }
                await selection.scope.verify();
            } else checkBound(file, current);
            if (own.present.some(key => !Object.is(current[key], own.value))) throw new Error('Library: conflicting TV ' + (kind === 'tv-season' ? 'season' : 'episode') + ' field · ' + field);
            const displayedGrade = (raw: unknown) => validGrade(typeof raw === 'string' ? raw.trim().replace(/−/gu, '-') : raw);
            const displayed = (fm: FM) => field === 'Rating' ? displayedGrade(resolveProperty(fm, field).value) : resolveProperty(fm, field).value === true;
            if ((!selection && shown && displayed(shown) !== displayed(current)) ||
                (kind === 'tv-season' && field === 'Rating' && shownGrade !== undefined && displayedGrade(shownGrade) !== displayed(current))) {
                throw new Error(kind === 'tv-season' ? 'Library: the TV season changed · reopen the action' : 'Library: the TV episode changed · reopen the action');
            }

            const slots = own.present.length ? own.present : [field];
            const patch: ProductionPatch = !clearing || displayedGrade(own.value)
                ? Object.fromEntries(slots.map(key => [key, value])) : {};
            const items: TvLogPatch[] = [{note: scoped.target, patch}];
            const n = scoped.identity.episodeNumber, season = scoped.season;
            if (kind === 'tv-episode' && clearing && n !== null) {
                const key = 'ep-' + n + '-rating';
                const inline = season ? displayedGrade(legacyEpisodeGrade(season.before, n)) : '';
                const older = displayedGrade(season?.fm[key]);
                if (shownGrade !== undefined && shownGrade !== (displayedGrade(own.value) || inline || older)) {
                    throw new Error('Library: the TV episode changed · reopen the action');
                }
                if (season && (inline || older)) items.push({note: season, patch: older ? {[key]: undefined} : {},
                    legacyGrade: inline ? {episode: n, grade: ''} : undefined});
            }
            const undo = await writeTvLog(app, scoped, items, label, scoped.active, selection);
            if (!selection && shown) for (const [key, next] of Object.entries(patch)) shown[key] = next;
            return undo;
        };
        const bindNamed = (action: 'continue' | 'review-next' | 'watch', file: TFile, season: TFile | undefined,
            episode: Partial<TvEpisode>, current: () => boolean, matchesWatch?: (source: TvLogCapture) => boolean) => {
            const watch = action === 'watch';
            let busy = false;
            const path = file.path, guidePath = season?.path, note = episode.note, notePath = note?.path;
            const session = ProductionEdits.sessionGuard(app);
            const fields = (ep: Partial<TvEpisode>) => JSON.stringify([ep.n, ep.code, ep.title, ep.aired,
                ep.watched, ep.watchedDate, ep.grade, ep.favorite]);
            const rendered = fields(episode);
            const changed = () => new Error('Library: the episode changed · reopen the page');
            const checkSource = (frontmatter?: FM) => {
                const {scopedLogging} = this.deps;
                if (folderReview || watch) checkBound(file, frontmatter);
                if (!session() || file !== viewFile || !season || !guidePath || file.path !== path
                    || app.vault.getFileByPath(path) !== file || season.path !== guidePath
                    || app.vault.getFileByPath(guidePath) !== season || note && (!notePath || note.path !== notePath
                        || app.vault.getFileByPath(notePath) !== note)
                    || !folderReview && scopedLogging && (!scopedLogging.active() || !path.startsWith('Library/TV/')
                        || requiresScopedTitle(path, scopedLogging.readSelection))) throw changed();
            };
            const check = () => checkSource();
            const run = async () => {
                const logged = watch ? logPulseFor() : undefined;
                if (!current() || !season) throw changed();
                check();
                const onSeason = file === season;
                const onEpisode = watch && file === note;
                if ((folderReview || watch ? boundLog?.kind : kindOf(file)) !== (onSeason ? 'tv-season' : onEpisode ? 'tv-episode' : 'tv-show')) throw changed();
                const scope = folderReview || action !== 'continue' ? await this.logCapture(season, 'tv-season') : undefined;
                if (watch && (!scope || !matchesWatch?.(scope))) throw changed();
                if (scope && !onSeason && !onEpisode && scope.show.file !== file) throw changed();
                let target: SeasonEpisode | undefined;
                if (onEpisode) target = scope?.episodes.find(ep => ep.note === file);
                else if (onSeason) target = scope ? scope.episodes.find(ep => !ep.watched && this.deps.isAired(ep))
                    : (await this.nextEpisode(file, 'tv-season'))?.episode;
                else {
                    const raw = await this.deps.showProgress(file) as import('./tv-model').ShowProgress;
                    if (action === 'continue' || watch || !episode.watched) {
                        if (raw.next?.season === season) target = raw.next;
                    } else {
                        for (const entry of raw.seasons) {
                            const ungraded = entry.episodes.find(ep => ep.watched && !ep.grade);
                            if (!ungraded) continue;
                            if (entry.season === season) target = ungraded;
                            break;
                        }
                    }
                }
                check();
                if (!current() || !target || target.note !== note || fields(target) !== rendered) throw changed();
                if (scope) {
                    const live = scope.episodes.find(ep => ep.n === target?.n);
                    if (!live || live.note !== note || fields(live) !== rendered) throw changed();
                    await scope.verify();
                    check();
                    if (!current()) throw changed();
                    target = live;
                }
                if (watch) {
                    if (!scope || target.watched || !this.deps.isAired(target) || !matchesWatch?.(scope)) throw changed();
                    const n = target.n, code = `S${scope.seasonNumber} E${n}`;
                    const owner = note ? scope.episodeNote(note) : scope.season;
                    if (!owner) throw changed();
                    const date = today();
                    const patch = note ? this.episodeWatchedPatch(owner.fm, date) : {['ep-' + n + '-watched']: date};
                    let publishing = true;
                    let verifiedGuide: {text: string; stamp: TFile['stat']} | undefined;
                    const proof = {...scope,
                        async verify(images?: ReadonlyMap<typeof owner, string>) {
                            // Only the final verification of the guide-only Season-header write can supply this identity.
                            const text = publishing && onSeason && !note && owner === scope.season ? images?.get(owner) : undefined;
                            const stamp = text === undefined ? undefined : {...owner.file.stat};
                            await scope.verify(images);
                            if (text !== undefined && stamp) verifiedGuide = {text, stamp};
                        },
                        checkCurrent() {
                            scope.checkCurrent();
                            const verified = verifiedGuide;
                            verifiedGuide = undefined;
                            if (!verified) return check();
                            const cached = app.metadataCache.getFileCache(file)?.frontmatter;
                            if (cached) return checkSource(cached);
                            // Obsidian can invalidate the cache for our own write before reindexing it.
                            const {ctime, mtime, size} = owner.file.stat;
                            if (ctime !== verified.stamp.ctime || mtime !== verified.stamp.mtime || size !== verified.stamp.size) throw changed();
                            checkSource(splitMediaFrontmatter(verified.text).fm);
                        }
                    };
                    try {
                        return await writeTvLog(app, proof, [{note: owner, patch}], code + ' watched', scope.active, {
                            text: 'Review ' + code, current,
                            open: async (checkReceipt, verifyWatch) => {
                                const fresh = await this.logCapture(season, 'tv-season');
                                const saved = fresh?.episodes.find(ep => ep.n === n);
                                await verifyWatch();
                                if (!fresh || !saved || !saved.watched || saved.note !== note || saved.watchedDate !== date
                                    || saved.title !== episode.title || saved.aired !== episode.aired) throw changed();
                                return this.review(season, saved, checkReceipt, undefined, fresh);
                            },
                        }, logged);
                    } finally {publishing = false;}
                }
                if (action === 'continue') return app.workspace.getLeaf(false).openFile(note ?? season);
                return this.review(season, target, check, current, scope);
            };
            return async () => {
                if (busy) return;
                busy = true;
                try {return await run();}
                finally {busy = false;}
            };
        };
        return {
            ...preview,
            rowField: async (guide, row, current, change) => {
                if (!row.note || !current()) throw changedEpisode();
                checkBound(row.note);
                const scope = await this.logCapture(row.note, 'tv-episode');
                const actual = scope?.episodes.find(ep => ep.n === row.n);
                if (!scope || scope.season.file !== guide || !actual || actual.note !== row.note || actual.ambiguousGuide
                    || actual.code !== row.code || actual.title !== row.title || actual.aired !== row.aired) throw changedEpisode();
                checkBound(row.note, scope.target.fm);
                const selection = {scope, current: () => {
                    scope.checkCurrent();
                    return current() && this.uniqueSeason(scope.show.file, guide, scope.seasonNumber);
                }};
                if ('grade' in change) {
                    if (actual.grade !== row.grade) throw changedEpisode();
                    return personalField(row.note, 'Rating', change.grade, change.grade ? row.code + ' → ' + change.grade : row.code + ' · grade cleared', row.grade, selection);
                }
                if (actual.favorite !== row.favorite) throw changedEpisode();
                return personalField(row.note, 'Favorite', change.favorite, change.favorite ? 'Added to favourites' : 'Removed from favourites', undefined, selection);
            },
            supports: (name: string, kind: string, namedEpisode?: boolean) => {
                if (name === 'playlist') {
                    if (kind !== 'tv-show' || !show) return false;
                    try {checkShow(); return true;} catch {return false;}
                }
                if (name === 'tv:watched-date') {
                    try {return kind === 'tv-episode' && !!dateOffer();}
                    catch {return false;}
                }
                if (name === 'tv:episode-actions') {
                    try {boundLog?.check(); return kind === 'tv-season' && boundLog?.kind === kind;}
                    catch {return false;}
                }
                if (name === 'tv:log-next') {
                    try {boundLog?.check(); return kind === 'tv-show' && !!nextWatch();}
                    catch {return false;}
                }
                if (this.deps.scopedLogging && viewFile) {
                    if ((name.startsWith('tv:') && isLog(name.slice(3))) || personal(kind) && (name === 'rate' || name === 'favorite')) {
                        try {
                            boundLog?.check();
                            return boundLog?.kind === kind && (name === 'tv:season-mark' ? kind === 'tv-season' : Boolean(SUPPORTED[kind]?.has(name)));
                        } catch {return false;}
                    }
                    if (folderReview && kind === 'tv-show' && name === 'tv:review-next' && !namedEpisode) return false;
                    if (folderReview && (name === 'tv:update-season' || name === 'tv:update-series' || name === 'tv:review' || name === 'tv:review-pick' || name === 'tv:review-next' || name === 'tv:continue')) {
                        try {boundLog?.check(); return boundLog?.kind === kind && !!SUPPORTED[kind]?.has(name);}
                        catch {return false;}
                    }
                    if (!viewFile.path.startsWith('Library/TV/') || requiresScopedTitle(viewFile.path, this.deps.scopedLogging.readSelection)) return false;
                    if ((name === 'tv:review-pick' || name === 'tv:review') && boundLog?.kind !== kind) return false;
                }
                return SUPPORTED[kind]?.has(name) ?? false;
            },


            shelve: (file, status, writer) => (writer ?? edits).edit(file, statusPatch(this.fm(file), status), statusLine(this.title(file), status, 'tv')),
            setStatus: (file, value) => {
                if (value === 'Watching' && this.fm(file).Status !== 'Watching') this.deps.resumed?.(file);
                if (value === 'Completed' && (boundLog?.kind === 'tv-show' || kindOf(file) === 'tv-show')) checkBound(file);
                if (value === 'Completed' && ['tv-show', 'tv-season'].includes(kindOf(file)) && !this.fm(file)['Date Completed']) return this.finish(file);
                if (value === 'Completed' && kindOf(file) === 'tv-show') return this.completeShow(file, statusPatch(this.fm(file), value), '', '');
                return edits.edit(file, statusPatch(this.fm(file), value), statusLine(this.title(file), value, 'tv'));
            },
            rate: (file, grade, shownGrade, expected) => personalField(file, 'Rating', grade, grade ? `${this.title(file)} → ${grade}` : `${this.title(file)} · grade cleared`, shownGrade, undefined, expected),
            favorite: (file, on) => personalField(file, 'Favorite', on, on ? 'Added to favourites' : 'Removed from favourites'),
            change: (file, edit, label) => {
                const before = structuredClone(this.fm(file)), after = structuredClone(before); edit(after);
                const patch: ProductionPatch = {};
                for (const key of new Set([...Object.keys(before), ...Object.keys(after)])) if (JSON.stringify(before[key]) !== JSON.stringify(after[key])) patch[key] = after[key] as ProductionPatch[string];
                return edits.edit(file, patch, label);
            },
            bindTvEpisode: bindNamed,
            bindWatchEpisode: (file, season, episode, current, show) => {
                if (!boundLog || !season || !show || file !== viewFile || episode.watched) return;
                const proof = this.pinEpisodeWatch(show, season, episode);
                if (!proof || !current() || !proof.live()) return;
                return bindNamed('watch', file, season, episode, () => current() && proof.live(), scope => proof.matches(scope));
            },
            tv: async (action, file, current) => {
                if (action === 'watched-date') {
                    checkBound(file);
                    const offer = dateOffer();
                    if (!offer) return omitted();
                    return offer(snapshot => {checkBound(file,snapshot); return current?.() !== false;});
                }
                if (action === 'log-next') {
                    checkBound(file);
                    const offer = nextWatch();
                    if (!offer || !offer.active() || current?.() === false) throw changedEpisode();
                    return offer.choose();
                }
                if (isLog(action) || action === 'update-season' || action === 'update-series') checkBound(file);
                const kind = boundLog && (isLog(action) || folderReview) ? boundLog.kind : kindOf(file);
                // Only the named Show button pins an episode, its season and the rendered relationship.
                if (folderReview && kind === 'tv-show' && (action === 'review-next' || action === 'continue')) return omitted();
                if ((action === 'season-watched' || action === 'season-mark') && kind === 'tv-season') return this.markSeason(file);
                if (action === 'season-finish' && kind === 'tv-season') {checkBound(file); return this.finishSeason(file);}
                if ((action === 'update-series' && kind === 'tv-show') || (action === 'update-season' && kind === 'tv-season')) return this.update(file, kind === 'tv-season');
                if (action === 'season-abandoned' && kind === 'tv-season') return edits.edit(file, statusPatch(this.fm(file), 'Abandoned'), `${this.title(file)} → Abandoned`);
                if ((action === 'watched' || action === 'unwatched') && kind === 'tv-episode') {
                    const watched = action === 'watched', logged = watched ? logPulseFor() : undefined;
                    const scoped = await this.logCapture(file, 'tv-episode');
                    if (scoped) {
                        checkBound(file);
                        const episode = scoped.episodes.find(ep => ep.note === file);
                        if (!episode) throw changedEpisode();
                        return this.writeEpisodeWatch(scoped, episode.n, watched, current, undefined, logged);
                    }
                    const patch = watched ? this.episodeWatchedPatch(this.fm(file), today()) : {Completed: false, 'Date Watched': undefined};
                    return edits.edit(file, patch, `${this.title(file)} ${action}`);
                }
                const checkReview = () => {
                    checkBound(file);
                    if (!folderReview && this.deps.scopedLogging && viewFile && (!file.path.startsWith('Library/TV/') ||
                        requiresScopedTitle(file.path, this.deps.scopedLogging.readSelection))) throw new Error('Library: the TV collection changed');
                };
                if (this.deps.scopedLogging && (action === 'review' && kind === 'tv-episode' || action === 'review-next' && kind === 'tv-season')) {
                    checkReview();
                    const scope = await this.logCapture(file, action === 'review' ? 'tv-episode' : 'tv-season');
                    const selected = scope?.episodes.find(ep => action === 'review' ? ep.note === file : !ep.watched && this.deps.isAired(ep));
                    if (!scope || !selected) throw new Error('This episode isn’t in its season’s guide');
                    return this.review(scope.season.file, selected, checkReview, current, scope);
                }
                if (action === 'review' && kind === 'tv-episode') {
                    checkReview();
                    const season = this.deps.seasonOfEpisode(file), episode = season ? (await this.deps.episodesOf(season)).find(e => e.note === file) : undefined;
                    if (!season || !episode) throw new Error('This episode isn’t in its season’s guide');
                    checkReview();
                    return this.review(season, episode, checkReview, current);
                }
                if (action === 'review-next' && (kind === 'tv-show' || kind === 'tv-season')) {
                    const next = await this.nextEpisode(file, kind);
                    if (!next) throw new Error('No unwatched aired episodes');
                    return this.review(next.season, next.episode, checkReview, current);
                }
                if (action === 'episode-actions') {
                    if (boundLog?.kind !== 'tv-season' || file !== viewFile) return omitted();
                    checkBound(file);
                    const scope = await this.logCapture(file, 'tv-season');
                    if (!scope) return omitted();
                    const live = () => {
                        scope.checkCurrent();
                        checkBound(file, scope.target.fm);
                        return current?.() !== false;
                    };
                    if (!live()) throw changedEpisode();
                    if (!scope.episodes.length) throw new Error('No episodes in this season');
                    const selection = {scope, current: live};
                    return chooseEpisodeAction(app, scope.seasonNumber, scope.episodes, ep => this.deps.isAired(ep), async ep => {
                        await scope.verify();
                        if (!live() || ep.ambiguousGuide) throw changedEpisode();
                        // Count-only placeholders have no guide entry to own a new field.
                        if (!ep.note) legacyEpisodeGrade(scope.season.before, ep.n, true);
                    }, (ep, change) => {
                        if ('review' in change) return this.review(file, ep, () => {
                            if (!live()) throw new Error('The TV episode changed · reopen Page actions');
                        }, live, scope);
                        if (!ep.note) return this.seasonEpisode(file, ep.n, change, boundLog.check, ep, selection);
                        const target = scope.episodeNote(ep.note);
                        if (!target) throw changedEpisode();
                        if ('watched' in change) return this.writeEpisodeWatch({...scope, target}, ep.n, change.watched, live, undefined, logPulseFor());
                        if ('favorite' in change) return personalField(ep.note, 'Favorite', change.favorite,
                            change.favorite ? 'Added to favourites' : 'Removed from favourites', undefined, selection);
                        return personalField(ep.note, 'Rating', change.grade ?? undefined,
                            `S${scope.seasonNumber} E${ep.n}` + (change.grade ? ' → ' + change.grade : ' · grade cleared'), ep.grade, selection);
                    });
                }
                if (action === 'review-pick' && kind === 'tv-season') {
                    checkReview();
                    const scope = await this.logCapture(file, 'tv-season');
                    const episodes = scope?.episodes ?? await this.deps.episodesOf(file);
                    checkReview();
                    if (current && !current()) return undefined;
                    const items: PickerEpisode[] = episodes.map(e => ({n: e.n, title: e.title ?? `Episode ${e.n}`, code: e.code ?? '', aired: e.aired ?? '', watched: Boolean(e.watched), watchedDate: e.watchedDate ?? '', grade: e.grade ?? ''}));
                    new EpisodePicker(app, items, item => this.deps.isAired(episodes.find(e => e.n === item.n)!), item => {
                        const episode = episodes.find(e => e.n === item.n);
                        if (!episode || !this.deps.isAired(episode)) {undoNotice('This episode hasn’t aired yet');return;}
                        void this.review(file, episode, checkReview, current, scope).catch((error: unknown) => undoNotice(error instanceof Error ? error.message : 'Couldn’t open the review'));
                    }).open();
                    return undefined;
                }
                if (action === 'dates' && (kind === 'tv-show' || kind === 'tv-season')) return this.dates(file, kind, frontmatter => checkBound(file, frontmatter));
                if (action === 'continue' && kind === 'tv-show') {
                    const state = (await this.deps.showProgress(file)) as {next?: Episode | null};
                    const next = state.next, leaf = app.workspace.getLeaf(false);
                    if (next?.note) return leaf.openFile(next.note);
                    // The progress model gives the season note itself; older shapes give its number.
                    const given = next?.season, isFile = (v: unknown): v is TFile => typeof v === 'object' && v !== null && typeof (v as {path?: unknown}).path === 'string';
                    const season = isFile(given) ? given : next ? this.deps.seasonsOf(file).find(s => String(this.deps.seasonNumber(s)) === String(given)) : undefined;
                    if (season) return leaf.openFile(season);
                    throw new Error('Nothing left to watch');
                }
                return omitted();
            },
            noteControls: async (file, mode) => {
                if (mode !== 'note') return omitted();
                await openQuickNote(app,file,this.title(file),edits);
                return undefined;
            },
            quickNote: (file, value) => {return saveQuickNote(app, file, this.title(file), edits, value);},
            log: omitted, game: omitted,
            tvPlaylistRoot: show && boundLog ? boundLog.root + '/Playlists' : undefined,
            addToPlaylist: file => playlistAction(file),
            playlistMembership: playlistAction,
        };
    }
    /** The next aired, unwatched episode: the show's (from its progress) or the season's own. */
    private async nextEpisode(file: TFile, kind: string): Promise<{season: TFile; episode: SeasonEpisode} | null> {
        if (kind === 'tv-season') {
            const episode = (await this.deps.episodesOf(file)).find(e => !e.watched && this.deps.isAired(e));
            return episode ? {season: file, episode} : null;
        }
        const next = ((await this.deps.showProgress(file)) as {next?: (SeasonEpisode & {season?: unknown}) | null}).next;
        const season = next?.season, isFile = (v: unknown): v is TFile => typeof v === 'object' && v !== null && typeof (v as {path?: unknown}).path === 'string';
        if (!next || !isFile(season)) return null;
        const episode = (await this.deps.episodesOf(season)).find(e => e.n === next.n);
        return episode ? {season, episode} : null;
    }
    /** §4's sheet on a real episode. Its own note when it has one (the season's old copy retires in the same write);
     *  otherwise the season's review block for it. No notes are created. One write, one Undo. */
    private async review(season: TFile, episode: SeasonEpisode, check?: () => void, current?: () => boolean, scope?: TvLogCapture): Promise<undefined> {
        check?.();
        if (current && !current()) return undefined;
        if (!scope && this.deps.scopedLogging) {
            scope = await captureTvLog(this.deps.app, this.deps.scopedLogging, season, 'tv-season');
            const selected = scope.episodes.find(ep => ep.n === episode.n);
            if (!selected || (selected.note ?? null) !== (episode.note ?? null)
                || selected.title !== episode.title || selected.aired !== episode.aired) {
                throw new Error('Library: the TV episode changed · reopen the action');
            }
            episode = selected;
        }
        const {app, edits} = this.deps, show = scope ? scope.show.file : this.deps.showOf(season);
        if (scope) {
            if (scope.season.file !== season || !scope.episodes.some(ep => ep === episode && !ep.ambiguousGuide) || !this.deps.isAired(episode)) {
                throw new Error('This episode is not available for review');
            }
            await scope.verify();
            check?.();
        }
        const code = (episode.code ?? '').replace(/^S0?(\d+)E0?(\d+)$/u, 'S$1 E$2') || `E${episode.n}`;
        // The guarded writer must compare against the images shown when the sheet opened.
        const note = episode.note, guide = {file:season,path:season.path}, own = note && {file:note,path:note.path};
        // Vault.read strips a leading BOM, but the exact process and Undo images include it.
        const decode = new TextDecoder('utf-8', {fatal: true, ignoreBOM: true});
        const seasonBefore = scope?.season.before ?? decode.decode(await app.vault.readBinary(season));
        check?.();
        const before = note ? scope ? scope.episodeNote(note)?.before : decode.decode(await app.vault.readBinary(note)) : '';
        if (before === undefined) throw new Error('Library: the TV episode changed · reopen the action');
        check?.();
        if (current && !current()) return undefined;
        new TvReviewSheet(app, {code, title: episode.title ?? `Episode ${episode.n}`, show: show ? this.title(show).replace(/\s*\(\d{4}\)$/u, '') : '', still: episode.still,
            grade: episode.grade ?? '', date: (episode.watchedDate ?? '').slice(0, 10) || tvToday(), review: currentEpisodeReview(seasonBefore, episode.n, before), favorite: scope ? !!episode.favorite : episode.note ? resolveProperty(app.metadataCache.getFileCache(episode.note)?.frontmatter ?? {}, 'Favorite').value === true : undefined}, async value => {
            check?.();
            if (scope) {
                await writeTvReview(app, scope, episode.n, value, `${code} reviewed`);
                return;
            }
            const docs = [];
            if (note && own) {
                docs.push({file: note, before, after: reconcileMarkdownGrade(app, before, episodeNoteReview(before, value), true), expectedIdentity:own});
                const seasonAfter = retireSeasonReview(seasonBefore, episode.n);
                if (seasonAfter !== seasonBefore) docs.push({file: season, before: seasonBefore, after: seasonAfter, expectedIdentity:guide});
            } else docs.push({file: season, before: seasonBefore, after: seasonEpisodeReview(seasonBefore, episode.n, value), expectedIdentity:guide});
            await edits.replace(check ? docs.map(doc => ({...doc, validate:check})) : docs, `${code} reviewed`, undefined, {exactText:true});
        }, scope && note ? error => error instanceof TvReviewRecoveryError : undefined).open();
        return undefined;
    }
    /** Edit dates (§7): Started and Finished, written to the keys the note keeps; a cleared date is removed. */
    private async dates(file: TFile, kind: DatedKind, checkBound: (frontmatter?: FM) => void): Promise<undefined> {
        const {app, edits, scopedLogging} = this.deps;
        const scoped = scopedLogging ? await captureTvNote(app, scopedLogging, file, kind) : undefined;
        checkBound(scoped?.target.fm);
        const fm = scoped?.target.fm ?? this.fm(file), title = scoped ? stringValue(fm.Title ?? file.basename) : this.title(file);
        const show = scoped ? scoped.show : kind === 'tv-season' ? this.deps.showOf(file) : null;
        const showTitle = show ? this.title(show) : '';
        let open = true;
        const sheet = new TvDatesSheet(app, {itemTitle: kind === 'tv-season' ? `Season ${scoped?.identity.seasonNumber ?? this.deps.seasonNumber(file)}` : title.replace(/\s*\(\d{4}\)$/u, ''),
            subtitle: kind === 'tv-season' ? showTitle.replace(/\s*\(\d{4}\)$/u, '') : 'Series', image: tvDateImage(app, file, show), value: currentDates(kind, fm),
            save: async value => {
                if (scoped) checkBound();
                const patch = datesPatch(kind, scoped ? fm : this.fm(file), value, Boolean(scoped));
                if (!Object.keys(patch).length) return undefined;
                return scoped ? writeTvLog(app, scoped, [{note: scoped.target, patch}], `${title} · dates`, () => open)
                    : edits.edit(file, patch, `${title} · dates`);
            }});
        const close = sheet.onClose.bind(sheet);
        sheet.onClose = () => {open = false; close();};
        sheet.open();
        return undefined;
    }
    /** The preview's Update sheet, on real notes: existing notes only (new seasons are listed, not created), each write
     *  re-checked so nothing but provider fields and guide text changes, one Undo. */
    private update(file: TFile, seasonOnly: boolean): void {
        const {app, edits, scopedLogging} = this.deps, title = this.title(file);
        const session = ProductionEdits.sessionGuard(app);
        const active = () => session() && (!scopedLogging || scopedLogging.active());
        const changed = () => new Error('Library: the TV note changed; check again');
        if (!active()) throw changed();
        const scope = scopedLogging && captureTvImportScope(app.vault, scopedLogging.readSelection);
        const show = seasonOnly ? this.deps.showOf(file) : file;
        if (!show) throw changed();
        const showPath = show.path, tmdbId = this.fm(show).tmdb_id;
        const number = seasonOnly ? Number(this.deps.seasonNumber(file)) : undefined;
        const showLocation = seasonOnly && scope ? pinTvLogLocation(app.vault, scope, show) : undefined;
        const members = seasonOnly ? [file] : [file, ...this.deps.seasonsOf(file)];
        const targets = new Map(members.map(target => {
            const {path} = target, location = scope && pinTvLogLocation(app.vault, scope, target);
            const forward = ProductionEdits.forwardGuard(app, target);
            const check = (source?: string) => {
                if (target.path !== path || app.vault.getFileByPath(path) !== target) throw changed();
                location?.();
                forward(source);
            };
            return [path, {file: target, path, check}];
        }));
        let reviewed: ReadonlyMap<TFile, string> = new Map();
        const reviewedSeasons = new Map<TFile, FM>();
        // Selection and sheet ownership are forward-only. Rollback and Undo retain the
        // original handles and exact images, even after the user selects another folder.
        const checkScope = () => {
            if (!active()) throw changed();
            scope?.checkCurrent();
        };
        const validate = () => {
            checkScope();
            if (!sheet.modalEl.isConnected) throw changed();
            showLocation?.();
            if (show.path !== showPath || app.vault.getFileByPath(showPath) !== show || this.fm(show).tmdb_id !== tmdbId) throw changed();
            const seasons = new Set(this.deps.seasonsOf(show)), owns = guideSeasonCheck(app, show, scope?.root);
            if (!seasonOnly && seasons.size !== members.length - 1) throw changed();
            if (seasonOnly && (Number(this.deps.seasonNumber(file)) !== number
                || [...seasons].some(other => other !== file && Number(this.deps.seasonNumber(other)) === number))) throw changed();
            for (const target of targets.values()) {
                target.check();
                if (target.file === show) continue;
                if (!seasons.has(target.file) || this.deps.showOf(target.file) !== show) throw new TvGuideOwnershipError();
                const raw = reviewedSeasons.get(target.file);
                owns(target.file, this.fm(target.file), raw);
                if (raw) owns(target.file, raw);
            }
        };
        const publish = async (plan?: TvWritePlan) => {
            validate();
            if (targets.size !== members.length || reviewed.size !== targets.size) throw changed();
            for (const target of targets.values()) {
                const before = reviewed.get(target.file);
                if (before === undefined) throw changed();
                target.check(before);
                if (await app.vault.adapter.read(target.path) !== before) throw changed();
                checkScope();
            }
            validate();
            const checked = reviewed.get(file);
            if (checked === undefined) throw changed();
            const documents = plan?.documents ?? [{path: file.path, before: withoutBom(checked), content: withoutBom(checked)}];
            const owns = guideSeasonCheck(app, show, scope?.root);
            const docs = documents.map(doc => {
                const target = targets.get(doc.path), before = target && reviewed.get(target.file);
                if (!target || before === undefined || doc.before !== withoutBom(before)) throw changed();
                const touched = guideOnly(doc.before, doc.content);
                if (touched.length) throw new Error('Library: an update may not change ' + touched.join(', '));
                const {fm, body} = splitMediaFrontmatter(doc.content);
                if (target.file !== show) owns(target.file, fm, reviewedSeasons.get(target.file));
                return {file: target.file, expectedIdentity: {file: target.file, path: target.path}, validate,
                    before, after: preserveMediaFrontmatter(before, {...fm, Updated: tvToday()}, body)};
            });
            const label = plan?.label ?? `${title} · facts checked`;
            if (scope && requiresScopedTitle(file.path, scopedLogging?.readSelection)) {
                await edits.replaceTvGuide(docs, label, active);
            } else await edits.replace(docs, label, undefined, {guard: active, exactText: true});
        };
        const sheet = new TvUpdateSheet(app, title, async () => {
            try {validate();} catch {throw new TvGuideOwnershipError();}
            let plan: TvGuidePlan;
            try {plan = await this.deps.guidePlan(file, seasonOnly, scope);}
            finally {if (!active()) sheet.close();}
            if (!active()) throw changed();
            reviewed = new Map(plan.reviewed);
            reviewedSeasons.clear();
            for (const [target, source] of reviewed) {
                if (target !== show) reviewedSeasons.set(target, splitMediaFrontmatter(source).fm);
            }
            const documents = plan.documents.filter(doc => doc.before !== undefined && (scope ? targets.has(doc.path) : doc.path.startsWith('Library/')));
            // release_date_* only record how First Aired was sourced: written with a real change, never listed or updated alone.
            const changes = plan.changes.filter(change => !/ · release_date_\w+$/u.test(change.label)).map(change => change.group === 'New' ? {...change, label: change.label + ' · not added'} : change);
            const real = changes.filter(c => c.group === 'Changed').length;
            return {documents: real ? documents : [], changes, label: `${title} updated · ${real} change${real === 1 ? '' : 's'}`};
        }, publish, 'TMDB', () => publish());
        sheet.open();
    }





    async reviewEpisode(season: TFile, episode: SeasonEpisode, check?: () => void, current?: () => boolean): Promise<undefined> {
        return this.review(season, episode, check, current);
    }
    async seasonEpisode(season: TFile, n: number, change: {watched?: boolean; grade?: string | null; favorite?: boolean}, checkView?: (fm: FM) => void, shown?: Readonly<TvEpisode>, selection?: EpisodeSelection): Promise<unknown> {
        const {app, edits} = this.deps;
        const logged = change.watched ? logPulseFor() : undefined;
        const scoped = selection?.scope ?? await this.logCapture(season, 'tv-season');
        if (selection && (selection.scope.target.file !== season || !selection.current())) throw changedEpisode();
        if (scoped) checkView?.(scoped.target.fm);
        if (scoped && (!this.uniqueSeason(scoped.show.file, season, scoped.seasonNumber)
            || scoped.episodes.some(ep => ep.ambiguousGuide))) throw changedEpisode();
        const episode = (scoped?.episodes ?? await this.deps.episodesOf(season)).find(e => e.n === n);
        if (!episode) throw new Error('This episode isn’t in its season’s guide');
        if (episode.note) throw new Error('This episode has its own note');
        if (scoped && change.grade && episode.aired && episode.aired > tvToday()) throw changedEpisode();
        if (scoped && shown && (shown.title !== episode.title || shown.aired !== episode.aired
            || (change.grade !== undefined && shown.grade !== episode.grade)
            || (change.favorite !== undefined && shown.favorite !== episode.favorite))) {
            throw new Error('Library: the TV episode changed · reopen the action');
        }
        const code = `S${scoped?.seasonNumber ?? this.deps.seasonNumber(season)} E${n}`, key = (field: string) => `ep-${n}-${field}`;
        if (change.grade !== undefined) {
            const grade = change.grade ?? '';
            const before = scoped?.season.before ?? await app.vault.read(season);
            // A display-only row inferred from the season's count is not a
            // writable episode. Recheck the exact guide, not the cached label.
            const ownedGrade = legacyEpisodeGrade(before, n, true);
            if (scoped) {
                const inline = ownedGrade || episode.legacyText;
                const patch = {[key('rating')]: inline ? undefined : grade || undefined};
                const label = grade ? `${code} → ${grade}` : `${code} · grade cleared`;
                const legacyGrade = inline ? {episode: n, grade} : undefined;
                return writeTvLog(app, scoped, [{note: scoped.season, patch, legacyGrade}], label, scoped.active, selection);
            }
            if (ownedGrade || episode.legacyText) {
                const date = (episode.watchedDate ?? '').slice(0, 10) || episode.legacyDate || tvToday();
                // The row excerpt omits fenced examples. Load the prose from the same snapshot we replace.
                const after = seasonEpisodeReview(before, n, {grade, date, review: currentEpisodeReview(before, n, '')});
                return edits.replace([{file: season, before, after}], grade ? `${code} → ${grade}` : `${code} · grade cleared`);
            }
            return edits.edit(season, {[key('rating')]: grade || undefined}, grade ? `${code} → ${grade}` : `${code} · grade cleared`);
        }
        if (change.watched !== undefined) {
            if (scoped) return this.writeEpisodeWatch(scoped, n, change.watched, selection?.current, undefined, logged);
            const patch = {[key('watched')]: change.watched ? tvToday() : undefined};
            return edits.edit(season, patch, `${code} ${change.watched ? 'watched' : 'unwatched'}`);
        }
        if (change.favorite !== undefined) {
            if (scoped) legacyEpisodeGrade(scoped.season.before, n, true);
            const patch = {[key('favorite')]: change.favorite || undefined};
            const label = change.favorite ? 'Added to favourites' : 'Removed from favourites';
            return scoped ? writeTvLog(app, scoped, [{note: scoped.season, patch}], label, scoped.active, selection) : edits.edit(season, patch, label);
        }
        throw new Error('Library: nothing to change');
    }
    private async logCapture(file: TFile, kind: 'tv-season' | 'tv-episode') {
        const {app, scopedLogging} = this.deps;
        return scopedLogging ? captureTvLog(app, scopedLogging, file, kind) : undefined;
    }

    private episodeWatchedPatch(fm: FM, today: string): ProductionPatch {
        return {...statusPatch(fm, 'Completed'), Completed: true, 'Date Watched': today};
    }

    /** Build the count and the writes from the same verified set of aired, unwatched episodes. */
    private remainingEpisodes(season: TFile, episodes: readonly SeasonEpisode[], scoped: TvLogCapture | undefined, today: string) {
        if (scoped && (!this.uniqueSeason(scoped.show.file, season, scoped.seasonNumber) ||
            scoped.episodes.some(ep => ep.ambiguousGuide))) throw changedEpisode();
        return episodes.flatMap(episode => {
            if (episode.watched) return [];
            const note = episode.note && scoped?.episodeNote(episode.note);
            if (scoped && episode.note && !note) throw changedEpisode();
            const aired = episodeAirDate(episode.aired, note?.fm['Date Aired']);
            if (!aired) {
                if (scoped) throw changedEpisode();
                return [];
            }
            return aired <= today ? [{episode, note, aired}] : [];
        });
    }

    private async markSeason(season: TFile): Promise<unknown> {
        const {app} = this.deps, scoped = await this.logCapture(season, 'tv-season');
        const fm = scoped?.season.fm ?? this.fm(season), episodes = scoped?.episodes ?? await this.deps.episodesOf(season), today = tvToday();
        if (tvSeasonIsComplete(fm)) throw new Error('This season is already finished.');
        const pending = this.remainingEpisodes(season, episodes, scoped, today);
        const latest = pending.map(e => e.aired).sort().at(-1) ?? '';
        const aired = episodes.map(e => episodeAirDate(e.aired, e.note && scoped?.episodeNote(e.note)?.fm['Date Aired']))
            .filter((d): d is string => !!d && d <= today).sort();
        const now = currentDates('tv-season', fm), show = scoped?.show.file ?? this.deps.showOf(season);
        const showTitle = scoped ? stringValue(scoped.show.fm.Title ?? scoped.show.file.basename) : show ? this.title(show) : '';
        const value = {grade: titleGrade(fm),
            started: now.started || aired[0] || '', finished: now.finished || aired.at(-1) || today};
        return new Promise(resolve => {
            let done: unknown, open = true;
            const sheet = new SeasonWatchedSheet(app, {itemTitle: `Season ${scoped?.seasonNumber ?? this.deps.seasonNumber(season)}`, subtitle: showTitle.replace(/\s*\(\d{4}\)$/u, ''), image: tvDateImage(app, season, show), value,
                remaining: pending.length, latest,
                save: async picked => {
                    if (tvToday() !== today) throw new Error('The day changed. Reopen the season to check the episode count.');
                    done = await this.seasonWatched(season, picked, scoped, () => open);
                }});
            const close = sheet.onClose.bind(sheet); sheet.onClose = () => {open = false; close(); resolve(done);};
            sheet.open();
        });
    }
    private async seasonWatched(season: TFile, asked: {grade: string; started: string; finished: string}, pinned?: TvLogCapture, viewActive?: () => boolean) {
        const logged = logPulseFor();
        const scoped = pinned ?? await this.logCapture(season, 'tv-season');
        const seasonFm = scoped?.season.fm ?? this.fm(season), seasonPatch: ProductionPatch = statusPatch(seasonFm, 'Completed');
        if (tvSeasonIsComplete(seasonFm)) throw new Error('This season is already finished.');
        const today = tvToday(), pending = this.remainingEpisodes(season, scoped?.episodes ?? await this.deps.episodesOf(season), scoped, today);
        const error = seasonDateError(asked, pending.map(e => e.aired).sort().at(-1) ?? '', today);
        if (error) throw new Error(error);
        // Check mirrors even when the user left the prefilled date alone. Update only established spellings.
        for (const which of ['started', 'finished'] as const) {
            const keys = tvDateKeys('tv-season', which).filter(key => seasonFm[key] != null && seasonFm[key] !== '');
            const dates = keys.map(key => {
                const value = seasonFm[key];
                const day = value instanceof Date ? value.toISOString().slice(0, 10) : typeof value === 'string' ? value : '';
                validateTvDate(day);
                return day;
            });
            if (new Set(dates).size > 1) throw new Error('Check conflicting TV dates in Properties · ' + keys.join(', '));
        }
        const dates = datesPatch('tv-season', seasonFm, asked, true);
        if (!tvDateKeys('tv-season', 'finished').some(key => Object.hasOwn(seasonFm, key))) {
            delete dates.FinishedWatching;
            dates['Date Completed'] = asked.finished;
        }
        Object.assign(seasonPatch, dates);
        const rating = resolveProperty(seasonFm, 'Rating');
        if (asked.grade && asked.grade !== titleGrade(seasonFm)) {
            if (!validGrade(asked.grade) || rating.present.length > 1) throw new Error('Check the season grade in Properties.');
            seasonPatch[rating.spelling ?? 'Rating'] = asked.grade;
        }
        const items: Array<{file: TFile; patch: ProductionPatch}> = [{file: season, patch: seasonPatch}];
        const scopedItems: TvLogPatch[] = scoped ? [{note: scoped.season, patch: seasonPatch}] : [];
        const current = () => !scoped || this.uniqueSeason(scoped.show.file, season, scoped.seasonNumber);
        for (const {episode, note} of pending) {
            if (!episode.note) seasonPatch[`ep-${episode.n}-watched`] = asked.finished;
            else if (note) scopedItems.push({note, patch: this.episodeWatchedPatch(note.fm, asked.finished)});
            else items.push({file: episode.note, patch: this.episodeWatchedPatch(this.fm(episode.note), asked.finished)});
        }
        const count = pending.length;
        const label = `Season ${scoped?.seasonNumber ?? this.deps.seasonNumber(season)} watched` + (count ? ` · ${count} episode${count === 1 ? '' : 's'}` : '');
        return scoped ? writeTvLog(this.deps.app, scoped, scopedItems, label, viewActive, {current}, logged) : this.deps.edits.editMany(items, label, {onVerifiedChange: logged});
    }
}
