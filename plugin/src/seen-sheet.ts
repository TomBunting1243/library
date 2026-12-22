import {Setting,Notice,Platform,setIcon,SettingGroup, type App, type TFile} from 'obsidian';
import type {MediaRow} from './lens-index';
import {stringValue} from './lens';
import {MEDIA, clean, fmOf, hubSub} from './dashboard-media';
import {GRADES, mediaStatuses} from './media-lens-schemas';
import {displayDate,displayGrade,displayStatus} from './display-format';
import type {HiddenStore, HiddenUndo} from './hidden-store';
import {attachQuickDates} from './quick-dates';
import {validDate} from './movie-log-sheet';
import {calendarDate, movieViewCount} from './watch-dates';
import {tvToday} from './tv-writer';
import {quickSheetMedia} from './editor-media';
import {chunkNow,loadChunk} from './module-loader';
import type {QuickSheetDeps} from './quick-sheet-modal';
type QuickChunk=typeof import('./chunks/quick-sheet');
import {openOneAtATime, type SheetStep, type SheetPreparation} from './one-at-a-time';
import {statusPatch, type ProductionPatch} from './production-edits';
import {undoToast} from './undo-toast';
import {reportError} from './error-report';
import {preserveMediaFrontmatter, splitMediaFrontmatter} from './media-frontmatter';
import {rememberWatchService} from './watch-services';
import {mountSeenWatchSource} from './seen-watch-source';
import {hasSavedWatchSource, THEATER_CHANGED, theaterIsCurrent, type OpenTheaterChild, type WatchSource} from './watch-source';
import {withTheaterNoteLocks} from './theater-transaction';

export const NOT_SEEN = 'not-seen', SEEN_SKIPPED = 'seen-skipped', SEEN_PASS = 'seen-pass';
export interface SeenDeps {quickDeps?:(file:TFile)=>Omit<QuickSheetDeps,'returnFocus'|'focus'|'closed'>|null;openTheater?: (file: TFile, ...args: Parameters<OpenTheaterChild>) => ReturnType<OpenTheaterChild>;app: App; rows: readonly MediaRow[]; cover(file: TFile): string; sorted: HiddenStore; active?(): boolean; track?(work: Promise<unknown>): void}
const hasValue = (value: unknown): boolean => Array.isArray(value) ? value.some(hasValue) : Boolean(clean(value));
// Keep the prompt's original date observations. A status alone can still need
// the question, so pass only the independent count fields to the shared reader.
const recordedKeys = ['Date Completed', 'Date-Completed', 'Rewatches', 'plex_last_watched'];
function hasWatch(fm: Record<string, unknown>): boolean {
    return recordedKeys.some(key => hasValue(fm[key])) ||
        movieViewCount({TimesCompleted: fm.TimesCompleted, plex_play_count: fm.plex_play_count}) > 0;
}
function recordedDay(fm: Record<string, unknown>): string | undefined {
    const values = recordedKeys.flatMap(key => [fm[key]].flat()).filter(hasValue);
    const days = values.map(calendarDate);
    const day = days[0];
    return day && day <= tvToday() && days.every(value => value === day) ? day : undefined;
}
export function watchedOnRecord(row: MediaRow): boolean {
    return hasWatch(fmOf(row));
}
export function needsSeen(row: MediaRow, today = new Date()): boolean {
    const fm = fmOf(row), release = clean(fm['Release Date']) || clean(fm.Released);
    const day = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;
    return !GRADES.includes(clean(fm.Rating)) && !watchedOnRecord(row)
        && (!hasValue(fm['Release Phase']) || fm['Release Phase'] === 'Released')
        && (!/^\d{4}-\d{2}-\d{2}$/u.test(release) || release <= day);
}
const boxOffice = (row: MediaRow): number => {
    const text = clean(fmOf(row)['Box Office']);
    if (!/^\$?\d[\d,]*(?:\.\d+)?$/u.test(text)) return -1;
    const value = Number(text.replace(/[$,]/gu, ''));
    return Number.isFinite(value) ? value : -1;
};
const byFamiliarity = (a: MediaRow, b: MediaRow) => boxOffice(b) - boxOffice(a) || Number(fmOf(a).Year) - Number(fmOf(b).Year) || a.title.localeCompare(b.title);
export function seenQueue(rows: readonly MediaRow[], marks: (path: string) => ReadonlySet<string>, today = new Date()): MediaRow[] {
    return rows.filter(row => needsSeen(row, today) && !marks(row.file.path).has(NOT_SEEN) && !marks(row.file.path).has(SEEN_SKIPPED)).sort(byFamiliarity);
}
export function skippedSeen(rows: readonly MediaRow[], marks: (path: string) => ReadonlySet<string>, today = new Date()): MediaRow[] {
    return rows.filter(row => needsSeen(row, today) && !marks(row.file.path).has(NOT_SEEN) && marks(row.file.path).has(SEEN_SKIPPED)).sort(byFamiliarity);
}
export interface SeenFilters {status: string; decade: string}
const decadeOf = (row: MediaRow): string => {
    const year = Number(clean(fmOf(row).Year));
    return Number.isInteger(year) && year > 0 ? String(Math.floor(year / 10) * 10) : '';
};
export function seenDecades(rows: readonly MediaRow[]): string[] {
    return [...new Set(rows.map(decadeOf).filter(Boolean))].sort((a, b) => Number(b) - Number(a));
}
export function seenPassItems(rows: readonly MediaRow[], marks: (path: string) => ReadonlySet<string>, filters: SeenFilters): MediaRow[] {
    return rows.filter(row => !marks(row.file.path).has(SEEN_PASS)
        && (!filters.status || fmOf(row).Status === filters.status)
        && (!filters.decade || decadeOf(row) === filters.decade)).sort(byFamiliarity);
}
export function seenPatch(fm: Record<string, unknown>, date: string, source?: WatchSource): ProductionPatch {
    if (source && hasSavedWatchSource(fm.Theater)) throw new Error('Library: the watch source changed; check again');
    if (hasWatch(fm)) throw Error('Library: the note changed; check again');
    return {...statusPatch(fm, 'Completed'), ...(date ? {'Date Completed': date} : {}), ...(source ? {Theater: [source.value]} : {})};
}
export const seenRowText = (count: number, skipped = false): string => `Have you seen these? · ${count.toLocaleString()}${skipped ? ' skipped' : ''}`;

