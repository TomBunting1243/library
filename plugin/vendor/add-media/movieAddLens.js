const { searchProblem, addProblem } = require("./JackMediaServices");
/*
 * movieAddLens — Add Movie sheet.
 *
 * JackPicker.openSheet over TMDB (live search, Discover, trending; paged,
 * cached) and the movie notes (warm index). Picking is instant; adding runs
 * in the background write queue with Undo.
 *
 * New notes use the native production writer. Existing notes use the
 * captured replacement transaction with an exact Undo.
 *
 * Paste a TMDB, IMDb or Letterboxd link to jump straight to that movie, or a
 * list of titles (one per line) to review and add them together.
 *
 *   await tp.user.movieAddLens(tp, { targetStatus: "Queue" })
 */

const { catalogImageUrl } = require("../../src/catalog-image.ts");
const { displayStatus, statusLine } = require("../../src/display-format.ts");

const DESTINATIONS = ["Queue", "Backlog", "Index", "Completed"];

const { playlistSession, existingTitle } = require("./playlist-session");
const { calendarDate, tmdbScore, score100 } = require("./add-details");

// Keep printed words intact when a TMDB filter becomes a chip or the query
// seeds Title. Follow JackLens word boundaries, leaving filter recognition to it.
function printedTitle(input, Lens, schema) {
    return input.replace(/-?[^\s:"]+:(?:"[^"]*"?|\S*)|"[^"]*"?|\S+/gu,
        word => word.includes(":") && Lens.parse(word, schema).tokens.length ? "" : word).trim();
}

