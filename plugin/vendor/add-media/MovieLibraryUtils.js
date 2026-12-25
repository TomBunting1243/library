const {statusMirrors} = require("../../src/status-change-core.ts");
const MOVIE_PATH = "Library/Movies";
const ROOT_DASHBOARD_PATH = `${MOVIE_PATH}/Movies.md`;
const DASHBOARDS_PATH = `${MOVIE_PATH}/Dashboards`;
const PLAYLISTS_PATH = `${MOVIE_PATH}/Playlists`;

function getPath(input) {
    if (!input) return "";
    if (typeof input === "string") return input;
    if (typeof input.path === "string") return input.path;
    return "";
}

function isMovieDashboardPath(path) {
    const normalizedPath = String(path || "").trim();
    if (!normalizedPath) return false;

    return normalizedPath === ROOT_DASHBOARD_PATH || normalizedPath.startsWith(`${DASHBOARDS_PATH}/`);
}

function isMovieLibraryNote(app, file, options = {}) {
    const {
        includeDashboards = false,
        includePlaylists = false
    } = options;

    if (!file || file.extension !== "md" || file.name?.toLowerCase() === "resume_session.md") return false;

    const path = getPath(file);
    if (!path.startsWith(`${MOVIE_PATH}/`)) return false;
    if (!includePlaylists && path.startsWith(`${PLAYLISTS_PATH}/`)) return false;
    if (!includePlaylists) {
        const frontmatter = app.metadataCache.getFileCache(file)?.frontmatter || {};
        const type = String(frontmatter.Type || frontmatter.type || "").trim().toLowerCase();
        if (type === "playlist" || type === "academy awards") return false;
    }
    if (!includeDashboards && isMovieDashboardPath(path)) return false;

    return true;
}

function getMovieLibraryFiles(app, options = {}) {
    return app.vault.getMarkdownFiles().filter((file) => isMovieLibraryNote(app, file, options));
}

function toDisplayText(value) {
    const values = Array.isArray(value) ? value : [value];
    return values
        .map((item) => String(item || "").trim())
        .filter(Boolean)
        .map((item) => {
            const match = item.match(/^\[\[(.*)\]\]$/u);
            if (!match) return item;
            const parts = match[1].split("|");
            return String(parts[parts.length - 1] || "").trim();
        })
        .filter(Boolean)
        .join(", ");
}

function buildMovieLibraryIndex(app, files = getMovieLibraryFiles(app)) {
    const entries = [];
    const byTmdbId = new Map();
    const byImdbId = new Map();
    const byTitle = new Map();

    for (const file of files) {
        const fm = app.metadataCache.getFileCache(file)?.frontmatter || {};
        const tmdbId = String(fm.tmdb_id || fm.TMDBId || fm["TMDB ID"] || fm["TMDB Id"] || "").trim();
        const imdbId = String(fm.imdb_id || fm.IMDBId || fm["IMDB ID"] || "").trim();
        const title = String(fm.Title || file.basename.replace(/\s*\(\d{4}\)\s*$/, "") || "").trim().toLowerCase();

        const entry = {
            file,
            frontmatter: fm,
            status: fm.Status,
            title: String(fm.Title || file.basename.replace(/\s*\(\d{4}\)\s*$/, "") || "").trim(),
            year: fm.Year || "",
            director: toDisplayText(fm.Director),
            genres: String(fm.Genres || "")
                .split(",")
                .map((genre) => genre.trim())
                .filter(Boolean),
            posterUrl: fm.Cover || fm.poster_url || "",
            playlists: Array.isArray(fm.Playlists) ? fm.Playlists : (fm.Playlists ? [fm.Playlists] : [])
        };
        entries.push(entry);
        if (tmdbId) byTmdbId.set(tmdbId, entry);
        if (imdbId) byImdbId.set(imdbId, entry);
        if (title) byTitle.set(title, entry);
    }

    return { entries, byTmdbId, byImdbId, byTitle };
}

