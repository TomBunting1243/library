// A playlist handoff owns one creation across repeat clicks and queue retries.
"use strict";

const existingTitle = "Already in Library · add it from the playlist's search";
const unavailable = "Library can't add new titles here yet";

function playlistSession(app, options, medium) {
    if (!options) return null;
    const runtime = app.plugins?.getPlugin?.("jack-library");
    let disposed = false, submitted = false, sheetClosed = false;
    runtime?.register?.(() => { disposed = true; });
    const active = () => !disposed && Boolean(runtime) && !runtime.disposed && app.plugins?.getPlugin?.("jack-library") === runtime;
    const check = () => { if (!active()) throw new Error(unavailable); };

    function job(create, onCreated, writerFromScope) {
        if (submitted) return null;
        submitted = true;
        const checkWriting = () => {
            check();
            if (writerFromScope && sheetClosed) throw new Error(unavailable);
        };
        const writer = Promise.resolve().then(() => { checkWriting(); return writerFromScope ? writerFromScope() : runtime.productionAdd?.(medium); });
        writer.catch(() => {}); // A queued promise may settle before the job runs.
        let pending, receipt, delivered = false;
        return {
            silent: true,
            retryOnFailure: true,
            run() {
                if (pending) return pending;
                pending = Promise.resolve().then(async () => {
                    checkWriting();
                    const creator = await writer;
                    checkWriting();
                    if (!creator) throw new Error(unavailable);
                    const result = await create(creator, checkWriting);
                    const file = result?.files?.[0];
                    if (file) receipt = { file, path: result.createdPath ?? file.path, ...(result.createdText !== undefined ? { text: result.createdText } : {}) };
                    return result;
                });
                const reset = () => { pending = undefined; };
                pending.then(value => {
                    if (!value?.files?.length && !value?.hasPartialWrites) reset();
                }, error => { if (!error?.hasPartialWrites) reset(); });
                return pending;
            },
            async done({ files, failures }) {
                if (delivered || failures.length || files.length !== 1) return;
                delivered = true;
                if (!active()) return;
                if (writerFromScope && !receipt) throw new Error("The created note could not be verified");
                const file = files[0];
                if (receipt && (receipt.file !== file || receipt.path !== file.path || app.vault.getFileByPath(receipt.path) !== file)) {
                    throw new Error("The created note moved or was replaced");
                }
                await onCreated(file, active, sheetClosed, receipt);
            }
        };
    }

    function attach(sheet, { keyOf, existing, resolve, source, toast }) {
        const select = sheet.select.bind(sheet), pick = sheet.pick.bind(sheet);
        let selectionChanged = false;
        sheet.select = rows => {
            if (rows.length && existing(rows[0])) { pick(rows[0]); return; }
            selectionChanged = true;
            sheet.selected.clear();
            select(rows.slice(0, 1));
        };
        sheet.pick = row => {
            const key = keyOf(row), wasSelected = sheet.selected.has(key);
            if (!existing(row)) for (const other of sheet.selected.keys()) if (other !== key) sheet.selected.delete(other);
            pick(row);
            if (sheet.selected.has(key) !== wasSelected) selectionChanged = true;
        };
        const win = sheet.modalEl.ownerDocument.defaultView || window;
        const close = sheet.close.bind(sheet);
        let timer, closed = false;
        const current = () => !closed && active() && sheet.modalEl.isConnected
            && (medium !== "book" || require("../../src/google-list-display.ts").bookSheetVisible(sheet.modalEl, sheet.containerEl));
        const preselect = async () => {
            if (selectionChanged || !current()) return;
            const row = await resolve(options.pick).catch(() => null);
            if (selectionChanged || !current()) return;
            if (!row || row.switchTo) { toast("Couldn't find that title", [], 4000); return; }
            if (existing(row)) { pick(row); return; }
            if (sheet.source !== source) {
                sheet.lensBySource[sheet.source] = sheet.picker.lens;
                sheet.source = source;
                sheet.render();
            }
            sheet.picker.pin([row]);
            select([row]);
        };
        const attached = () => {
            if (!current() || timer !== undefined) return;
            observer.disconnect();
            timer = win.setTimeout(preselect, 60);
        };
        const observer = new win.MutationObserver(attached);
        observer.observe(sheet.modalEl.ownerDocument.body, { childList: true, subtree: true });
        sheet.close = () => { closed = true; sheetClosed = true; observer.disconnect(); win.clearTimeout(timer); close(); };
        attached();
    }

    return { get submitted() { return submitted; }, title: options.title, add: options.added, job, attach };
}

module.exports = { playlistSession, existingTitle };