function renderSeen(deps: SeenDeps, row: MediaRow, body: HTMLElement, step: SheetStep, mode: 'queue' | 'pass', chunk:QuickChunk): void {
    const quickDeps=deps.quickDeps?.(row.file),media=quickSheetMedia(deps.app,row.file,quickDeps?.kind);
    if(!quickDeps||!media){step.setError('Open the note to change it');step.footer([{text:'Skip',run:()=>step.skip()}]);return;}
    const runtime=()=>deps.active?.()!==false&&(quickDeps.live??quickDeps.runtimeActive)?.()!==false;
    const actions=seenActions(deps,row,step,mode,runtime);
    const quick=new chunk.QuickSheetBody(quickDeps,media,{root:body,modalEl:null,scope:null,alive:()=>body.isConnected,leave:()=>Promise.resolve()});
    quick.onOwnedSettled=actions.owned;
    step.onLeave(()=>quick.dispose());
    let dateInput: HTMLInputElement | undefined;
    let submitting = false;
    const active=()=>body.isConnected&&step.alive()&&runtime();
    const available = () => active() && !submitting && !source?.pending();
    const showSourceError = (message: string) => {
        step.setError(message);
        source?.revealControl();
    };
    const seen=()=>{
        if(!available() || actions.watched || !dateInput)return;
        const date = dateInput.value;
        if(dateInput.validity.badInput||(date&&(!validDate(date)||date>tvToday()))){step.setError('Choose a day on or before today');return;}
        let selection: WatchSource | undefined;
        try {selection = source?.capture();}
        catch (error) {showSourceError(error instanceof Error ? error.message : 'Choose where you watched.');return;}
        let label=`${row.title} · Seen`;
        step.setError('');
        step.attempt(()=>label,async()=>{
            submitting = true;
            try {
                await quick.settled();
                return await actions.seen(date,selection,value=>{label=value;});
            } catch (error) {
                if (active() && error instanceof Error && error.message === THEATER_CHANGED) showSourceError(error.message);
                throw error;
            } finally {submitting = false;}
        },{lockNavigation:true});
    };
    quick.mountStatus(body,{onComplete:seen,disableCompletion:actions.watched});
    const group=quick.group(body);quick.mountGrade(group,{always:true});quick.mountFavourite(group);
    const {openTheater} = deps, file = row.file, path = file.path;
    const movieIsCurrent = () => row.file === file && file.path === path && deps.app.vault.getFileByPath(path) === file;
    if (actions.watched) {
        const day = recordedDay(fmOf(row));
        if (day) {
            // A later pass item can carry a stale row. Never paint it speculatively.
            const {vault, metadataCache} = deps.app;
            const slot = group.ownerDocument.createComment('Recorded watch');
            group.appendChild(slot);
            let retired = false, shown: HTMLElement | undefined;
            const invalidate = (changed: {path: string}) => {
                if (changed !== file && changed.path !== path) return;
                retired = true;
                shown?.remove();
            };
            const refs = [vault.on('modify', invalidate), vault.on('delete', invalidate), vault.on('rename', invalidate)];
            const cacheRef = metadataCache.on('changed', changed => {
                if (changed === file && recordedDay(metadataCache.getFileCache(file)?.frontmatter ?? {}) !== day) invalidate(file);
            });
            step.onLeave(() => {
                retired = true;
                for (const ref of refs) vault.offref(ref);
                metadataCache.offref(cacheRef);
            });
            void actions.ready.then(fm => {
                if (retired || !slot.isConnected || !active() || !movieIsCurrent() || recordedDay(fm) !== day ||
                    recordedDay(metadataCache.getFileCache(file)?.frontmatter ?? {}) !== day) return;
                const watch = new Setting(group).setName('Recorded watch');
                watch.controlEl.createSpan({text: displayDate(day)});
                shown = watch.settingEl;
                slot.replaceWith(shown);
            }).catch(() => { /* An unconfirmed day stays hidden. The baseline read reports its own failure. */ });
        }
    } else {
        const watch=new Setting(group).setName('Watch date');watch.addText(text=>{dateInput=text.inputEl;text.inputEl.type='date';text.inputEl.max=tvToday();attachQuickDates(watch,text,media.fm['Release Date']??media.fm.Released);});
    }
    const openChild: OpenTheaterChild | undefined = openTheater && ((signal, admit) => {
        if (!movieIsCurrent()) {
            throw new Error('Library: the note changed; check again');
        }
        return openTheater(file, signal, () => movieIsCurrent() && admit?.() !== false);
    });
    const source = mountSeenWatchSource(group, {
        app: deps.app, existing: media.fm.Theater, readOnly: actions.watched, active, submitting: () => submitting, setError: message => step.setError(message),
        openChild,
    });
    step.onLeave(() => source?.dispose());
    const review=quick.mountReview(group);quick.mountNote(group);
    if(Platform.isPhone){
        const more=new Setting(group).setName('More'),button=more.settingEl;button.addClass('library-seen-more');button.setAttribute('role','button');button.tabIndex=0;button.setAttribute('aria-expanded','false');setIcon(more.controlEl.createSpan(),'chevron-down');
        const folded=group.createDiv({cls:'library-seen-more-body'});folded.hidden=true;folded.append(review);quick.mountPlaylists(folded);
        const toggle=()=>{if(!active())return;folded.hidden=!folded.hidden;button.setAttribute('aria-expanded',String(!folded.hidden));};button.addEventListener('click',toggle);button.addEventListener('keydown',event=>{if(event.key==='Enter'||event.key===' '){event.preventDefault();toggle();}});
    }else quick.mountPlaylists(group);
    quick.start();
    // #102 r8 (battery 64.9 ms): a store-only answer takes main's commit route, drawing the next film at once, when this body
    // has no owned write in flight or due; otherwise it keeps the locked route that lets the body settle before it leaves.
    const answer=(label:string,write:()=>Promise<HiddenUndo>)=>{if(quick.idle())step.commit(label,[write]);else step.attempt(label,async()=>{await quick.settled();return write();},{lockNavigation:true});};
    if(mode==='pass'&&actions.watched){step.footer([{text:'Next',cta:true,run:()=>{if(available())step.attempt('',async()=>{try{await quick.settled();await actions.next();}catch(error){reportError('seen-pass',error);throw error;}},{lockNavigation:true,advanceWithoutUndo:true});}}]);return;}
    step.footer([
        {text:'Skip',run:()=>{if(!available())return;if(mode==='pass'||deps.sorted.keys(row.file.path).has(SEEN_SKIPPED))step.skip();else answer(`${row.title} · Skipped`,()=>actions.skip());}},
        {text:'Not seen',run:()=>{if(available())answer(`${row.title} · Not seen`,()=>actions.notSeen());}},
        {text:'Seen',cta:true,run:seen},
    ]);
}