function findExistingMovieMatch(details, libraryIndex) {
    if (!details || !libraryIndex) return null;

    const tmdbId = String(details.id || details.tmdb_id || details.TMDBId || details["TMDB ID"] || details["TMDB Id"] || "").trim();
    if (tmdbId && libraryIndex.byTmdbId.has(tmdbId)) {
        return libraryIndex.byTmdbId.get(tmdbId);
    }

    const imdbId = String(details.imdb_id || details.IMDBId || details["IMDB ID"] || "").trim();
    if (imdbId && libraryIndex.byImdbId.has(imdbId)) {
        return libraryIndex.byImdbId.get(imdbId);
    }

    const title = String(details.title || details.name || details.Title || "").trim().toLowerCase();
    if (title && libraryIndex.byTitle.has(title)) {
        return libraryIndex.byTitle.get(title);
    }

    return null;
}

function getNextQueuePosition(app) {
    let maxPosition = 0;

    for (const file of getMovieLibraryFiles(app)) {
        const fm = app.metadataCache.getFileCache(file)?.frontmatter || {};
        if (String(fm.Status || "").trim() !== "Queue") continue;

        const value = Number(fm["Queue Position"]);
        if (Number.isFinite(value) && value > maxPosition) {
            maxPosition = value;
        }
    }
    return maxPosition + 1;
}

function assignQueuePosition(app, frontmatter, targetStatus, queueRef) {
    if (targetStatus === "Queue") {
        const current = Number(frontmatter["Queue Position"]);
        if (Number.isFinite(current) && current > 0) return current;

        let nextPosition = null;
        if (queueRef && typeof queueRef === "object" && Number.isFinite(queueRef.value)) {
            nextPosition = Number(queueRef.value);
            queueRef.value = nextPosition + 1;
        } else if (Number.isFinite(Number(queueRef)) && Number(queueRef) > 0) {
            nextPosition = Number(queueRef);
        } else {
            nextPosition = getNextQueuePosition(app);
        }

        frontmatter["Queue Position"] = nextPosition;
        return nextPosition;
    }

    if (frontmatter["Queue Position"] !== undefined) {
        delete frontmatter["Queue Position"];
    }
    return null;
}

function annotateTMDBResults(results, libraryIndex) {
    return results.map((result) => {
        const match = findExistingMovieMatch(result, libraryIndex);
        return {
            ...result,
            existingMatch: match || null,
            existingStatus: match?.status || ""
        };
    });
}

function getPlaylistDisplayName(value) {
    const raw = String(value || "").trim();
    const aliasMatch = raw.match(/\|([^\]]+)\]\]$/);
    if (aliasMatch) return aliasMatch[1].trim();

    const linkMatch = raw.match(/^\[\[([^\]]+)\]\]$/);
    const text = linkMatch ? linkMatch[1] : raw;
    return text.split("/").pop().trim();
}

function normalizeMoviePlaylists(value) {
    return (Array.isArray(value) ? value : value ? [value] : [])
        .map((item) => String(item || "").trim())
        .filter(Boolean);
}

function playlistValuesMatch(left, right) {
    const leftRaw = String(left || "").trim();
    const rightRaw = String(right || "").trim();
    if (!leftRaw || !rightRaw) return false;
    if (leftRaw === rightRaw) return true;
    return getPlaylistDisplayName(leftRaw) === getPlaylistDisplayName(rightRaw);
}

