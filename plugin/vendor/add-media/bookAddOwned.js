"use strict";

const {pinnedGoogleBook,bookIdentityConflict,bookProviderIdentities} = require("../../src/book-provider-identities.ts");
const { applyBookMove, duplicateReviewError } = require("./book-metadata");
const sameFile = (app, { file, path }) => file && file.path === path && app.vault.getFileByPath(path) === file;
const messageOf = (error) => error instanceof Error ? error.message : String(error);

async function assertImage(app, image) {
    if (!sameFile(app, image) || (await app.vault.adapter.read(image.path)) !== image.after || !sameFile(app, image)) {
        throw new Error("Library: newer edits prevent Undo");
    }
}

const PROVIDER_IDS = ["googleBooksId", "openLibraryKey", "readwiseBookId"];
const isbnValues = book => [book.isbn10, book.isbn13, book.isbn].filter(Boolean);

function matchScopedBook(item, records, identity) {
    const match = identity.matchCandidate(item, records);
    if (match.status !== "match") return match;

    if (item.source === "googleBooks") {
        const fm = match.record.frontmatter || {};
        const owner = pinnedGoogleBook(fm);
        if (owner.kind !== "google" || owner.id !== item.googleBooksId || bookIdentityConflict(bookProviderIdentities(fm),
            bookProviderIdentities({"Google Books ID":item.googleBooksId,"ISBN 10":item.isbn10,"ISBN 13":item.isbn13}))) {
            return {status:"conflict",reason:"the selected volume does not own the matched note",records:[match.record]};
        }
    }
    // A higher-priority ID must not mask another ID pointing at a different note.
    const isbns = isbnValues(item);
    const peers = records.filter(record => record !== match.record && (
        PROVIDER_IDS.some(key => item[key] && item[key] === record[key])
        || isbnValues(record).some(isbn => isbns.includes(isbn))
    ));
    if (peers.length) return { status: "conflict", reason: "provider IDs or ISBNs identify different books", records: [match.record, ...peers] };

    // Title and author alone cannot replace an existing edition's positive identity.
    const matchedIsbns = isbnValues(match.record);
    const isbnConflict = isbns.some(isbn => matchedIsbns.some(existing => existing.length === isbn.length)
        && !matchedIsbns.includes(isbn));
    if (isbnConflict || PROVIDER_IDS.some(key => item[key] && match.record[key] && item[key] !== match.record[key])) {
        return { status: "conflict", reason: "the matching note has different provider IDs or ISBNs", records: [match.record] };
    }
    return match;
}

function nextScopedQueuePosition(rows, helpers) {
    let highest = 0;
    for (const { frontmatter } of rows) {
        if (helpers.normalizeStatus(helpers.getStatus(frontmatter)) !== "Queue") continue;
        const position = Number(frontmatter["Queue Position"]);
        if (Number.isSafeInteger(position) && position > highest) highest = position;
    }
    if (highest === Number.MAX_SAFE_INTEGER) throw new Error("Library: Book queue positions need review");
    return highest + 1;
}

