const { searchProblem, addProblem } = require("./JackMediaServices");
/*
 * Bundled Add TV picker for the confirmed TV folder. Keep the initial choice
 * local. Only TemplaterCompat supplies the scoped host and authorized importer.
 */
const { calendarDate, tmdbScore, previewIndex } = require("./add-details");
async function scopedTvAddLens(tp, options, openScoped, tvAdd) {
    options ||= {};
    try {
        const scoped = openScoped();
        const { app, obsidian } = tp;
        const Lens = tp.user.JackLens();
        const Schemas = tp.user.MediaLensSchemas();
        const Picker = tp.user.JackPicker();
        const services = tp.user.JackMediaServices(obsidian);
        await services.saved.ready();
        scoped.check();

        const tmdb = async (endpoint, params = {}) => {
            scoped.check();
            const provider = tp.user.addProviders()?.tmdb;
            if (typeof provider?.request !== "function") throw new Error("Library: TV provider unavailable");
            return provider.request(endpoint, params);
        };
        const genreMap = {};
        let genres;
        const genresReady = () => genres ??= tmdb("genre/tv/list", {})
            .then((data) => Object.assign(genreMap, Object.fromEntries((data?.genres || []).map((genre) => [genre.id, genre.name]))))
            .catch(() => genreMap);

        const seriesNotes = scoped.rows;
        const canPick = row => row.file && !row.frontmatter.tmdb_id
            ? `Review the TMDB ID in the series note for ${title(row.frontmatter.Title || row.file.basename)} before adding it from TMDB.`
            : true;
        const ambiguousSources = new WeakSet();
        const libraryByTmdb = () => previewIndex(seriesNotes().filter((row) => row.frontmatter.tmdb_id).map((row) => [String(row.frontmatter.tmdb_id), row]), ambiguousSources);
        const annotate = (shows) => {
            scoped.check();
            const owned = libraryByTmdb();
            return shows.map((show) => {
                const match = owned.get(String(show.id));
                return { ...show, genre_ids: show.genre_ids || (show.genres || []).map((genre) => genre.id), existing: match || null, existingStatus: String(match?.frontmatter.Status || "") };
            });
        };

        const coverOf = (raw) => {
            const target = String(raw || "").replace(/^!?\[\[/u, "").replace(/\]\]$/u, "").split("|")[0].trim();
            if (!target) return "";
            if (/^https?:\/\/image\.tmdb\.org\/t\/p\/(original|w500|w780)\//iu.test(target)) return target.replace(/\/t\/p\/[^/]+\//u, "/t/p/w342/");
            if (/^(?:https?:|data:|app:)/iu.test(target)) return target;
            const file = app.vault.getAbstractFileByPath(target) || app.metadataCache.getFirstLinkpathDest(target, "");
            return file ? app.vault.getResourcePath(file) : "";
        };
        const tone = (status) => ({ Watching: "green", Queue: "blue", Backlog: "orange", Index: "purple", Completed: "green" }[status] || "");
        const title = (value) => String(value || "").replace(/\s*\(\d{4}\)\s*$/u, "");

        const destinations = ["Watching", "Queue", "Backlog", "Index", "Completed"];
        const target = destinations.includes(options.targetStatus) ? options.targetStatus : "";
        const searchSchema = Schemas.tvTmdbSchema(Lens, genreMap);
        let discover = false;
        let searchKey = null;
        const hasTerms = lens => Boolean(lens.text?.trim() || lens.tokens?.length);

        const tmdbItem = (show) => ({
            title: show.name,
            year: String(show.first_air_date || "").slice(0, 4),
            meta: [(show.genre_ids || []).map((id) => genreMap[id]).filter(Boolean).slice(0, 2).join(", "), show.vote_count >= 25 ? `★ ${Number(show.vote_average).toFixed(1)}` : ""].filter(Boolean).join(" · "),
            metaShort: show.vote_count >= 25 ? `★ ${Number(show.vote_average).toFixed(1)}` : "",
            cover: show.existing ? coverOf(show.existing.frontmatter.Cover) || (show.poster_path ? `https://image.tmdb.org/t/p/w342${show.poster_path}` : "") : (show.poster_path ? `https://image.tmdb.org/t/p/w342${show.poster_path}` : ""),
            icon: "tv",
            badge: show.existingStatus,
            badgeTone: tone(show.existingStatus)
        });
        const libraryItem = (row) => {
            const fm = row.frontmatter;
            const seasons = Number(fm["Total Seasons"]) || 0;
            return {
                title: title(fm.Title || row.file.basename),
                year: String(fm["First Aired"] || "").slice(0, 4),
                meta: [Schemas.names(fm.Network)[0], seasons ? `${seasons} season${seasons === 1 ? "" : "s"}` : "", fm["Airing Status"]].filter(Boolean).join(" · "),
                metaShort: Schemas.names(fm.Network)[0] || "",
                cover: coverOf(fm.Cover),
                icon: "tv",
                badge: String(fm.Status || ""),
                badgeTone: tone(String(fm.Status || ""))
            };
        };

        let pausedPreview = false;
        const preview = async (row) => {
            scoped.check();
            const fm = row.file ? row.frontmatter : row.existing?.frontmatter || {};
            const id = row.file ? fm.tmdb_id : row.id;
            // A local Library row and a hidden Search pane must not warm the provider.
            if (sheet?.step && !sheet.compact && !row.file) pausedPreview = true;
            const data = id && !row.file && !sheet?.step && sheet?.modalEl.isConnected && (sheet.compact || sheet.picker.hasAside)
                ? await tmdb(`tv/${id}`, { append_to_response: "credits" }).catch(() => null) : null;
            scoped.check();
            if (data?.id != null && String(data.id) !== String(id)) return null;
            const aired = calendarDate(row.coming_date || data?.first_air_date || row.first_air_date || fm["First Aired"]);
            const seasons = Number(data?.number_of_seasons || fm["Total Seasons"] || 0);
            const episodes = Number(data?.number_of_episodes || fm["Total Episodes"]);
            const names = values => values?.map(entry => entry?.name).filter(Boolean);
            const genres = names(data?.genres) || (row.genre_ids || []).map(id => genreMap[id]).filter(Boolean);
            const airing = String(data?.status || fm["Airing Status"] || "");
            const AIRING = { "Returning Series": "returning", Ended: "ended", Canceled: "cancelled", Cancelled: "cancelled", "In Production": "in production", Planned: "planned", Pilot: "pilot" };
            const name = String(data?.name || "");
            return {
                title: name && name === name.toUpperCase() && /\p{Lu}{2}/u.test(name) ? name.toLowerCase().replace(/(^|[\s:-])(\p{L})/gu, (all, lead, letter) => lead + letter.toUpperCase()) : undefined,
                meta: [aired, seasons ? `${seasons} season${seasons === 1 ? "" : "s"}` : "", episodes > 0 && `${episodes} episode${episodes === 1 ? "" : "s"}`, data?.networks?.[0]?.name || Schemas.names(fm.Network)[0], AIRING[airing] ?? airing.toLowerCase()].filter(Boolean).join(" · "),
                facts: [["Created by", names(data?.created_by) || Schemas.names(fm["Created By"])], ["Genres", genres.length ? genres : Schemas.names(fm.Genres)]],
                ambiguousSource: ambiguousSources.has(row.existing),
                series: {
                    seasons: data?.number_of_seasons ?? fm["Total Seasons"], episodes: data?.number_of_episodes ?? fm["Total Episodes"],
                    airing, network: data?.networks?.[0]?.name || Schemas.names(fm.Network)[0],
                    first: row.coming_date || data?.first_air_date || row.first_air_date || fm["First Aired"],
                    next: data?.next_episode_to_air?.air_date, last: data?.last_air_date || data?.last_episode_to_air?.air_date || fm["Last Aired"],
                    saved: Boolean(row.file || row.existing)
                },
                imdb: data?.external_ids?.imdb_id || data?.imdb_id,
                score: tmdbScore(data) || tmdbScore(row),
                overview: data?.overview || row.overview || String(fm.Overview || fm.Description || ""),
                people: names(data?.credits?.cast)?.slice(0, 6)
            };
        };

        /* -------------------------------------------------------- writing */
        const toShow = (row) => {
            if (row.file) {
                const fm = row.frontmatter;
                const aired = String(fm["First Aired"] || "");
                return { source: "local", id: fm.tmdb_id, name: title(fm.Title || row.file.basename), date: aired, year: aired.slice(0, 4), releaseYear: aired.slice(0, 4), overview: "", poster: String(fm.Cover || ""), backdrop: String(fm.Banner || ""), network: "", networks: [], status: "", rank: 0 };
            }
            const year = String(row.first_air_date || "").slice(0, 4) || "TBA";
            return {
                source: "search", id: row.id, name: row.name, date: row.first_air_date || "", year, releaseYear: year,
                overview: row.overview || "",
                poster: row.poster_path ? `https://image.tmdb.org/t/p/w500${row.poster_path}` : "",
                backdrop: row.backdrop_path ? `https://image.tmdb.org/t/p/w780${row.backdrop_path}` : "",
                network: "", networks: [], status: "", rank: 0,
                popularity: row.popularity || 0, voteCount: row.vote_count || 0, voteAverage: row.vote_average || 0,
                genreNames: (row.genre_ids || []).map((id) => genreMap[id]).filter(Boolean)
            };
        };
        let sheet = null;
        let completing = false;
        const keyOf = (row) => (row.file ? `file:${row.file.path}` : `tmdb:${row.id}`);
        const targetsFor = (rows, shows) => rows.map((row, index) => ({
            file: row.file || row.existing?.file,
            id: shows[index].id,
        }));
        const enqueue = (shows, destination, scopedImport, onDone) => {
            const names = shows.map((show) => show.name);
            services.queue.enqueue({
                addedTo: sheet, expectedSaves: shows.length, searchRows: shows,
                label: `Adding ${names.length === 1 ? names[0] : `${names.length} shows`}`,
                title: names.length === 1 ? names[0] : `${names.length} shows`,
                destination,
                success: destination === "Completed"
                    ? files => `${files.length === 1 ? files[0].basename : `${files.length} items`} → Finished`
                    : undefined,
                run: () => tvAdd.importShowsToStatus(tp, destination, shows, { suppressOpen: true, scopedImport }),
                cancel: () => onDone?.(false),
                done: ({ files, failures }) => {
                    onDone?.(!failures.length && files.length === shows.length);
                    if (!sheet) return;
                    if (sheet.modalEl.isConnected) {
                        if (sheet.source === "local") sheet.picker.setRows(seriesNotes());
                        else sheet.picker.refresh();
                    }
                }
            });
        };
        const add = (rows, destination) => {
            const shows = rows.map(toShow);
            enqueue(shows, destination, scoped.confirm(targetsFor(rows, shows)));
        };
        const reportFailure = (error) => new obsidian.Notice(addProblem(error, "Check the selected shows and the TV folder before continuing."));

        const complete = async (rows, current) => {
            if (completing) return;
            completing = true;
            try {
                // Snapshot the rows, their selection keys and their folder before the first prompt.
                const picked = rows.map(row => ({ row, key: keyOf(row), show: Object.freeze(toShow(row)) }));
                const scopedImport = await scoped.confirmCompletion(targetsFor(rows, picked.map(({ show }) => show)));
                const approved = [];
                for (const pick of picked) {
                    if (!current.modalEl.isConnected) return;
                    scoped.check();
                    const fm = (pick.row.file ? pick.row : pick.row.existing)?.frontmatter;
                    const dates = tp.user.tvFinishDates(tp.date.now("YYYY-MM-DD"), pick.show.date, fm);
                    const confirmed = await tvAdd.confirmScopedCompletion(tp, pick.show, services.bindTvCompletion, dates, current.modalEl);
                    if (!current.modalEl.isConnected) return;
                    scoped.check();
                    if (confirmed) approved.push({ ...pick, show: confirmed });
                }
                if (!approved.length) return;
                const saved = await new Promise(resolve => enqueue(approved.map(({ show }) => show), "Completed", scopedImport, resolve));
                if (saved) for (const { key, row } of approved) {
                    if (current.selected.get(key)?.row === row) current.selected.delete(key);
                }
            } catch (error) { reportFailure(error); }
            finally {
                completing = false;
                // The picker releases its commit busy flag after the handoff resolves.
                window.setTimeout(() => {
                    if (current.modalEl.isConnected) current.picker.refresh();
                }, 0);
            }
        };

        /* -------------------------------------------------------- local title */
        const localStatuses = destinations.filter(value => value !== "Completed");
        const ordinary = !options.playlist && options.target !== "preview" && (!options.targetStatus || target)
            && !["coming", "upcoming", "playlist"].includes(options.initialMode);
        const canEnter = current => ordinary && current.source === "tmdb" && localStatuses.includes(current.destination);
        let draftTitle, draftDestination;
        let pausedLookup = false;
        let pausedPaste, pasteGeneration = 0;
        const prefill = input => {
            const raw = input.trim();
            const parsed = Lens.parse(raw, searchSchema);
            const text = parsed.tokens.length ? parsed.text.trim() : raw;
            if (!text || Schemas.parseMediaLink(text) || /(?:^|\s)(?:\w+:\/\/|www\.|\[\[)/iu.test(text)) return "";
            const key = /^-?([\w-]+):/u.exec(text)?.[1];
            return key && (searchSchema.byName.has(Lens.fold(key)) || /^(is|has)$/iu.test(key)) ? "" : text;
        };
        const openManual = current => {
            if (!canEnter(current) || current.step || current.busy || completing || current.modalEl.inert || !current.modalEl.isConnected) return;
            const picker = current.picker;
            const form = Picker.form(obsidian);
            let destination = target || draftDestination || current.destination;
            let input, path, plan, matches;
            const live = () => current.step === step && step.root.isConnected && !current.modalEl.inert && canEnter(current);
            const update = () => {
                plan = null;
                try {
                    scoped.check();
                    if (input.value.trim()) plan = scoped.manual(input.value, destination);
                    path.textContent = plan?.path || scoped.root;
                } catch (error) { path.textContent = addProblem(error, "Check the show title and the TV folder."); }
                const reviewed = matches?.update(plan?.path ?? "") !== false;
                step.setPrimary(`Add to ${destination.toLowerCase()}`, Boolean(plan) && reviewed);
            };
            picker.input.disabled = true;
            const alreadyStyled = current.modalEl.classList.contains("library-add-sheet");
            current.modalEl.addClass("library-add-sheet");
            const step = current.showStep({
                title: "Add without lookup",
                backText: "Back to search", backHidden: true,
                onBack() {
                    if (!alreadyStyled) current.modalEl.classList.remove("library-add-sheet");
                    if (!current.modalEl.isConnected) return;
                    picker.input.disabled = false;
                    if (pausedLookup) { pausedLookup = false; picker.reload(); }
                    // The picker memoizes its preview row even when the step hid the pane.
                    if (pausedPreview) { pausedPreview = false; picker.setAside(null); }
                    const resume = pausedPaste;
                    pausedPaste = undefined;
                    resume?.();
                    if (!current.compact) current.picker.focus();
                },
                render(body) {
                    const field = form.section(body, "Title").createDiv({ cls: "jp-field" });
                    input = field.createEl("input", { cls: "jp-input", attr: { type: "text", "aria-label": "Title", autocomplete: "off" } });
                    input.value = draftTitle ?? prefill(picker.input.value);
                    if ("manualTitleMatches" in tp.user) {
                        matches = tp.user.manualTitleMatches?.({medium: "tv", folderPath: scoped.root, check: scoped.check})
                            ?.mount(body, {input, active: live, close: () => current.close(), refresh: update});
                    }
                    input.addEventListener("input", () => {
                        if (!input.isConnected || input.disabled) return;
                        draftTitle = input.value;
                        update();
                    });
                    if (!target) {
                        const choices = localStatuses.map(value => ({ value, label: value }));
                        form.chips(form.section(body, "Add to"), choices, destination, value => {
                            if (!input.isConnected || input.disabled) return;
                            // Choosing a status does not adopt the current search prefill as a typed title.
                            draftDestination = destination = value;
                            update();
                        }).el.setAttribute("aria-label", "Add to");
                    }
                    path = form.section(body, "Save to").createDiv({ attr: { role: "status" } });
                },
                onPrimary() {
                    if (!plan || step.primary.disabled || !live()) return;
                    if (plan.title !== input.value.trim() || path.textContent !== plan.path) { update(); return; }
                    if (matches?.confirm(plan.path) === false) return;
                    const confirmed = plan;
                    const controls = step.root.querySelectorAll("input, button");
                    controls.forEach(control => { control.disabled = true; });
                    let added;
                    const done = ({ files = [], failures = [] } = {}) => {
                        if (!step.root.isConnected || current.step !== step) return;
                        if (files.length === 1 && !failures.length) {
                            added = files[0];
                            current.added.push(added);
                            input.value = "";
                            draftTitle = undefined;
                        }
                        controls.forEach(control => { control.disabled = false; });
                        update();
                        input.focus();
                    };
                    try {
                        scoped.check();
                        services.queue.enqueue({
                            feedbackTo: current, expectedSaves: 1, savedKind: "add",
                            label: `Adding ${confirmed.title}`, title: confirmed.title, destination: confirmed.status,
                            ownedWrites: true, quiet: true, run: confirmed.run, done, cancel: () => done(),
                            undone() {
                                current.added = current.added.filter(file => file !== added);
                                if (!current.modalEl.isConnected) return;
                                if (current.source === "local") current.picker.setRows(seriesNotes());
                                else current.picker.refreshFooter();
                            }
                        });
                    } catch (error) { done(); reportFailure(error); }
                }
            });
            update();
            input.focus();
        };

        /* -------------------------------------------------------- links and lists */
        const resolveLink = async (link) => {
            if (link.source === "tmdb" && link.medium === "tv") {
                // A fallback lookup can bypass the typed provider. Check the pasted ID before matching any note.
                const requested = Number(link.id);
                if (!Number.isSafeInteger(requested) || requested < 1 || String(requested) !== link.id) return null;
                const show = await tmdb(`tv/${link.id}`, {});
                if (show?.id !== requested) return null;
                return annotate([show])[0];
            }
            if (link.source === "imdb") {
                const found = await tmdb(`find/${link.id}`, { external_source: "imdb_id" });
                if (found?.tv_results?.[0]) return annotate([found.tv_results[0]])[0];
                if (found?.movie_results?.[0]) return { switchTo: "movie" };
            }
            return null;
        };
        const paste = async (text, current, inSearch) => {
            scoped.check();
            const lines = Schemas.parseBulkLines(text);
            if (lines.length > 1) {
                const library = app.plugins.getPlugin("jack-library");
                if (typeof library?.openListAdd !== "function") {
                    new obsidian.Notice("List Add is unavailable for the selected TV folder.");
                    return;
                }
                await library.openListAdd({ medium: "tv", text, requireScopedTv: true });
                if (!current.step) inSearch(() => current.close());
                return;
            }
            const link = Schemas.parseMediaLink(text);
            if (!link) return;
            if (link.medium && link.medium !== "tv") { options.switchMedium?.(link.medium, text); return; }
            const show = await resolveLink(link).catch(() => null);
            return inSearch(() => {
                if (show?.switchTo) { options.switchMedium?.(show.switchTo, text); return; }
                if (!show) { services.queue.toast("Couldn't find that link on TMDB", [], 4000); return; }
                if (current.source !== "tmdb") { current.lensBySource[current.source] = current.picker.lens; current.source = "tmdb"; current.render(); }
                current.picker.pin([show]);
                current.select([show]);
            });
        };

        const onPaste = (text, current, delay = 0) => {
            const generation = ++pasteGeneration, picker = current.picker;
            const query = () => JSON.stringify([picker.input.value, picker.lens, discover]);
            const before = query();
            pausedPaste = undefined;
            const inSearch = run => {
                if (generation !== pasteGeneration || current.picker !== picker || !current.modalEl.isConnected
                    || current.modalEl.inert || query() !== before) return;
                if (current.step) { pausedPaste = () => inSearch(run); return; }
                try { scoped.check(); return run(); }
                catch (error) { reportFailure(error); }
            };
            const start = () => inSearch(() => paste(text, current, inSearch).catch(reportFailure));
            if (delay) window.setTimeout(start, delay);
            else start();
        };

        let previousDestination = "";
        let comingSummary = "";
        const comingExtras = {
            sorts: [{ key: "soonest", label: "Soonest", get: (row) => row.coming_date, direction: "asc" }],
            groups: [{ key: "month", label: "Month", get: (row) => Schemas.comingMonth(row.coming_date, Date.now()) }]
        };
        const comingItem = (row) => {
            const base = tmdbItem(row);
            const date = new Date(`${row.coming_date}T00:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });
            const detail = (row.genre_ids || []).map((id) => genreMap[id]).filter(Boolean).slice(0, 2).join(", ");
            return { ...base, year: row.coming_date.slice(0, 4), meta: [date, detail].filter(Boolean).join(" · "), metaShort: date };
        };
        sheet = Picker.openSheet(app, {
            obsidian, Lens,
            id: "tv-add",
            title: options.label || (target ? `Add to ${target.toLowerCase()}` : "Add TV"),
            noun: ["show", "shows"],
            titleMenu: options.titleMenu,
            compact: options.compact,
            source: String(options.initialMode || "tmdb") === "local" ? "local" : "tmdb",
            initialSearch: options.initialSearch || "",
            destinations,
            idleSummary: (current) => current.source === "coming" ? comingSummary : "",
            onSource: (key, current) => {
                if (target) return;
                if (key === "coming") { previousDestination = current.destination; current.destination = "Index"; }
                else if (previousDestination) { current.destination = previousDestination; previousDestination = ""; }
            },
            destination: target || "Watching",
            lockDestination: Boolean(target),
            secondary: current => canEnter(current) ? {
                text: "Add without lookup", run: () => openManual(current),
            } : null,
            keyOf, tone,
            resultKey: row => row.id ? String(row.id) : null,
            canPick,
            saved: (source) => services.saved.for(`tv-add:${source}`),
            onPaste,
            swipe: {
                right: { label: target || "Add", icon: "plus", tone: "blue", run: (row, current) => {
                    if (current.step || !current.modalEl.isConnected || current.modalEl.inert) return;
                    const allowed = canPick(row);
                    if (allowed !== true) { new obsidian.Notice(allowed); return; }
                    try {
                        if (current.destination === "Completed") void complete([row], current);
                        else if (!completing) add([row], current.destination);
                    } catch (error) { reportFailure(error); }
                } },
                left: { label: "Preview", icon: "eye", tone: "purple", run: (row, current) => current.picker.peek(row) }
            },
            sources: {
                tmdb: {
                    label: "TMDB",
                    schema: searchSchema,
                    facets: ["genre", "decade", "language", "country", "library"],
                    flags: ["new"],
                    placeholder: () => "Search TMDB",
                    preview,
                    remote: {
                        delay: 260,
                        pageSize: 20,
                        key: lens => {
                            if (hasTerms(lens)) discover = false;
                            // Different genres share a trending key until their IDs arrive.
                            const genres = lens.text ? [] : (lens.tokens || []).filter(token => token.key === "genre");
                            const key = discover || hasTerms(lens) ? Schemas.tmdbRequestFor(lens, {}, "tv").key : null;
                            searchKey = genres.length ? JSON.stringify([key, genres, lens.sort]) : key;
                            return searchKey;
                        },
                        cached: (lens) => {
                            const request = Schemas.tmdbRequestFor(lens, genreMap, "tv");
                            return services.cache.has(`tmdb:${request.endpoint}?${Object.entries({ ...request.params, page: "1" }).sort().map(([k, v]) => `${k}=${v}`).join("&")}`);
                        },
                        fetch: async (lens, page = 1) => {
                            const key = searchKey;
                            const ready = () => {
                                if (!key || key !== searchKey || sheet?.source !== "tmdb" || !sheet.modalEl.isConnected) return false;
                                if (sheet.step) { pausedLookup = true; return false; }
                                return true;
                            };
                            if (!ready()) return [];
                            await genresReady();
                            if (!ready()) return [];
                            scoped.check();
                            const request = Schemas.tmdbRequestFor(lens, genreMap, "tv");
                            const data = await tmdb(request.endpoint, { ...request.params, page: String(page) });
                            if (key !== searchKey || !sheet.modalEl.isConnected) return [];
                            return annotate(data?.results || []);
                        }
                    },
                    item: tmdbItem,
                    empty: ({ error, lens, clear, retry }) => {
                        if (!discover && !hasTerms(lens)) return {
                            icon: "tv",
                            title: target === "Completed" ? "Search TMDB to confirm a rating and date" : "Search TMDB for a show",
                            actions: [{ text: "Discover", onClick: event => {
                                if (!event.currentTarget.isConnected || sheet.step || sheet.modalEl.inert || sheet.source !== "tmdb") return;
                                discover = true;
                                retry();
                            } }]
                        };
                        return error
                            ? { icon: "wifi-off", title: searchProblem("TMDB", error), actions: [{ text: "Try again", onClick: retry }] }
                            : { icon: "tv", title: "No matching shows on TMDB", actions: lens.tokens.length ? [{ text: "Clear filters", onClick: clear }] : [] };
                    }
                },
                coming: {
                    schema: Schemas.tvTmdbSchema(Lens, genreMap, comingExtras),
                    label: "Coming soon",
                    view: "list",
                    lens: { text: options.initialSearch || "", tokens: [], group: "month", sort: "soonest" },
                    facets: ["genre", "library"],
                    flags: ["new"],
                    placeholder: () => "Search what’s coming",
                    preview,
                    remote: {
                        delay: 260,
                        key: (lens) => Schemas.tmdbComingFor(lens, genreMap, "tv", Date.now(), 1).key,
                        fetch: async (lens, page = 1) => {
                            if (page !== 1) return [];
                            const now = Date.now();
                            comingSummary = "";
                            await genresReady();
                            if (sheet?.source !== "coming" || !sheet.modalEl.isConnected) return [];
                            scoped.check();
                            const requests = [1, 2, 3].map((number) => Schemas.tmdbComingFor(lens, genreMap, "tv", now, number));
                            const pages = await Promise.all(requests.map((request) => tmdb(request.endpoint, request.params)));
                            let rows = annotate(pages.flatMap((data) => data?.results || []));
                            rows = rows.map((row) => ({ ...row, coming_date: row.coming_date || Schemas.comingDate(row, "tv") })).filter((row) => Schemas.inComingWindow(row.coming_date, now));
                            if (Number(pages[0]?.total_results) > 60) comingSummary = `60 of ${pages[0].total_results}`;
                            return Schemas.sortComing(rows, (row) => row.coming_date);
                        }
                    },
                    item: comingItem,
                    empty: ({ error, lens, clear, retry }) => error
                        ? { icon: "wifi-off", title: searchProblem("TMDB", error), actions: [{ text: "Try again", onClick: retry }] }
                        : { icon: "tv", title: "No upcoming shows match", actions: lens.tokens.length ? [{ text: "Clear filters", onClick: clear }] : [] }
                },
                local: {
                    label: "Library",
                    schema: Schemas.tvLibrarySchema(Lens),
                    lens: { text: options.initialSearch || "", tokens: target ? [{ key: "status", negate: true, op: "is", values: [target] }] : [] },
                    facets: ["status", "genre", "network", "decade", "airing", "creator"],
                    flags: ["favorite"],
                    placeholder: () => `Search ${seriesNotes().length} shows`,
                    rows: seriesNotes,
                    preview,
                    item: libraryItem,
                    empty: ({ lens, clear }) => ({ icon: "tv", title: "No shows match", actions: lens.tokens.length ? [{ text: "Clear filters", onClick: clear }] : [] })
                }
            },
            commit: async (rows, destination, current) => {
                if (current.step) return { handedOff: true };
                if (destination === "Completed") {
                    await complete(rows, current);
                    return { handedOff: true };
                }
                if (completing) return { handedOff: true };
                try {
                    add(rows, destination);
                    return { queued: true };
                } catch (error) {
                    reportFailure(error);
                    return { failures: [{ message: error.message }] };
                }
            }
        });
        if (options.pasted) onPaste(options.pasted, sheet, 60);
        return sheet;
    } catch (error) {
        console.error("Library: Add TV failed");
        new tp.obsidian.Notice("Couldn’t open Add TV. Check the TV folder in Library settings.");
        return null;
    }
}

module.exports = scopedTvAddLens;