function applySelectionProperties(app, frontmatter, payload, options) {
    if (payload.status) {
        Object.assign(frontmatter, statusMirrors(frontmatter, payload.status, "movie"), {Status: payload.status});
    }
    if (payload.releasePhase !== undefined) frontmatter["Release Phase"] = payload.releasePhase;
    if (payload.dateAdded !== undefined) frontmatter["Date Added"] = payload.dateAdded;

    if (options.scopedSelection && payload.playlists?.length) {
        // Membership is additive. A display alias is not an identity and must never erase a different link.
        const saved = frontmatter.Playlists;
        const current = Array.isArray(saved) ? [...saved] : saved == null ? [] : [saved];
        if (current.some(value => typeof value !== "string")) throw new Error("Movie Add: playlist membership needs review.");
        const target = link => /^\[\[([^|\]#]+)(?:\|[^\]]*)?\]\]$/.exec(link.trim())?.[1].replace(/\.md$/iu, "");
        const originalLength = current.length;
        const present = new Set(current.map(options.resolveAuthoredPlaylist || target));
        for (const link of payload.playlists) {
            const path = target(link);
            if (!path) throw new Error("Movie Add: playlist membership needs review.");
            if (!present.has(path)) { current.push(link); present.add(path); }
        }
        if (current.length !== originalLength) frontmatter.Playlists = current;
    } else if (!options.scopedSelection && payload.playlists !== undefined) {
        const requestedPlaylists = normalizeMoviePlaylists(payload.playlists);
        const currentPlaylists = normalizeMoviePlaylists(frontmatter.Playlists);
        const nextPlaylists = [];

        for (const playlist of requestedPlaylists) {
            if (!nextPlaylists.some((value) => playlistValuesMatch(value, playlist))) {
                nextPlaylists.push(playlist);
            }
        }

        for (const current of currentPlaylists) {
            if (!nextPlaylists.some((playlist) => playlistValuesMatch(current, playlist))) {
                nextPlaylists.push(current);
            }
        }

        frontmatter.Playlists = Array.from(new Set(nextPlaylists));
    }

    if (options.assignQueuePosition && typeof options.assignQueuePosition === "function") {
        options.assignQueuePosition(frontmatter, payload.status || frontmatter.Status);
    } else if (payload.status === "Queue") {
        assignQueuePosition(app, frontmatter, "Queue", null);
    } else if (payload.status) {
        assignQueuePosition(app, frontmatter, payload.status, null);
    }
}

async function applySelectionToExistingMovie(app, file, payload, options = {}) {
    await app.fileManager.processFrontMatter(file, (frontmatter) => {
        applySelectionProperties(app, frontmatter, payload, options);
    });
    return { file };
}

async function setQuickNoteOnMovie(app, file, value) {
    if (value === undefined) return { file };
    const quickNote = String(value || "").trim();
    await app.fileManager.processFrontMatter(file, (frontmatter) => {
        frontmatter["Quick Note"] = quickNote;
    });
    return { file };
}

function applyCompletionProperties(frontmatter, payload, verifiedFirst = false) {
    frontmatter.Status = "Completed";
    // The scoped planner has already rejected multiple spellings and undated title data.
    const ratingKey = verifiedFirst && Object.hasOwn(frontmatter, "rating") ? "rating" : "Rating";
    const notesKey = verifiedFirst && Object.hasOwn(frontmatter, "Viewing Notes") ? "Viewing Notes" : "Viewing-Notes";
    if (payload.rating) frontmatter[ratingKey] = payload.rating;
    if (payload.dateCompleted) frontmatter["Date Completed"] = payload.dateCompleted;
    if (Array.isArray(payload.theater) && payload.theater.length) frontmatter.Theater = payload.theater;
    frontmatter[notesKey] = String(payload.viewingNotes || "").trim();
    if (payload.favorite !== null && payload.favorite !== undefined) {
        frontmatter.Favorite = !!payload.favorite;
    }
    delete frontmatter["Queue Position"];
    delete frontmatter["Backlog Position"];
}

function hasCapturedBody(payload) {
    return Boolean(String(payload.notes || "").trim() || String(payload.reviewText || "").trim() || payload.reviewLater);
}

function applyCapturedBody(content, file, payload, {movieReviewUtils, tp, scopedExisting}) {
    const notes = String(payload.notes || "").trim();
    const reviewText = String(payload.reviewText || "").trim();
    if (notes) {
        const notesMatch = /^## Notes\s*$/mu.exec(content);
        if (notesMatch) {
            const sectionStart = notesMatch.index + notesMatch[0].length;
            const remainder = content.slice(sectionStart);
            const nextSection = /^##\s+/mu.exec(remainder);
            const insertionPoint = nextSection
                ? sectionStart + nextSection.index
                : content.length;
            const before = content.slice(0, insertionPoint).replace(/\s*$/u, "");
            const after = content.slice(insertionPoint).replace(/^\s*/u, "");
            content = after
                ? `${before}\n\n${notes}\n\n${after}`
                : `${before}\n\n${notes}\n`;
        } else {
            content = `${content.replace(/\s*$/u, "")}\n\n## Notes\n\n${notes}\n`;
        }
    }

    if (payload.status === "Completed") {
        if (scopedExisting) return scopedExisting.appendMovieReview(content, file.path, reviewText);
        if (!movieReviewUtils) throw new Error("MovieReviewUtils is required to complete an existing movie.");
        content = movieReviewUtils.ensureMovieReviewSection(content);
        if (reviewText) {
            const existingReview = movieReviewUtils.getReviewBody(content);
            const combinedReview = existingReview
                ? `${existingReview}\n\n${reviewText}`
                : reviewText;
            content = movieReviewUtils.appendToMovieReviewNotes(content, combinedReview);
        }
        content = movieReviewUtils.setReviewLaterTask(content, file, {
            enabled: payload.reviewLater ? true : (reviewText ? false : undefined),
            title: payload.movie?.title || file.basename,
            dueDate: tp?.date?.now ? tp.date.now("YYYY-MM-DD") : window.moment().format("YYYY-MM-DD")
        });
    }

    return content;
}

async function applyCapturedDetailsToExistingMovie(app, file, payload, options = {}) {
    await setQuickNoteOnMovie(app, file, payload.quickNote);
    if (payload.status === "Completed") {
        await app.fileManager.processFrontMatter(file, frontmatter => applyCompletionProperties(frontmatter, payload));
    }
    if (!hasCapturedBody(payload)) return { file };
    const content = await app.vault.read(file);
    await app.vault.modify(file, applyCapturedBody(content, file, payload, options));
    return { file };
}

// A movie action and its Undo own only the chosen title. Venue totals are derived separately.
async function replaceExistingMovie(host, file, payload, options) {
    const {vault} = host;
    const {editMediaFrontmatter, splitMediaFrontmatter} = options.tp.user;
    // Host opt-in: the selected TFile/path and normalized IDs are captured before the job.
    // These synchronous checks and predicates bind the original folder and confirmed settings
    // revision and use the shared scoped Movie child, note-kind and provider-ID rules.
    const scoped = options.scopedExisting;
    const movie = {file, path: scoped === undefined ? options.expectedPath ?? file.path : scoped?.path, movieChild: true};
    const changed = [];
    const safePath = path => !path.split("/").some(part => part.startsWith(".") || part.toLowerCase() === "resume_session.md");
    if (typeof movie.path !== "string" || !safePath(movie.path) || (scoped
        ? file !== scoped.file || !Array.isArray(scoped.expectedProviderIds) || typeof options.active !== "function"
            || (options.expectedPath !== undefined && options.expectedPath !== movie.path)
        : !isMovieLibraryNote(host, file))) {
        throw new Error("Movie Add: invalid movie note.");
    }
    const expectedIds = scoped && new Set(scoped.expectedProviderIds);
    const captured = hasCapturedBody(payload);
    if (scoped && payload.viewingMode === "Theater" && typeof options.selectedTheater?.check !== "function") {
        throw new Error("The theater changed. Choose it again.");
    }
    const atCapturedPath = doc => doc.file.path === doc.path && vault.getFileByPath(doc.path) === doc.file;
    function assertCurrent(doc, mode) {
        // Only recovery of this already-started scoped group can outlive its owner.
        const detached = scoped && (mode === "rollback" || mode === "retry");
        if ((!detached && options.active?.() === false) || !atCapturedPath(doc)) {
            throw new Error("Movie Add: note moved, was replaced, or Library closed.");
        }
        if (!scoped) return;
        if (mode === "write") {
            scoped.check();
            if (doc === movie) options.selectedTheater?.check();
        } else if (doc.movieChild) scoped.checkOriginal();
        if (doc.movieChild && !scoped.isChild(doc.file)) throw new Error("Movie Add: invalid movie note.");
    }
    async function read(doc, mode = "write") {
        assertCurrent(doc, mode);
        if (doc.peerStat) checkPeerStat(doc);
        const text = await vault.adapter.read(doc.path);
        assertCurrent(doc, mode);
        if (doc.peerStat) checkPeerStat(doc);
        if (text.includes("\uFFFD")) throw new Error("Movie Add: note encoding needs review.");
        return text;
    }
    function parseOptionalFrontmatter(text) {
        if (!/^\uFEFF?---(?:\r?\n|$)/u.test(text)
            || /^\uFEFF?---\r?\n---(?:\r?\n|$)/u.test(text)) return {};
        return splitMediaFrontmatter(text).fm;
    }
    function verifyMovie(text) {
        const {fm} = splitMediaFrontmatter(text);
        if (!scoped.isMovie(fm, movie.path)) throw new Error("Movie Add: invalid movie note.");
        const ids = scoped.providerIds(fm);
        if (ids.length !== expectedIds.size || ids.some(id => !expectedIds.has(id))) {
            throw new Error("Movie Add: selected movie identity changed.");
        }
        return fm;
    }
    async function swap(doc, mode = "write") {
        const recovery = mode !== "write";
        if (!recovery && scoped?.verifyPlaylists) await scoped.verifyPlaylists();
        await vault.process(doc.file, current => {
            assertCurrent(doc, mode);
            if (recovery && current === doc.before) return current;
            if (current !== (recovery ? doc.after : doc.before)) throw new Error("Movie Add: newer edits preserved.");
            if (recovery) return doc.before;
            if (scoped && doc === movie) verifyMovie(current);
            if (scanPeers) checkPeerGroup();
            changed.push(doc);
            return doc.after;
        });
        if (!recovery) doc.acknowledged = true;
    }

    function retryable(doc) {
        if (!doc.acknowledged) return false;
        try {
            assertCurrent(doc, "retry");
            return true;
        } catch {
            // expected: detached recovery cannot authorize a replacement handle.
            return false;
        }
    }

    let reversal;
    function restore(mode) {
        reversal ??= (async () => {
            if (mode === "undo") for (const doc of changed) {
                if (scoped && !doc.acknowledged) continue;
                const text = await read(doc, mode);
                if (text !== doc.after && text !== doc.before) throw new Error("Movie Add: newer edits prevent Undo.");
            }
            for (const doc of [...changed].reverse()) {
                if (mode === "retry" && !retryable(doc)) continue;
                try {
                    if (await read(doc, mode) !== doc.before) {
                        // Matching text cannot establish ownership after an unacknowledged write.
                        if (scoped && !doc.acknowledged) continue;
                        await swap(doc, mode);
                        if (scoped && await read(doc, mode) !== doc.before) continue;
                    }
                } catch {
                    // A rejected call may have persisted. Verify before declaring restoration.
                    try {
                        if (await read(doc, mode) !== doc.before) continue;
                    } catch {
                        // expected: newer or unverifiable bytes remain held.
                        continue;
                    }
                }
                changed.splice(changed.indexOf(doc), 1);
            }
            if (changed.length) {
                throw new Error(`Movie Add: notes retained or restoration unverified · ${changed.map(doc => doc.path).join(", ")}`);
            }
        })().finally(() => { reversal = undefined; });
        return reversal;
    }

    movie.before = await read(movie);
    const originalFm = scoped && verifyMovie(movie.before);
    const queueStatus = payload.status || originalFm?.Status;
    const queuePosition = Number(originalFm?.["Queue Position"]);
    const needsQueuePosition = scoped && queueStatus === "Queue" && !(Number.isFinite(queuePosition) && queuePosition > 0);
    const moviePeers = () => vault.getMarkdownFiles()
        .filter(candidate => candidate !== file && scoped.isChild(candidate) && safePath(candidate.path));
    const peerDocs = new Map();
    const scopedPopulation = [];
    const scanPeers = scoped && (scoped.verifyRemoteMatch || needsQueuePosition);
    if (scanPeers) {
        for (const candidate of moviePeers()) {
            const {mtime, ctime, size} = candidate.stat;
            const doc = {file: candidate, path: candidate.path, movieChild: true, peerStat: {mtime, ctime, size}};
            doc.before = await read(doc);
            peerDocs.set(doc.path, doc);
            const fm = parseOptionalFrontmatter(doc.before);
            if (scoped.isMovie(fm, doc.path)) {
                scopedPopulation.push({file: candidate, content: doc.before, frontmatter: fm});
            }
        }
    }
    // Prove the remote match using the same preimages that will be checked around the write.
    scoped?.verifyRemoteMatch?.([{file, frontmatter: originalFm}, ...scopedPopulation]);
    function populationChanged() {
        return new Error("Movie Add: note population changed.");
    }
    function checkMembership(files, docs) {
        if (files.length !== docs.size || files.some(candidate => docs.get(candidate.path)?.file !== candidate || vault.getFileByPath(candidate.path) !== candidate)) {
            throw populationChanged();
        }
    }
    function checkPeerStat(doc) {
        const {mtime, ctime, size} = doc.file.stat;
        const before = doc.peerStat;
        if (mtime !== before.mtime || ctime !== before.ctime || size !== before.size) throw populationChanged();
    }
    function checkPeerGroup() {
        checkMembership(moviePeers(), peerDocs);
        for (const doc of peerDocs.values()) checkPeerStat(doc);
    }
    async function verifyPopulation() {
        if (!scanPeers) return;
        scoped.check();
        checkPeerGroup();
        for (const doc of peerDocs.values()) {
            if (await read(doc) !== doc.before) throw populationChanged();
        }
        checkPeerGroup();
    }
    const nextPosition = needsQueuePosition ? scopedPopulation.reduce((max, {frontmatter}) => {
        const position = Number(frontmatter["Queue Position"]);
        return frontmatter.Status === "Queue" && Number.isFinite(position) ? Math.max(max, position) : max;
    }, 0) + 1 : null;
    const rewatch = payload.status === "Completed" ? scoped?.planMovieAddRewatch?.(movie.before, file.path, payload) : undefined;
    movie.after = editMediaFrontmatter(rewatch?.content ?? movie.before, frontmatter => {
        applySelectionProperties(host, frontmatter, payload, scoped ? {
            scopedSelection: true,
            resolveAuthoredPlaylist: scoped.resolveAuthoredPlaylist,
            assignQueuePosition: (fm, status) => {
                if (status === "Queue" && nextPosition === null) return;
                if (status) assignQueuePosition(host, fm, status, nextPosition);
            }
        } : options);
        // A blank Add draft carries no instruction to erase a previously authored thought.
        const quickNote = String(payload.quickNote || "").trim();
        if (payload.quickNote !== undefined && (!scoped || quickNote)) frontmatter["Quick Note"] = quickNote;
        if (rewatch) {
            if (payload.favorite != null) frontmatter.Favorite = !!payload.favorite;
        } else if (payload.status === "Completed") {
            // The scoped planner validated the date. Existing empty lists took the table route.
            const verifiedFirst = Boolean(scoped?.planMovieAddRewatch && payload.dateCompleted);
            applyCompletionProperties(frontmatter, payload, verifiedFirst);
            if (verifiedFirst && frontmatter.TimesCompleted === 0) frontmatter.TimesCompleted = 1;
        }
    });
    if (scoped && payload.status === "Completed" && payload.reviewLater && !String(payload.reviewText || "").trim()) {
        // The scoped picker never sends legacy Notes. Do not pass a reminder through the prose writer.
        if (String(payload.notes || "").trim()) throw new Error("Movie Add: save Notes separately from Review later.");
        movie.after = scoped.deferMovieReview(movie.after, movie.path, options.tp.date.now("YYYY-MM-DD"));
    } else if (captured) {
        const {body} = splitMediaFrontmatter(movie.after);
        const usesCRLF = movie.before.includes("\r\n");
        const edited = applyCapturedBody(body.replace(/\r\n/g, "\n"), file, payload, options);
        movie.after = movie.after.slice(0, movie.after.length - body.length) + (usesCRLF ? edited.replace(/\n/g, "\r\n") : edited);
    }

    if (payload.status === "Completed" && scoped?.projectTitleGrade) movie.after = scoped.projectTitleGrade(movie.before, movie.after, !rewatch && !!payload.rating);
    rewatch?.verify(movie.after);
    const planned = [movie];
    try {
        if (scanPeers) await verifyPopulation();
        for (const doc of planned) {
            if (doc.after.includes("\uFFFD")) throw new Error("Movie Add: note encoding needs review.");
            if (doc.before === doc.after) continue;
            await swap(doc);
        }
        if (scoped) {
            // Check the bytes that drove matching and placement, including non-Movie peers
            // that could have entered the population since the plan was made.
            for (const doc of planned) {
                if (await read(doc) !== doc.after) throw new Error("Movie Add: newer edits preserved.");
            }
            if (scanPeers) await verifyPopulation();
            if (scoped.verifyPlaylists) await scoped.verifyPlaylists();
            for (const doc of planned) assertCurrent(doc, "write");
            // Close the gap left by an earlier peer changing while a later read was pending.
            if (scanPeers) checkPeerGroup();
        }
    } catch (error) {
        try { await restore("rollback"); }
        catch (recovery) {
            return {
                files: [], hasPartialWrites: true, failures: [{message: recovery.message}],
                ...((!scoped || changed.some(doc => doc.acknowledged)) && {undo: () => restore("undo")}),
                ...(scoped && {
                    scopedMovieRecovery: {
                        ownerClosed: () => options.active() === false,
                        canRetry: () => changed.some(retryable),
                        retry: () => restore("retry"),
                    }
                }),
            };
        }
        throw error;
    }
    return {files: [file], undo: () => restore("undo"),
        savedKind: payload.status === "Completed" && movie.before !== movie.after ? "log" : undefined};
}

// Each picker keeps its own host, including callbacks used after another picker opens.
function libraryApi(app) {
    return {
        MOVIE_PATH,
        ROOT_DASHBOARD_PATH,
        DASHBOARDS_PATH,
        PLAYLISTS_PATH,
        getMovieLibraryFiles: getMovieLibraryFiles.bind(null, app),
        isMovieDashboardPath,
        isMovieLibraryNote: isMovieLibraryNote.bind(null, app),
        buildMovieLibraryIndex: buildMovieLibraryIndex.bind(null, app),
        findExistingMovieMatch,
        getNextQueuePosition: getNextQueuePosition.bind(null, app),
        assignQueuePosition: assignQueuePosition.bind(null, app),
        annotateTMDBResults,
        applySelectionToExistingMovie: applySelectionToExistingMovie.bind(null, app),
        setQuickNoteOnMovie: setQuickNoteOnMovie.bind(null, app),
        applyCapturedDetailsToExistingMovie: applyCapturedDetailsToExistingMovie.bind(null, app)
    };
}

function movieLibraryUtils(app, tp, options = {}) {
    if (!app) throw new Error("Movie library requires an app context.");
    return {
        ...libraryApi(app),
        replaceExistingMovie: (file, payload, callOptions) => {
            const settings = {tp, ...options, ...callOptions};
            const replace = settings.scopedExisting?.replace;
            return replace ? replace(file, payload, settings) : replaceExistingMovie(app, file, payload, settings);
        },
        applyCapturedDetailsToExistingMovie: (file, payload, callOptions = {}) =>
            applyCapturedDetailsToExistingMovie(app, file, payload, {
                tp,
                ...options,
                ...callOptions
            })
    };
}

// Give the host a transaction for one captured movie, never an unrestricted
// process callback. The same identity and byte checks cover Undo.
/**
 * @template {{file: import("obsidian").TFile, path: string}} Scope
 * @param {import("obsidian").App} app
 * @param {() => boolean} active
 * @param {Scope} scope
 */
movieLibraryUtils.bindReplacement = (app, active, scope) => {
    const {file} = scope;
    const scopedExisting = Object.freeze({
        ...scope,
        async replace(target, payload, settings) {
            if (target !== file || settings.scopedExisting !== scopedExisting) throw new Error("Movie Add: invalid movie note.");
            return replaceExistingMovie(app, file, payload, {...settings, active, scopedExisting});
        }
    });
    return scopedExisting;
};

// Keep the static helpers usable for pure operations only.
Object.assign(movieLibraryUtils, libraryApi(null));

module.exports = movieLibraryUtils;