/** The rendered identity and its whole note/store transaction stay together through every await and Undo. */
function seenActions(deps: SeenDeps, row: MediaRow, step: SheetStep, mode: 'queue' | 'pass', runtime:()=>boolean) {
    const file = row.file, path = file.path, expectedIdentity = {file, path};
    const watched = watchedOnRecord(row);
    const identity = () => {
        if (row.file !== file || file.path !== path || deps.app.vault.getFileByPath(path) !== file) throw Error('Library: the note changed; check again');
    };
    const readExact = async () => {
        identity();
        // Vault.read strips the byte-order mark. Seen owns the whole note preimage.
        const text = await deps.app.vault.adapter.read(path);
        identity();
        return text;
    };
    let foreign=false,owned=0,baseline:{text:string;fm:Record<string,unknown>}|undefined;
    const remember=(text:string)=>{baseline={text,fm:splitMediaFrontmatter(text).fm};};
    const ready=readExact().then(text=>{
        remember(text);
        const fm=baseline!.fm;
        if(hasWatch(fm)!==watched||(mode==='queue'&&!needsSeen({...row,frontmatter:fm})))foreign=true;
        return fm;
    });
    void ready.catch(error=>reportError('seen-body',error));
    const ownership=new Set<Promise<void>>();
    const live = () => {
        if(!step.alive()||!runtime())throw Error('Library: the sheet closed');
        identity();if(foreign)throw Error('Library: the note changed; check again');
    };
    const checkRuntime = () => {if (!runtime()) throw Error('Library: the sheet closed');};
    const undoAdmission = () => {checkRuntime(); identity();};
    const read=async()=>{
        await ready;while(ownership.size)await Promise.all([...ownership]);live();
        const text=await readExact();live();
        if(text!==baseline!.text){foreign=true;throw Error('Library: the note changed; check again');}return text;
    };
    const own=(work:Promise<unknown>):Promise<void>=>{
        const idle=owned===0;owned++;const observed=idle?readExact():undefined;
        const settled=Promise.allSettled([ready,observed,work]).then(async results=>{
            try{
                if(results[0].status==='rejected')throw results[0].reason;
                if(idle){const result=results[1];if(result.status==='rejected')throw result.reason;if(result.value!==baseline!.text)foreign=true;}
                if(owned===1&&!foreign&&runtime()){
                    const text=await readExact();if(owned===1&&!foreign)remember(text);
                }
            }finally{owned--;}
        });
        ownership.add(settled);void settled.then(()=>ownership.delete(settled),()=>ownership.delete(settled));return settled;
    };
    const marks = (seen: boolean) => ({[SEEN_SKIPPED]: false, ...(seen ? {} : {[NOT_SEEN]: true}), ...(mode === 'pass' ? {[SEEN_PASS]: true} : {})});
    const rollback = async (undo: () => Promise<void>, cause: unknown): Promise<never> => {
        try {await undo();} catch (error) {reportError('note-rollback', error); throw new Error('Library: rollback failed', {cause});}
        throw cause;
    };
    const replaceOwned = async (before: string, after: string, label: string, validate: () => void) => {
        let compensate: (() => Promise<void>) | undefined;
        const validateExact = (current: string) => {
            validate();
            if (current !== before) throw new Error('Library: the note changed; check again');
        };
        try {
            await step.edits.replace([{file, before, after, expectedIdentity, validate: validateExact}], label, undefined, {
                guard: runtime,
                captureRollback: restore => {compensate = restore;},
            });
        } catch (error) {
            if (compensate) return rollback(compensate, error);
            throw error;
        }
        if (!compensate) throw new Error('Library: no note write was admitted');
        return compensate;
    };
    const markOnly = async (changes: Record<string, boolean>): Promise<HiddenUndo> => {
        await read(); live();
        if (hasWatch(baseline!.fm) !== watched) throw Error('Library: the note changed; check again');
        let forward = true;
        try {
            const undo = await deps.sorted.update(path, changes, () => forward ? live() : undoAdmission(), identity);
            // This one store write was accepted while live; let it settle without starting another write on close.
            identity(); return undo;
        } finally {
            forward = false;
        }
    };
    return {
        watched,ready,read,owned:own,
        next: () => markOnly({[SEEN_PASS]: true}),
        skip: () => markOnly({[SEEN_SKIPPED]: true}),
        notSeen: () => markOnly(marks(false)),
        seen: (date: string, source: WatchSource | undefined, announce: (label:string)=>void) => {
            const theater = source?.theater, paths = theater ? [theater.path] : [];
            const validate = () => {
                live();
                if (watched) throw Error('Library: the note changed; check again');
                if (theater && !theaterIsCurrent(deps.app, theater)) throw new Error(THEATER_CHANGED);
            };
            return withTheaterNoteLocks(deps.app, paths, async () => {
                validate();
                const before = await read(), {fm, body} = splitMediaFrontmatter(before), grade = fm.Rating;
                const after = preserveMediaFrontmatter(before, {...fm, ...seenPatch(fm, date, source)}, body);
                const label=[row.title,'Seen',GRADES.includes(stringValue(grade))?displayGrade(stringValue(grade)):'',date?displayDate(date):''].filter(Boolean).join(' · ');
                announce(label);
                owned++;
                let restoreNote: () => Promise<void>;
                try {restoreNote = await replaceOwned(before, after, label, validate); remember(after);}
                finally{owned--;}

                let markUndo: HiddenUndo;
                let forward = true;
                try {
                    await read();
                    // The host calls this again inside its atomic settings write.
                    markUndo = await deps.sorted.update(path, marks(true), () => forward ? validate() : undoAdmission(), identity);
                } catch (error) {
                    return rollback(async () => {await restoreNote(); remember(before);}, error);
                } finally {
                    // Undo can remove our watch link even if the linked theater has since gone away.
                    forward = false;
                }
                const undo = () => withTheaterNoteLocks(deps.app, paths, async () => {
                    checkRuntime();owned++;try{
                    // Both complete postimages are checked before either Undo mutates a store.
                    identity(); await markUndo.checkPersisted();
                    const current = await readExact();
                    checkRuntime(); identity(); await markUndo.checkPersisted();
                    checkRuntime(); identity();
                    if (current !== after) throw Error('Library: newer edits prevent Undo');
                    const restoreSaved = await replaceOwned(after, before, label, () => {checkRuntime(); identity(); markUndo.check();});
                    try {checkRuntime(); await markUndo();}
                    catch (error) {return rollback(restoreSaved, error);}
                    remember(before);foreign=false;
                    }finally{owned--;}
                });
                // Both postimages are committed. Closing suppresses presentation, not this completed answer.
                identity();
                if (source && !theater) rememberWatchService(deps.app, source.value);
                return undo;
            });
        },
    };
}

