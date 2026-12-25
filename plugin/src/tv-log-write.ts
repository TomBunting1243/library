import {logPulseFor, type LogPulse} from './log-saved-pulse';
import {reconcileMarkdownGrade} from './markdown-grade';
import {TvLogFeedback} from './undo-feedback';
import type {App, TFile} from 'obsidian';
import {editMediaFrontmatter, splitMediaFrontmatter} from './media-frontmatter';
import type {ProductionPatch} from './production-edits';
import {reviewText} from './review-order';
import {statusMirrors, statusPatch} from './status-change-core';
import {tvDateKeys, replaceLegacyEpisodeGrade, currentEpisodeReview, episodeNoteReview, retireSeasonReview, seasonEpisodeReview, type SeasonReviewValue} from './tv-season-review';
import type {TvLogWriteCapture, TvLogNote, TvLogCapture} from './tv-log-scope';
import {showToast, toastMessage, undoToast} from './undo-toast';

export interface TvLogPatch {note: TvLogNote; patch: ProductionPatch; legacyGrade?: {episode: number; grade: string};}
interface Step {note: TvLogNote; after: string;}
interface DraftRecovery {
    retry(): Promise<{message: string; retryable: boolean}>;
    release(): void;
}
/** The caller may still hold the only copy of a draft after a failed two-note rollback. */
export class TvReviewRecoveryError extends Error {
    takeRetry?: (doc: Document) => DraftRecovery | undefined;
}
interface ReviewTransfer {episode: Step; guide: Step;}
// A row can retire on a successful refresh. Check it only before the forward transform.
type WatchOrigin = Pick<WatchReview, 'current'> | WatchReview;
interface WatchReview {
    text: string;
    current: () => boolean;
    open: (check: () => void, verifyWatch: () => Promise<void>) => Promise<unknown>;
}

const inFlight = new WeakSet<TFile>();
// A generation can outlive Undo. Restoring the same bytes must never revive an older recovery action.
const generations = new WeakMap<TFile, symbol>();
const changed = (path: string) => new TvLogFeedback(`TV logging target changed · ${path}`);
const uncertain = (path: string, cause: unknown) => Object.assign(
    new TvLogFeedback(`could not verify the TV write · ${path}`, {cause}), {uncertainPaths: [path]},
);

// Vault.process can check only its own bytes. Keep the peer's stamp by value across the last read and transform.
function pinPeerStamp({note: {file, path}}: Step) {
    const {ctime, mtime, size} = file.stat;
    return () => {
        const current = file.stat;
        if (current.ctime !== ctime || current.mtime !== mtime || current.size !== size) throw changed(path);
    };
}

async function claim<T>(steps: readonly Step[], action: () => Promise<T>, mode?: 'recovery'): Promise<T> {
    if (steps.some(({note}) => inFlight.has(note.file))) {
        // No transform ran. A retained recovery can safely retry its full preflight later.
        const busy = new TvLogFeedback('a TV logging change is already in progress');
        throw mode === 'recovery' ? Object.assign(busy, {retryableUndo: true}) : busy;
    }
    for (const {note} of steps) inFlight.add(note.file);
    try {return await action();}
    finally {for (const {note} of steps) inFlight.delete(note.file);}
}

/** Keep a date correction byte-local, including quotes, comments and mixed newlines.
 * The ordinary editor still validates the mapping and supplies the required result. */
