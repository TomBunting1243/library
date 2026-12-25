const wishlistChoices = require("./wishlist-choices");
const { searchProblem, addProblem } = require("./JackMediaServices");
const { displayStatus } = require("../../src/display-format.ts");
const { isbnKey, descriptionText } = require("./bookIdentifiers");
const { editionRow, enrichEdition, namedAuthors, readableSubjects, googleVolumeRow, sameGoogleEdition } = require("./bookSearchProvider");
const {canonicalGoogleBooksIdFromUrl, pinnedGoogleBook} = require("../../src/book-provider-identities.ts");
const writeOwnedBooks = require("./bookAddOwned");
const {showGoogleBooksBrand} = require("../../src/google-books-brand.ts");
const {matchedBookLinks} = require("./add-details");

/* Packaged Add Book sheet. Mutations and their Undo are owned by the Book writer. */
const { playlistSession, existingTitle } = require("./playlist-session");

// Keep raw words (including quoted phrases) together. Only the real Lens decides
// which key/value spans are filters, including quoted and comma-separated values.
const quotedWord = /"(?:\\.|[^"\\])*(?:"|\\?$)/u.source;
const filterValue = "(?:" + quotedWord + "|[^\\s,]*)";
const searchParts = new RegExp('([^\\s:"]+:' + filterValue + '(?:\\s*,\\s*' + filterValue + ')*)|' + quotedWord + '|\\S+', "gu");
// Only simplify paired emphasis in preview text. A second pass handles italics inside bold.
function previewDescription(description) {
    const emphasis = /(^|[^\p{L}\p{N}_*\\])(\*{1,2})(?!\s)([^*\r\n]*?[^*\s\\])\2(?![\p{L}\p{N}_*])/gu;
    return String(description || "").replace(/<[^>]+>/gu, "").replace(emphasis, "$1$3").replace(emphasis, "$1$3");
}

function printedTitle(input, parsed, Lens, schema) {
    if (!parsed.tokens.length) return input.trim();
    return input.replace(searchParts, (part, field) =>
        field && Lens.parse(field, schema).tokens.length ? "" : part).trim();
}

function manualBookTitle(input, Lens, schema, Schemas) {
    const parsed = Lens.parse(input, schema);
    // Quotes must not turn an identifier, a link or an empty filter into a title.
    return plainTitle(parsed.text, Lens, schema, Schemas)
        && plainTitle(printedTitle(input, parsed, Lens, schema), Lens, schema, Schemas);
}

function plainTitle(text, Lens, schema, Schemas) {
    if (!text || Schemas.parseMediaLink(text)) return "";
    const prefix = /^-?([\w-]+):/u.exec(text)?.[1];
    if (prefix && (schema.byName.has(Lens.fold(prefix)) || /^(is|has)$/iu.test(prefix))) return "";
    if (/(?:^|\s)(?:[a-z][a-z0-9+.-]*:\/\/|www\.|[\w.-]+\.[a-z]{2,}\/)/iu.test(text)) return "";
    if (/\[\[[^\]]+\]\]|\[[^\]]+\]\([^)]+\)/u.test(text)) return "";
    if (/^(?:https?|ftp|file|mailto|obsidian|isbn(?:-1[03])?|doi|urn|asin|oclc|goodreads|openlibrary|googlebooks|id)\s*:/iu.test(text)) return "";
    if (/^(?:OL\d+[AMW]|10\.\d{4,9}\/\S+|[\w.-]+\.[a-z]{2,})$/iu.test(text)) return "";
    if (/^\d{9,}[\dX]?$/iu.test(text.replace(/[-\s]/gu, ""))) return "";
    return text;
}

