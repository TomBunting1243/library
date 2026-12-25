import {logPulseFor, type LogPulse} from './log-saved-pulse';
import {reconcileMarkdownGrade} from './markdown-grade';
import {titlePlaylistEntry, type TitlePlaylistFolder} from './title-playlist-entry';
import {NoteFeedback} from './undo-feedback';
import {writeTitleGrade} from './title-grade-write';
import {needsLocatedMovieRow} from './movie-viewing-note';
import {completionMonth,completionMonthDraft,completionMonthDate,type CompletionMonth} from './completion-month';
import {statusLine} from './display-format';
import {addProductionPlaylist} from './production-playlists';
import {withTheaterNoteLocks,theaterLinkPath} from './theater-transaction';
import {rememberWatchService} from './watch-services';
import {serviceName, THEATER_CHANGED, theaterIsCurrent, type TheaterChoice} from './watch-source';






import {Notice, type App, type TFile} from 'obsidian';
import {stringValue} from './lens';
import {validGrade} from './media-lens-schemas';
import type {HeaderActions} from './page-header';
import type {ProductionBridge} from './production-bridge';
import {ProductionEdits, statusPatch, type ProductionPatch} from './production-edits';
import {openQuickNote, saveQuickNote} from './quick-note-modal';
import {splitTvNote, tvToday} from './tv-writer';
import {preserveMediaFrontmatter} from './media-frontmatter';
import {parseHistory, priorMovieWatch, validWatchDate, rewatchFields, withRewatchHistory} from './movie-rewatch';
import type {MovieMetadataProvider} from './native-title-metadata';
import {splitUnescapedPipes} from './table-cells';
import {sameNoteText} from './note-bom';
import {movieViewCount} from './watch-dates';
import {resolveProperty} from './props';

type FM = Record<string, unknown>;
export interface MovieLogDraft {
    date: string; rating: string; viewingMode: '' | 'Service or format' | 'Theater'; theater: string[];
    reviewText: string; viewingNotes: string; favorite: boolean;
    /** In-memory selection only. A watch stores the chosen link, never the file handle. */
    selectedTheater?: TheaterChoice;
}
/** History note normalization supplied to the Movie bridge. */
export interface ReviewUtils {
    combineHistoryNotes(options: {reviewText?: string; viewingNotes?: string}): string;
    getReviewBody(content: string): string;
}
export interface MovieLogOptions {releaseDay?: unknown; shortViewingNote?: boolean; completionMonth?: CompletionMonth; checkForward?: () => void; watch?: {favorite: boolean};}
function movieDraftOptions(fm: FM, rewatch: boolean): MovieLogOptions {
    const releaseDay = !fm.release_date_precision || fm.release_date_precision === 'day' ? fm['Release Date'] : undefined;
    return {releaseDay, ...(!rewatch && needsLocatedMovieRow(fm) ? {shortViewingNote: true} : {})};
}
interface WatchScope {logged?: LogPulse; expectedIdentity: Readonly<{path: string; file: TFile}>; check: (source?: string) => void;}
export interface MovieBridgeDeps {
    playlistFolder?: TitlePlaylistFolder;
    app: App;
    edits: ProductionEdits;
    kindOf(file: TFile): string;

    logSheet(file: TFile, rewatch: boolean, initialTheater?: string, confirm?: (draft: MovieLogDraft) => Promise<unknown>, back?: (draft: MovieLogDraft) => void, initialDraft?: MovieLogDraft, options?:MovieLogOptions): Promise<MovieLogDraft | null>;
    metadata?: MovieMetadataProvider;
    reviewUtils?(file: TFile): Promise<{utils: ReviewUtils}>;
}
const SUPPORTED: ReadonlySet<string> = new Set(['setStatus', 'rate', 'favorite', 'log', 'note:note', 'playlist', 'stills', 'update-info']);

export const MOVIE_OMITTED = ['Toggle summary', 'Toggle box office chart'];