async function writeOwnedBooks(app, tp, targets, destination, { today, helpers, identity, seedFrom, enrich, scope, currentGoogle, checkRow }) {
    const files = [], failures = [], effects = [], savedPaths = new Set(), savedSearchRecords = [];
    const ownership = tp.user.bookAddOwnership;
    const { splitMediaFrontmatter } = ownership;
    const plugin = app.plugins?.getPlugin?.("jack-library");
    const checkActive = () => {
        if (plugin?.disposed || currentGoogle && !currentGoogle()) throw new Error("Library: Add Book is closed");
    };
    for (const { row: selected, target } of targets) {
        let row = selected;
        const steps = [];
        let uncertain = false;
        const label = `Added ${row.title || row.file?.basename}`;
        try {
            checkActive();
            checkRow?.(row);
            scope.check();
            const manual = row.manual;
            let item = row.file || manual ? null : identity.candidateFromSearchItem(row);
            const scan = (item || manual || destination === "Queue")
                ? await scope.scan(Boolean(item && !target), currentGoogle ? checkActive : undefined) : null;
            const verify = scan?.verify;
            const queuePosition = destination === "Queue"
                ? scan.reserveQueuePosition?.() ?? nextScopedQueuePosition(scan.rows, helpers) : null;
            let plannedTarget = target;
            if (item) {
                if (identity.matchCandidate(item, savedSearchRecords).status !== "none") {
                    throw new Error("Library: this book was already added");
                }
                const match = matchScopedBook(item, scan.rows.map(({ file, frontmatter }) => identity.recordFromFile(file, frontmatter)), identity);
                if (match.status === "ambiguous" || match.status === "conflict") throw duplicateReviewError(item, match);
                const file = match.status === "match" ? match.record.file : null;
                if (target && file !== target.file) throw new Error("Library: the matched book changed; search again");
                if (file && !target) plannedTarget = { file, path: file.path };
            }

            // Resolve one new title at a time. A newly returned ISBN or author
            // must not turn a requested creation into a silent status change.
            if (item && ((!plannedTarget && row.firstPublished) || row.googleBooksId) && enrich) {
                row = await enrich(row, currentGoogle);
                checkActive();
                scope.check();
                verify?.();
                item = identity.candidateFromSearchItem(row);
                const match = matchScopedBook(item, scan.rows.map(({ file, frontmatter }) => identity.recordFromFile(file, frontmatter)), identity);
                if ((plannedTarget ? match.status !== "match" || match.record.file !== plannedTarget.file : match.status !== "none") || identity.matchCandidate(item, savedSearchRecords).status !== "none") {
                    throw new Error("Library: the selected edition matches an existing book. Review it in Library.");
                }
            }

            let file;
            if (plannedTarget) {
                const { file: existing, path } = plannedTarget;
                const admitted = scope.includes(existing, path);
                if (!admitted || !sameFile(app, plannedTarget) || savedPaths.has(path)) {
                    throw new Error("Library: the book moved, was replaced, or was already added");
                }
                const before = await scope.read(existing, path);
                const fm = /^\uFEFF?---\r?\n/u.test(before) ? splitMediaFrontmatter(before).fm : {};
                if (!scope.isBook(fm)) throw new Error("Library: this is no longer a book note");
                if (row.pastedGoogleId) {
                    const now = pinnedGoogleBook(fm);
                    if (now.kind !== "google" || now.id !== row.pastedGoogleId) throw new Error("Library: this Google Books link no longer identifies the selected note.");
                }
                let appliedItem = item;
                if (item) {
                    const records = [identity.recordFromFile(existing, fm)];
                    const match = matchScopedBook(item, records, identity);
                    if (match.status !== "match") throw new Error("Library: the matched book changed; search again");
                    const hasAuthor = ["Author", "author", "Authors", "authors"].some(key => identity.normalizeList(fm[key]).length);
                    appliedItem = { ...item, author: hasAuthor ? "" : item.authors[0] ?? "" };
                }
                const previous = fm.Status ?? fm.status;
                scope.checkDestination?.(destination, previous);
                scope.checkMove(before, destination, today);
                for (const key of ["Queue Position", "Backlog Position"]) {
                    if (key === "Backlog Position" && destination === "Backlog") continue;
                    const value = fm[key];
                    if (value == null || value === "") continue;
                    const numeric = typeof value === "number" || typeof value === "string" && /^\d+(?:\.\d+)?$/u.test(value.trim());
                    if (!numeric || !Number.isFinite(Number(value)) || Number(value) <= 0 || Number(value) > Number.MAX_SAFE_INTEGER) {
                        throw new Error("Library: check " + key + " before changing this book.");
                    }
                }
                const mirrors = ownership.statusMirrors(fm, destination, "book");
                const after = ownership.editMediaFrontmatter(before, fm => {
                    const readwiseKeys = ["Readwise Book ID", "Readwise Search Title", "Readwise Sync Status", "Readwise Checked At"];
                    const prior = new Map(readwiseKeys.filter(key => Object.hasOwn(fm, key)).map(key => [key, fm[key]]));
                    applyBookMove(fm, appliedItem, destination, today, queuePosition, helpers, identity);
                    Object.assign(fm, mirrors);
                    if (destination !== "Backlog") delete fm["Backlog Position"];
                    for (const key of readwiseKeys) {
                        if (prior.has(key)) fm[key] = prior.get(key);
                        else delete fm[key];
                    }
                });
                const undo = await scope.replace({ ...plannedTarget, before, after }, label, verify, currentGoogle ? checkActive : undefined);
                const image = { ...plannedTarget, after };
                steps.push({ image, preflight: undo.preflight, undo });
                file = existing;
            } else {
                checkActive();
                const request = { metadata: seedFrom({ ...row, ...item }), status: destination, finish: { grade: "", date: today } };
                if (destination === "Queue") request.queuePosition = queuePosition;
                const result = await scope.add(request, label, verify);
                uncertain = true;
                if (typeof result.undo !== "function") throw new Error("Library: no creation Undo was returned");
                steps.push({image: result.image, preflight: result.preflight, undo: result.undo});
                file = result.files[0];
                if (!file) throw new Error("Library: no created book was returned");
                uncertain = false;
            }
            if (item) {
                const fm = identity.applyCanonicalSchema({ Author: item.authors, "Publish Year": item.publishYear }, item);
                savedSearchRecords.push(identity.recordFromFile(file, fm));
            }
            savedPaths.add(file.path);
            effects.push(...steps);
            files.push(file);
        } catch (error) {
            if (error?.hasPartialWrites === true) uncertain = true;
            const messages = [messageOf(error)];
            for (const step of steps.reverse()) {
                try { await step.undo(); }
                catch (failure) {
                    uncertain = true;
                    effects.push(step);
                    messages.push(messageOf(failure));
                }
            }
            if (uncertain) messages.push("A write may have landed. Check the notes before adding again.");
            failures.push({ row, message: messages.join(" · "), retryable: !uncertain });
        }
    }

    let undoing = false;
    const undo = effects.length ? async () => {
        if (plugin?.disposed) throw new Error("Library: Add Book is closed");
        if (undoing) throw new Error("Library: Undo is already running");
        undoing = true;
        try {
            const lastSteps = new Map(effects.filter((step) => step.image).map((step) => [step.image.path, step]));
            for (const step of lastSteps.values()) {
                if (step.preflight) await step.preflight();
                else await assertImage(app, step.image);
            }
            while (effects.length) {
                await effects.at(-1).undo();
                effects.pop();
            }
        } finally { undoing = false; }
    } : undefined;
    return { files, failures, undo, hasPartialWrites: Boolean(undo && !files.length) };
}

module.exports = writeOwnedBooks;
module.exports.matchScopedBook = matchScopedBook;
module.exports.nextScopedQueuePosition = nextScopedQueuePosition;