async function bookAddLens(tp, options = {}, openScope) {
    try {
        const { app } = tp;
        const pinned = options.playlist?.bookScope;
        if (options.target === "preview" || (options.playlist && !pinned)) throw new Error("Library: choose a production Books playlist");
        const scope = openScope?.(pinned);
        if (!scope) throw new Error("Library: Books folder is not available");
        const playlist = playlistSession(app, options.playlist, "book");
        const Lens = tp.user.JackLens();
        const Schemas = tp.user.MediaLensSchemas();
        const Picker = tp.user.JackPicker();
        const helpers = tp.user.bookHelpers(app);
        const identity = tp.user.bookIdentity();
        let provider;
        const searchProvider = () => provider ??= tp.user.bookSearchProvider(app, tp);
        const services = tp.user.JackMediaServices(tp.obsidian);
        const obsidian = tp.obsidian;
        await services.saved.ready();
        const today = tp.date.now("YYYY-MM-DD");

        const choices = wishlistChoices(scope, "book", () => scope.destinations ?? ["Reading", "Queue", "Backlog", "Index"], services.queue.toast);
        const {destinations} = choices;
        if (options.targetStatus && (playlist || !destinations.includes(options.targetStatus))) {
            try { scope.checkDestination?.(options.targetStatus); }
            catch (error) { new obsidian.Notice(error.message); return null; }
            new obsidian.Notice("Choose an available book status.");
            return null;
        }
        const target = options.targetStatus || "";

        const paths = new WeakMap();
        const bookNotes = () => {
            try {
                const rows = scope.rows();
                for (const row of rows) paths.set(row, row.file.path);
                return rows;
            } catch {
                // A stale picker may still paint. Its actions must pass the scope check.
                return [];
            }
        };
        const statusOf = (row) => String(helpers.getStatus(row.frontmatter) || "").replace(/[*"]/g, "").split("·")[0].trim();
        const title = (row) => helpers.getBookTitle(row.file, row.frontmatter);
        const tone = (status) => ({ Reading: "green", Queue: "blue", Backlog: "orange", Wishlist: "orange", Index: "purple", Completed: "green", "Possible duplicate": "orange" }[status] || "");
        const queryKey = (text, constraints = []) => {
            if (!text.trim() && !constraints.length) return null;
            const books = searchProvider();
            const query = String((books.normalizeQuery ? books.normalizeQuery(text) : text) || "").trim();
            return query.length >= 2 || constraints.some(token => token.values.some(value => value.length >= 2)) ? `books-open-v1:${query.toLowerCase()}:${JSON.stringify(constraints)}` : null;
        };

        const explicitIsbn = query => {
            const text = query.trim();
            const prefix = /^isbn(?:-1[03])?\s*:\s*/iu;
            const code = text.replace(prefix, "").replace(/[-\s]/gu, "").toUpperCase();
            if (!prefix.test(text) && !/^(?:\d{9}[\dX]|97[89]\d{10})$/u.test(code)) return null;
            return isbnKey(code) ? code : "";
        };
        const assertCurrent = current => {if (!current()) throw new Error("Library: Book search is no longer active");};
        const visible = () => {
            const el = sheet?.modalEl;
            if (!el?.isConnected || sheet.retired || sheet.containerEl?.hidden || sheet.containerEl?.inert
                || el.closest("[hidden],[inert],.is-hidden,[aria-hidden='true']")) return false;
            for (let parent = el; parent; parent = parent.parentElement) if (parent.inert || parent.hidden) return false;
            try {scope.check();} catch {return false;}
            return !app.plugins?.getPlugin?.("jack-library")?.disposed;
        };
        const captureSearch = () => {
            const owner = sheet?.picker, revision = owner?.searchRevision, source = sheet?.source;
            return () => visible() && !sheet.step && owner === sheet.picker && revision === owner?.searchRevision && source === sheet.source;
        };
        const displayBrand = source => {
            const host = sheet?.contentEl?.querySelector(".jp-field");
            if (!host || !visible() || sheet.step || sheet.source !== "search") return;
            let mark = host.querySelector(".library-google-books-brand");
            if (source === "googleBooks") {if (!mark) mark = showGoogleBooksBrand(host);}
            else mark?.remove();
        };
        const searchBooks = async (query, constraints = [], opts = {}) => {
            if (opts.current) assertCurrent(opts.current);
            const isbn = explicitIsbn(query);
            if (isbn !== null) {
                displayBrand("openLibrary");
                if (!isbn) return [];
                const provider = tp.user.addProviders?.()?.openLibrary;
                const data = await provider.isbn(isbn);
                if (opts.current) assertCurrent(opts.current);
                const edition = editionRow(data, data?.key, isbn);
                return edition ? [edition] : [];
            }
            const books = searchProvider();
            const response = await books.search(query, { limit: 60, constraints, onSource: displayBrand, ...opts });
            if (opts.current) assertCurrent(opts.current);
            opts.brand?.(response);
            return response.items.map(item => books.toPlaylistItem(item));
        };
        const previewSources = new WeakMap();
        // One vault scan per search, not one per result.
        const annotate = (items) => {
            const records = scope.rows().map(({ file, frontmatter }) => identity.recordFromFile(file, frontmatter));
            return items.map((item) => {
                let existingStatus = "";
                let duplicates = 0;
                let existing = null, links;
                try {
                    const candidate = identity.candidateFromSearchItem(item);
                    const match = writeOwnedBooks.matchScopedBook(candidate, records, identity);
                    if (match.status === "match") {
                        existing = match.record.file || null;
                        const { frontmatter } = match.record;
                        existingStatus = statusOf({ frontmatter }) || "In library";
                        links = matchedBookLinks(item, match, records);
                    } else if (match.status === "ambiguous" || match.status === "conflict") { existingStatus = "Possible duplicate"; duplicates = match.records.length; }
                } catch (_) { /* The writer repeats the duplicate scan against the exact folder. */ }
                const row = { ...item, existingStatus, duplicates, existing };
                if (item.source === "googleBooks") googleReceipts.set(row, {...item, authors: [...item.authors], categories: [...item.categories]});
                if (existing) paths.set(row, existing.path);
                if (links) previewSources.set(row, links);
                return row;
            });
        };

        // Cache only provider responses per sheet. Recheck each selected row
        // against the response so a preview cannot change another row's identity.
        const descriptions = new Map();
        const googleReceipts = new WeakMap();
        const checkRow = row => {
            const selected = googleReceipts.get(row);
            if ((selected || row.source === "googleBooks" || row.googleBooksId) && (!selected || !sameGoogleEdition(row, selected)
                || row.key || row.openLibraryKey || row.openLibraryUrl || row.file || row.manual)) {
                throw new Error("Library: review this Google Books volume again.");
            }
        };
        const enrich = async (row, current) => {
            checkRow(row);
            if (googleReceipts.has(row)) {
                const selected = googleReceipts.get(row);
                if (!selected || !sameGoogleEdition(row, selected)) throw new Error("Library: review this Google Books volume again.");
                if (current) assertCurrent(current);
                const google = tp.user.addProviders?.()?.googleBooks;
                if (!await google?.configured?.()) throw new Error("Link your Google Books key in Library settings.");
                if (current) assertCurrent(current);
                const detail = googleVolumeRow(await google.volume(selected.googleBooksId), selected.googleBooksId);
                if (current) assertCurrent(current);
                if (!sameGoogleEdition(selected, detail)) throw new Error("Library: this Google Books edition changed. Search again.");
                return detail;
            }
            if (!row.firstPublished || !/^\/works\/OL\d+W$/u.test(row.key)) return row;
            const key = row.key;
            const provider = tp.user.addProviders?.()?.openLibrary;
            if (!row.description && !descriptions.has(key) && typeof provider?.details === "function") {
                descriptions.set(key, Promise.resolve().then(() => provider.details(key)).then(work =>
                    work?.key === key && typeof work.title === "string" && work.title.trim()
                        ? { title: work.title, description: descriptionText(work.description) } : null).catch(() => ""));
            }
            const detail = await descriptions.get(key);
            return { ...row, description: row.description || (detail?.title === row.title ? detail.description : "") };
        };
        const preview = async (row) => {
            if (row.file) {
                const fm = row.frontmatter;
                return {
                    book: {saved: true, subjects: Schemas.names(fm.Subjects ?? fm.Genres ?? fm.Categories),
                        progress: fm.Progress, page: fm["Current Page"], started: fm["Date Started"]},
                    subtitle: fm.Subtitle,
                    facts: [["Status", statusOf(row)], ["Author", helpers.getBookAuthor(fm)], [fm.release_date_type === "First published" ? "First published" : "Published", fm["Release Date"] || fm["Publish Year"]], ["Publisher", Schemas.names(fm.Publisher).join(", ")], ["ISBN", fm["ISBN 13"] || fm["ISBN 10"] || fm.ISBN], ["Pages", fm.Pages], ["Progress", Number(fm.Progress) ? `${fm.Progress}%` : ""], ["Finished", fm["Date Completed"] || fm["Date Finished"]]],
                    overview: String(fm.Summary || fm.Description || "")
                };
            }
            const links = previewSources.get(row);
            if (!visible()) return {};
            if (row.source !== "googleBooks") row = await enrich(row);
            return {
                matchedBookLinks: links,
                links: row.source === "googleBooks" ? [{text:"Google Books",url:row.googleBooksUrl}] : [],
                book: {work: row.firstPublished || /^\/works\/OL\d+W$/u.test(row.key), authors: row.authors},
                subtitle: row.subtitle,
                facts: [["In library", row.existingStatus], ["Author", (row.authors || [row.author]).join(", ")], [row.firstPublished ? "First published" : "Published", row.publishedDate || row.publishYear], ["Publisher", row.publisher], ["Pages", row.pages || ""], ["ISBN", row.isbn]],
                overview: previewDescription(row.description),
                people: row.categories || []
            };
        };

        const librarySchema = Schemas.bookLibrarySchema(Lens);
        // Keep the historical parser for manual title safety. Online rows only
        // accept constraints sent to Open Library, never local display filters.
        const legacySearch = Schemas.bookSearchSchema(Lens);
        const fields = Object.fromEntries(Object.entries(legacySearch.fields || {}).filter(([key]) => ["author", "publisher", "category"].includes(key)));
        const searchSchema = { ...legacySearch, fields, byName: new Map([...(legacySearch.byName || [])].filter(([, field]) => Object.hasOwn(fields, field.key))), flags: [], sorts: [], groups: [] };

        const seedFrom = (item) => {
            if (item.manual) return { id: "", title: item.title, authors: [], manual: true };
            const isbn = identity.normalizeIdentifier(item.isbn);
            return {
                source: item.source === "googleBooks" ? "googleBooks" : undefined,
                googleBooksId: item.source === "googleBooks" ? item.googleBooksId : undefined,
                id: item.googleBooksId || item.key || item.isbn13 || item.isbn10 || item.isbn || "",
                title: item.title, subtitle: item.subtitle || undefined, authors: item.authors?.length ? item.authors : (item.author && item.author !== "Unknown Author" ? [item.author] : []),
                firstPublished: item.firstPublished, published: item.publishedDate || (item.publishYear ? String(item.publishYear) : undefined), publisher: item.publisher || undefined,
                pages: item.pages || undefined, isbn10: item.isbn10 || (isbn.length === 10 ? isbn : undefined),
                isbn13: item.isbn13 || (isbn.length === 13 ? isbn : undefined), cover: item.source !== "googleBooks" && item.cover || undefined,
                description: item.source !== "googleBooks" && item.description || undefined, url: item.googleBooksUrl || item.openLibraryUrl || undefined,
                categories: item.categories?.length ? item.categories : undefined, openLibrary: item.key || undefined
            };
        };
        const existing = row => Boolean(row.file || row.existing || row.duplicates);
        const keyOf = row => row.file ? `file:${row.file.path}` : `search:${row.googleBooksId && "google:"+row.googleBooksId || row.key || row.isbn || `${row.title}|${row.author}`}`;
        let sheet = null;
        // Committing a chip rewrites the input with parse().text. Preserve the
        // printed title here too, without changing saved searches or Library.
        const pickerLens = {
            ...Lens,
            parse(input, schema) {
                if (schema !== searchSchema) return Lens.parse(input, schema);
                const parsed = Lens.parse(input, legacySearch);
                return {
                    text: printedTitle(input, parsed, Lens, legacySearch),
                    tokens: parsed.tokens.filter(token => Object.hasOwn(schema.fields, token.key))
                };
            }
        };
        const requests = new WeakMap();
        const settled = new Set();
        const sourceStates = new Map();
        let manualFallback;
        const requestFor = (lens) => {
            if (!requests.has(lens)) {
                const input = String(sheet?.contentEl.querySelector(".jp-input")?.value ?? options.initialSearch ?? lens.text ?? "").trim();
                const title = !playlist ? manualBookTitle(input, Lens, legacySearch, Schemas) : "";
                const text = String(lens.text || "").trim();
                const query = explicitIsbn(input) !== null ? input : title || (/^(?:-?[\w-]+:|(?:mailto:|\w+:\/\/)\S+)$/iu.test(text) ? "" : text);
                requests.set(lens, { title, query, key: queryKey(query, lens.tokens) });
            }
            return requests.get(lens);
        };
        const enqueue = (rows, destination, onDone, captureManualJob) => {
            if (!visible() || sheet.step && !captureManualJob) return false;
            try {
                rows.forEach(checkRow);
                scope.checkDestination?.(destination);
                if (!destinations.includes(destination) || target && target !== destination) {
                    services.queue.toast("Choose an available book status.");
                    return false;
                }
            } catch (error) {
                services.queue.toast(addProblem(error, "Choose an available book status."));
                return false;
            }
            const currentGoogle = rows.some(row => row.source === "googleBooks" || row.pastedGoogleId) ? captureSearch() : undefined;
            if (currentGoogle && !currentGoogle()) return false;
            if (playlist) {
                if (captureManualJob) return false;
                const [row] = rows;
                if (!row || existing(row)) return;
                const job = playlist.job(async (writer, check) => {
                    check();
                    scope.checkDestination?.(destination);
                    const resolved = await enrich(row, currentGoogle);
                    const item = identity.candidateFromSearchItem(resolved);
                    const request = { metadata: seedFrom(resolved), status: destination, finish: { grade: "", date: today } };
                    check();
                    const label = `Added ${row.title}`;
                    const scan = await writer.scan();
                    check();
                    const records = scan.rows.map(({ file, frontmatter }) => identity.recordFromFile(file, frontmatter));
                    if (writeOwnedBooks.matchScopedBook(item, records, identity).status !== "none") throw new Error(existingTitle);
                    const position = destination === "Queue" ? { queuePosition: scan.reserveQueuePosition?.() ?? writeOwnedBooks.nextScopedQueuePosition(scan.rows, helpers) } : {};
                    const verify = await options.playlist.verifyBookPlaylist?.();
                    return writer.add({ ...request, ...position }, label, () => { check(); if (currentGoogle) assertCurrent(currentGoogle); scan.verify(); verify?.(); });
                }, async (file, _active, alreadyClosed, receipt) => {
                    if (googleReceipts.has(row) && (receipt?.file !== file || receipt.path !== file.path || typeof receipt.text !== "string")) {
                        throw new Error("The created Google Books note could not be verified.");
                    }
                    if (!alreadyClosed) sheet.close();
                    if (typeof receipt?.text === "string") await playlist.add(file, receipt);
                    else await playlist.add(file);
                }, () => scope);
                if (job) services.queue.enqueue({ ...job, label: `Adding ${row.title}`, title: row.title, destination, ownedWrites: true });
                return;
            }
            const names = rows.map((row) => (row.file ? title(row) : row.title));
            const targets = rows.map((row) => {
                const file = row.file || row.existing;
                return { row, target: file ? { file, path: paths.get(row) ?? file.path } : null };
            });
            let jobScope = scope;
            try {
                scope.check();
                if (targets.some(({ target }) => target && !scope.includes(target.file, target.path))) {
                    throw new Error("The selected book moved or was replaced.");
                }
                if (captureManualJob) {
                    if (targets.length !== 1 || targets[0].target || targets[0].row.manual !== true) {
                        throw new Error("Review the new manual Book before adding.");
                    }
                    jobScope = captureManualJob();
                }
            } catch (error) {
                services.queue.toast(addProblem(error, "Check the Books folder and select the books again."));
                return false;
            }
            if (captureManualJob && !jobScope) return false;
            services.queue.enqueue({
                addedTo: sheet,
                searchRows: rows,
                label: `Adding ${names.length === 1 ? names[0] : `${names.length} books`}`,
                title: names.length === 1 ? names[0] : `${names.length} books`,
                destination,
                ownedWrites: true,
                run: () => writeOwnedBooks(app, tp, targets, destination, {
                    today, helpers, identity, seedFrom, enrich, scope: jobScope, currentGoogle, checkRow
                }),
                done: ({ files }) => {
                    onDone?.(files);
                    if (!sheet) return;
                    if (sheet.modalEl.isConnected) {
                        if (sheet.source === "local") sheet.picker.setRows(bookNotes());
                        else sheet.picker.refresh();
                    }
                }
            });
            return true;
        };

        // Keep Search mounted, including its chips, selections and any request already in flight.
        // A title typed on this step is never copied back into a provider query.
        let manualTitle, manualDestination;
        let pausedLookup = false;
        let pausedPaste;
        let directOffer = false;
        const openManual = (current) => {
            if (current.step || !current.modalEl.isConnected || current.modalEl.inert) return;
            const picker = current.picker;
            const form = Picker.form(obsidian);
            let destination = manualDestination ?? current.destination;
            let input, path, matches;
            const live = () => current.step === step && step.root.isConnected && !current.modalEl.inert;
            const row = () => ({ title: input.value.trim(), manual: true });
            const update = () => {
                const book = row();
                let enabled = Boolean(book.title);
                try {
                    path.textContent = enabled ? scope.manualPath(seedFrom(book), destination, today) : scope.folderPath;
                } catch {
                    path.textContent = "Choose a title that can be used as a note name.";
                    enabled = false;
                }
                const reviewed = matches?.update(enabled ? path.textContent : "") !== false;
                step.setPrimary(`Add to ${destination.toLowerCase()}`, enabled && reviewed);
            };
            const remember = () => {
                if (!step.root.isConnected || input.disabled) return;
                manualTitle = input.value;
                update();
            };
            picker.input.disabled = true; // Ignore the picker's delayed focus while the step is open.
            const step = current.showStep({
                title: "Add without lookup",
                backText: "Back to search", backHidden: true,
                onBack() {
                    choices.back();
                    if (!current.modalEl.isConnected) return;
                    picker.input.disabled = false;
                    if (pausedLookup) {
                        pausedLookup = false;
                        picker.reload();
                    }
                    const resume = pausedPaste;
                    pausedPaste = undefined;
                    resume?.();
                    if (!current.compact) picker.focus();
                },
                render(body) {
                    const field = form.section(body, "Title").createDiv({ cls: "jp-field" });
                    input = field.createEl("input", { cls: "jp-input", attr: { type: "text", "aria-label": "Title", autocomplete: "off" } });
                    input.value = manualTitle ?? manualBookTitle(picker.input.value.trim(), Lens, legacySearch, Schemas);
                    input.addEventListener("input", remember);
                    if ("manualTitleMatches" in tp.user) {
                        matches = tp.user.manualTitleMatches?.({medium: "book", folderPath: scope.folderPath, check: scope.check})
                            ?.mount(body, {input, active: live, close: () => current.close(), refresh: update});
                    }
                    if (!target) {
                        choices.chips(form, form.section(body, "Add to"), () => destination, value => {
                            if (!step.root.isConnected || input.disabled) return;
                            manualDestination = destination = value;
                            update();
                        }, input);
                    }
                    path = form.section(body, "Save to").createDiv({ attr: { role: "status" } });
                },
                onPrimary() {
                    if (!live() || step.primary.disabled || matches?.confirm(path.textContent) === false) return;
                    const controls = step.root.querySelectorAll("button, input");
                    controls.forEach(control => { control.disabled = true; });
                    const done = (files) => {
                        if (!step.root.isConnected) return;
                        if (files.length) {
                            input.value = "";
                            manualTitle = manualDestination = undefined;
                        }
                        step.root.querySelectorAll("button, input").forEach(control => { control.disabled = false; });
                        update();
                        input.focus();
                    };
                    const book = row();
                    const status = destination;
                    if (!enqueue([book], status, done, () => scope.manualNewAttempt(book.title, status, today, matches?.reviewedFiles() ?? []))) done([]);
                }
            });
            update();
            input.focus();
        };

        /* Links and lists: ISBNs, Goodreads, Open Library, or a list of titles. */
        const prepareLink = async (link, current = captureSearch()) => {
            assertCurrent(current);
            if (link.source === "googlebooks") {
                if (typeof link.id !== "string" || !/^[A-Za-z0-9_-]{1,128}$/u.test(link.id)) return {};
                const google = tp.user.addProviders?.()?.googleBooks;
                if (!await google?.configured?.()) throw new Error("Link your Google Books key in Library settings to import this volume.");
                assertCurrent(current);
                displayBrand("googleBooks");
                const direct = googleVolumeRow(await google.volume(link.id), link.id);
                assertCurrent(current);
                if (!direct || (link.reviewedGoogle && !sameGoogleEdition(link.reviewedGoogle, direct))
                    || (link.title && link.title !== direct.title)
                    || (link.isbn10 && link.isbn10 !== direct.isbn10) || (link.isbn13 && link.isbn13 !== direct.isbn13)) return {};
                return {direct};
            }
            if (link.source === "isbn") {
                return { query: "isbn:" + link.id, matches: () => true };
            }
            if (link.source === "openlibrary") {
                const work = link.id.endsWith("W");
                const key = link.id.startsWith("/") ? link.id : (work ? "/works/" : "/books/") + link.id;
                if (!/^\/(?:works\/OL\d+W|books\/OL\d+M)$/u.test(key)) return {};
                const provider = tp.user.addProviders?.()?.openLibrary;
                const data = await provider?.document?.(key);
                assertCurrent(current);
                if (data?.key !== key || typeof data.title !== "string" || !data.title.trim()) return {};
                if (link.title && data.title.trim() !== link.title.trim()) return {};
                const authors = namedAuthors(link.authors);
                const year = /^\d{4}$/u.test(link.year) ? String(link.year) : "";
                const cover = typeof link.cover === "string" && /^https:\/\/covers\.openlibrary\.org\/b\//u.test(link.cover) ? link.cover : "";
                const categories = readableSubjects(link.categories);
                if (!work) {
                    const edition = editionRow(data, key, link.isbn || undefined);
                    if (!edition || (year && edition.publishYear && edition.publishYear !== year)) return {};
                    if (!link.title) return { direct: await enrichEdition(edition, provider) };
                    const names = edition.authors.length ? edition.authors : authors;
                    return { direct: { ...edition, authors: names, author: names[0] || "Unknown Author",
                        cover: edition.cover || cover, categories: edition.categories.length ? edition.categories : categories } };
                }
                const currentYear = String(data.first_publish_date || "").match(/\b\d{4}\b/u)?.[0];
                if (link.isbn || (year && currentYear && year !== currentYear)) return {};
                const publishedDate = currentYear || year;
                const names = namedAuthors(data.author_name || data.authors);
                const subjects = readableSubjects(data.subjects);
                const image = Array.isArray(data.covers) && data.covers.find(id => Number.isSafeInteger(id) && id > 0);
                const direct = {
                    key, title: data.title.trim(), subtitle: typeof data.subtitle === "string" ? data.subtitle : "",
                    authors: names.length ? names : authors, firstPublished: true,
                    publishedDate, publishYear: publishedDate, description: descriptionText(data.description),
                    categories: subjects.length ? subjects : categories,
                    cover: image ? `https://covers.openlibrary.org/b/id/${image}-M.jpg` : cover,
                    openLibraryUrl: "https://openlibrary.org" + key, source: "openLibrary"
                };
                descriptions.set(key, Promise.resolve({ title: direct.title, description: direct.description }));
                return { direct, findAuthor: !link.title && !direct.authors.length && explicitIsbn(direct.title) === null };
            } else if (link.source === "goodreads") {
                if (!/^\d+$/u.test(link.id)) return {};
                scope.check();
                const cacheKey = `goodreads:${link.id}`;
                // Older versions persisted empty parses for a month. Expire only that failed lookup.
                if (services.cache.get?.(cacheKey) === "") services.cache.set(cacheKey, "", 0);
                const page = await services.cache.wrap(cacheKey, 30 * 24 * 3600e3, async () => {
                    scope.check(); assertCurrent(current);
                    const html = (await obsidian.requestUrl({ url: `https://www.goodreads.com/book/show/${link.id}` })).text;
                    scope.check(); assertCurrent(current);
                    const isbn = html.match(/"isbn(?:13)?"\s*:\s*"(\d{10,13})"/u)?.[1];
                    const query = isbn ? "isbn:" + isbn : (html.match(/<title>([^<|]+?)(?:\s+by\s|\s*\|)/u)?.[1] || "").trim();
                    if (!query) throw new Error("Missing book identity");
                    return query;
                });
                // A title or ISBN anywhere on a Goodreads page might describe a related book.
                return { query: page, matches: () => false };
            }
            return {};
        };
        const followLink = async ({ query, matches, direct, findAuthor }, current = captureSearch()) => {
            assertCurrent(current);
            if (direct) {
                // The verified work remains selectable even if title search omits it.
                if (findAuthor) {
                    const hits = await searchBooks(direct.title, [], {openLibraryOnly:true, current}).catch(() => []);
                    const exact = hits.filter(row => row.key === direct.key && row.title.trim() === direct.title);
                    if (exact.length === 1) {
                        const [hit] = exact;
                        direct.authors = hit.authors;
                        direct.cover ||= hit.cover;
                        if (!direct.categories.length) direct.categories = hit.categories;
                        if (!direct.publishedDate) direct.publishedDate = direct.publishYear = hit.publishYear;
                    }
                }
                direct.author = direct.authors[0] || "Unknown Author";
                const rows = annotate([direct]);
                return { rows, book: rows[0] };
            }
            if (!query) return null;
            let state;
            const rows = annotate(await searchBooks(query, [], {current,brand: response => {
                state = {canTryOpenLibrary:response.canTryOpenLibrary, warnings:response.warnings};
            }}));
            const exact = rows.filter(matches);
            return exact.length === 1 ? { rows: exact, book: exact[0] } : { rows,state };
        };
        const resolveLink = async link => {
            if (link.source === "googlebooks" && !link.reviewedGoogle) return;
            const current = captureSearch();
            return (await followLink(await prepareLink(link,current),current))?.book;
        };
        // An earlier paste can require a second lookup. Resume only on an intentional return to Search.
        const inSearch = (run) => {
            if (!visible()) return;
            if (sheet.step) { pausedPaste = run; return; }
            return run();
        };
        const showLinkedBook = (result) => {
            if (!result?.rows.length) { services.queue.toast("Couldn't find that book", [], 4000); return; }
            const { rows, book } = result;
            if (sheet.source !== "search") { sheet.lensBySource[sheet.source] = sheet.picker.lens; sheet.source = "search"; sheet.render(); }
            displayBrand(rows[0].source);
            sheet.picker.pin(rows);
            if (!book) { services.queue.toast("Check the results and choose a book", [], 4000); return; }
            if (!book.duplicates) sheet.select([book]);
        };
        const validBookLink = (text, link) => {
            if (link.source === "googlebooks") return canonicalGoogleBooksIdFromUrl(text.trim()) === link.id;
            if (link.source !== "openlibrary") return true;
            const path = text.trim().match(/^(?:https?:\/\/)?(?:www\.)?openlibrary\.org\/(works\/OL\d+W|books\/OL\d+M)(?:[/?#]\S*)?$/iu);
            return path?.[1] === (link.id.endsWith("W") ? "works/" : "books/") + link.id;
        };
        let pasteRevision = 0;
        const onPaste = async (text, current) => {
            if (!visible() || sheet.step) return;
            const revision = ++pasteRevision;
            const picker = sheet.picker, searchRevision = picker.searchRevision;
            const source = sheet.source;
            const active = () => visible() && !sheet.step && source === sheet.source && revision === pasteRevision && picker === sheet.picker && picker.searchRevision === searchRevision;
            const legacy = text.trim().match(/^(?:https?:\/\/)?(?:www\.)?books\.google\.com\/books\/?\?[^\s]+$/iu);
            if (legacy) {
                const ids = new URL(/^https?:/iu.test(legacy[0]) ? legacy[0] : "https://" + legacy[0]).searchParams.getAll("id");
                const id = canonicalGoogleBooksIdFromUrl(text.trim());
                if (!id || ids[0] !== id) return services.queue.toast("Check the Google Books volume link.", [], 4000);
                const rows = bookNotes().filter(row => {
                    const pin = pinnedGoogleBook(row.frontmatter);
                    return pin.kind === "google" && pin.id === id;
                });
                if (rows.length > 1) return services.queue.toast("More than one note has this Google Books ID. Review your Books folder.", [], 4000);
                if (rows.length === 1) {
                    rows[0].pastedGoogleId = id;
                    if (sheet.source !== "local") { sheet.lensBySource[sheet.source] = picker.lens; sheet.source = "local"; sheet.render(); }
                    sheet.picker.pin(rows);
                    sheet.select(rows);
                    return;
                }
                try {
                    const prepared = await prepareLink({source:"googlebooks", id}, active);
                    const result = await followLink(prepared, active);
                    if (active()) showLinkedBook(result);
                } catch {if (active()) services.queue.toast("Couldn’t load this Google Books volume. Check your key in Library settings.", [], 4000);}
                return;
            }
            const lines = Schemas.parseBulkLines(text);
            if (lines.length > 1) {
                current.close();
                await app.plugins.getPlugin("jack-library").openListAdd({ medium: "book", text });
                return;
            }
            const link = Schemas.parseMediaLink(text);
            if (!link) return inSearch(() => showLinkedBook(null));
            if (link.medium && link.medium !== "book") { options.switchMedium?.(link.medium, text); return; }
            if (!validBookLink(text, link)) return inSearch(() => showLinkedBook(null));
            const prepared = await prepareLink(link, active).catch(() => ({}));
            return inSearch(async () => {
                if (!active()) return;
                const result = await followLink(prepared, active).catch(error => ({ error }));
                return inSearch(() => {
                    if (!active()) return;
                    const isbn = prepared.query && explicitIsbn(prepared.query);
                    if ((isbn || (prepared.query && (result?.error || result?.state))) && !result?.rows?.length) {
                        if (sheet.source !== "search") { sheet.lensBySource[sheet.source] = picker.lens; sheet.source = "search"; sheet.render(); }
                        if (result?.state) sourceStates.set(queryKey(prepared.query),result.state);
                        sheet.picker.pin([], { text: isbn || prepared.query, error: result?.error });
                        return;
                    }
                    showLinkedBook(result?.error ? null : result);
                });
            });
        };
        const searchItem = (book) => ({
            title: book.title,
            year: book.publishYear || String(book.publishedDate || "").slice(0, 4),
            meta: [book.authors?.length ? book.authors.join(", ") : book.author, book.firstPublished ? "Open Library work" : "", book.pages ? `${book.pages} pages` : "", book.publisher].filter(Boolean).join(" · "),
            metaShort: book.author,
            cover: String(book.cover || "").replace(/^http:/iu, "https:"),
            icon: "book",
            badge: book.existingStatus,
            badgeTone: tone(book.existingStatus)
        });

        // Placeholders render on every keystroke; count the library once.
        const counts = {};
        sheet = Picker.openSheet(app, {
            obsidian: tp.obsidian, Lens: pickerLens,
            id: "book-add",
            title: playlist ? `Add to ${playlist.title}` : options.label || (target ? `Add to ${displayStatus(target, "book").toLowerCase()}` : "Add book"),
            noun: ["book", "books"],
            titleMenu: options.titleMenu,
            compact: options.compact,
            source: String(options.initialMode || "search") === "local" ? "local" : "search",
            initialSearch: options.initialSearch || "",
            destinations,
            destination: playlist ? "Backlog" : target || "Queue",
            lockDestination: Boolean(target),
            secondary: !playlist ? current => current.source === "search" ? {
                text: directOffer && !current.picker?.rows.length ? "Edit title first" : "Add without lookup",
                run: () => openManual(current)
            } : null : undefined,
            multi: playlist ? false : undefined,
            canPick: (row) => playlist && existing(row) ? existingTitle : (row.duplicates
                ? `"${row.title}" matches ${row.duplicates} book${row.duplicates === 1 ? "" : "s"} in your library by title only. Pick it from Library, or add an author to that note first.`
                : true),
            saved: (source) => services.saved.for(`book-add:${source}`),
            onPaste: playlist ? undefined : onPaste,
            swipe: {
                right: { label: displayStatus(target, "book") || "Add", icon: "plus", tone: "blue", run: (row, current) => { const allowed = playlist ? !existing(row) : !row.duplicates; if (allowed) enqueue([row], current.destination); else current.pick(row); } },
                left: { label: "Preview", icon: "eye", tone: "purple", run: (row, current) => current.picker.peek(row) }
            },
            keyOf, tone,
            resultKey: row => row.file || row.manual ? null : row.googleBooksId || row.key || row.isbn
                ? JSON.stringify([row.googleBooksId,row.key, row.isbn]) : row,
            sources: {
                search: {
                    label: "Search",
                    bookSearch: true,
                    schema: searchSchema,
                    view: "list",
                    placeholder: () => "Search books by title, author or ISBN",
                    remote: {
                        delay: 400,
                        key: (lens) => {
                            directOffer = false;
                            const key = requestFor(lens).key;
                            if (!key) displayBrand("openLibrary");
                            return key;
                        },
                        cached: (lens) => services.cache.has(requestFor(lens).key),
                        fetch: async (lens) => {
                            // A debounce that expired in the title step resumes only on Back.
                            if (sheet?.step) { pausedLookup = true; return []; }
                            const { query, key } = requestFor(lens);
                            const current = captureSearch();
                            if (!current()) return [];
                            const openLibraryOnly = manualFallback === key;
                            manualFallback = undefined;
                            sourceStates.delete(key);
                            const brand = response => {
                                if (!current()) return;
                                sourceStates.set(key,{canTryOpenLibrary:response.canTryOpenLibrary,warnings:response.warnings});
                                if (response.warnings?.length) services.queue.toast(response.warnings[0] + " Showing Open Library results.", [], 4000);
                            };
                            try { return annotate(await searchBooks(query, lens.tokens,{current,brand,openLibraryOnly})); }
                            finally { if (key && current()) settled.add(key); }
                        }
                    },
                    item: searchItem,
                    preview,
                    empty: ({ lens, error, retry, total, busy }) => {
                        const { title, key } = requestFor(lens);
                        const text = !busy && total === 0 && settled.has(key) ? title : "";
                        directOffer = Boolean(text);
                        const manual = text ? [{ text: "Add without lookup…", onClick: (event) => {
                            const button = event.currentTarget;
                            if (!button.isConnected || button.disabled || sheet.step || sheet.modalEl.inert) return;
                            button.disabled = true;
                            const destination = sheet.destination;
                            if (!enqueue([{ title: text, manual: true }], destination, undefined, () => scope.manualNewAttempt(text, destination, today))) button.disabled = false;
                        } }] : [];
                        const state = sourceStates.get(key);
                        const other = state?.canTryOpenLibrary || error?.provider === "googleBooks" && !["disposed","busy"].includes(error.code);
                        const fallback = other ? [{text:"Search Open Library",onClick:event => {
                            if (!event.currentTarget.isConnected || !visible() || sheet.step || sheet.source !== "search"
                                || requestFor(sheet.picker.lens).key !== key) return;
                            manualFallback = key; retry();
                        }}] : [];
                        if (error) return { icon: "wifi-off", title: error?.provider === "googleBooks" && error.code === "credentials"
                            ? "Check your Google Books key in Library settings." : searchProblem(error?.provider === "googleBooks" ? "Google Books" : "Open Library", error),
                            actions: [{ text: "Try again", onClick: retry }, ...fallback, ...manual] };
                        if (!key) return { icon: "book-open", title: "Search books" };
                        return { icon: "book", title: state?.warnings?.length ? "No Open Library matches. Google Books was unavailable." : "No books match", actions: [...fallback,...manual] };
                    }
                },
                local: {
                    label: "Library",
                    schema: librarySchema,
                    view: "list",
                    lens: { text: options.initialSearch || "", tokens: target ? [{ key: "status", negate: true, op: "is", values: [target] }] : [] },
                    facets: ["status", "author", "genre", "decade", "playlist"],
                    flags: ["favorite", "started", "reviewed", "highlights"],
                    placeholder: () => `Search ${(counts.book ??= bookNotes().length)} books`,
                    rows: bookNotes,
                    preview,
                    item: (row) => {
                        const fm = row.frontmatter;
                        const status = statusOf(row);
                        return {
                            title: title(row),
                            year: String(fm["Publish Year"] || fm["Release Date"] || "").slice(0, 4),
                            meta: [helpers.getBookAuthor(fm), fm.Pages ? `${fm.Pages} pages` : ""].filter(Boolean).join(" · "),
                            metaShort: helpers.getBookAuthor(fm),
                            // Some legacy covers are stored as http:, which the app blocks.
                            cover: String(helpers.coverToSrc(helpers.getCoverPath(fm)) || "").replace(/^http:/iu, "https:"),
                            icon: "book",
                            badge: status,
                            badgeTone: tone(status)
                        };
                    },
                    empty: ({ lens, clear }) => ({ icon: "book", title: "No books match", actions: lens.tokens.length ? [{ text: "Clear filters", onClick: clear }] : [] })
                }
            },
            commit: async (rows, destination) => {
                if (playlist && (playlist.submitted || rows.some(existing))) return { handedOff: true };
                if (playlist && rows.length !== 1) { new obsidian.Notice("Add one title at a time"); return { handedOff: true }; }
                const queued = enqueue(rows, destination);
                return { queued: queued !== false };
            }
        });
        choices.attach(sheet);
        if (playlist) playlist.attach(sheet, { keyOf, existing, resolve: resolveLink, source: "search", toast: services.queue.toast });
        else if (options.pasted) window.setTimeout(() => inSearch(() => onPaste(options.pasted, sheet)), 60);
        return sheet;
    } catch (error) {
        console.error("Library: Add book failed");
        new tp.obsidian.Notice(error?.message === "Library: choose a production Books playlist"
            ? "Choose a playlist in your Books folder to add a book."
            : "Couldn’t open Add book. Check the Books folder in Library settings.");
        return null;
    }
}

module.exports = bookAddLens;