function preserveWatchDatePair(note: TvLogNote, next: string, validated: string) {
    const {body} = splitMediaFrontmatter(note.before);
    const fields = note.before.slice(0,note.before.length-body.length);
    const result = fields.replace(/^((?:Date Watched|"Date Watched"|'Date Watched'):[ \t]*(['"]?))(\d{4}-\d{2}-\d{2})(?=\2[ \t]*(?:#[^\r\n]*)?\r?$)/mu,
        (line: string, prefix: string, _quote: string, day: string) => day === note.fm['Date Watched'] ? prefix + next : line) + body;
    if (JSON.stringify(splitMediaFrontmatter(result)) !== JSON.stringify(splitMediaFrontmatter(validated))) {
        throw new Error('Check the Date Watched property before changing the date.');
    }
    return result;
}

/** Retire only completion mirrors. Unwatch must not reset a custom status or queue position. */
export function episodeUnwatchedPatch(fm: Record<string, unknown>): ProductionPatch {
    const patch: ProductionPatch = {Completed: false, 'Date Watched': undefined};
    const complete = (value: unknown) => typeof value === 'string' && /^(?:completed?|finished)$/iu.test(value.trim());
    if (complete(fm.Status) || complete(fm.status)) {
        Object.assign(patch, statusMirrors(fm, 'Unwatched', 'tv'));
        if (complete(fm.Status)) patch.Status = 'Unwatched';
    }
    return patch;
}

/** Save uses the current grant. Undo and recovery keep only the original acknowledged note images. */
export async function writeTvLog(app: App, capture: TvLogWriteCapture, items: readonly TvLogPatch[], label: string, viewActive = () => true, review?: WatchOrigin, logged?: LogPulse) {
    const targets = new Set<TFile>();
    const steps: Step[] = items.flatMap(({note, patch, legacyGrade}) => {
        if (!capture.owns(note) || targets.has(note.file)) throw changed(note.path);
        targets.add(note.file);
        const role = note.kind;
        const status = role === 'tv-episode' && patch.Completed === false
            ? episodeUnwatchedPatch(note.fm) : statusPatch(note.fm, 'Completed');
        const dateFields = role === 'tv-show' || role === 'tv-season'
            ? new Set([...tvDateKeys(role, 'started'), ...tvDateKeys(role, 'finished')]) : undefined;
        for (const [key, value] of Object.entries(patch)) {
            if (dateFields?.has(key)) continue;
            if (role !== 'tv-show' && Object.hasOwn(status, key) && JSON.stringify(status[key]) === JSON.stringify(value)) continue;
            if (role === 'tv-season' && (['Rating', 'rating', 'Favorite', 'favorite', 'Date Completed'].includes(key) || /^ep-\d+-(?:watched|rating|favorite)$/u.test(key))) continue;
            if (role === 'tv-episode' && ['Completed', 'Date Watched', 'Rating', 'rating', 'Favorite', 'favorite'].includes(key)) continue;
            throw new Error(`Library: unsupported TV logging field · ${key}`);
        }
        if (legacyGrade && (role !== 'tv-season' || Object.entries(patch).some(([key, value]) =>
            key !== 'ep-' + legacyGrade.episode + '-rating' || value !== undefined))) {
            throw new Error('Library: unsupported legacy TV grade');
        }
        if (note.before.includes('\uFFFD')) throw new Error('Library: exact TV note bytes need review');
        let after = editMediaFrontmatter(note.before, fm => {
            for (const [key, value] of Object.entries(patch)) {
                if (value === undefined) delete fm[key];
                else fm[key] = value;
            }
        });
        if (role === 'tv-episode' && Object.keys(patch).length === 1 && typeof patch['Date Watched'] === 'string'
            && typeof note.fm['Date Watched'] === 'string') after = preserveWatchDatePair(note, patch['Date Watched'], after);
        if (Object.hasOwn(patch, 'Rating') || Object.hasOwn(patch, 'rating')) after = reconcileMarkdownGrade(app, note.before, after, true);
        if (legacyGrade) after = replaceLegacyEpisodeGrade(after, legacyGrade.episode, legacyGrade.grade);
        return note.before === after ? [] : [{note, after}];
    });
    return publish(app, capture, steps, label, viewActive, review, undefined, logged);
}

/** An existing episode owns its prose, otherwise it stays in the selected guide.
 * Only the captured guide can supply or retire a matching inline review. */
export async function writeTvReview(app: App, capture: TvLogCapture, n: number, value: SeasonReviewValue, label: string) {
    const logged = logPulseFor();
    const {season, target} = capture, episode = capture.episodes.find(ep => ep.n === n);
    const note = episode?.note ? capture.episodeNote(episode.note) : undefined;
    if (!episode || (episode.note && !note) || (target !== season && target !== note)) throw changed(target.path);
    capture.checkCurrent();
    const steps: Step[] = [];
    const own = note ? reconcileMarkdownGrade(app, note.before, episodeNoteReview(note.before, value), true) : '';
    let guide = note ? retireSeasonReview(season.before, n) : seasonEpisodeReview(season.before, n, value);
    if (!note && value.favorite !== undefined) {
        guide = editMediaFrontmatter(guide, fm => {fm[`ep-${n}-favorite`] = value.favorite;});
    }
    const expected = note ? reviewText(value.review) : value.review.trim();
    if (currentEpisodeReview(guide, n, own) !== expected.replace(/\r\n/gu, '\n')) throw changed(target.path);
    if (note && own !== note.before) steps.push({note, after: own});
    if (guide !== season.before) steps.push({note: season, after: guide});
    if (steps.some(step => !capture.owns(step.note) || step.note.before.includes('\uFFFD'))) throw changed(target.path);
    // Only this ordered pair can retire a review's sole copy. A grouped Grade edit has independent fields.
    const transfer = steps.length === 2 ? {episode: steps[0], guide: steps[1]} : undefined;
    return publish(app, capture, steps, label, capture.active, undefined, transfer, !episode.watched ? logged : undefined);
}

async function publish(app: App, capture: TvLogWriteCapture, steps: Step[], label: string, viewActive: () => boolean,
    review?: WatchOrigin, transfer?: ReviewTransfer, logged?: LogPulse) {
    const remaining = new Set<Step>(), generation = Symbol();
    let guideGeneration = transfer && generations.get(transfer.guide.note.file);
    let uncertainGuide = false, pendingGuideRestore = false;
    let reportedGuide: Step | undefined;
    let checkEpisodeStamp: (() => void) | undefined;
    // If the Episode was already changed when a Season reply was lost, it is a
    // witness only. An explicit retry can add the review back to the exact Season.
    let changedPeer: {text: string; check: () => void} | undefined;
    function record(step: Step, acknowledged: boolean) {
        generations.set(step.note.file, generation);
        if (step === transfer?.guide) {
            guideGeneration = generation;
            uncertainGuide = !acknowledged;
        }
        // A lost reply expires older actions, but is never a receipt or permission for automatic reversal.
        if (acknowledged) remaining.add(step);
    }
    const checkSave = () => {
        if (!viewActive()) throw new Error('Library: this TV logging action is closed');
        capture.checkCurrent();
    };
    const read = async (note: TvLogNote) => {
        try {return await capture.readOriginal(note);}
        catch {return undefined;} // An unreadable witness cannot authorize a recovery write.
    };
    function checkReceipt(step: Step) {
        capture.checkOriginal(step.note);
        if (!remaining.has(step) || generations.get(step.note.file) !== generation) throw changed(step.note.path);
    }
    function checkEpisode(episode: Step) {
        checkReceipt(episode);
        if (!checkEpisodeStamp) throw changed(episode.note.path);
        checkEpisodeStamp();
    }
    async function rememberChangedPeer({episode, guide}: ReviewTransfer) {
        const episodeStamp = pinPeerStamp(episode), guideStamp = pinPeerStamp(guide);
        const check = () => {
            checkReceipt(episode);
            capture.checkOriginal(guide.note);
            if (generations.get(guide.note.file) !== generation) throw changed(guide.note.path);
            episodeStamp();
        };
        const text = await read(episode.note);
        if (text === undefined || text === episode.after) return;
        check();
        guideStamp();
        changedPeer = {text, check};
    }

    async function reverse(step: Step, check = () => checkReceipt(step)) {
        const {note, after} = step;
        let offered = false;
        try {
            const saved = await app.vault.process(note.file, current => {
                check();
                if (current !== after) throw changed(note.path);
                offered = true;
                return note.before;
            });
            if (!offered || saved !== note.before || await read(note) !== note.before) throw changed(note.path);
        } catch (error) {
            const actual = await read(note);
            if (transfer && !offered) check(); // A peer conflict cannot be retried as a transient failure of this file.
            if (step === transfer?.guide && offered) {
                check();
                // Only our offered restoration, proven by a raw reread, can finish despite a lost reply.
                if (actual === note.before) {
                    remaining.delete(step);
                    return;
                }
                pendingGuideRestore = actual === undefined;
            }
            if ((actual === after || (step === transfer?.guide && actual === undefined)) && generations.get(note.file) === generation) {
                throw Object.assign(new TvLogFeedback(`try Undo again · ${note.path}`, {cause: error}), {retryableUndo: true});
            }
            remaining.delete(step);
            throw uncertain(note.path, error);
        }
        remaining.delete(step);
    }

    /** The Episode may now contain the only review. Never remove it on the strength of a failed Season reply. */
    async function restoreReview({episode, guide}: ReviewTransfer, mode: 'rollback' | 'retry' | 'undo') {
        if (!remaining.has(episode)) return;
        const checkPair = () => {
            if (changedPeer) return changedPeer.check();
            checkEpisode(episode);
            capture.checkOriginal(guide.note);
            if (generations.get(guide.note.file) !== guideGeneration) throw changed(guide.note.path);
        };
        const inspect = async (step: Step) => {
            checkPair();
            const text = await read(step.note);
            checkPair();
            if (text === undefined) throw Object.assign(uncertain(step.note.path, undefined), {retryableUndo: true});
            return text;
        };
        if (uncertainGuide && mode !== 'retry') {
            // Rollback appends this reason to the forward error. A peer conflict can name a different note.
            const suffix = mode === 'rollback' && reportedGuide === guide ? '' : ' · ' + guide.note.path;
            throw new TvLogFeedback('review recovery needs confirmation' + suffix);
        }
        // A failed forward verification can mean a competing edit erased the Episode copy
        // while the acknowledged Season write was finishing. Restore only our exact Season
        // image first. The other author’s Episode must never be a condition for adding prose back.
        if (mode !== 'undo' && remaining.has(guide)) {
            checkReceipt(guide);
            const source = await read(guide.note);
            checkReceipt(guide);
            if (source === guide.after) await reverse(guide);
            else if (source === guide.note.before) remaining.delete(guide);
            else if (source === undefined) throw Object.assign(uncertain(guide.note.path, undefined), {retryableUndo: true});
            else throw changed(guide.note.path);
            // The Season is safe. Retire any authority over an Episode already replaced or edited.
            try {checkEpisode(episode);}
            catch {remaining.delete(episode); return;}
            const copy = await read(episode.note);
            if (copy !== undefined && copy !== episode.after) {remaining.delete(episode); return;}
        }
        // Explicit Undo and recovery of an unacknowledged guide always preflight the pair. Never remove the Episode copy
        // without checking both original handles and verifying the restored guide below.
        if (await inspect(episode) !== (changedPeer?.text ?? episode.after)) throw changed(episode.note.path);
        const source = await inspect(guide);
        if (source === guide.after) {
            if (!remaining.has(guide) && !uncertainGuide) throw changed(guide.note.path);
            pendingGuideRestore = false;
            await reverse(guide, checkPair);
        } else if (source !== guide.note.before || (mode === 'undo' && remaining.has(guide) && !pendingGuideRestore)) {
            throw changed(guide.note.path);
        }
        remaining.delete(guide);
        uncertainGuide = false;
        if (changedPeer) {
            // Never write to the competing author's Episode, even if the Season was restored successfully.
            remaining.delete(episode);
            return;
        }
        // A previous recovery may already have restored the guide. Verify it again, just before reversing the Episode.
        const checkGuideStamp = pinPeerStamp(guide);
        if (await inspect(guide) !== guide.note.before) throw changed(guide.note.path);
        await reverse(episode, () => {checkPair(); checkGuideStamp();});
    }

    async function rollback() {
        if (transfer) return restoreReview(transfer, 'rollback');
        const failed: string[] = [];
        for (const step of [...remaining].reverse()) {
            try {await reverse(step);}
            catch {failed.push(step.note.path);}
        }
        if (failed.length) throw Object.assign(new TvLogFeedback(`TV notes retained or restoration unverified · ${failed.join(', ')}`), {
            retryableUndo: remaining.size > 0, uncertainPaths: failed,
        });
    }
    const recover = () => transfer
        ? claim(steps, () => restoreReview(transfer, 'retry'), 'recovery')
        : claim([...remaining], rollback);

    await claim(steps, async () => {
        checkSave();
        await capture.verify();
        const after = new Map<TvLogNote, string>();
        try {
            for (const step of steps) {
                const {note} = step;
                let offered = false;
                try {
                    const saved = await app.vault.process(note.file, current => {
                        checkSave();
                        if (step === transfer?.guide) checkEpisode(transfer.episode);
                        // A refresh caused by publication can retire this header immediately afterwards.
                        if (review && !review.current()) throw changed(note.path);
                        if (current !== note.before) throw changed(note.path);
                        offered = true;
                        return step.after;
                    });
                    if (!offered || saved !== step.after) throw changed(note.path);
                } catch (error) {
                    if (!offered) throw error;
                    const actual = await read(note);
                    if (actual === note.before) throw error;
                    record(step, false);
                    if (step === transfer?.guide && actual === step.after) {
                        await rememberChangedPeer(transfer);
                    }
                    const failure = uncertain(note.path, error);
                    if (step === transfer?.guide) reportedGuide = step;
                    throw failure;
                }
                record(step, true);
                if (step === transfer?.episode) {
                    checkEpisodeStamp = pinPeerStamp(step);
                    if (await read(note) !== step.after) throw changed(note.path);
                    checkEpisode(step);
                }
                after.set(note, step.after);
            }
            const guideStamp = transfer && pinPeerStamp(transfer.guide);
            await capture.verify(after);
            if (transfer) checkEpisode(transfer.episode);
            guideStamp?.();
            checkSave();
        } catch (error) {
            try {await rollback();}
            catch (failure) {
                // The scope can reject with a peer conflict before the local writer runs.
                // Only reconstruct the location from one of the captured notes.
                const feedback = (cause: unknown) => {
                    const peer = cause instanceof Error && steps.find(({note}) => cause.message === 'Library: TV logging target changed · ' + note.path);
                    return peer ? changed(peer.note.path).feedback : toastMessage(cause, 'Check the TV notes before continuing.');
                };
                const message = `${feedback(error)} · ${feedback(failure)}`;
                if (remaining.size && transfer) {
                    // The mobile sheet can take exclusive ownership of the pending action. A
                    // dismissed sheet returns only an unresolved offer to its original window.
                    const retryable = (error: unknown) => error instanceof Error && 'retryableUndo' in error && error.retryableUndo === true;
                    const offer = (doc?: Document) => {
                        const notice = undoToast(message, async () => {
                            try {await recover();}
                            catch (error) {
                                if (!retryable(error)) notice.hide();
                                throw error;
                            }
                        }, 'Retry recovery', {active: capture.active, recent: false, beside: true, duration: 0, doc});
                        return notice;
                    };
                    const problem = new TvReviewRecoveryError(message, {cause: failure});
                    if (!capture.active()) throw problem;
                    const notice = offer();
                    problem.takeRetry = doc => {
                        const box = notice.host.containerEl;
                        if (!problem.takeRetry || !box?.isConnected || box.ownerDocument !== doc || !capture.active()) return;
                        problem.takeRetry = undefined;
                        notice.hide();
                        let released = false, busy = false, pending = true;
                        const live = () => doc.defaultView && !doc.defaultView.closed && capture.active();
                        const restore = () => {
                            if (released && pending && !busy && live()) {
                                pending = false;
                                offer(doc);
                            }
                        };
                        return {
                            release() {if (!released) {released = true; restore();}},
                            async retry() {
                                if (released || busy || !pending || !live()) return {message: 'Recovery unavailable', retryable: false};
                                busy = true;
                                pending = false;
                                try {
                                    await recover();
                                    return {message: 'Recovery complete. Check both notes.', retryable: false};
                                } catch (error) {
                                    pending = retryable(error);
                                    const reason = feedback(error);
                                    if (released && !pending && live()) showToast(reason, [], {doc, active: capture.active, beside: true});
                                    return {message: reason, retryable: pending};
                                } finally {
                                    busy = false;
                                    restore();
                                }
                            },
                        };
                    };
                    throw problem;
                } else if (remaining.size) undoToast(message, recover, 'Retry recovery', {active: capture.active, recent: false});
                if (transfer) throw new TvReviewRecoveryError(message, {cause: failure});
                throw new Error(message, {cause: failure});
            }
            throw error;
        }
    });

    const undo = () => claim(transfer ? steps : [...remaining], async () => {
        if (transfer) return restoreReview(transfer, 'undo');
        const notes = [...remaining].reverse();
        for (const step of notes) {
            checkReceipt(step);
            if (await capture.readOriginal(step.note) !== step.after) throw changed(step.note.path);
        }
        for (const step of notes) await reverse(step);
    });
    if (remaining.size && review && 'open' in review) {
        // The action belongs to these acknowledged bytes. The original header can already show the next episode.
        const check = () => {
            capture.checkCurrent();
            for (const step of steps) checkReceipt(step);
        };
        const verifyWatch = async () => {
            check();
            await capture.verify(new Map(steps.map(step => [step.note, step.after])));
            check();
        };
        const open = () => {check(); return review.open(check, verifyWatch);};
        const receipt = showToast(label, [{text: 'Undo', run: undo, done: 'Undone'}, {text: review.text, run: open}], {active: capture.active});
        logged?.(receipt);
    } else if (remaining.size) {
        const receipt = undoToast(label, undo, 'Undo', {active: capture.active});
        logged?.(receipt);
    }
    return undo;
}