/** Refuse ambiguous grade columns on every logging route before the shared writer changes bytes. */
function assertHistoryGradeHeaders(content: string): void {
    for (const match of content.matchAll(/^#{2,3} (?:Completion History|Rewatches)[ \t]*\r?\n(?:[ \t]*\r?\n)*(\|[^\r\n]*\|)[ \t]*(?:\r?\n|$)/gmu)) {
        const columns = splitUnescapedPipes(match[1]).slice(1, -1).map(cell => cell.trim().toLowerCase());
        if (columns.includes('grade') && columns.includes('rating')) throw new Error('Watch history needs review before logging here.');
    }
}

/** A standalone table may hold the only record of several visits on the same day. */
function previousWatchDates(source: string, fm: FM, first: string): string[] {
    const rows = parseHistory(source)?.rows;
    const dates = rows?.length ? rows.map(row => row.date) : [first];
    const listed = fm.Rewatches;
    if (movieViewCount(fm) > dates.length || dates.some(date => !validWatchDate(date)) ||
        (first && !dates.includes(first)) || (fm.TimesCompleted != null && fm.TimesCompleted !== dates.length) ||
        (listed != null && !Array.isArray(listed))) throw new Error('Watch history needs review before logging here.');
    if (Array.isArray(listed) && listed.length &&
        (listed.length !== dates.length || !listed.every((day: unknown) => typeof day === 'string') ||
            [...listed].sort().reverse().some((date, i) => date !== dates[i]))) {
        throw new Error('Watch history needs review before logging here.');
    }
    return dates;
}

// Undated plays affect the sheet label and defaults, never the writer's chronology.
const sheetRewatch = (fm: FM, dated: boolean): boolean => dated || movieViewCount(fm) > 0;

export class MovieProductionBridge implements ProductionBridge {
    constructor(private readonly deps: MovieBridgeDeps) {}
    covers(kind: string, _path?: string): boolean {
        return kind === 'movie';
    }
    private watchScope(file: TFile, theaterPath?: string): WatchScope {
        const {app} = this.deps, {path} = file;
        const forward = ProductionEdits.forwardGuard(app, file);
        if (theaterPath && theaterLinkPath('[[' + theaterPath + ']]') !== theaterPath) throw new Error(THEATER_CHANGED);
        const origin = theaterPath ? app.vault.getFileByPath(theaterPath) : null;
        return {expectedIdentity: Object.freeze({path, file}), check: source => {
            if (file.path !== path || app.vault.getFileByPath(path) !== file || this.deps.kindOf(file) !== 'movie') {
                throw new Error('This film changed. Go back and choose it again.');
            }
            if (theaterPath && (app.vault.getFileByPath(theaterPath) !== origin || origin && origin.path !== theaterPath)) {
                throw new Error(THEATER_CHANGED);
            }
            forward(source);
        }};
    }
    /** Capture before the first await. Only an explicit linked selection owns a theater association. */
    private selection(scope: WatchScope, draft: MovieLogDraft) {
        scope.check();
        const pulse = logPulseFor(), active = ProductionEdits.sessionGuard(this.deps.app);
        const logged: LogPulse = receipt => {if (active()) pulse(receipt);};
        const safe = {...draft, theater: [...draft.theater]};
        if (safe.viewingMode !== 'Theater') return {safe, scope: {...scope, logged}};
        const [link] = safe.theater;
        if (safe.theater.length !== 1 || !link?.trim()) throw new Error(THEATER_CHANGED);
        const path = theaterLinkPath(link), retained = safe.selectedTheater;
        if (!path) throw new Error(THEATER_CHANGED);
        const file = retained?.file ?? this.deps.app.vault.getFileByPath(path);
        if (!file || retained && (retained.path !== path || retained.link !== link)) throw new Error(THEATER_CHANGED);
        const chosen = {file, path, link};
        const check = (source?: string) => {
            scope.check(source);
            if (!theaterIsCurrent(this.deps.app, chosen)) throw new Error('The theater was removed. Choose a theater before saving.');
        };
        check();
        return {safe, scope: {expectedIdentity: scope.expectedIdentity, check, logged}};
    }
    /** Theater notes reuse the approved movie writer and its queued, byte-exact Undo path. */
    async logWatchAt(file: TFile, theaterPath: string, back?: (draft: MovieLogDraft) => void, initialDraft?: MovieLogDraft): Promise<unknown> {
        const scope = this.watchScope(file, theaterPath);
        scope.check();
        const opened = await this.deps.app.vault.read(file);
        scope.check(opened);
        const openedFm = splitTvNote(opened).fm;
        const rewatch = priorMovieWatch(openedFm, opened);
        await this.deps.logSheet(file, sheetRewatch(openedFm, rewatch), theaterPath, async draft => {
            const {safe, scope: selected} = this.selection(scope, draft);
            const current = await this.deps.app.vault.read(file);
            selected.check(current);
            if (current !== opened) throw new Error('This film changed. Go back and choose it again.');
            const fm = splitTvNote(current).fm;
            const parsed = parseHistory(current);
            if ((Number(fm.TimesCompleted) > 1 || Array.isArray(fm.Rewatches) && fm.Rewatches.length > 1) && !parsed?.rows.length) throw new Error('Watch history needs review before logging here.');
            if (parsed?.rows.some(row => !validWatchDate(row.date))) throw new Error('Watch history needs review before logging here.');
            return this.saveWatch(file, priorMovieWatch(fm, current), safe, selected, opened);
        }, back && (draft => {
            try {scope.check();} catch (error) {
                new Notice(error instanceof Error ? error.message : 'Could not return to this film');
                return;
            }
            back(draft);
        }), initialDraft, {...movieDraftOptions(openedFm, rewatch), checkForward: scope.check});
        return undefined;
    }
    /** FR001: an existing movie completion, with transient month context and note-only Save/Undo. */
    async logWatchInMonth(file:TFile,month:CompletionMonth):Promise<unknown> {
        const context=completionMonth(month.medium,month.month,month.label);
        if(!context||context.medium!=='movie'||!completionMonthDraft(context,tvToday()))throw new Error('Invalid completion month context');
        const scope=this.watchScope(file);
        scope.check();const opened=await this.deps.app.vault.read(file);scope.check(opened);
        const fm=splitTvNote(opened).fm,rewatch=priorMovieWatch(fm,opened);
        await this.deps.logSheet(file,sheetRewatch(fm,rewatch),undefined,async draft=>{
            const {safe, scope: selected} = this.selection(scope, draft);
            const valid=completionMonthDate(context,safe.date,tvToday());if(!valid.valid)throw new Error(valid.reason==='future'?'Choose a date no later than today.':valid.message);
            const current=await this.deps.app.vault.read(file);selected.check(current);
            if(current!==opened)throw new Error('This film changed. Go back and choose it again.');
            // Inspect raw cells before the existing parser filters rows or discards overflow cells.
            const rawRows=/^#{2,3} (?:Completion History|Rewatches)[ \t]*\r?\n(?:\r?\n)?((?:\|.*\|[ \t]*(?:\r?\n)?)+)/mu.exec(current)?.[1].trimEnd().split(/\r?\n/u)??[];
            const rawCells=rawRows.map(row=>{
                const value=row.trim().slice(1,-1),cells:string[]=[];
                let cell='',escaped=false,linked=false;
                for(let i=0;i<value.length;i++){
                    const character=value[i];
                    if(escaped){cell+=character;escaped=false;continue;}
                    if(character==='\\'){cell+=character;escaped=true;continue;}
                    if(character==='['&&value[i+1]==='[')linked=true;
                    if(character===']'&&value[i+1]===']')linked=false;
                    if(character==='|'&&!linked){cells.push(cell);cell='';}else cell+=character;
                }
                cells.push(cell);return cells;
            });
            const separator=rawCells[1];
            if(rawCells.length&&(!separator||separator.length!==rawCells[0].length||separator.some(cell=>!/^:?-+:?$/u.test(cell.trim()))))throw new Error('Watch history needs review before logging here.');
            const headers=rawCells[0]?.map(cell=>cell.trim().replace(/\\\|/gu,'|').replace(/\\\\/gu,'\\').toLowerCase())??[];
            if(rawCells.slice(2).some(cells=>cells.some((cell,i)=>Boolean(cell.trim())&&!['date','rating','grade','theater','notes'].includes(headers[i]))))throw new Error('Watch history needs review before logging here.');
            const duplicateHeaders=new Set(headers.map(k=>k==='grade'?'rating':k)).size!==headers.length;
            const overflow=rawCells.slice(2).some(cells=>cells.slice(headers.length).some(cell=>Boolean(cell.trim())));
            const parsed=parseHistory(current);
            const unsupported=parsed?duplicateHeaders||overflow||rawCells.slice(2).length!==parsed.rows.length:/^#{2,3} (?:Completion History|Rewatches)[ \t]*$/mu.test(current);
            if(unsupported||(Number(fm.TimesCompleted)>1||Array.isArray(fm.Rewatches)&&fm.Rewatches.length>1)&&!parsed?.rows.length||parsed?.rows.some(row=>!validWatchDate(row.date)))throw new Error('Watch history needs review before logging here.');
            return this.saveWatch(file,rewatch,safe,selected,opened,()=>{
                const date=completionMonthDate(context,safe.date,tvToday());if(!date.valid)throw new Error(date.reason==='future'?'Choose a date no later than today.':date.message);
            });
        },undefined,undefined,{...movieDraftOptions(fm, rewatch), completionMonth:context, checkForward: scope.check, watch: {favorite: fm.Favorite === true}});
        return undefined;
    }
    private fm(file: TFile): FM {return this.deps.app.metadataCache.getFileCache(file)?.frontmatter ?? {};}
    private title(file: TFile): string {const t = this.fm(file).Title; return (typeof t === 'string' && t.trim() ? t.trim() : file.basename).replace(/\s*\(\d{4}\)$/u, '');}
    actions(preview: HeaderActions, openingFile?: TFile): HeaderActions {
        const {edits, app} = this.deps;
        const omitted = async (): Promise<never> => {throw new Error('Not available on library notes yet');};
        let opening: WatchScope | undefined, unavailable: Error | undefined;
        if (openingFile) {
            try {opening = this.watchScope(openingFile);}
            catch (error) {unavailable = error instanceof Error ? error : new Error('This film changed. Go back and choose it again.');}
        }
        const movie = (file: TFile) => {
            if (this.deps.kindOf(file) !== 'movie') throw new Error('Not a movie note');
            if (openingFile && openingFile !== file) throw new Error('This film changed. Go back and choose it again.');
            if (unavailable) throw unavailable;
            const scope = opening ?? this.watchScope(file);
            scope.check();
            return scope;
        };
        return {
            ...preview,
            supports: (name: string, kind: string) => kind === 'movie' && SUPPORTED.has(name)
                && ((name !== 'stills' && name !== 'update-info') || !!this.deps.metadata),
            setStatus: async (file, value) => {
                const scope = movie(file);
                const fm = this.fm(file);
                // Completing a film is logging a watch: the sheet asks for the date (and grade) the old picker asked for.
                if (value === 'Completed' && !fm['Date Completed']) {
                    const current = await app.vault.read(file);
                    scope.check(current);
                    return this.logWatch(file, current, scope);
                }
                return edits.edit(file, statusPatch(fm, value), statusLine(this.title(file), value, 'movie'));
            },
            rate: (file, grade, shown, expected) => {
                const check = movie(file).check;
                return writeTitleGrade(app, edits, file, grade, grade ? `${this.title(file)} → ${grade}` : `${this.title(file)} · grade cleared`, shown, expected, check);
            },
            change: (file, edit, label) => {
                const scope = movie(file);
                const before = structuredClone(this.fm(file)), after = structuredClone(before); edit(after);
                const patch: ProductionPatch = {};
                for (const key of new Set([...Object.keys(before), ...Object.keys(after)])) if (JSON.stringify(before[key]) !== JSON.stringify(after[key])) patch[key] = after[key] as ProductionPatch[string];
                scope.check();
                return edits.edit(file, patch, label);
            },
            log: async file => {
                const scope = movie(file);
                // A film queued again still has its earlier watch: this one is a rewatch, never a replacement.
                const current = await this.deps.app.vault.read(file);
                scope.check(current);
                return this.logWatch(file, current, scope);
            },
            noteControls: async (file, mode) => {
                movie(file);
                if (mode !== 'note') return omitted();
                await openQuickNote(app,file,this.title(file),edits);
                return undefined;
            },
            quickNote: (file, value) => {movie(file); return saveQuickNote(app, file, this.title(file), edits, value);},
            addToPlaylist: async file => {
                const scope = movie(file);
                const folder = this.deps.playlistFolder;
                const create = folder && await titlePlaylistEntry(app, file, 'movie', folder, scope.check);
                addProductionPlaylist(app, file, 'movie', {editMany: (...args) => {
                    scope.check(args[0][0]?.expectedContent);
                    return edits.editMany(...args);
                }}, create);
            },
            stills: async file => {
                const scope = movie(file), provider = this.deps.metadata;
                if (!provider) throw new Error('TMDB isn’t available.');
                const {browseMovieStills} = await import('./native-title-stills');
                scope.check();
                return browseMovieStills(app, edits, file, scope.check, provider);
            },
            updateInfo: async file => {
                const scope = movie(file), provider = this.deps.metadata;
                if (!provider) throw new Error('TMDB isn’t available.');
                const {openTitleUpdate} = await import('./native-title-metadata');
                scope.check();
                return openTitleUpdate(app, edits, file, scope.check, {kind: 'movie', provider});
            },
            tv: omitted, game: omitted,
        };
    }
    private async logWatch(file: TFile, opened: string, scope: WatchScope): Promise<unknown> {
        scope.check();
        const {fm} = splitTvNote(opened);
        const rewatch = priorMovieWatch(fm, opened);
        let saved: unknown, confirmed = false;
        const confirm = async (draft: MovieLogDraft) => {
            const {safe, scope: selected} = this.selection(scope, draft);
            saved = await this.saveWatch(file, rewatch, safe, selected, opened);
            confirmed = true;
        };
        const draft = await this.deps.logSheet(file, sheetRewatch(fm, rewatch), undefined, confirm, undefined, undefined,
            {...movieDraftOptions(fm, rewatch), checkForward: scope.check, watch: {favorite: fm.Favorite === true}});
        // A draft-only sheet returns the result to the bridge for publication.
        if (draft && !confirmed) await confirm(draft);
        return confirmed ? saved : false;
    }

    /** A date by itself needs no guessed location, theater update or review helper. */
    private async saveWithoutPlace(file: TFile, opened: string, draft: MovieLogDraft, scope: WatchScope, monthCheck?: () => void) {
        const {planMovieFolderLog, appendMovieLogReview} = await import('./movie-folder-log-plan');
        scope.check();
        // The adapter and process preserve the BOM that vault.read omits.
        const before = await this.deps.app.vault.adapter.read(scope.expectedIdentity.path);
        const validate = (text: string) => {
            scope.check(text);
            monthCheck?.();
            if (!sameNoteText(text, opened)) throw new Error('This film changed. Go back and choose it again.');
        };
        validate(before);
        const plan = planMovieFolderLog(before, file.path, tvToday());
        let after = plan.render(draft);
        if (draft.favorite !== (splitTvNote(opened).fm.Favorite === true)) {
            const {splitMediaFrontmatter} = await import('./media-frontmatter');
            const {fm, body} = splitMediaFrontmatter(after);
            after = preserveMediaFrontmatter(after, {...fm, Favorite: draft.favorite}, body);
        }
        after = appendMovieLogReview(after, file.path, draft.reviewText);
        const label = this.title(file) + (plan.rewatch ? ' rewatched' : ' watched') + (draft.rating ? ' · ' + draft.rating.replace('-', '−') : '');
        return this.replaceWatch(scope, before, after, label, validate, true, !plan.separateEvent && !!draft.rating);
    }

    private async replaceWatch(scope: WatchScope, before: string, after: string, label: string, validate: (current: string) => void,
        exactText: boolean, firstTitleGrade: boolean) {
        const {file} = scope.expectedIdentity;
        after = reconcileMarkdownGrade(this.deps.app, before, after, firstTitleGrade);
        let offered = false;
        try {
            return await this.deps.edits.replace([{file, before, after, expectedIdentity: scope.expectedIdentity,
                validate: current => {validate(current); offered = true;}}], label, undefined,
                {exactText, preserveUnacknowledged: true, onVerifiedChange: scope.logged});
        } catch (error) {
            if (!offered) throw error;
            throw Object.assign(new NoteFeedback('Could not confirm this watch. Check ' + scope.expectedIdentity.path + ' before logging it again.', [scope.expectedIdentity.path], {cause: error}),
                {hasPartialWrites: true});
        }
    }
    private async saveWatch(file: TFile, rewatch: boolean, draft: MovieLogDraft, scope: WatchScope, expectedBefore: string, monthCheck?: () => void): Promise<unknown> {
        scope.check();
        if (draft.viewingMode === '') {
            if (draft.theater.length) throw new Error('Check the viewing location.');
            return this.saveWithoutPlace(file, expectedBefore, draft, scope, monthCheck);
        }
        if (draft.viewingMode === 'Theater') {
            const path = theaterLinkPath(draft.theater[0]);
            if (!path) throw new Error(THEATER_CHANGED);
            return withTheaterNoteLocks(this.deps.app, [path], () =>
                this.writeWatch(file, rewatch, draft, scope, expectedBefore, monthCheck));
        }
        const name = draft.viewingMode === 'Service or format' && draft.theater.length === 1 && serviceName(draft.theater[0]);
        if (!name) throw new Error('Enter a service or format name.');
        const saved = await this.writeWatch(file, rewatch, {...draft, theater: [name]}, scope, expectedBefore, monthCheck);
        rememberWatchService(this.deps.app, name);
        return saved;
    }
    private async writeWatch(file: TFile, rewatch: boolean, draft: MovieLogDraft, scope: WatchScope, expectedBefore: string, monthCheck?: () => void): Promise<unknown> {
        const {app} = this.deps;
        scope.check();
        const helpers = await this.deps.reviewUtils?.(file);
        const historyNotes = (viewingNotes: string) => helpers?.utils.combineHistoryNotes({viewingNotes})
            ?? viewingNotes.replace(/\r\n/gu, '\n').trim();
        scope.check();
        const before = await app.vault.read(file);
        scope.check(before);
        const {fm, body} = splitTvNote(before);
        if (before !== expectedBefore) throw new Error('This film changed. Go back and choose it again.');
        assertHistoryGradeHeaders(before);
        const {checkMovieHistoryLocation, checkMoviePositions, appendMovieLogReview, planMovieFolderLog, priorMoviePlace} = await import('./movie-folder-log-plan');
        scope.check(before);
        checkMoviePositions(fm);
        const notesKey = Object.hasOwn(fm, 'Viewing Notes') && !Object.hasOwn(fm, 'Viewing-Notes') ? 'Viewing Notes' : 'Viewing-Notes';
        let after: string, firstTitleGrade = false;
        if (rewatch) {
            // Add Rewatch's writes: Theater and viewing notes keep the first watch; the history table carries this one.
            checkMovieHistoryLocation(before, body);
            const original = {date: stringValue(fm['Date Completed'] ?? ''), rating: validGrade(fm.Rating), theater: parseHistory(before)?.rows.length ? '-' : priorMoviePlace(fm.Theater, 1),
                notes: historyNotes(stringValue(fm['Viewing-Notes'] ?? fm['Viewing Notes'] ?? ''))};
            const entry = {date: draft.date, rating: draft.rating, theater: draft.theater[0] || '-',
                notes: historyNotes(draft.viewingNotes)};
            const prior = previousWatchDates(before, fm, original.date);
            const content = preserveMediaFrontmatter(before, {...fm, ...statusPatch(fm, 'Completed'),
                ...rewatchFields({...fm, Rewatches: prior}, draft.date, draft.favorite === true),
                'Queue Position': undefined, 'Backlog Position': undefined}, body);
            after = withRewatchHistory({content, original, entry, preserveUnknownTheaters: true, standalone: true});
        } else if (needsLocatedMovieRow(fm)) {
            // A location must not turn a new event into an edit of undated title fields.
            const plan = planMovieFolderLog(before, file.path, tvToday(), 'located');
            if (plan.rewatch || !plan.separateEvent) throw new Error('Watch history needs review before logging here.');
            const logged = plan.render(draft, draft.theater[0]);
            const result = splitTvNote(logged);
            after = preserveMediaFrontmatter(logged, {...result.fm, Favorite: draft.favorite === true}, result.body);
        } else {
            // No valid date was found. A malformed date or table is not an empty history.
            const completed = resolveProperty(fm, 'Date Completed');
            if (completed.present.some(key => key !== 'Date Completed') || (completed.value != null && completed.value !== '') ||
                (fm.TimesCompleted != null && fm.TimesCompleted !== 0) ||
                (fm.Rewatches != null && (!Array.isArray(fm.Rewatches) || fm.Rewatches.length !== 0)) ||
                movieViewCount(fm) > 0 || parseHistory(before) || !validWatchDate(draft.date)) {
                throw new Error('Watch history needs review before logging here.');
            }
            checkMovieHistoryLocation(before, body);
            const patch: Record<string, unknown> = {...statusPatch(fm, 'Completed'), 'Date Completed': draft.date, Theater: [...draft.theater], Favorite: draft.favorite === true, 'Queue Position': undefined, 'Backlog Position': undefined};
            // Keep only the existing count and date mirrors in step with this first watch.
            if (fm.TimesCompleted != null) patch.TimesCompleted = 1;
            if (fm.Rewatches != null) patch.Rewatches = [draft.date];
            if (draft.viewingNotes.trim() || !Object.hasOwn(fm, notesKey)) patch[notesKey] = draft.viewingNotes.trim();
            if (draft.rating) {patch.Rating = draft.rating; firstTitleGrade = true;}
            after = preserveMediaFrontmatter(before, {...fm, ...patch}, body);
        }
        after = appendMovieLogReview(after, file.path, draft.reviewText);
        if (rewatch) checkMovieHistoryLocation(after, splitTvNote(after).body);
        if (/^deep_research_auto_queue:/mu.test(after) && !/^deep_research_auto_queue:/mu.test(before)) throw new Error('Library: a log may not queue research');
        const validate = (source: string) => {scope.check(source); monthCheck?.();};
        validate(before);
        const label = `${this.title(file)} ${rewatch ? 'rewatched' : 'watched'}${draft.rating ? ' · ' + draft.rating.replace('-', '−') : ''}`;
        // A viewing and its Undo own only this movie. The legacy theater recount also edits unrelated place notes.
        return this.replaceWatch(scope, before, after, label, validate, false, firstTitleGrade);
    }
}