/** A dateless watch from before the log: one meaning of watched, with no invented day. */
export function seenAttention(deps: SeenDeps): Array<{text: string; open: () => void}> {
    if (!deps.rows.length||!deps.quickDeps) return [];
    const marks = (path: string) => deps.sorted.keys(path), queue = seenQueue(deps.rows, marks), skipped = skippedSeen(deps.rows, marks);
    const directPass = !queue.length && !skipped.length;
    const text = directPass ? `Go through all movies · ${seenPassItems(deps.rows, marks, {status: '', decade: ''}).length.toLocaleString()} left` : seenRowText(queue.length || skipped.length, !queue.length);
    return [{text, open: () => {
        const open=(chunk:QuickChunk)=>{
        if (deps.active?.() === false) return;
        const filters: SeenFilters = {status: '', decade: ''};
        const all = () => seenPassItems(deps.rows, () => new Set(), filters);
        const remaining = () => seenPassItems(deps.rows, marks, filters);
        const items = seenQueue(deps.rows, marks), skipped = skippedSeen(deps.rows, marks), initialPass = !items.length && !skipped.length;
        openOneAtATime<MediaRow>(deps.app, {
            heading: 'Have you seen these?', modalClass: 'library-seen', active: () => deps.active?.() !== false, track: work => deps.track?.(work), fenceAnswers: true,
            items: items.length ? items : skipped.length ? skipped : remaining(),
            key: row => row.file.path,
            identity: row => ({title: row.title, year: stringValue(row.year ?? ''), meta: [hubSub(MEDIA.movie, row), clean(fmOf(row).Runtime)].filter(Boolean).join(' · '), image: deps.cover(row.file), icon: MEDIA.movie.icon}),
            render: (row, body, step, mode) => renderSeen(deps, row, body, step, mode === 'pass' || (mode === undefined && initialPass) ? 'pass' : 'queue',chunk),
            doneText: 'All sorted',
            doneControls: (host, redraw) => {
                const group = new SettingGroup(host.createDiv({cls: 'library-finish-group'}));
                group.addSetting(setting => {setting.setName('Status').addDropdown(dropdown => {
                    dropdown.addOption('', 'Any status');
                    for (const status of mediaStatuses('movie')) dropdown.addOption(status, displayStatus(status, 'movie'));
                    dropdown.setValue(filters.status).onChange(value => {filters.status = value; redraw();});
                });});
                group.addSetting(setting => {setting.setName('Decade').addDropdown(dropdown => {
                    dropdown.addOption('', 'Any decade');
                    for (const decade of seenDecades(deps.rows)) dropdown.addOption(decade, `${decade}s`);
                    dropdown.setValue(filters.decade).onChange(value => {filters.decade = value; redraw();});
                });});
            },
            again: () => {
                const skipped = skippedSeen(deps.rows, marks), items = remaining(), filtered = all();
                const identities = filtered.map(row => ({row, file: row.file, path: row.file.path}));
                const identity = () => {for (const {row, file, path} of identities) if (row.file !== file || file.path !== path || deps.app.vault.getFileByPath(path) !== file) throw Error('Library: the note changed; check again');};
                const validate = () => {if (deps.active?.() === false) throw Error('Library: the sheet closed'); identity();};
                return [
                    ...(skipped.length ? [{text: `Go through ${skipped.length.toLocaleString()} skipped`, items: skipped, mode: 'queue'}] : []),
                    !filtered.length ? {text: 'No matching movies', items: [], disabled: true} : items.length ? {text: `Review ${items.length.toLocaleString()} ${items.length === 1 ? 'movie' : 'movies'}`, items, mode: 'pass'} : {
                        text: `Start again · ${filtered.length.toLocaleString()}`, items: filtered, mode: 'pass',
                        before: async (context): Promise<SheetPreparation | undefined> => {
                            if (!context.active()) return;
                            const undo = await deps.sorted.setMany(identities.map(({path}) => path), SEEN_PASS, false, validate, identity);
                            return {cancel: () => undo.cancel(), undo, complete: guardedUndo => undoToast(`Pass reset · ${filtered.length.toLocaleString()} films`, guardedUndo, 'Undo', {active: () => deps.active?.() !== false})};
                        },
                    },
                ];
            },
        });
        };const now=chunkNow<QuickChunk>('quick-sheet');if(now)open(now);else void loadChunk<QuickChunk>('quick-sheet').then(open).catch(()=>{if(deps.active?.()!==false)new Notice('Library is still loading · try again in a moment');});
    }}];
}
