/*
 * JackMediaServices — session services shared by the media sheets.
 *
 * - queue: writes run in the background, one at a time. The sheet stays
 *   usable; each job supplies the Undo receipt for changes it can safely reverse.
 * - cache: remote responses (TMDB, IGDB, book search) kept in memory and in
 *   this device's localStorage with a time-to-live, so browsing and repeat
 *   searches are instant and phones don't refetch.
 * - index: library rows per medium, built once and rebuilt only after a
 *   note in that medium changes (metadataCache events).
 *
 * Library owns one instance for its lifetime, shared by its Add sheets.
 */
const { existingTitle } = require("./playlist-session");
const CACHE_KEY = "jack.media.cache.v1";
const CACHE_LIMIT = 160;

function searchProblem(provider, error) {
    if (error?.message === "Library: selected TV folder settings changed") return "The TV folder changed. Reopen Add TV.";
    if (error?.code === "credentials") {
        if (provider === "TMDB") return "Check your TMDB key in Library settings.";
        if (provider === "IGDB") return "Check your Twitch client ID and secret in Library settings.";
    }
    return typeof navigator !== "undefined" && navigator.onLine === false
        ? `${provider} is unavailable offline.` : `Couldn’t search ${provider}.`;
}

// Preserve the app's specific folder, identity and recovery instructions. An
// arbitrary transport or filesystem exception is not a message for the picker.
function addProblem(error, fallback) {
    const text = typeof error === "string" ? error : error?.message;
    if (typeof text !== "string" || /https?:\/\/|[\r\n]|(?:token|secret|api[_-]?key)=/iu.test(text)) return fallback;
    if (text === existingTitle) return text;
    if (text === "Library can't add new titles here yet") return "Reopen the playlist to add a new title.";
    if (text === "Wishlist is off. Choose another status or turn on Wishlist in Settings → Library.") return text;
    if (text === "TV provider unavailable" || text === "Library: TV provider unavailable") return "Couldn’t load the show from TMDB. Check the TMDB connection in Library settings.";
    if (text === "Start playing is unavailable") return "Start playing is unavailable. Check the game note.";
    if (text === "Library: tmdb credentials") return "Check your TMDB key in Library settings.";
    if (text === "Library: igdb credentials") return "Check your Twitch client ID and secret in Library settings.";
    if (text.startsWith("Movie Add: notes retained or restoration unverified · ")) {
        return `Some changes may remain. Check ${text.slice(text.indexOf(" · ") + 3)} before continuing.`;
    }
    if (/^Library: (?:tmdb|igdb|openLibrary) (?:credentials|network|http|payload|rate-limit|input|disposed)\b/u.test(text)) return fallback;
    if (/^(?:Library: |Library couldn’t verify |Movie Add: |Book Add: |Game Add: |TV Add: |The theater changed\.|The selected book moved|Choose a title that can be used|Use TMDB to finish|Movie (?:release changed|details changed|provider identity)|Media frontmatter unavailable|TMDB didn't return|IGDB didn't return|Nothing was written\.)/u.test(text)) return text;
    return fallback;
}


/** @template Saved
 * @param {Saved} saved The plugin injects the same saved-search store used by dashboard views.
 * @param {(root: HTMLElement) => (() => void) | undefined} [bindAppearance]
 * @param {(target: HTMLElement, kind: "add" | "log") => void} [pulseSavedReceipt]
 */