async function movieAddLens(tp, options = {}, openMovieCreation) {
    const app = tp?.app;
    if (!app) return null;
    try {
        const playlist = playlistSession(app, options.playlist, "movie");
        const playlistWriter = playlist && options.playlist.movieWriter;
        if (playlist && (playlistWriter || options.playlist.verifyMoviePlaylist) && typeof playlistWriter?.catalogue !== "function") {
            throw new Error("Library: reopen Add titles to check the Movie collection");
        }
        const scoped = !playlist && options.target !== "preview" ? openMovieCreation?.() : undefined;
        const watchHost = scoped || (playlistWriter ? openMovieCreation?.() : undefined);
        const modes = watchHost?.watchModes || ["Service or format", "Theater"];
        const serviceName = watchHost?.serviceName || (value => /[|[\]\p{Cc}]/u.test(value) || value.trim() === "-" ? "" : value.trim());
        const obsidian = tp.obsidian;
        const Lens = tp.user.JackLens();
        const Schemas = tp.user.MediaLensSchemas();
        const Picker = tp.user.JackPicker();
        const services = tp.user.JackMediaServices(obsidian);
        const MovieUtils = tp.user.MovieUtils();
        const { writeExisting } = tp.user.MovieGeneratorClasses(app, tp);
        const libraryUtils = tp.user.MovieLibraryUtils(app, tp, {});
        const form = Picker.form(obsidian);
        await services.saved.ready();
        const initialGenre = options.initialGenre;
        if (initialGenre && !initialGenre.current()) return null;
        // Seed each source independently: a multi-word name is one removable chip, never search text.
        const genreTokens = () => [{ key: "genre", negate: false, op: "is", values: [initialGenre.name] }];

        /* -------------------------------------------------------- data */
        let sheet = null;
        let pausedSearch, closed = false;
        const waitForSearch = async () => {
            while (pausedSearch) await pausedSearch;
            return !scoped || !sheet || (!closed && sheet.modalEl.isConnected && !sheet.modalEl.inert);
        };
        const movieProvider = method => {
            const provider = tp.user.addProviders()?.tmdb;
            if (typeof provider?.[method] !== "function") throw new Error("Library: Movie provider unavailable");
            return provider;
        };
        const tmdb = async (endpoint, params = {}, current) => {
            if (!await waitForSearch()) throw new Error("Movie Add is closed");
            if (current && !current()) return null;
            return movieProvider("request").request(endpoint, params);
        };
        const releases = new WeakMap();
        const checkSelectedTitle = (movie, data) => {
            // Use the exact selected title, not the shortened caption, a
            // transliteration, or a different title sharing the provider ID.
            if ((movie.title || movie.original_title) !== data.title) {
                throw new Error("Movie details changed. Reopen Add to review this title.");
            }
        };
        const selectRelease = (movie, data) => {
            const id = Number(movie.id);
            if (!Number.isSafeInteger(id) || id <= 0 || data?.id !== id) throw new Error("TMDB didn't return this movie");
            if (data.title != null) checkSelectedTitle(movie, data);
            const release = {...MovieUtils.catalogRelease(data, movie), tmdbId: id};
            const prior = releases.get(movie);
            const title = movie.title || movie.original_title, imdb = data.imdb_id || data.external_ids?.imdb_id;
            if (prior) {
                if (prior.release.tmdbId !== id || prior.title !== title || (prior.imdb && prior.imdb !== imdb)) {
                    throw new Error("Movie details changed. Reopen Add to review this title.");
                }
                if (prior.release.date !== release.date || prior.release.year !== release.year) throw new Error("Movie release changed. Reopen Add to review the date.");
                return prior.release;
            }
            const crew = data.credits?.crew;
            const director = Array.isArray(crew) ? word(crew.find(person => person?.job === "Director")?.name) : "";
            releases.set(movie, {release, title, imdb, director, runtime: hm(data.runtime)});
            return release;
        };
        // The pane can start its preview and first-watch controls together. Share the
        // in-flight lookup, but still validate the evidence against the chosen row.
        const releaseRequests = new WeakMap();
        const releaseDetails = movie => {
            if (!releaseRequests.has(movie)) {
                const request = tmdb(`movie/${movie.id}`, { append_to_response: "credits,external_ids" })
                    .finally(() => releaseRequests.delete(movie));
                releaseRequests.set(movie, request);
            }
            return releaseRequests.get(movie);
        };
        const genreMap = {};
        let genres;
        const genresReady = () => genres ??= tmdb("genre/movie/list", {})
            .then((data) => Object.assign(genreMap, Object.fromEntries((data?.genres || []).map((genre) => [genre.id, genre.name]))))
            .catch(() => genreMap);

        const scopedTargets = new WeakMap();
        const scopedIndex = (files) => {
            const index = libraryUtils.buildMovieLibraryIndex(files);
            for (const row of index.entries) {
                scopedTargets.set(row, {path: row.file.path, ids: scoped.providerIds(row.frontmatter)});
            }
            return index;
        };
        // The playlist header owns the eligible direct children. Never infer a
        // match from a title, including on a second lookup after TMDB responds.
        const playlistTmdb = (value) => {
            const text = typeof value === "string" || typeof value === "number" ? String(value).trim() : "";
            const id = Number(text);
            return /^\d+$/u.test(text) && Number.isSafeInteger(id) && id > 0 ? `tmdb:${id}` : "";
        };
        const playlistMatcher = () => {
            const byId = new Map(), ambiguous = { ambiguous: true };
            for (const offer of playlistWriter.catalogue()) {
                for (const id of offer.ids) byId.set(id, byId.has(id) ? ambiguous : offer);
            }
            return (...movies) => {
                const matches = new Set();
                for (const movie of movies) {
                    for (const value of [movie.id, movie.tmdb_id]) {
                        const id = playlistTmdb(value);
                        if (byId.has(id)) matches.add(byId.get(id));
                    }
                    for (const value of [movie.imdb_id, movie.external_ids?.imdb_id]) {
                        if (typeof value !== "string" || !/^tt\d+$/iu.test(value.trim())) continue;
                        const id = `imdb:${value.trim().toLowerCase()}`;
                        if (byId.has(id)) matches.add(byId.get(id));
                    }
                }
                // Multiple hits still block creation, with no arbitrary file selected.
                return matches.size > 1 ? ambiguous : [...matches][0] || null;
            };
        };
        const libraryIndex = () => {
            if (playlistWriter) {
                try { return libraryUtils.buildMovieLibraryIndex(playlistWriter.catalogue().map(row => row.file)); }
                catch { return { entries: [] }; }
            }
            if (!scoped) return services.index.rows("movie", "Library/Movies/", () => libraryUtils.buildMovieLibraryIndex());
            let files;
            try { files = scoped.files(); }
            catch {
                // A stale sheet can still render. Its queued writes must pass the original selection check.
                files = [];
            }
            return scopedIndex(files);
        };
        const isMovieNote = (entry) => {
            const fm = entry.frontmatter || {};
            return String(fm.Type || "").toLowerCase() === "movie" || Boolean(fm.tmdb_id || fm.TMDBId);
        };
        const libraryRows = () => libraryIndex().entries.filter(entry => scoped || playlistWriter || isMovieNote(entry));
        const providerMatcher = (index) => scoped.movieProviderMatcher(index.entries.map(row => ({
            row, ids: scopedTargets.get(row).ids
        })));
        const previewMatchers = new WeakMap();
        const annotate = (results) => {
            if (playlistWriter) {
                const match = playlistMatcher();
                return results.map(result => {
                    const offer = match(result);
                    const file = offer?.file;
                    const frontmatter = file && app.metadataCache.getFileCache(file)?.frontmatter;
                    const existingMatch = file ? { file, frontmatter, status: frontmatter?.Status } : offer;
                    return { ...result, existingMatch, existingStatus: existingMatch?.status || "" };
                });
            }
            const index = libraryIndex();
            if (!scoped) return libraryUtils.annotateTMDBResults(results, index);
            const match = providerMatcher(index);
            return results.map(result => {
                const found = match(result);
                const existingMatch = found.kind === "match" ? found.row : null;
                if (existingMatch) previewMatchers.set(existingMatch, match);
                return {...result, existingMatch, existingStatus: existingMatch?.status || ""};
            });
        };
        const withGenreIds = (movie) => (movie?.genre_ids ? movie : { ...movie, genre_ids: (movie?.genres || []).map((genre) => genre.id) });

        const ratingOf = scoped ? Schemas.movieAddRating : fm => fm.Rating;
        const librarySchema = Schemas.movieLibrarySchema(Lens, ratingOf);
        const tmdbSchema = Schemas.movieTmdbSchema(Lens, genreMap);
        const pickerLens = scoped ? {
            ...Lens,
            parse(input, schema) {
                const parsed = Lens.parse(input, schema);
                return schema === tmdbSchema && parsed.tokens.length && input === sheet?.picker?.input.value
                    ? { ...parsed, text: printedTitle(input, Lens, schema) } : parsed;
            }
        } : Lens;

        const target = !playlist && DESTINATIONS.includes(options.targetStatus) ? options.targetStatus : "";
        const playlistNames = (options.playlistNames || []).map((value) => String(value || "").trim()).filter(Boolean);
        const preserveExistingStatus = options.preserveExistingStatus === true;
        const initialPlaylistLinks = (options.playlistLinks?.length ? options.playlistLinks : playlistNames.map((name) => `[[Library/Movies/Playlists/${name}|${name}]]`)).map(String);
        const details = { playlistLinks: [...initialPlaylistLinks], quickNote: "" };
        const perTitleDetails = Boolean(scoped || playlist);
        if (playlist) {
            Object.freeze(details.playlistLinks);
            Object.freeze(details);
        }

        const existingOf = (movie) => (movie?.file ? movie : movie?.existingMatch || null);
        const statusOf = (entry) => String(entry?.status || entry?.frontmatter?.Status || "");
        // A queued title can already have watches. Use the Library filter for scoped Add.
        const watched = (entry) => Boolean(entry) && (scoped
            ? librarySchema.fields.watched.get(entry) : statusOf(entry) === "Completed");
        const cleanTitle = (value) => String(value || "").replace(/\s*\(\d{4}\)\s*$/u, "");

        const libraryCover = (entry) => {
            const fm = entry?.frontmatter;
            const target = String(fm?.display_cover || fm?.Cover || entry?.posterUrl || "").replace(/^!?\[\[/u, "").replace(/\]\]$/u, "").split("|")[0].trim();
            if (!target) return "";
            if (/^(?:[a-z][\w+.-]*:|\/\/)/iu.test(target)) {
                return initialGenre ? "" : catalogImageUrl(target).replace("/original/", "/w342/");
            }
            const file = app.vault.getAbstractFileByPath(target) || app.metadataCache.getFirstLinkpathDest(target, entry.file?.path || "");
            return file && /\.(?:jpe?g|png|gif|webp|avif|bmp)$/iu.test(file.path) ? app.vault.getResourcePath(file) : "";
        };
        const tone = (status) => ({ Queue: "blue", Backlog: "orange", Completed: "green", Index: "purple", Rewatch: "green" }[status] || "");

        // Rows are pure projections of an existing result and its proven Library
        // match. Never hydrate a page of films just to fill in a missing credit.
        const word = value => {
            const text = typeof value === "string" || typeof value === "number" && Number.isFinite(value) ? String(value).trim() : "";
            return /^(?:N\/A|NaN|null|undefined|\[object Object\])$/iu.test(text) ? "" : text;
        };
        const named = value => Schemas.names(Array.isArray(value) ? value.filter(v => typeof v === "string") : word(value)).filter(word);
        const digits = value => word(value).match(/^\d{4}(?=$|-)/u)?.[0] || "";
        const hm = value => {
            const raw = word(value);
            if (!/^(?:(?:\d+\s*h(?:ours?)?\s*)?\d+\s*(?:m(?:in(?:ute)?s?)?)?|\d+\s*h(?:ours?)?)$/iu.test(raw)) return "";
            const m = Lens.minutes(raw);
            return Number.isSafeInteger(m) && m > 0 ? [m >= 60 && Math.floor(m / 60) + "h", m % 60 && m % 60 + "m"].filter(Boolean).join(" ") : "";
        };
        const dateText = raw => raw?.length === 10 ? calendarDate(raw, "") : "";
        const item = (movie, local) => {
            const existing = existingOf(movie);
            const fm = existing?.frontmatter || {};
            const coming = dateText(movie.coming_date);
            const release = releases.get(movie)?.release;
            const year = coming ? digits(movie.coming_date) : release ? release.year
                : digits(local ? movie.year : movie.release_date) || digits(fm.Year);
            const cover = pausedSearch ? "" : local || existing ? libraryCover(existing || movie)
                : movie.poster_path ? catalogImageUrl("https://image.tmdb.org/t/p/w342" + movie.poster_path) : "";
            const directors = named(fm.Director ?? existing?.director);
            const runtime = hm(fm.Runtime);
            const providerGenres = (Array.isArray(movie.genre_ids) ? movie.genre_ids : []).map(id => word(genreMap[id])).filter(Boolean);
            const genres = providerGenres.length ? providerGenres : named(fm.Genres ?? existing?.genres);
            const genre = genres.slice(0, 2).join(", ");
            const rating = !local && tmdbScore(movie);
            const meta = [directors[0], runtime, genre, rating].filter(Boolean).join(" · ");
            const metaShort = directors[0] || runtime || genres[0] || rating || "";
            const status = word(existing?.status || fm.Status), grade = word(ratingOf(fm));
            const badge = [status, grade].filter(Boolean).join(" · ");
            const title = cleanTitle(word(movie.title)) || word(movie.original_title);
            const original = word(movie.original_title);
            const film = { directors, runtime, genres, status, grade, rating, released: release?.date ?? (movie.coming_date || (scoped ? fm["Release Date"] : movie.release_date || fm["Release Date"])), watched: dateText(fm["Date Completed"]),
                original: original && original !== title ? original : "", coming, overview: word(movie.overview) || word(fm.FullPlot) };
            return { title, year, meta, metaShort, cover, icon: "film", badge, badgeTone: tone(status), film };
        };

        // Linked metadata: names with a note in the vault become wikilinks (open in a new tab; native page
        // preview on hover); TMDB, IMDb and Letterboxd are external links.
        const linked = (name) => { const file = app.metadataCache.getFirstLinkpathDest(String(name), ""); return file ? { text: String(name), link: file.path.replace(/\.md$/u, "") } : { text: String(name) }; };
        const money = (n) => (n >= 1e9 ? `$${(n / 1e9).toFixed(2)}B` : n >= 1e6 ? `$${Math.round(n / 1e6)}M` : "");
        const preview = async (movie, current = () => true) => {
            const existing = existingOf(movie);
            const fm = existing?.frontmatter || {};
            if (movie.file || !movie.id) {
                return {
                    facts: [["Status", statusOf(existing)], ["Grade", ratingOf(fm)], ["Watched", fm["Date Completed"]], ["Runtime", hm(fm.Runtime)], ["Director", named(fm.Director).map(linked)], ["Written by", named(fm.Writer)]],
                    reception: score100("Rotten Tomatoes", fm["Rotten Tomatoes"]),
                    overview: word(fm.FullPlot),
                    people: named(fm.Starring).map(linked),
                    links: [fm.tmdb_id ? { text: "TMDB", url: `https://www.themoviedb.org/movie/${fm.tmdb_id}` } : null, fm.imdb_id ? { text: "IMDb", url: `https://www.imdb.com/title/${fm.imdb_id}/` } : null].filter(Boolean)
                };
            }
            const data = await releaseDetails(movie);
            if (!current() || data?.id != null && String(data.id) !== String(movie.id)) return null;
            const release = selectRelease(movie, data);
            const crew = data?.credits?.crew || [];
            const directors = crew.filter((person) => person.job === "Director").map((person) => person.name);
            const writers = [...new Set(crew.filter((person) => ["Screenplay", "Writer", "Story"].includes(person.job)).map((person) => person.name))].slice(0, 3);
            const imdb = data?.external_ids?.imdb_id || data?.imdb_id;
            const gross = money(data?.revenue);
            return {
                facts: [
                    ["In library", statusOf(existing)],
                    ["Directed by", directors.map(linked)],
                    ["Written by", writers.map(linked)],
                    ["Released", dateText(release.date)],
                    ["Runtime", hm(data?.runtime)],
                    ["Genres", (data?.genres || []).map(genre => word(genre.name)).filter(Boolean).join(", ")],
                    ["Studio", (data?.production_companies || []).slice(0, 2).map((company) => linked(company.name))],
                    ["Countries", data?.production_countries?.map(country => word(country?.name)).filter(Boolean)],
                    ["Languages", data?.spoken_languages?.map(language => word(language?.english_name)).filter(Boolean)],
                    ["Box office", gross && [gross, money(data?.budget)].filter(Boolean).join(" on ")]
                ],
                ambiguousSource: Boolean(scoped && existing && previewMatchers.get(existing)?.(movie, data || {}).row !== existing),
                imdb,
                score: tmdbScore(data),
                overview: word(data?.overview),
                people: (data?.credits?.cast || []).slice(0, 8).map(person => word(person?.name)).filter(Boolean).map(linked),
                links: [{ text: "TMDB", url: `https://www.themoviedb.org/movie/${movie.id}` }, imdb ? { text: "IMDb", url: `https://www.imdb.com/title/${imdb}/` } : null, { text: "Letterboxd", url: `https://letterboxd.com/tmdb/${movie.id}/` }].filter(Boolean)
            };
        };

        /* -------------------------------------------------------- writing */
        // The preview writer keeps its own Undo receipt.
        const previewWriter = options.target === "preview" ? app.plugins?.getPlugin?.("jack-library")?.movies : null;
        if (options.target === "preview" && !previewWriter) throw new Error("Enable Library to add movie previews.");
        const writePreview = async (movie, status, completion, snapshotDetails) => {

            const details = movie.manual ? { title: movie.title } : await movieProvider("details").details("movie", Number(movie.id));
            const draft = completion ? {
                date: completion.date, rating: completion.rating || "", viewingMode: completion.viewingMode,
                theater: completion.theater.filter(Boolean),
                reviewText: completion.reviewText || "", viewingNotes: completion.viewingNotes || "", favorite: Boolean(completion.favorite)
            } : undefined;
            const doc = previewWriter.prepare(details, status, draft, snapshotDetails);
            const receipt = await previewWriter.commit(doc, `Added ${cleanTitle(movie.title)}`);
            const file = app.vault.getFileByPath(doc.path);
            return file ? { files: [file], savedKind: "add", undo: () => previewWriter.undo(receipt.id) } : { files: [], failures: [{ message: "the preview writer did not create the note" }] };
        };
        const finishDraft = (completion) => completion ? {
            date: completion.date, rating: completion.rating || "", viewingMode: completion.viewingMode,
            theater: completion.theater.filter(Boolean),
            reviewText: completion.reviewText || "", viewingNotes: completion.viewingNotes || "", favorite: Boolean(completion.favorite)
        } : undefined;
        const verifyTheater = async completion => {
            watchHost.check();
            const venue = completion?.selectedTheater;
            const checkVenue = () => {
                if (!venue || venue.file.path !== venue.path || venue.file.parent !== venue.parent ||
                    venue.file.stat.mtime !== venue.mtime || venue.file.stat.size !== venue.size ||
                    app.vault.getFileByPath(venue.path) !== venue.file || !venue.parent ||
                    app.vault.getFolderByPath(venue.parent.path) !== venue.parent ||
                    !watchHost.isTheater(venue.file) || completion.theater[0] !== venue.link) {
                    throw new Error("The theater changed. Choose it again.");
                }
            };
            checkVenue();
            const {fm} = tp.user.splitMediaFrontmatter(await app.vault.adapter.read(venue.path));
            if (!watchHost.theaterMarker(fm)) throw new Error("The theater changed. Choose it again.");
            checkVenue();
            watchHost.check();
            return checkVenue;
        };
        const writeScopedMovie = async (movie, status, completion, snapshotDetails, selected, target) => {
            scoped.check();
            const beforeCreate = completion?.viewingMode === "Theater" ? await verifyTheater(completion) : undefined;
            if (beforeCreate) completion = {...completion, selectedTheater: {...completion.selectedTheater, check: beforeCreate}};
            const match = (...metadata) => {
                const result = providerMatcher(scopedIndex(scoped.files()))(...metadata);
                if (result.kind === "ambiguous") throw new Error("Movie provider identity is ambiguous");
                return result.kind === "match" ? result.row : null;
            };
            const update = async (existing, {path, ids}, ...remote) => {
                const owned = await scoped.existing(existing.file, path, ids, snapshotDetails.playlistLinks, ...remote);
                return writeExisting(existing, status, completion, snapshotDetails, owned, preserveExistingStatus);
            };
            if (movie.file) return update(movie, target);
            // The cache proposes a target. The writer proves the remote match from current note bytes.
            if (!movie.manual) {
                const existing = match(movie);
                if (selected && existing?.file !== selected.file) throw new Error("Library: selected Movie note changed");
                if (existing) return update(existing, selected ? target : scopedTargets.get(existing), movie);
            }
            let metadata = movie.manual ? {title: movie.title}
                : await movieProvider("details").details("movie", Number(movie.id));
            scoped.check();
            if (!movie.manual) {
                if (!metadata || Number(metadata.id) !== Number(movie.id) || !metadata.title) throw new Error("TMDB didn't return this movie");
                checkSelectedTitle(movie, metadata);
                const existing = match(movie, metadata);
                if (existing) return update(existing, scopedTargets.get(existing), movie, metadata);
                const release = selectRelease(movie, metadata);
                metadata = {...metadata, release_date: release.date || undefined, catalogYear: release.year};
                scoped.check();
            }
            const request = {metadata, status, finish: finishDraft(completion), details: snapshotDetails,
                ...(!movie.manual && completion?.reviewLater === true && {reviewLater: true})};
            return {...await scoped.add(request, `Added ${movie.manual ? movie.title : cleanTitle(movie.title)}`, beforeCreate), savedKind: "add"};
        };
        const writeMovie = async (movie, status, completion, snapshotDetails, expectedPath, writer, check) => {
            const plugin = app.plugins?.getPlugin?.("jack-library");
            const active = () => plugin && !plugin.disposed && app.plugins?.getPlugin?.("jack-library") === plugin;
            const match = details => playlistWriter ? playlistMatcher()(movie, details)
                : libraryUtils.findExistingMovieMatch(details, libraryUtils.buildMovieLibraryIndex());
            if (playlistWriter && (movie.manual || !playlistTmdb(movie.id))) throw new Error("TMDB didn't return this movie");
            let existing = existingOf(movie) || (!movie.manual ? match(movie) : null);
            if (!existing) {
                const production = writer ?? await plugin?.productionAdd?.("movie");
                if (!production || !active()) throw new Error("Library movie writer is unavailable.");
                const metadata = movie.manual ? {title: movie.title} : await movieProvider("details").details("movie", Number(movie.id));
                check?.();
                if (writer && !metadata) throw new Error("TMDB didn't return this movie");
                if (playlistWriter && (playlistTmdb(metadata.id) !== playlistTmdb(movie.id) || !metadata.title)) {
                    throw new Error("TMDB didn't return this movie");
                }
                existing = movie.manual ? null : match(metadata);
                if (!existing) {
                    if (!active()) throw new Error("Library movie writer is unavailable.");
                    const request = {metadata, status, finish: finishDraft(completion), details: snapshotDetails}, label = `Added ${cleanTitle(movie.title)}`;
                    if (writer) {
                        const verify = await options.playlist.verifyMoviePlaylist?.();
                        const venue = watchHost && completion?.viewingMode === "Theater" ? await verifyTheater(completion) : undefined;
                        check();
                        if (playlistWriter && match(metadata)) throw new Error(existingTitle);
                        return writer.add(request, label, { silent: true, ...(verify || venue ? { beforeCreate: () => { check(); verify?.(); venue?.(); } } : {}) });
                    }
                    return {...await production.add(request, label), savedKind: "add"};
                }
            }

            if (writer) throw new Error(existingTitle);
            return writeExisting(existing, status, completion, snapshotDetails, {
                active, expectedPath: expectedPath ?? existing.file.path
            }, preserveExistingStatus);
        };

        const existingTitleRow = movie => Boolean(movie.file || movie.existing || existingOf(movie));
        // Each queued phone action owns only the entry selected at submission.
        // Re-picking even the same result creates a new entry while the write runs.
        const pendingMovies = new Set();
        const compactSingle = () => sheet?.compact && !playlist && !preserveExistingStatus && options.enableBulkSelection !== true;
        const pendingMovie = movie => pendingMovies.size > 0 && pendingMovies.has(keyOf(movie));
        let onlineAdds = 0;
        const enqueue = (movie, status, completion = null, manual, retain = compactSingle(), feedbackGroup) => {
            if (!manual && pendingMovie(movie)) return;
            const key = retain && !manual && !movie.manual ? keyOf(movie) : null;
            const entry = key && sheet.selected.get(key);
            if (playlist && (playlist.submitted || existingTitleRow(movie))) return;
            const title = movie.manual ? movie.title : cleanTitle(movie.title);
            // The compact Add, swipe and pane actions must all submit the chosen title's own draft.
            const source = manual?.draft ?? (perTitleDetails ? drafts.get(keyOf(movie)) ?? details : details);
            const snapshotDetails = { playlistLinks: [...source.playlistLinks], quickNote: source.quickNote };
            const existing = existingOf(movie);
            const scopedTarget = scoped && existing ? scopedTargets.get(existing) : undefined;
            const expectedPath = scoped ? scopedTarget?.path : existing?.file?.path;
            if (scoped) {
                try {
                    scoped.check();
                    if (existing) scoped.checkFile(existing.file, expectedPath);
                } catch (error) {
                    services.queue.toast(`Couldn't add ${title} · ${addProblem(error, "Check the Movies folder and select the movie again.")}`);
                    return;
                }
            }
            const remember = () => {
                if (status === "Completed" && completion?.viewingMode === "Service or format") watchHost?.rememberService?.(completion.theater[0]);
            };
            if (playlist) {
                const job = playlist.job((writer, check) => writeMovie(movie, status, completion, snapshotDetails, expectedPath, writer, check), async file => {
                    sheet.close();
                    // A scoped creation has already joined or rolled back before the job can report success.
                    if (!playlistWriter) await playlist.add(file);
                    remember();
                }, playlistWriter ? () => playlistWriter : undefined);
                if (job) services.queue.enqueue({ ...job, label: `Adding ${title}`, title, destination: status, ownedWrites: true });
                return;
            }
            const rewatch = status === "Completed" && watched(existing);
            const online = scoped && !movie.manual && !movie.file;
            // Search rows may be refreshed before the queue runs. Capture the
            // chosen provider identity and its reviewed release together.
            const chosen = online ? {...movie, external_ids: movie.external_ids && {...movie.external_ids}} : movie;
            if (online) {
                const reviewed = releases.get(movie);
                if (reviewed) releases.set(chosen, reviewed);
                onlineAdds += 1;
            }
            const job = {
                addedTo: sheet, expectedSaves: 1, feedbackGroup,
                searchRows: online && !preserveExistingStatus ? [movie] : undefined,
                label: `Adding ${title}`,
                title,
                destination: status,
                changeKind: existing && (rewatch ? "rewatch" : "edit"),
                success: rewatch ? files => files[0].basename + " · Rewatch logged"
                    : status === "Completed" ? files => statusLine(files.length === 1 ? files[0].basename : `${files.length} items`, status, "movie")
                    : undefined,
                ownedWrites: true,
                run: () => scoped ? writeScopedMovie(chosen, status, completion, snapshotDetails, existing, scopedTarget)
                    : previewWriter ? writePreview(movie, status, completion, snapshotDetails)
                    : writeMovie(movie, status, completion, snapshotDetails, expectedPath),
                done: ({ files, failures }) => {
                    if (files.length === 1 && !failures?.length) remember();
                    if (online) onlineAdds -= 1;
                    if (key) {
                        pendingMovies.delete(key);
                        if (files.length === 1 && !failures?.length && entry && sheet.selected.get(key) === entry) {
                            sheet.selected.delete(key);
                            if (drafts.get(key) === source) drafts.delete(key);
                        }
                    }
                    manual?.done(files);
                    if (!sheet) return;
                    if (sheet.modalEl.isConnected) {
                        if (sheet.source === "local") sheet.picker.setRows(libraryRows());
                        else sheet.picker.refresh();
                    }
                }
            };
            if (key) pendingMovies.add(key);
            try { services.queue.enqueue(job); }
            catch (error) {
                if (key) pendingMovies.delete(key);
                if (online) onlineAdds -= 1;
                throw error;
            }
            if (key) sheet.picker.refreshFooter();
            if (!scoped) details.quickNote = "";
            return true;
        };

        /* -------------------------------------------------------- steps */
        const captureTheater = (file, link) =>
            Object.freeze({file, link, path: file.path, parent: file.parent, mtime: file.stat.mtime, size: file.stat.size});
        const theaters = selected => {
            const files = tp.user.MovieTheaterUtils(app, tp).getTheaterFiles()
                .filter(file => !/\.md$/iu.test(file.basename) && (!watchHost || watchHost.isTheater(file)));
            // The note creator may have verified the new venue before the metadata cache catches up.
            if (selected && watchHost?.isTheater(selected.file) && selected.file.path === selected.path
                && app.vault.getFileByPath(selected.path) === selected.file && !files.includes(selected.file)) files.push(selected.file);
            const names = new Set(), duplicates = new Set();
            for (const file of files) {
                if (names.has(file.basename)) duplicates.add(file.basename);
                names.add(file.basename);
            }
            return files.map(file => {
                const link = `[[${file.path.slice(0, -3)}|${file.basename}]]`;
                return {
                    label: duplicates.has(file.basename) ? file.path.slice(0, -3) : file.basename,
                    value: link,
                    target: captureTheater(file, link)
                };
            });
        };
        const playlists = () => playlistWriter ? playlistWriter.playlistChoices()
            : scoped ? scoped.playlistChoices() : app.vault.getMarkdownFiles()
            .filter((file) => file.path.startsWith("Library/Movies/Playlists/") && !file.path.replace("Library/Movies/Playlists/", "").includes("/"))
            .filter((file) => !["blank check", "the big picture", "academy awards", "curated", "archive"].some((excluded) => file.basename.toLowerCase().includes(excluded)))
            .sort((a, b) => a.basename.localeCompare(b.basename))
            .map((file) => ({ label: file.basename, value: `[[${file.path.replace(/\.md$/u, "")}|${file.basename}]]` }));





        const { attachQuickDates, finishIdentity } = movieAddLens;
        const { Setting, DropdownComponent, ToggleComponent, TextAreaComponent } = obsidian;
        const SettingGroup = obsidian.SettingGroup;
        const todayIso = () => window.moment().format("YYYY-MM-DD");
        // Refreshed rows for the same note keep their draft. A replacement at its path starts clean.
        const fileKeys = new WeakMap();
        let nextFileKey = 0;
        const keyOf = (movie) => {
            const existing = existingOf(movie);
            const file = existing?.file;
            if (!file) return (playlistWriter && playlistTmdb(movie.id)) || `tmdb:${movie.id}`;
            if (!scoped) return `file:${file.path}`;
            if (!fileKeys.has(file)) fileKeys.set(file, ++nextFileKey);
            return `file:${fileKeys.get(file)}:${scopedTargets.get(existing)?.path ?? file.path}`;
        };
        // A refetch creates new row objects. The caption and direct actions
        // must follow the same reviewed selection, including an explicit blank.
        const retainedSelection = movie => {
            if (!scoped || !Number.isSafeInteger(movie.id) || movie.id <= 0) return;
            const selected = sheet?.selected?.get(keyOf(movie));
            const row = selected?.row, title = movie.title || movie.original_title;
            if (selected?.source !== "tmdb" || !row || row === movie || row.id !== movie.id ||
                !title || (row.title || row.original_title) !== title) return;
            const reviewed = releases.get(row);
            if (reviewed?.release.tmdbId === movie.id && reviewed.title === title) return row;
        };
        const drafts = new Map();
        const newDraft = (movie) => ({
            rating: "", date: movie ? undefined : todayIso(), viewingMode: "", theater: "", service: "", reviewText: "", viewingNotes: "",
            reviewLater: false, favorite: existingOf(movie)?.frontmatter?.Favorite === true,
            playlistLinks: [...details.playlistLinks], quickNote: ""
        });
        const draftFor = (movie) => {
            const key = keyOf(movie);
            if (!drafts.has(key)) drafts.set(key, newDraft(movie));
            return drafts.get(key);
        };
        const validDate = (value) => {
            if (!/^\d{4}-\d{2}-\d{2}$/u.test(value) || value.startsWith("0000-") || value > todayIso()) return false;
            const day = new Date(value + "T12:00:00Z");
            return Number.isFinite(day.getTime()) && day.toISOString().slice(0, 10) === value;
        };
        const validCompletion = d => validDate(d.date) && !d.addingTheater && (d.viewingMode === ""
            || d.viewingMode === "Theater" && Boolean(d.theater)
            || d.viewingMode === "Service or format" && Boolean(serviceName(d.service)));
        const completionFrom = (d) => ({
            date: d.date, rating: d.rating, viewingMode: d.viewingMode,
            theater: d.viewingMode === "Service or format" ? [serviceName(d.service)] : d.viewingMode === "Theater" ? [d.theater] : [],
            ...(watchHost && d.viewingMode === "Theater" && { selectedTheater: d.selectedTheater ?? null }),
            notes: d.reviewText, reviewText: d.reviewText, viewingNotes: d.viewingNotes,
            reviewLater: d.reviewLater && !d.reviewText.trim(), favorite: d.favorite
        });
        const group = (parent, cls = "") => {
            const host = parent.createDiv({ cls: `library-finish-group ${cls}`.trim() });
            if (SettingGroup) { const g = new SettingGroup(host); return (build) => { g.addSetting(build); }; }
            return (build) => build(new Setting(host));
        };
        // A preview can still be connected behind a rating step for the same title.
        const currentViewingControl = el => el.isConnected && !el.closest("[hidden], [inert], [aria-hidden=true]");
        const liveChange = (el, change) => watchHost ? value => {
            if (currentViewingControl(el)) change(value);
        } : change;
        const dropdown = (add, name, options, value, placeholder, onChange) => add((setting) => setting.setName(name).addDropdown((d) => {
            if (placeholder) d.addOption("", placeholder);
            options.forEach((option) => d.addOption(option.value ?? option, option.label ?? option));
            d.setValue(value || "").onChange(liveChange(d.selectEl, onChange));
            d.selectEl.setAttribute("aria-label", name);
        }));
        const displayGrade = (grade) => grade.replace(/-$/u, "−");
        let needsReopen = false;
        const renderFields = (container, movie, d, mode, changed, step) => {
            container.empty();
            container.addClass("library-finish");
            const completed = mode === "completed";
            container.toggleClass("library-add-watch", completed);
            container.toggleClass("library-add-movie-details", Boolean(!completed && movie && step));
            const existing = existingOf(movie), fm = existing?.frontmatter;
            const localDay = !fm?.release_date_precision || fm.release_date_precision === "day" ? fm?.["Release Date"] : undefined;
            const reviewed = releases.get(movie);
            let showMeta;
            if (movie && step && !completed && sheet?.compact && sheet.picker?.mountStepPreview) {
                step.root.addClass("has-movie-details");
                step.releasePreview = sheet.picker.mountStepPreview(container, movie);
            } else if (movie && step) {
                const {title, year, cover, icon, film, meta: resultMeta} = item(movie, Boolean(movie.file));
                const meta = finishIdentity(container, {title, year, image: cover, icon});
                showMeta = details => meta.setText([film.directors[0] || details?.director,
                    film.runtime || details?.runtime].filter(Boolean).join(" · ") || resultMeta);
                showMeta(reviewed);
            }
            // Details can open before the preview establishes a catalog release. Seed once
            // at the first editable watch field. An explicitly cleared date stays blank.
            if (completed && d.date === undefined) {
                const today = todayIso();
                if (!scoped || watched(existing) || !tp.user.prefersReleaseDate?.()) d.date = today;
                else if (existing || reviewed) {
                    d.date = tp.user.initialFinishDate(today, existing ? localDay : reviewed.release.date);
                } else {
                    const pending = container.createDiv({ text: "Checking release date…", attr: { role: "status" } });
                    pending.createSpan({ cls: "jp-busy" });
                    step?.setPrimary(null, false);
                    const live = el => !closed && !sheet?.retired && currentViewingControl(el) && drafts.get(keyOf(movie)) === d;
                    void (async () => {
                        let date;
                        try {
                            const data = await releaseDetails(movie);
                            if (!live(pending)) return;
                            scoped.check();
                            date = selectRelease(movie, data).date;
                        } catch { /* No verified day. Leave the first watch editable with Today. */ }
                        if (!live(pending)) return;
                        d.date ??= tp.user.initialFinishDate(today, date);
                        renderFields(container, movie, d, mode, changed, step);
                        if (!live(container)) return;
                        // A seeded date can enable Save without an edit. The pane's
                        // edit callback also picks the previewed row, so refresh only.
                        if (step) changed();
                        else sheet.picker.refreshFooter();
                    })();
                    return;
                }
            }
            let lists;
            try {
                lists = playlists();
            } catch (error) {
                if (!scoped) throw error;
                // Leave the step mounted so Back and Escape can still return to the picker.
                needsReopen = true;
                container.createDiv({ text: "The Movies folder is unavailable. Check it in Library settings and reopen Add movie.", attr: { role: "alert" } });
                step?.setPrimary(null, false);
                return;
            }
            if (completed) {
                const add = group(container);
                const dateLabel = "Watched";
                add((setting) => setting.setName(dateLabel).addText((t) => {
                    t.inputEl.type = "date";
                    t.inputEl.max = todayIso();
                    t.inputEl.required = true;
                    t.inputEl.setAttribute("aria-label", dateLabel);
                    const validate = () => {
                        const message = validDate(d.date) ? "" : "Choose a valid date on or before today.";
                        t.inputEl.setAttribute("aria-invalid", String(Boolean(message)));
                        t.inputEl.setCustomValidity?.(message);
                        setting.setDesc?.(message);
                    };
                    const live = () => !closed && !sheet?.retired && currentViewingControl(t.inputEl)
                        && (!movie || drafts.get(keyOf(movie)) === d);
                    t.setValue(d.date).onChange((v) => {
                        if (!live()) return;
                        d.date = v;
                        validate();
                        changed();
                    });
                    validate();
                    // A hidden pane can stay mounted behind the compact step. Stop
                    // stale clicks before the picker changes even its input value.
                    setting.settingEl.addEventListener("click", event => {
                        if (!live()) event.stopImmediatePropagation();
                    }, true);
                    const release = existing ? localDay : reviewed?.release.date;
                    const quick = attachQuickDates(setting, t, release, new Date(todayIso() + "T12:00:00"));
                    // The Today default does not wait on preview. Only verified details
                    // can add a release preset, never the search row's suggested date.
                    if (scoped && movie?.id && !existing && !reviewed) {
                        void (async () => {
                            let verified;
                            try {
                                const data = await releaseDetails(movie);
                                if (!live()) return;
                                scoped.check();
                                verified = selectRelease(movie, data);
                            } catch { return; } // Keep the editable date without a release preset.
                            quick.setRelease(verified.date);
                            showMeta?.(releases.get(movie));
                        })();
                    }
                }));
                // Recreate only the conditional row. Replacing the date input loses
                // partly entered native dates and disconnects the focused Watched on field.
                let placeRow, gradeRow, unbind;
                const addPlace = build => add(setting => {
                    placeRow = setting.settingEl;
                    gradeRow?.before(placeRow);
                    build(setting);
                });
                const syncPlace = () => {
                    unbind?.(); unbind = undefined;
                    placeRow?.remove();
                    placeRow = undefined;
                    if (d.viewingMode === "Theater") {
                        // Only an explicit change can bind a new handle. A redraw can
                        // restore the same choice, never a replacement at its path.
                        const choices = theaters(d.selectedTheater);
                        const target = value => {
                            const matches = choices.filter(choice => choice.value === value);
                            return matches.length === 1 ? matches[0].target : null;
                        };
                        if (watchHost && d.theater && currentViewingControl(container)) {
                            const current = target(d.theater);
                            if (!current || current.file !== d.selectedTheater?.file || current.path !== d.selectedTheater.path
                                || current.parent !== d.selectedTheater.parent) {
                                d.theater = "";
                                d.selectedTheater = null;
                            }
                        }
                        if (choices.length) dropdown(addPlace, "Theater", choices, d.theater, "Choose a theater", (v) => {
                            d.theater = v;
                            d.selectedTheater = target(v);
                            changed();
                        });
                        else addPlace(setting => setting.setName("No saved theaters yet."));
                        if (watchHost?.addTheater) {
                            const row = placeRow;
                            const controls = row.querySelector(".setting-item-control") || row;
                            controls.addClass("library-watch-theater-controls");
                            const button = controls.createEl("button",
                                {text: "Add theater…", attr: {type: "button", title: "Find a theater and save it as a separate note."}});
                            button.addEventListener("click", async () => {
                                if (d.addingTheater || !currentViewingControl(button) || sheet?.retired) return;
                                const child = new AbortController();
                                const existing = movie && existingOf(movie);
                                const targetPath = existing?.file?.path, targetTime = existing?.file?.stat?.mtime;
                                const live = () => {
                                    if (d.addingTheater !== child || child.signal.aborted || sheet?.retired ||
                                        !button.isConnected || button.closest("[hidden]") || d.viewingMode !== "Theater") return false;
                                    try {
                                        if (existing && scoped) {
                                            scoped.checkFile(existing.file, targetPath);
                                            if (existing.file.stat.mtime !== targetTime) return false;
                                        }
                                        return !movie || drafts.get(keyOf(movie)) === d;
                                    } catch { return false; }
                                };
                                const observer = new MutationObserver(() => { if (!live()) child.abort(); });
                                d.addingTheater = child;
                                button.disabled = true;
                                changed();
                                observer.observe(button.ownerDocument.body, {childList: true, subtree: true});
                                try {
                                    const chosen = await watchHost.addTheater(
                                        scopedApp => tp.user.MovieTheaterUtils(scopedApp, tp), child.signal, live);
                                    if (chosen && live()) {
                                        d.selectedTheater = captureTheater(chosen.file, chosen.link);
                                        d.theater = chosen.link;
                                        syncPlace();
                                    }
                                } catch {
                                    if (live()) services.queue.toast("Couldn’t select the theater. Check your saved theaters before adding another.");
                                } finally {
                                    observer.disconnect();
                                    if (d.addingTheater === child) delete d.addingTheater;
                                    button.disabled = false;
                                    if (placeRow?.isConnected && !sheet?.retired) {
                                        changed();
                                        (button.isConnected ? button : placeRow.querySelector("select:not(.is-measuring)"))?.focus();
                                    }
                                }
                            });
                        }
                    }
                    if (d.viewingMode === "Service or format") addPlace(setting => setting.setName("Name").addText(t => {
                        t.inputEl.setAttribute("aria-label", "Name");
                        t.inputEl.placeholder = "Enter a name";
                        t.setValue(d.service).onChange(liveChange(t.inputEl, v => {
                            d.service = v;
                            const invalid = v.trim() && !serviceName(v);
                            t.inputEl.setAttribute("aria-invalid", String(Boolean(invalid)));
                            setting.setDesc?.(invalid ? "Use a name without links, brackets or vertical bars." : "");
                            changed();
                        }));
                        unbind = watchHost?.bindServices?.(t.inputEl);
                    }));
                };
                dropdown(add, "Watched on", modes, d.viewingMode, "Not recorded", (v) => {
                    d.viewingMode = v;
                    syncPlace();
                    changed();
                });
                syncPlace();
                const addGrade = build => add(setting => {
                    gradeRow = setting.settingEl;
                    build(setting);
                });
                dropdown(addGrade, "Grade", Schemas.GRADES.map((g) => ({ value: g, label: displayGrade(g) })), d.rating, "No grade", (v) => { d.rating = v; changed(); });
                const flag = (host, name, value, onChange) => host((setting) => setting.setName(name).addToggle((t) => {
                    t.toggleEl.setAttribute("aria-label", name);
                    t.setValue(value).onChange(liveChange(t.toggleEl, onChange));
                }));
                flag(add, "Favourite", d.favorite, (v) => { d.favorite = v; changed(); });
                const words = group(container, "is-review");
                const textArea = (name, build) => words((setting) => setting.setName(name).setClass("library-tv-review").addTextArea((t) => {
                    t.inputEl.setAttribute("aria-label", name);
                    build(t);
                }));
                textArea("Review", (t) => { t.setValue(d.reviewText).onChange(liveChange(t.inputEl, v => { d.reviewText = v; changed(); })); t.inputEl.rows = 3; });
                textArea("Viewing notes", (t) => { t.setPlaceholder("Format, crowd, seat…").setValue(d.viewingNotes).onChange(liveChange(t.inputEl, v => { d.viewingNotes = v; changed(); })); t.inputEl.rows = 2; t.inputEl.addClass("is-short"); });
                // The title-only creator has no Review later field.
                if (movie) flag(group(container), "Review later", d.reviewLater, (v) => { d.reviewLater = v; changed(); });
            } else {
                const words = group(container, "is-review");
                const quickNoteLabel = "Quick note";
                words((setting) => setting.setName(quickNoteLabel).setClass("library-tv-review").addTextArea((t) => {
                    t.inputEl.setAttribute("aria-label", quickNoteLabel);
                    t.setPlaceholder("Why this one, who recommended it…").setValue(d.quickNote).onChange(liveChange(t.inputEl, v => { d.quickNote = v; changed(); }));
                    t.inputEl.rows = 2;
                }));
            }
            if (lists.length) {
                const box = container.createDiv({ cls: "library-ep-host" });
                const head = box.createDiv({ cls: "library-ep-head" });
                head.createDiv({ cls: "library-ep-titles" }).createDiv({ cls: "library-ep-title", text: "Playlists" });
                const list = box.createDiv({ cls: "library-ep-list" });
                lists.forEach((entry) => {
                    const row = list.createEl("label", { cls: "library-ep-row is-plain" });
                    const check = row.createEl("input", { cls: "task-list-item-checkbox", attr: { type: "checkbox" } });
                    check.checked = d.playlistLinks.includes(entry.value);
                    row.createSpan({ cls: "library-ep-name", text: entry.label });
                    check.addEventListener("change", liveChange(check, () => {
                        d.playlistLinks = check.checked ? [...d.playlistLinks, entry.value] : d.playlistLinks.filter((v) => v !== entry.value);
                        changed();
                    }));
                });
            }
        };
        const paneMode = () => { const aside = sheet?.contentEl.querySelector(".jp-aside"); return Boolean(aside && aside.offsetWidth > 0); };
        const paneControls = (movie, el, current) => {
            const d = draftFor(movie);
            el.addClass("library-pane-finish");
            renderFields(el, movie, d, current.destination === "Completed" ? "completed" : "details", () => {
                if (!current.selectedRows().some((row) => keyOf(row) === keyOf(movie))) current.pick(movie);
                current.picker.refreshFooter();
            });
        };

        const primaryForMovie = (movie, destination) => {
            const existing = existingOf(movie);
            if (existing) {
                if (preserveExistingStatus && playlistNames.length) return "Add to playlist";
                if (destination === "Completed") return watched(existing) ? "Log rewatch…" : "Log watch…";
                return statusOf(existing) === destination ? "Update" : `Move to ${displayStatus(destination, "movie").toLowerCase()}`;
            }
            return destination === "Completed" ? "Log watch…" : `Add to ${destination.toLowerCase()}`;
        };

        const openDetails = (current, movie) => {
            const draft = draftFor(movie);
            const completed = current.destination === "Completed";
            const step = current.showStep({
                title: "Details",
                primaryText: completed ? "Continue" : primaryForMovie(movie, current.destination),
                render: (body, step) => { renderFields(body, movie, draft, "details", () => {}, step); },
                onPrimary: () => {
                    if (needsReopen || ((playlist || compactSingle()) && (current.step !== step || !step.root.isConnected))) return;
                    if (!perTitleDetails) Object.assign(details, { playlistLinks: [...draft.playlistLinks], quickNote: draft.quickNote });
                    if (completed) { current.closeStep(); openRating(current, movie); return; }
                    if (!enqueue(movie, current.destination) && compactSingle()) return;
                    if (!compactSingle()) current.selected.clear();
                    current.closeStep();
                }
            });
        };

        const openRating = (current, movie) => {
            const rewatch = watched(existingOf(movie));
            const draft = draftFor(movie);
            let step = null;
            const sync = () => step?.setPrimary(rewatch ? "Log rewatch" : "Log watch", !needsReopen && validCompletion(draft));
            step = current.showStep({
                title: rewatch ? "Log rewatch" : "Log watch",
                primaryText: "Log watch",
                render: (body, api) => { renderFields(body, movie, draft, "completed", sync, api); },
                onPrimary: () => {
                    if (needsReopen || !validCompletion(draft) || ((playlist || compactSingle()) && (current.step !== step || !step.root.isConnected))) return;
                    if (!perTitleDetails) Object.assign(details, { playlistLinks: [...draft.playlistLinks] });
                    if (!enqueue(movie, "Completed", completionFrom(draft)) && compactSingle()) return;
                    if (!compactSingle()) current.selected.clear();
                    current.closeStep();
                }
            });
            sync();
        };

        // Manual details never share the TMDB/file draft map. Leave the picker mounted
        // so Back restores its search, selection and any result that arrived meanwhile.
        let manualDraft;
        const openManual = (current) => {
            if (!scoped || current.step || current.busy || onlineAdds || pausedSearch || !current.modalEl.isConnected || current.modalEl.inert) return;
            const picker = current.picker;
            const query = printedTitle(picker.input.value, Lens, tmdbSchema);
            const initial = Schemas.parseMediaLink(query) ? "" : query;
            // A destination choice does not turn a suggestion into an edited title.
            // Personal details for an old suggestion must not follow a different film.
            const keepTitle = manualDraft?.titleEdited || manualDraft?.title === initial;
            const destinationEdited = Boolean(manualDraft?.destinationEdited);
            let next = {
                ...(keepTitle ? manualDraft : { ...newDraft(), title: initial }),
                destinationEdited,
                destination: target || (destinationEdited ? manualDraft.destination : current.destination)
            };
            picker.root.inert = true;
            picker.input.disabled = true;

            // A delayed preview, link or genre response may need another provider call.
            // Release waiting work on either exit, with a closed sheet refusing lookup.
            const close = current.onClose;
            let resume;
            pausedSearch = new Promise(resolve => { resume = resolve; });
            const release = () => {
                current.onClose = close;
                pausedSearch = null;
                resume();
            };
            current.onClose = () => { closed = true; release(); close.call(current); };

            const show = (rating = false) => {
                // Retired controls cannot change the title or status under review.
                const draft = { ...next, playlistLinks: [...next.playlistLinks] };
                let step, input, path, matches, validTitle = false, busy = false;
                const live = () => Boolean(step && current.step === step && step.root.isConnected && !current.modalEl.inert);
                const sync = () => {
                    if (!live()) return;
                    const allowed = matches?.update(validTitle ? path.textContent : "") !== false;
                    const action = draft.destination === "Completed" ? "Continue" : `Add to ${draft.destination.toLowerCase()}`;
                    step.setPrimary(rating ? "Log watch" : action, !busy && !needsReopen && validTitle && allowed && (!rating || validCompletion(draft)));
                };
                const previewPath = () => {
                    const title = draft.title.trim();
                    validTitle = Boolean(title);
                    try { path.textContent = title ? scoped.manualPath(title) : scoped.folderPath; }
                    catch {
                        validTitle = false;
                        path.textContent = "Choose a title that can be used as a note name.";
                    }
                };
                const changed = () => {
                    if (busy || !live()) return;
                    manualDraft = next = { ...draft, playlistLinks: [...draft.playlistLinks] };
                    sync();
                };
                step = current.showStep({
                    title: rating ? "Log watch" : "Add without lookup",
                    subtitle: rating ? draft.title.trim() : "",
                    backText: rating ? "Back to title" : "Back to search", backHidden: true,
                    onBack() {
                        if (!current.modalEl.isConnected) return;
                        if (rating) { show(); return; }
                        release();
                        picker.root.inert = false;
                        picker.input.disabled = false;
                        picker.refresh();
                        if (!current.compact) picker.focus();
                    },
                    render(body, api) {
                        if (!rating) {
                            const field = form.section(body, "Title").createDiv({ cls: "jp-field" });
                            input = field.createEl("input", { cls: "jp-input", attr: { type: "text", "aria-label": "Title", autocomplete: "off" } });
                            input.value = draft.title;
                            input.addEventListener("input", () => {
                                if (!live() || busy) return;
                                draft.titleEdited = true;
                                draft.title = input.value;
                                previewPath();
                                changed();
                            });
                            // Older guarded hosts throw on reads of absent user scripts.
                            if ("manualTitleMatches" in tp.user) {
                                const active = () => live() && !busy;
                                matches = tp.user.manualTitleMatches?.({ medium: "movie", folderPath: scoped.folderPath, check: scoped.check })
                                    ?.mount(body, { input, active, close: () => { if (active()) current.close(); }, refresh: sync });
                            }
                            if (target) form.section(body, "Add to").createDiv({ text: displayStatus(target, "movie") });
                            else {
                                const choices = DESTINATIONS.map(value => ({ value, label: displayStatus(value, "movie") }));
                                form.chips(form.section(body, "Add to"), choices, draft.destination, value => {
                                    draft.destinationEdited = true;
                                    draft.destination = value;
                                    changed();
                                }).el.setAttribute("aria-label", "Add to");
                            }
                        }
                        path = form.section(body, "Save to").createDiv({ attr: { role: "status" } });
                        previewPath();
                        renderFields(body.createDiv(), null, draft, rating ? "completed" : "details", changed, api);
                    },
                    onPrimary() {
                        if (!live() || step.primary.disabled || busy || (rating && !validCompletion(draft))) return;
                        if (!rating && matches?.confirm(path.textContent) === false) return;
                        if (!rating && draft.destination === "Completed") { show(true); return; }
                        const submitting = value => {
                            busy = value;
                            step.body.inert = value;
                            step.root.querySelector(".jp-back").disabled = value;
                            sync();
                        };
                        submitting(true);
                        const done = files => {
                            if (!live()) return;
                            if (!files.length) { submitting(false); return; }
                            manualDraft = undefined;
                            next = { ...newDraft(), title: "", destination: draft.destination, destinationEdited: draft.destinationEdited };
                            show();
                        };
                        const movie = { manual: true, title: draft.title.trim() };
                        if (!enqueue(movie, draft.destination, rating ? completionFrom(draft) : null, { draft, done })) done([]);
                    }
                });
                // The picker's Back closes the active step before calling onBack.
                // Ignore a second click dispatched to an already retired step.
                step.root.addEventListener("click", event => {
                    if (!live() || busy) event.stopImmediatePropagation();
                }, true);
                sync();
                (input ?? step.body.querySelector("select:not(.is-measuring)"))?.focus();
            };
            show();
        };

        /* -------------------------------------------------------- links and lists */
        const resolveLink = async (link) => {
            if (link.source === "tmdb" && link.medium === "movie") {
                // A fallback lookup can bypass the typed provider. Check the pasted ID before matching any note.
                const requested = Number(link.id);
                if (scoped && (!Number.isSafeInteger(requested) || requested < 1 || String(requested) !== link.id)) return null;
                const movie = await tmdb(`movie/${link.id}`, {});
                if (scoped && movie?.id !== requested) return null;
                if (playlistWriter && (!playlistTmdb(link.id) || playlistTmdb(movie?.id) !== playlistTmdb(link.id))) return null;
                return annotate([withGenreIds(movie)])[0];
            }
            if (link.source === "imdb") {
                const found = await tmdb(`find/${link.id}`, { external_source: "imdb_id" });
                if (found?.movie_results?.[0]) return annotate([found.movie_results[0]])[0];
                if (found?.tv_results?.[0]) return { switchTo: "tv" };
                return null;
            }
            if (link.source === "letterboxd") {
                const cacheKey = `letterboxd:${link.id}`;
                // Older versions persisted empty parses for a month. Expire only that failed lookup.
                if (services.cache.get?.(cacheKey) === "") services.cache.set(cacheKey, "", 0);
                const tmdbId = await services.cache.wrap(cacheKey, 30 * 24 * 3600e3, async () => {
                    const page = await obsidian.requestUrl({ url: `https://letterboxd.com/film/${link.id}/` });
                    const id = page.text.match(/data-tmdb-id="(\d+)"|themoviedb\.org\/movie\/(\d+)/u)?.slice(1).find(Boolean);
                    if (!id || !/^[1-9]\d*$/u.test(id) || !Number.isSafeInteger(Number(id))) throw new Error("Missing movie identity");
                    return id;
                });
                return resolveLink({source: "tmdb", medium: "movie", id: tmdbId});
            }
            return null;
        };
        const onPaste = async (text, current) => {
            if (!await waitForSearch()) return;
            const lines = Schemas.parseBulkLines(text);
            if (lines.length > 1) {
                current.close();
                await app.plugins.getPlugin("jack-library").openListAdd({ medium: "movie", text });
                return;
            }
            const link = Schemas.parseMediaLink(text);
            if (!link) return;
            if (link.medium && link.medium !== "movie") { options.switchMedium?.(link.medium, text); return; }
            const movie = await resolveLink(link).catch(() => null);
            if (!await waitForSearch()) return;
            if (movie?.switchTo) { options.switchMedium?.(movie.switchTo, text); return; }
            if (!movie) { services.queue.toast("Couldn't find that link on TMDB", [], 4000); return; }
            if (current.source !== "tmdb") { current.lensBySource[current.source] = current.picker.lens; current.source = "tmdb"; current.render(); }
            current.picker.pin([movie]);
            current.select([movie]);
        };

        /* -------------------------------------------------------- sheet */
        // A compact action opens the log sheet. A resize must not turn that click into a save.
        let compactLogAction = false, switchingLogAction = false;
        const primaryFor = (count, destination) => {
            const logInPane = destination === "Completed" && paneMode();
            if (logInPane && compactLogAction) {
                switchingLogAction = true;
                queueMicrotask(() => {
                    switchingLogAction = false;
                    if (!closed && sheet?.modalEl.isConnected && !sheet.step) sheet.picker.refreshFooter();
                });
            }
            compactLogAction = destination === "Completed" && !logInPane;
            if (logInPane) {
                if (count > 1) return `Log ${count} movies`;
                return watched(existingOf(sheet?.selectedRows()[0])) ? "Log rewatch" : "Log watch";
            }
            if (count > 1) return `Add ${count} movies to ${displayStatus(destination, "movie")}`;
            return primaryForMovie(sheet?.selectedRows()[0], destination);
        };

        let previousDestination = "";
        let comingSummary = "";
        let discover = false;
        let searchKey;
        let manualOffer = false;
        const activeSearch = lens => Boolean(lens.text.trim() || lens.tokens.length);
        // Genre IDs arrive asynchronously. Key the request by the actual chips even
        // while all of them would otherwise resolve to the same trending endpoint.
        const remoteKey = (lens, base) => {
            const genres = (lens.tokens || []).filter(token => token.key === "genre");
            if (!genres.length || lens.text?.trim()) return base;
            return JSON.stringify([base, lens.sort, genres.map(({negate, values}) => [negate, values])]);
        };
        const searchFor = lens => remoteKey(lens, Schemas.tmdbRequestFor(lens, {}).key);
        const comingFor = lens => remoteKey(lens, Schemas.tmdbComingFor(lens, {}, "movie", Date.now(), 1).key);
        const comingExtras = {
            sorts: [{ key: "soonest", label: "Soonest", get: (row) => row.coming_date, direction: "asc" }],
            groups: [{ key: "month", label: "Month", get: (row) => Schemas.comingMonth(row.coming_date, Date.now()) }]
        };
        const comingItem = row => item(row, false);
        sheet = Picker.openSheet(app, {
            obsidian, Lens: pickerLens,
            id: "movie-add",
            title: playlist ? `Add to ${playlist.title}` : options.label || (target ? `Add to ${displayStatus(target, "movie").toLowerCase()}` : "Add movie"),
            noun: ["movie", "movies"],
            titleMenu: options.titleMenu,
            compact: options.compact,
            source: String(options.initialMode || "tmdb").toLowerCase() === "local" ? "local" : "tmdb",
            initialSearch: options.initialSearch || "",
            destinations: DESTINATIONS,
            idleSummary: (current) => current.source === "coming" ? comingSummary : "",
            onSource: (key, current) => {
                if (playlist || target) return;
                if (key === "coming") { previousDestination = current.destination; current.destination = "Index"; }
                else if (previousDestination) { current.destination = previousDestination; previousDestination = ""; }
            },
            destination: playlist ? "Backlog" : target || "Queue",
            lockDestination: Boolean(target),
            multi: () => !playlist && options.enableBulkSelection === true,
            editPreview: Boolean(playlist),
            canPick: movie => playlist && existingTitleRow(movie) ? existingTitle : true,
            keyOf, tone,
            resultKey: row => !row.manual && !row.file && row.id ? String(row.id) : null,
            canCommit: (current) => !needsReopen && !current.selectedRows().some(pendingMovie) && (current.destination !== "Completed" || !paneMode() || !compactLogAction && !switchingLogAction && current.selectedRows().every((movie) => validCompletion(draftFor(movie)))),
            summary: (current) => {
                const rows = current.selectedRows();
                if (current.destination !== "Completed" || !paneMode() || rows.length < 2) return "";
                const ready = rows.filter((movie) => validCompletion(draftFor(movie))).length;
                return ready === rows.length ? `${rows.length} movies` : `${ready} of ${rows.length} ready`;
            },
            primaryText: primaryFor,
            saved: (source) => services.saved.for(`movie-add:${source}`),
            onPaste: playlist ? undefined : onPaste,
            secondary: (current) => {
                if (pausedSearch) return null;
                const rows = current.selectedRows();
                if (rows.length === 1 && !paneMode() && !(preserveExistingStatus && playlistNames.length)) {
                    return { text: "Details…", enabled: !pendingMovie(rows[0]), run: () => { if (!pendingMovie(rows[0])) openDetails(current, rows[0]); } };
                }
                return scoped && current.source === "tmdb" && !manualOffer
                    ? { text: "Add without lookup", enabled: !current.busy && !onlineAdds, run: () => openManual(current) } : null;
            },
            swipe: {
                right: { label: displayStatus(target, "movie") || "Add", icon: "plus", tone: "blue", run: (movie, current) => {
                    if (pausedSearch || pendingMovie(movie)) return;
                    if (playlist && existingTitleRow(movie)) return current.pick(movie);
                    // Keep the original reviewed row through the rating sheet and
                    // queued recheck. Never copy its evidence to the fresh row.
                    const targetRow = current.source === "tmdb" ? retainedSelection(movie) ?? movie : movie;
                    return current.destination === "Completed" ? openRating(current, targetRow) : enqueue(targetRow, current.destination);
                } },
                left: { label: "Preview", icon: "eye", tone: "purple", run: (movie, current) => { if (!pausedSearch) current.picker.peek(movie); } }
            },
            sources: {
                tmdb: {
                    label: "TMDB",
                    schema: tmdbSchema,
                    ...(initialGenre && {lens: {text: "", tokens: genreTokens()}}),
                    facets: ["genre", "decade", "language", "library"],
                    flags: ["new"],
                    placeholder: () => "Search TMDB",
                    preview,
                    previewControls: paneControls,
                    remote: {
                        delay: 260,
                        pageSize: 20,
                        key: (lens) => {
                            manualOffer = false;
                            if (activeSearch(lens)) discover = false;
                            searchKey = scoped && !discover && !activeSearch(lens) ? null : searchFor(lens);
                            return searchKey;
                        },
                        cached: (lens) => {
                            const request = Schemas.tmdbRequestFor(lens, genreMap);
                            return services.cache.has(`tmdb:${request.endpoint}?${Object.entries({ ...request.params, page: "1" }).sort().map(([k, v]) => `${k}=${v}`).join("&")}`);
                        },
                        fetch: async (lens, page = 1) => {
                            const key = searchFor(lens);
                            const current = () => searchKey === key && (!sheet || sheet.source === "tmdb");
                            if (!current()) return [];
                            await genresReady();
                            if (!current()) return [];
                            const request = Schemas.tmdbRequestFor(lens, genreMap);
                            if (initialGenre && !lens.text.trim() && !request.params.with_genres &&
                                lens.tokens.some(token => token.key === "genre" && !token.negate && token.values.includes(initialGenre.name))) {
                                // A missing genre list must not silently broaden a genre browse to trending.
                                genres = undefined;
                                throw new Error("Movie genre is unavailable");
                            }
                            const data = await tmdb(request.endpoint, { ...request.params, page: String(page) }, current);
                            if (!await waitForSearch() || !current()) return [];
                            const rows = annotate(data?.results || []);
                            return rows;
                        }
                    },
                    item: movie => {
                        const caption = item(movie, false);
                        const retained = retainedSelection(movie);
                        if (retained) caption.year = releases.get(retained).release.year;
                        return caption;
                    },
                    empty: ({ lens, error, clear, retry }) => {
                        if (scoped && !discover && !activeSearch(lens)) return {
                            icon: "film", title: "Search TMDB",
                            actions: [{ text: "Discover", onClick: event => {
                                if (!event.currentTarget.isConnected || sheet.step) return;
                                discover = true;
                                sheet.picker.reload();
                            } }]
                        };
                        const text = String(lens?.text || "").trim();
                        const typedWriter = scoped || previewWriter || app.plugins?.getPlugin?.("jack-library")?.g10Approved?.("movie") === true;
                        manualOffer = Boolean(scoped && text);
                        const manual = typedWriter && text ? [{ text: "Add without lookup…", onClick: event => {
                            if (scoped) { if (event.currentTarget.isConnected) openManual(sheet); return; }
                            const destination = sheet?.destination;
                            if (destination === "Completed") { services.queue.toast("Add it to a list first, then Log watch on its page", [], 5000); return; }
                            enqueue({ id: null, manual: true, title: text }, destination || "Queue");
                        } }] : [];
                        if (error) return { icon: "wifi-off", title: searchProblem("TMDB", error), actions: [{ text: "Try again", onClick: retry }, ...manual] };
                        return { icon: "film", title: "No matching movies on TMDB", actions: [...(lens.tokens.length ? [{ text: "Clear filters", onClick: clear }] : []), ...manual] };
                    }
                },
                coming: {
                    schema: Schemas.movieTmdbSchema(Lens, genreMap, comingExtras),
                    label: "Coming soon",
                    view: "list",
                    lens: { text: options.initialSearch || "", tokens: [], group: "month", sort: "soonest" },
                    facets: ["genre", "library"],
                    flags: ["new"],
                    placeholder: () => "Search what’s coming",
                    preview,
                    previewControls: paneControls,
                    remote: {
                        delay: 260,
                        key: (lens) => (searchKey = comingFor(lens)),
                        fetch: async (lens, page = 1) => {
                            if (page !== 1) return [];
                            const now = Date.now();
                            const key = comingFor(lens);
                            const current = () => searchKey === key && (!sheet || sheet.source === "coming");
                            comingSummary = "";
                            await genresReady();
                            if (!current()) return [];
                            const requests = [1, 2, 3].map((number) => Schemas.tmdbComingFor(lens, genreMap, "movie", now, number));
                            const pages = await Promise.all(requests.map((request) => tmdb(request.endpoint, request.params, current)));
                            if (!current()) return [];
                            const rows = annotate(pages.flatMap((data) => data?.results || []).slice(0, 60)).map(row => ({...row}));
                            for (const row of rows) row.coming_date = MovieUtils.catalogRelease(row).date;
                            const confirmed = rows.filter(row => Schemas.inComingWindow(row.coming_date, now));
                            if (Number(pages[0]?.total_results) > 60) comingSummary = `${confirmed.length} of ${pages[0].total_results}`;
                            return Schemas.sortComing(confirmed, (row) => row.coming_date);
                        }
                    },
                    item: comingItem,
                    empty: ({ error, lens, clear, retry }) => error
                        ? { icon: "wifi-off", title: searchProblem("TMDB", error), actions: [{ text: "Try again", onClick: retry }] }
                        : { icon: "film", title: "No upcoming movies match", actions: lens.tokens.length ? [{ text: "Clear filters", onClick: clear }] : [] }
                },
                local: {
                    label: "Library",
                    schema: librarySchema,
                    lens: {
                        text: options.initialSearch || "",
                        tokens: initialGenre ? genreTokens() : preserveExistingStatus && playlistNames.length
                            ? [{ key: "playlist", negate: true, op: "is", values: [playlistNames[0]] }]
                            : target ? [{ key: "status", negate: true, op: "is", values: [target] }] : []
                    },
                    facets: ["genre", "decade", "director", "status", "grade", "playlist"],
                    flags: ["favorite", "watched", "oscar"],
                    placeholder: () => {
                        const count = libraryRows().length;
                        return `Search ${count.toLocaleString()} ${count === 1 ? "movie" : "movies"}`;
                    },
                    rows: libraryRows,
                    preview,
                    previewControls: paneControls,
                    item: (movie) => item(movie, true),
                    empty: ({ lens, clear }) => ({ icon: "film", title: "No movies match", actions: lens.tokens.length ? [{ text: "Clear filters", onClick: clear }] : [] })
                }
            },
            commit: async (rows, destination, current) => {
                if (pausedSearch) return { handedOff: true };
                if (playlist && (playlist.submitted || rows.some(existingTitleRow))) return { handedOff: true };
                if (playlist && rows.length !== 1) { new obsidian.Notice("Add one title at a time"); return { handedOff: true }; }
                const retainSelection = compactSingle() && rows.length === 1;
                // Per-title jobs keep their individual Undo; the action gets at most one success cue.
                const feedbackGroup = rows.length > 1 ? {expected: rows.length, files: []} : undefined;
                if (paneMode()) {
                    if (destination === "Completed" && !rows.every((movie) => validCompletion(draftFor(movie)))) return { handedOff: true };
                    rows.forEach((movie) => {
                        const d = draftFor(movie);
                        if (!perTitleDetails) Object.assign(details, { playlistLinks: [...d.playlistLinks], quickNote: d.quickNote });
                        enqueue(movie, destination, destination === "Completed" ? completionFrom(d) : null, undefined, retainSelection, feedbackGroup);
                        if (!retainSelection) drafts.delete(keyOf(movie));
                    });
                } else if (destination === "Completed") {
                    openRating(current, rows[0]);
                    return { handedOff: true };
                } else {
                    rows.forEach((movie) => enqueue(movie, destination, null, undefined, retainSelection, feedbackGroup));
                }
                return retainSelection ? { queued: true, retainSelection: true } : { queued: true };
            }
        });
        sheet.modalEl.addClass("library-add-sheet");
        if (playlist) playlist.attach(sheet, { keyOf, existing: existingTitleRow, resolve: resolveLink, source: "tmdb", toast: services.queue.toast });
        else if (options.pasted) window.setTimeout(() => onPaste(options.pasted, sheet), 60);
        // Warm the next medium's first screen while this one is in use.
        if (!scoped && !playlist && !initialGenre) window.setTimeout(() => {
            if (sheet.modalEl.isConnected && !sheet.modalEl.inert) tmdb("trending/tv/week", { page: "1" }).catch(() => {});
        }, 1500);
        return sheet;
    } catch (error) {
        console.error("Library: Add movie failed");
        new tp.obsidian.Notice(error?.message === "Library: media folder settings are not confirmed"
            ? "Confirm your collection folders in Library settings before opening Add movie."
            : "Couldn’t open Add movie. Check the Movies folder in Library settings.");
        return null;
    }
}

module.exports = movieAddLens;