function createServices(app, obsidian, saved, bindAppearance, pulseSavedReceipt) {
    const { Notice } = obsidian;

    /* ------------------------------------------------------------ cache */
    const memory = new Map();
    const readStore = () => {
        try { return JSON.parse(window.localStorage.getItem(CACHE_KEY) || "{}"); } catch (_) { return {}; }
    };
    const writeStore = (store) => {
        try {
            const entries = Object.entries(store).sort((a, b) => b[1].at - a[1].at).slice(0, CACHE_LIMIT);
            window.localStorage.setItem(CACHE_KEY, JSON.stringify(Object.fromEntries(entries)));
        } catch (_) {
            // Quota or private mode: memory still works.
        }
    };
    const cache = {
        get(key) {
            const now = Date.now();
            const hit = memory.get(key);
            if (hit && hit.expires > now) return hit.value;
            const stored = readStore()[key];
            if (stored && stored.expires > now) { memory.set(key, stored); return stored.value; }
            return undefined;
        },
        set(key, value, ttlMs = 6 * 3600e3, { persist = true } = {}) {
            const entry = { value, expires: Date.now() + ttlMs, at: Date.now() };
            memory.set(key, entry);
            if (persist) { const store = readStore(); store[key] = entry; writeStore(store); }
            return value;
        },
        has(key) { return cache.get(key) !== undefined; },
        /** Cached fetch: concurrent callers share one request. */
        async wrap(key, ttlMs, fetcher, options) {
            const hit = cache.get(key);
            if (hit !== undefined) return hit;
            if (inflight.has(key)) return inflight.get(key);
            const promise = (async () => cache.set(key, await fetcher(), ttlMs, options))().finally(() => inflight.delete(key));
            inflight.set(key, promise);
            return promise;
        },
        clear() { memory.clear(); try { window.localStorage.removeItem(CACHE_KEY); } catch (_) {} }
    };
    const inflight = new Map();

    /* ------------------------------------------------------------ index */
    const builders = new Map();
    const built = new Map();
    const index = {
        /** rows(medium, folder, build): memoized until a file under `folder` changes. */
        rows(medium, folder, build) {
            builders.set(medium, folder);
            if (!built.has(medium)) {
                const started = performance.now();
                built.set(medium, build());
                index.stats[medium] = Math.round(performance.now() - started);
            }
            return built.get(medium);
        },
        invalidate(path = "") {
            for (const [medium, folder] of builders) if (!path || path.startsWith(folder)) built.delete(medium);
        },
        stats: {}
    };

    /* ------------------------------------------------------------ queue */
    const jobs = [];
    const listeners = new Set();
    let running = null;
    let disposed = false;
    const notify = () => listeners.forEach((listener) => { try { listener(queue.status()); } catch (_) {} });

    // An Add result can outlive its picker. Only the service owns these two kinds of child roots.
    const appearanceReleases = new Set();
    const bindAddChild = (root, marker, notice) => {
        if (disposed || !bindAppearance || !root?.isConnected) return;
        let unbind, observer, win;
        try { unbind = bindAppearance(root); } catch { return; }
        if (!unbind) return;
        const release = () => {
            if (!appearanceReleases.delete(release)) return;
            observer?.disconnect();
            win?.removeEventListener("pagehide", release);
            root.classList.remove(marker);
            try { unbind(); } catch { /* A presentation failure cannot cancel an action or a close. */ }
        };
        appearanceReleases.add(release);
        if (disposed || !root.isConnected) { release(); return; }
        root.classList.add(marker);
        if (notice) {
            // Notice has no dismiss event. Watch just this message and its native host for
            // replacement or removal, including expiry and persistent recovery notices.
            const message = root.parentNode, shell = notice.containerEl ?? message;
            const stack = shell.parentNode, parent = stack?.parentNode, doc = root.ownerDocument;
            win = doc.defaultView;
            const Observer = win?.MutationObserver;
            if (!Observer) { release(); return; }
            win.addEventListener("pagehide", release, { once: true });
            observer = new Observer(() => {
                if (!root.isConnected || root.ownerDocument !== doc || root.parentNode !== message || !shell.contains(root)
                    || shell.parentNode !== stack || stack?.parentNode !== parent) release();
            });
            observer.observe(message, { childList: true });
            if (shell !== message) observer.observe(shell, { childList: true });
            if (stack) observer.observe(stack, { childList: true });
            if (parent && parent !== doc) observer.observe(parent, { childList: true });
        }
        return release;
    };
    const bindTvCompletion = root => bindAddChild(root, "library-add-tv-completion");

    const inline = new Set();
    const toast = (message, actions = [], duration = 7000, sheet, onMessageMounted) => {
        const fragment = document.createDocumentFragment();
        const wrap = fragment.createDiv({ cls: sheet && !duration && !actions.length ? "jp-progress" : "jp-toast" });
        const messageEl = wrap.createSpan({ text: message });
        let notice = null, release, remove, timer, used = false;
        const hide = () => {
            if (used) return;
            used = true;
            inline.delete(hide);
            clearTimeout(timer);
            release?.();
            remove?.();
            notice?.hide();
        };
        actions.forEach(({ text, run }) => {
            const button = wrap.createEl("button", { text });
            button.addEventListener("click", event => {
                event.stopPropagation();
                if (used || (remove && (!wrap.isConnected || disposed))) return;
                hide();
                run();
            });
        });
        if (sheet?.showReceipt && !disposed) {
            const until = Date.now() + duration;
            remove = sheet.showReceipt(wrap, () => {
                if (used) return;
                hide();
                const remaining = until - Date.now();
                // A progress indicator ends with its sheet. A live action
                // keeps only its original lifetime and can be claimed once.
                if (actions.length && !disposed && (!duration || remaining > 0))
                    toast(message, actions, duration ? remaining : 0);
            });
            if (remove) {
                inline.add(hide);
                if (duration || actions.length) release = bindAddChild(wrap, "library-add-toast");
                if (duration) timer = setTimeout(hide, duration);
                return { hide };
            }
        }
        notice = new Notice(fragment, duration);
        release = bindAddChild(wrap, "library-add-toast", notice);
        if (onMessageMounted && messageEl.isConnected) onMessageMounted(messageEl);
        return notice;
    };

    const showScopedMovieRecovery = (recovery, message) => {
        const retry = async () => {
            try {
                await recovery.retry();
                toast("Restored Movie Add changes", [], 3000);
            } catch (error) {
                showScopedMovieRecovery(recovery, error.message);
            }
        };
        const actions = recovery.canRetry() ? [{text: "Retry recovery", run: retry}] : [];
        toast(addProblem(message, "Some changes may remain. Check the movie note before continuing."), actions, 0);
    };

    // A picker can stay open for several saves. Each successful Undo retires only
    // this job's entries, even if the same file was added twice or its path reused.
    const rememberAdded = (sheet, files, kind) => {
        if (!sheet?.added || !files.length) return;
        const added = files.slice();
        sheet.added.push(...added);
        if (kind) sheet.edits?.set(added, kind);
        return () => {
            sheet.edits?.delete(added);
            for (const file of added) {
                const index = sheet.added.lastIndexOf(file);
                if (index >= 0) sheet.added.splice(index, 1);
            }
            if (sheet.modalEl?.isConnected) sheet.picker?.refreshFooter?.();
        };
    };
    const runJob = async (job) => {
        running = job;
        notify();
        const sheet = job.addedTo || job.feedbackTo;
        const report = (message, actions, duration, onMessageMounted) => toast(message, actions, duration, sheet, onMessageMounted);
        const progress = job.quiet ? null : sheet?.receiptArea?.()?.isConnected
            ? report(`${job.label}…`, [], 0) : new Notice(`${job.label}…`, 0);
        let result = { files: [], failures: [] };
        try {
            result = (await job.run()) || result;
        } catch (error) {
            console.error("Library: queued media change failed");
            result = { files: [], failures: [{ message: error?.message || String(error) }], hasPartialWrites: error?.hasPartialWrites === true };
        } finally {
            progress?.hide();
        }
        const recovery = result.scopedMovieRecovery;
        if (disposed || recovery?.ownerClosed()) {
            if (recovery) showScopedMovieRecovery(recovery, result.failures[0].message);
            job.cancel?.();
            return;
        }
        index.invalidate();
        const files = (result.files || []).filter(Boolean);
        const forgetAdded = rememberAdded(job.addedTo, files, job.changeKind || (job.verb === "move" && "move"));
        const failed = result.failures?.length ? result.failures : (!files.length && job.expectFiles !== false ? [{ message: "Nothing was written." }] : []);
        // Book batches can partially succeed. An unassigned failure never
        // authorizes guessing which provider rows were saved.
        const succeeded = job.searchRows?.filter(row => !failed.some(failure => failure.row === row));
        const forgetResults = files.length && succeeded?.length === files.length
            ? sheet?.rememberResults?.(succeeded, job.destination) : undefined;
        const settled = job.done?.({ files, failures: failed, undo: result.undo });
        if (job.silent) {
            try { await settled; }
            catch (_) {
                if (!disposed && files.length === 1) report(`${files[0].basename} added · couldn't finish the next step`, [], 6000);
            }
        }
        if (disposed) return;
        let undoClaimed = false;
        const undo = async () => {
            if (disposed || undoClaimed) return;
            undoClaimed = true;
            if (job.feedbackGroup) job.feedbackGroup.interrupted = true;
            try {
                await result.undo();
            } catch (error) {
                if (disposed) return;
                undoClaimed = false;
                const reason = addProblem(error, "Check the affected notes before trying Undo again.");
                report(`Couldn't undo ${job.title || job.label} · ${reason}`, [{ text: "Retry Undo", run: undo }], 12000);
                return;
            }
            if (disposed) return;
            // Restoration is final. A stale picker cannot turn it into a failed
            // Undo or prevent another listener from seeing the successful change.
            index.invalidate();
            for (const refresh of [forgetAdded, forgetResults, job.undone]) {
                try { refresh?.(); }
                catch { console.error("[jack-media] picker refresh after Undo failed"); }
            }
            report(`Undid ${job.title || job.label}`, [], 3000);
        };
        const undoActions = typeof result.undo === "function" ? [{ text: "Undo", run: undo }] : [];
        if (failed.length) {
            const uncertain = result.hasPartialWrites || failed.some(item => item.retryable === false);
            const reason = addProblem(failed[0]?.message, uncertain
                ? "Some changes may remain. Check the notes before continuing."
                : "Check the selected notes and folder before continuing.");
            const retry = job.retryOnFailure && !files.length && !result.hasPartialWrites;
            const actions = files.length || result.hasPartialWrites ? undoActions : [];
            if (retry) {
                let used = false;
                actions.push({ text: "Retry", run: () => { if (!used) { used = true; queue.enqueue(job); } } });
            }
            const summary = files.length ? `Saved ${files.length === 1 ? "1 item" : `${files.length} items`}. Review the remaining titles.`
                : uncertain ? `Couldn’t confirm changes to ${job.title || job.label}`
                : `Couldn't ${job.verb || "add"} ${job.title || job.label}`;
            const warning = uncertain && !reason.startsWith("Some changes may remain.") ? " · Some changes may remain. Check the notes before continuing." : "";
            const message = summary + " · " + reason + warning;
            report(message, actions, 12000);
        } else if (!job.silent) {
            const path = files[0]?.path;
            const open = files.length === 1 ? [{ text: "Open", run: () => {
                if (disposed || files[0].path !== path || app.vault.getFileByPath(path) !== files[0]) return;
                if (!sheet?.retired && sheet?.modalEl?.isConnected) sheet.close?.();
                return app.workspace.getLeaf(false).openFile(files[0]);
            } }] : [];
            let nativeReceipt;
            report(job.success?.(files) || `${files.length === 1 ? files[0].basename : `${files.length} items`} → ${job.destination}`,
                [...open, ...undoActions], undefined, !sheet && job.pulseReceipt ? message => { nativeReceipt = message; } : undefined);
            // Silent playlist handoffs have their own final membership receipt. A move,
            // partial batch or retired search must never inherit an Add confirmation.
            const kind = result.savedKind ?? job.savedKind;
            if (pulseSavedReceipt && (kind === "add" || kind === "log") && !result.hasPartialWrites
                && files.length > 0 && files.length === job.expectedSaves && result.files.length === files.length) {
                try {
                    const group = job.feedbackGroup;
                    if (group) {
                        group.files.push(...files);
                        group.kind ??= kind;
                        if (group.kind !== kind) group.interrupted = true;
                    }
                    const saved = group?.files ?? files;
                    if (!disposed && (!group || !group.interrupted && saved.length === group.expected) && new Set(saved).size === saved.length
                        && saved.every(file => app.vault.getFileByPath(file.path) === file)) {
                        // A picker can hand off or close as its own save settles.
                        // Never target an unrelated sheet or substitute a floating badge.
                        const target = sheet && !sheet.retired && sheet.modalEl?.isConnected
                            ? sheet.savedReceiptTarget?.(saved)
                            : !sheet && nativeReceipt && job.pulseReceipt?.(nativeReceipt) ? nativeReceipt : undefined;
                        if (target?.isConnected && (!sheet || sheet.modalEl.contains(target)) && !target.closest("[hidden],[inert]")) {
                            const style = target.ownerDocument.defaultView?.getComputedStyle(target);
                            if (style?.display !== "none" && style?.visibility !== "hidden" && style?.visibility !== "collapse")
                                pulseSavedReceipt(target, kind);
                        }
                    }
                } catch { /* Losing the window must not interrupt Undo or the remaining queue. */ }
            }
        }
    };

    const pump = async () => {
        while (!running && jobs.length) {
            try { await runJob(jobs.shift()); }
            finally { running = null; notify(); }
        }
    };

    const queue = {
        /**
         * job: { label, title, destination, verb, run() → { files, failures },
         *        success(files) → string, done(result), undone(), addedTo, quiet, silent, retryOnFailure, expectFiles }
         */
        enqueue(job) { if (disposed) throw new Error("Library: Add Media closed"); jobs.push(job); notify(); pump(); return job; },
        status() { return { running: running ? running.title || running.label : null, pending: jobs.length }; },
        subscribe(listener) { listeners.add(listener); return () => listeners.delete(listener); },
        toast
    };

    /* ------------------------------------------------------------ events */
    const refs = [
        app.metadataCache.on("changed", (file) => index.invalidate(file.path)),
        app.vault.on("delete", (file) => index.invalidate(file.path)),
        app.vault.on("rename", (file, oldPath) => { index.invalidate(file.path); index.invalidate(oldPath); })
    ];
    const dispose = () => {
        disposed = true;
        for (const hide of inline) hide();
        for (const release of appearanceReleases) release();
        for (const job of jobs.splice(0)) job.cancel?.();
        listeners.clear();
        app.metadataCache.offref(refs[0]);
        for (const ref of refs.slice(1)) app.vault.offref(ref);
    };

    return { cache, index, queue, saved, dispose, bindTvCompletion };
}

module.exports = createServices;
module.exports.searchProblem = searchProblem;
module.exports.addProblem = addProblem;
