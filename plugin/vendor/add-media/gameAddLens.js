const wishlistChoices = require("./wishlist-choices");
const { searchProblem, addProblem } = require("./JackMediaServices");
/*
 * gameAddLens — the parallel (preview) Add Game sheet.
 *
 * JackPicker.openSheet over IGDB (search, filtered browse, recent releases)
 * and the notes in Library/Video Games.
 *
 * Normal Add uses the captured folder for creation, moves and starts.
 * A playlist without a configured folder retains its own creation writer.
 *
 *   await tp.user.gameAddLens(tp, { targetStatus: "Backlog" })
 */
const { displayStatus } = require("../../src/display-format.ts");
const gameMovePostimage = require("./game-move-postimage");
const { playlistSession, existingTitle } = require("./playlist-session");
const { score100, previewIndex } = require("./add-details");

// JackLens dequotes search terms. Keep the printed words for Title and
// for the input rewritten after a chip, removing only recognized filters.
function printedTitle(input, Lens, schema) {
    return input.replace(/-?[^\s:"]+:(?:"[^"]*"?|\S*)|"[^"]*"?|\S+/gu,
        word => word.includes(":") && Lens.parse(word, schema).tokens.length ? "" : word).trim();
}

async function gameAddLens(tp, options = {}, openScopedCreation) {
    const { app } = tp;
    const unavailable = "Library: this action is unavailable in the selected Game folder";
    try {
        const scope = openScopedCreation?.();
        const playlistScope = options.playlist?.gameScope;
        const choices = wishlistChoices(scope ?? options.playlist, "game", () =>
            scope ? (playlistScope ? scope.destinations : [...scope.destinations, "In Progress"])
            : ["Queue", "Backlog", ...(options.playlist?.wishlistEnabled?.() ? ["Wishlist"] : []), "Index", "In Progress"], message => services.queue.toast(message));
        const {destinations} = choices;
        const checkDestination = scope?.checkDestination ?? options.playlist?.checkDestination;
        if (options.targetStatus && (options.playlist || !destinations.includes(options.targetStatus))) {
            try { checkDestination?.(options.targetStatus); }
            catch (error) { new tp.obsidian.Notice(error.message); return null; }
            new tp.obsidian.Notice("Choose an available game status.");
            return null;
        }
        if ((!scope && (!options.playlist || playlistScope)) || (scope && options.playlist && !playlistScope)) {
            throw new Error(unavailable);
        }
        const playlist = playlistSession(app, options.playlist, "game");
        const manualAvailable = Boolean(scope && !playlist && options.target !== "preview");
        const checkPlaylistScope = () => {
            if (options.playlist?.active?.() === false) throw new Error(unavailable);
        };
        const Lens = tp.user.JackLens();
        const Schemas = tp.user.MediaLensSchemas();
        const Picker = tp.user.JackPicker();
        const libraryUtils = scope ? null : tp.user.gameLibraryUtils(app, tp);
        const services = tp.user.JackMediaServices(tp.obsidian);
        const obsidian = tp.obsidian;
        await services.saved.ready();
        scope?.check();

        const target = options.targetStatus || "";

        const statusOf = (fm) => String(fm?.Status || "Index").replace(/[*"]/g, "").split("·")[0].trim();
        const gameNotes = scope?.rows ?? (() => services.index.rows("game", "Library/Video Games/", () => libraryUtils.getGameLibraryFiles()
            .filter((file) => file.parent?.path === "Library/Video Games")
            .map((file) => ({ file, frontmatter: (typeof tp.user.addFrontmatter === "function" ? tp.user.addFrontmatter(file) : app.metadataCache.getFileCache(file)?.frontmatter || {}) }))
            .filter((row) => String(row.frontmatter.Type || "game").toLowerCase() === "game")));
        const localNotes = scope?.localRows ?? gameNotes;
        const missingIgdb = "Library’s IGDB provider is unavailable";
        const igdbProvider = (method) => {
            const provider = tp.user.addProviders()?.igdb;
            if (typeof provider?.[method] !== "function") throw new Error(missingIgdb);
            return provider;
        };
        const searchFailure = error => error?.message === missingIgdb ? missingIgdb : searchProblem("IGDB", error);
        const requestIgdb = (endpoint, body) => igdbProvider("request").request(endpoint, body);
        const igdb = body => requestIgdb("games", body);
        const providerId = scope?.providerId ?? (id => id ? String(id) : undefined);
        const annotate = (games) => {
            const owned = libraryByIgdb();
            return games.map((game) => {
                const saved = owned.get(providerId(game.id));
                return { ...game, existingStatus: saved ? statusOf(saved.frontmatter) : "", existing: saved?.file || null,
                    ...(scope && saved ? { localGame: saved } : {}) };
            });
        };
        const ambiguousSources = new WeakSet();
        const libraryByIgdb = () => previewIndex(gameNotes().flatMap(row => {
            const id = providerId(row.frontmatter["IGDB ID"]);
            return id ? [[id, row]] : [];
        }), ambiguousSources);
        const tone = (status) => ({ "In Progress": "green", Queue: "blue", Backlog: "orange", Wishlist: "orange", Index: "purple", Completed: "green" }[status] || "");
        const title = (value) => String(value || "").replace(/\s*\(\d{4}\)\s*$/u, "");
        const coverOf = (fm, file) => {
            const target = String(fm.Cover || "").replace(/^!?\[\[/u, "").replace(/\]\]$/u, "").split("|")[0].trim();
            const local = target && !/^https?:/iu.test(target) ? (app.vault.getAbstractFileByPath(target) || app.metadataCache.getFirstLinkpathDest(target, file.path)) : null;
            if (local) return app.vault.getResourcePath(local);
            return String(fm.poster_url || target || "").replace(/\/t_(?:original|1080p|720p)\//u, "/t_cover_big/");
        };
        const year = (game) => (game.first_release_date ? String(new Date(game.first_release_date * 1000).getUTCFullYear()) : "");
        let sheet = null;
        let resumePreview = false;
        let onlineAdds = 0;
        // Keep the original picker mounted, but hold work that could load results or images under the title form.
        let pausedSearch, resumeSearch, closed = false;
        const waitForSearch = async (current) => {
            while (pausedSearch) await pausedSearch;
            return !manualAvailable || (!closed && current?.modalEl.isConnected && !current.modalEl.inert);
        };
        const releaseSearch = () => {
            pausedSearch = null;
            resumeSearch?.();
            resumeSearch = undefined;
        };

        // Placeholders render on every keystroke; count the library once.
        const counts = {};
        const igdbItem = (game) => ({
            title: game.name,
            year: year(game),
            meta: [(game.platforms || []).map((platform) => platform.abbreviation || platform.name).filter(Boolean).slice(0, 4).join(", "), (game.genres || []).map((genre) => genre.name).slice(0, 2).join(", "), game.total_rating_count >= 5 ? `★ ${Math.round(game.total_rating)}` : ""].filter(Boolean).join(" · "),
            platforms: (game.platforms || []).map(platform => platform.abbreviation || platform.name).filter(Boolean).join(", "),
            metaShort: game.total_rating_count >= 5 ? `★ ${Math.round(game.total_rating)}` : "",
            cover: game.cover?.image_id && !sheet?.step ? `https://images.igdb.com/igdb/image/upload/t_cover_big/${game.cover.image_id}.jpg` : "",
            icon: "gamepad-2",
            badge: game.existingStatus,
            badgeTone: tone(game.existingStatus)
        });

        const gameFacts = (row, detail) => {
            const fm = (row.file ? row : row.localGame)?.frontmatter;
            const platforms = detail?.platforms?.length ? detail.platforms : row.platforms;
            const available = platforms?.map(platform => platform?.name || platform?.abbreviation).filter(Boolean) || [];
            const modes = detail?.game_modes?.map(mode => mode?.name).filter(Boolean) || [];
            return {
                type: Number.isInteger(row.category ?? row.game_type) ? igdbSchema.fields.kind.get(row) : "",
                modes: modes.length ? modes : Schemas.names(fm?.["Game Modes"]),
                platforms: available.length ? available : Schemas.names(fm?.Platforms, {target: true}),
                primary: Schemas.names(fm?.["Primary Platform"], {target: true})[0],
                hours: fm?.["Time Played"] || fm?.["Steam Playtime Hours"], saved: Boolean(fm), status: fm?.Status,
            };
        };
        const preview = async (row) => {
            if (row.file) {
                const fm = row.frontmatter;
                const hours = Number(fm["Time Played"]) || Number(fm["Steam Playtime Hours"]) || 0;
                return {
                    game: gameFacts(row),
                    facts: [["Status", statusOf(fm)], ["Released", fm["Release Date"] || fm["Release Year"]], ["Platforms", Schemas.names(fm.Platforms, { target: true }).join(", ")], ["Developer", Schemas.names(fm.Developer).filter((name) => name !== "Codex Fixture").join(", ")], ["Genres", Schemas.names(fm.Genres).join(", ")], ["Played", hours ? `${Math.round(hours * 10) / 10} hours` : ""]],
                    reception: score100("Metacritic", fm["Metacritic Rating"]),
                    overview: String(fm.Summary || fm.Description || "")
                };
            }
            const current = sheet;
            const picker = current?.picker;
            if (manualAvailable && current?.step) {
                resumePreview = true;
                return null;
            }
            const [detail] = await igdb(`fields summary,first_release_date,involved_companies.company.name,involved_companies.developer,game_modes.name,platforms.name,total_rating,total_rating_count; where id = ${Number(row.id)};`);
            if (manualAvailable && (!await waitForSearch(current) || current.picker !== picker)) return null;
            if (detail?.id != null && String(detail.id) !== String(row.id)) return null;
            const ratings = detail?.total_rating_count != null ? detail : row;
            const released = detail?.first_release_date || row.first_release_date;
            return {
                ambiguousSource: ambiguousSources.has(row.localGame),
                game: gameFacts(row, detail),
                facts: [
                    ["In library", row.existingStatus],
                    ["Released", released ? new Date(released * 1000).toISOString().slice(0, 10) : ""],
                    ["Developer", (detail?.involved_companies || []).filter((company) => company.developer).map((company) => company.company?.name).join(", ")],
                    ["Platforms", (detail?.platforms || []).map((platform) => platform.name).filter(Boolean).join(", ")],
                    ["Genres", (row.genres || []).map(genre => genre.name).filter(Boolean).slice(0, 2).join(", ")],
                    ["Modes", (detail?.game_modes || []).map((mode) => mode.name).filter(Boolean).join(", ")]
                ],
                reception: Number.isSafeInteger(ratings.total_rating_count) && ratings.total_rating_count >= 5 && score100("IGDB", ratings.total_rating),
                overview: String(detail?.summary || "")
            };
        };

        /* Writing: the background queue runs the guarded production writers. */
        const queueScopedMoves = async (rows, destination) => {
            const name = rows.length === 1 ? title(rows[0].frontmatter.Title || rows[0].file.basename) : `${rows.length} games`;
            const run = await scope.prepareMove(rows, destination, (file, before, position) =>
                gameMovePostimage(tp, file, before, destination, position));
            const refresh = () => {
                if (!sheet?.modalEl.isConnected || sheet.source !== "local") return;
                try { scope.check(); } catch { return; }
                sheet.picker.setRows(localNotes());
            };
            services.queue.enqueue({
                label: `Moving ${name}`, title: name, verb: "move", destination, ownedWrites: true, run,
                addedTo: sheet,
                done: refresh,
                undone: refresh
            });
            return { queued: true };
        };
        const existing = row => Boolean(row.file || row.existing);
        const keyOf = row => row.file ? `file:${row.file.path}` : `igdb:${row.id}`;
        const closeForStart = current => () => {
            if (!current.modalEl.isConnected) return false;
            current.close();
            return true;
        };
        const addNew = async (current, remote, destination, onDone) => {
            try {
                checkDestination?.(destination);
                if (!destinations.includes(destination) || target && target !== destination) throw new Error(unavailable);
            }
            catch (error) {
                services.queue.toast(addProblem(error, "Choose an available game status."));
                onDone?.([]);
                return { handedOff: true };
            }
            if (scope) {
                scope.check();
                if (existing(remote)) throw new Error(unavailable);
                remote = { id: remote.id, manual: remote.manual, name: remote.name };
            }
            if (playlist && (playlist.submitted || existing(remote))) return { handedOff: true };
            const plugin = app.plugins?.getPlugin?.("jack-library");
            const play = destination === "In Progress" ? "start" : destination === "Completed" ? "complete" : "";
            const scopedStart = Boolean(scope && play === "start");
            const create = async (writer, check) => {
                checkPlaylistScope();
                checkDestination?.(destination);
                await options.playlist?.verifyGamePlaylist?.();
                const game = remote.manual ? { name: remote.name, manual: true } : await igdbProvider("details").details(Number(remote.id));
                check?.();
                checkPlaylistScope();
                if (!game || (scope && !remote.manual && scope.providerId(game.id) !== scope.providerId(remote.id))) {
                    return { files: [], failures: [{ message: "IGDB didn't return this game" }] };
                }
                if (playlist && annotate([game])[0]?.existing) throw new Error(existingTitle);
                const request = { metadata: game, status: play ? "Backlog" : destination, finish: { grade: "", date: window.moment().format("YYYY-MM-DD") } };
                const label = `Added ${remote.name}`;
                await options.playlist?.verifyGamePlaylist?.();
                checkDestination?.(destination);
                if (playlistScope) {
                    return writer.addToPlaylist(request, label, () => {check?.(); checkPlaylistScope(); checkDestination?.(destination);});
                }
                return scopedStart ? scope.add(request, label, true) :
                    playlist ? writer.add(request, label, {silent: true, beforeCreate: options.playlist.active ? checkPlaylistScope : undefined}) : writer.add(request, label);
            };
            const job = { label: `Adding ${remote.name}`, title: remote.name, destination: scopedStart ? "Backlog" : destination, ownedWrites: true };
            if (playlist) {
                const owned = playlist.job(create, async (file, active, alreadyClosed, receipt) => {
                    if (!alreadyClosed) sheet.close();
                    await playlist.add(file, ...(playlistScope ? [receipt] : []));
                    if (!play || !active()) return;
                    await app.workspace.getLeaf(false).openFile(file);
                    if (active()) await plugin?.gameBridge?.play?.(file, play);
                }, playlistScope ? () => scope : undefined);
                if (owned) services.queue.enqueue({ ...job, ...owned });
                return { queued: true };
            }
            let startCreated;
            const online = manualAvailable && !remote.manual;
            if (online) onlineAdds += 1;
            services.queue.enqueue({
                ...job, addedTo: sheet, expectedSaves: 1, savedKind: scopedStart ? undefined : "add", searchRows: [remote], run: async () => {
                    scope.check();
                    const result = await create(scope, scope.check);
                    if (scopedStart) startCreated = result.start;
                    return result;
                },
                done: async ({ files, failures }) => {
                    if (online) onlineAdds -= 1;
                    if (scopedStart) {
                        if (!failures.length && files.length === 1 && startCreated && current.modalEl.isConnected) {
                            try { await startCreated(closeForStart(current)); }
                            catch (error) { services.queue.toast(addProblem(error, "Game added. Open its note to check whether play started."), [], 6000); }
                        }
                        onDone?.(files);
                        if (online && current.modalEl.isConnected) current.picker.refreshFooter();
                        return;
                    }
                    onDone?.(files);
                    try { scope.check(); } catch { return; }
                    if (!sheet?.step) sheet?.picker?.refresh?.();
                }
            });
            return { queued: true };
        };
        const submitScoped = async (rows, destination, current) => {
            if (current.step) return { handedOff: true };
            checkDestination?.(destination);
            if (!destinations.includes(destination) || target && target !== destination) throw new Error(unavailable);
            if (destination === "In Progress") {
                if (rows.length !== 1) throw new Error(unavailable);
                const row = rows[0];
                if (existing(row)) {
                    await scope.startExisting(row.file ? row : row.localGame, closeForStart(current));
                    return { handedOff: true };
                }
            } else if (rows.length && rows.every(row => row.file)) {
                return queueScopedMoves(rows, destination);
            }
            if (rows.length !== 1) throw new Error(unavailable);
            return addNew(current, rows[0], destination);
        };

        const igdbSchema = Schemas.gameIgdbSchema(Lens);
        const pickerLens = manualAvailable ? {
            ...Lens,
            parse(input, schema) {
                const parsed = Lens.parse(input, schema);
                return schema === igdbSchema && parsed.tokens.length && input === sheet?.picker?.input.value
                    ? { ...parsed, text: printedTitle(input, Lens, schema) } : parsed;
            }
        } : Lens;
        // Choosing a destination alone must not pin a suggested search title.
        let manualTitle, manualDestination;
        const openManual = (current) => {
            if (current.step || pausedSearch || current.busy || onlineAdds || !current.modalEl.isConnected || current.modalEl.inert) return;
            const picker = current.picker;
            const form = Picker.form(obsidian);
            let destination = manualDestination ?? current.destination;
            let input, path, startHint, matches;
            const live = () => current.step === step && step.root.isConnected && !current.modalEl.inert;
            const update = () => {
                const name = input.value.trim();
                let enabled = Boolean(name);
                try {
                    path.textContent = enabled ? scope.manualPath(name) : scope.folderPath;
                } catch {
                    path.textContent = "Choose a title that can be used as a note name.";
                    enabled = false;
                }
                const start = destination === "In Progress";
                startHint.hidden = !start;
                const reviewed = matches?.update(enabled ? path.textContent : "") !== false;
                step.setPrimary(start ? "Add and start…" : `Add to ${displayStatus(destination, "game").toLowerCase()}`, enabled && reviewed);
            };
            pausedSearch = new Promise(resolve => { resumeSearch = resolve; });
            picker.root.inert = true;
            picker.input.disabled = true;
            const step = current.showStep({
                title: "Add without lookup",
                backText: "Back to search", backHidden: true,
                onBack() {
                    choices.back();
                    picker.root.inert = false;
                    picker.input.disabled = false;
                    releaseSearch();
                    if (resumePreview) {
                        resumePreview = false;
                        picker.setAside(null);
                    }
                    if (!current.compact) picker.focus();
                },
                render(body) {
                    const field = form.section(body, "Title").createDiv({ cls: "jp-field" });
                    input = field.createEl("input", { cls: "jp-input", attr: { type: "text", "aria-label": "Title", autocomplete: "off" } });
                    const query = printedTitle(picker.input.value, Lens, igdbSchema);
                    const plainTitle = !Schemas.parseMediaLink(query)
                        && !/^(?:[a-z][a-z\d+.-]*:\/\/|www\.)/iu.test(query);
                    input.value = manualTitle ?? (plainTitle ? query : "");
                    if ("manualTitleMatches" in tp.user) {
                        matches = tp.user.manualTitleMatches?.({medium: "game", folderPath: scope.folderPath, check: scope.check})
                            ?.mount(body, {input, active: live, close: () => current.close(), refresh: update});
                    }
                    input.addEventListener("input", () => {
                        if (!live() || input.disabled) return;
                        manualTitle = input.value;
                        update();
                    });
                    if (target) form.section(body, "Add to").createDiv({ text: displayStatus(target, "game") });
                    else {
                        choices.chips(form, form.section(body, "Add to"), () => destination, value => {
                            if (!live() || input.disabled) return;
                            manualDestination = destination = value;
                            update();
                        }, input);
                    }
                    const save = form.section(body, "Save to");
                    path = save.createDiv({ attr: { role: "status" } });
                    startHint = save.createDiv({ attr: { role: "note" }, text: "Save to Backlog first. Confirm Start playing to move the game to In progress. If you cancel, it stays in Backlog." });
                },
                onPrimary() {
                    if (!live() || step.primary.disabled || matches?.confirm(path.textContent) === false) return;
                    const controls = step.root.querySelectorAll("button, input");
                    controls.forEach(control => { control.disabled = true; });
                    const done = (files) => {
                        if (!live()) return;
                        if (files.length) {
                            input.value = "";
                            manualTitle = manualDestination = undefined;
                        }
                        step.root.querySelectorAll("button, input").forEach(control => { control.disabled = false; });
                        update();
                        input.focus();
                    };
                    addNew(current, { name: input.value.trim(), manual: true }, destination, done).catch(error => {
                        done([]);
                        services.queue.toast(addProblem(error, "Check the game and its folder before continuing."), [], 4000);
                    });
                }
            });
            // A stale Back would otherwise close whichever step is current.
            step.root.addEventListener("click", event => {
                if (!live() || input.disabled) event.stopImmediatePropagation();
            }, true);
            update();
            input.focus();
        };

        /* Links and lists: IGDB and Steam links, or a list of titles. */
        const fields = "fields id,name,first_release_date,cover.image_id,genres.name,platforms.abbreviation,platforms.name,total_rating,total_rating_count,category,game_type,slug;";
        // Only a unique provider match can preselect a pasted link. A Steam app ID
        // identifies the external row, not the IGDB game used for the second lookup.
        const linkedGame = (rows, matches) => {
            if (!Array.isArray(rows) || rows.length !== 1) return null;
            const game = rows[0];
            if (!Number.isSafeInteger(game?.id) || game.id <= 0 || !matches(game)) return null;
            return annotate(rows)[0];
        };
        const resolveLink = async (link, beforeFollow = () => true) => {
            if (link.source === "igdb") {
                if (typeof link.id !== "string" || !/^[a-zA-Z0-9-]+$/u.test(link.id)) return null;
                const slug = link.id.toLowerCase();
                const rows = await igdb(`${fields} where slug = "${slug}";`);
                return linkedGame(rows, game => typeof game.slug === "string" && game.slug.toLowerCase() === slug);
            }
            if (link.source === "steam") {
                if (typeof link.id !== "string" || !/^[0-9]+$/u.test(link.id)) return null;
                const body = `fields game,uid,category,external_game_source; where uid = "${link.id}" & (category = 1 | external_game_source = 1); limit 2;`;
                const external = await requestIgdb("external_games", body);
                if (!Array.isArray(external) || external.length !== 1) return null;
                const mapping = external[0];
                if (mapping?.uid !== link.id || (mapping.category != null && mapping.category !== 1)
                    || (mapping.external_game_source != null && mapping.external_game_source !== 1)) return null;
                const id = mapping.game;
                if (!Number.isSafeInteger(id) || id <= 0 || !await beforeFollow()) return null;
                const rows = await igdb(`${fields} where id = ${id};`);
                return linkedGame(rows, game => game.id === id);
            }
            return null;
        };
        const onPaste = async (text, current) => {
            if (!await waitForSearch(current)) return;
            const lines = Schemas.parseBulkLines(text);
            if (lines.length > 1) {
                try {
                    scope.check();
                    current.close();
                    await scope.openList(text);
                } catch (error) { services.queue.toast(addProblem(error, "Couldn’t open Add from a list. Check the Games folder."), [], 4000); }
                return;
            }
            const link = Schemas.parseMediaLink(text);
            if (!link) return;
            if (link.medium && link.medium !== "game") { options.switchMedium?.(link.medium, text); return; }
            const game = await resolveLink(link, () => waitForSearch(current)).catch(() => null);
            if (!await waitForSearch(current)) return;
            if (!game) { services.queue.toast("Couldn't find that game on IGDB", [], 4000); return; }
            if (current.source !== "igdb") { current.lensBySource[current.source] = current.picker.lens; current.source = "igdb"; current.render(); }
            current.picker.pin([game]);
            current.select([game]);
        };

        let previousDestination = "";
        let discoverRecent = false;
        const igdbKey = (lens) => {
            if (manualAvailable && (lens.text.trim() || lens.tokens.length)) discoverRecent = false;
            return !manualAvailable || discoverRecent || lens.text.trim() || lens.tokens.length
                ? Schemas.igdbRequestFor(lens).key : null;
        };
        let comingSummary = "";
        const comingExtras = {
            sorts: [{ key: "soonest", label: "Soonest", get: (row) => row.coming_date, direction: "asc" }],
            groups: [{ key: "month", label: "Month", get: (row) => Schemas.comingMonth(row.coming_date, Date.now()) }]
        };
        const comingItem = (row) => {
            const base = igdbItem(row);
            const date = new Date(`${row.coming_date}T00:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });
            const detail = (row.platforms || []).map((platform) => platform.abbreviation || platform.name).filter(Boolean).slice(0, 4).join(", ");
            return { ...base, year: row.coming_date.slice(0, 4), meta: [date, detail].filter(Boolean).join(" · "), metaShort: date };
        };
        sheet = Picker.openSheet(app, {
            obsidian: tp.obsidian, Lens: pickerLens,
            id: "game-add",
            title: playlist ? `Add to ${playlist.title}` : options.label || (target ? `Add to ${displayStatus(target, "game").toLowerCase()}` : "Add game"),
            noun: ["game", "games"],
            titleMenu: options.titleMenu,
            compact: options.compact,
            source: String(options.initialMode || "igdb") === "local" ? "local" : "igdb",
            initialSearch: options.initialSearch || "",
            destinations,
            idleSummary: (current) => current.source === "coming" ? comingSummary : "",
            onSource: (key, current) => {
                if (playlist || target) return;
                if (key === "coming") { previousDestination = current.destination; current.destination = "Index"; }
                else if (previousDestination) { current.destination = previousDestination; previousDestination = ""; }
            },
            destination: playlist ? "Backlog" : target || "Backlog",
            lockDestination: Boolean(target),
            secondary: manualAvailable ? current => current.source === "igdb" ? {
                text: "Add without lookup",
                enabled: !current.busy && !onlineAdds,
                run: () => openManual(current)
            } : null : undefined,
            multi: (source) => !playlist && source === "local",
            canPick: row => ((scope && row.existing && sheet?.destination !== "In Progress") || (playlist && existing(row))) ? existingTitle : true,
            saved: (source) => services.saved.for(`game-add:${source}`),
            onPaste: playlist ? undefined : onPaste,
            swipe: {
                right: { label: displayStatus(target, "game") || "Add", icon: "plus", tone: "blue", run: (row, current) => {
                    if (!playlist) {
                        return submitScoped([row], current.destination, current).catch(error => services.queue.toast(addProblem(error, "Check the game and its folder before continuing."), [], 4000));
                    }
                    if (existing(row)) { current.pick(row); return; }
                    return addNew(current, row, current.destination);
                } },
                left: { label: "Preview", icon: "eye", tone: "purple", run: (row, current) => current.picker.peek(row) }
            },
            keyOf, tone,
            resultKey: row => !row.manual && providerId(row.id),
            primaryText: (count, destination) => (count > 1 ? `Add ${count} games to ${displayStatus(destination, "game").toLowerCase()}` : `Add to ${displayStatus(destination, "game").toLowerCase()}`),
            sources: {
                igdb: {
                    label: "IGDB",
                    schema: igdbSchema,
                    facets: ["genre", "platform", "kind", "decade", "library"],
                    flags: ["new"],
                    placeholder: () => "Search IGDB",
                    remote: {
                        delay: 320,
                        pageSize: 50,
                        key: igdbKey,
                        fetch: async (lens, page = 1) => {
                            const current = sheet;
                            const picker = current?.picker;
                            const query = Schemas.igdbRequestFor(lens, Date.now(), page);
                            const stillCurrent = () => current.picker === picker && igdbKey(picker.lens) === query.key;
                            if (manualAvailable && (!await waitForSearch(current) || !stillCurrent())) return [];
                            let rows;
                            try {
                                rows = await igdb(query.body);
                            } catch (error) {
                                if (manualAvailable && (!await waitForSearch(current) || !stillCurrent())) return [];
                                throw error;
                            }
                            if (manualAvailable && (!await waitForSearch(current) || !stillCurrent())) return [];
                            return annotate(rows);
                        }
                    },
                    preview,
                    item: igdbItem,
                    empty: ({ error, lens, clear, retry }) => {
                        if (error) return { icon: "wifi-off", title: searchFailure(error), actions: [{ text: "Try again", onClick: retry }] };
                        if (manualAvailable && !discoverRecent && !lens.text.trim() && !lens.tokens.length) {
                            return { icon: "gamepad-2", title: "Search IGDB", actions: [{ text: "Discover recent releases", onClick: (event) => {
                                if (!event.currentTarget.isConnected || !sheet?.modalEl.isConnected || sheet.step || sheet.modalEl.inert) return;
                                discoverRecent = true;
                                sheet.picker.reload();
                            } }] };
                        }
                        return { icon: "gamepad-2", title: "No matching games on IGDB", actions: lens.tokens.length ? [{ text: "Clear filters", onClick: clear }] : [] };
                    }
                },
                coming: {
                    schema: Schemas.gameIgdbSchema(Lens, comingExtras),
                    label: "Coming soon",
                    view: "list",
                    lens: { text: options.initialSearch || "", tokens: [], group: "month", sort: "soonest" },
                    facets: ["genre", "platform", "library"],
                    flags: ["new"],
                    placeholder: () => "Search what’s coming",
                    preview,
                    remote: {
                        delay: 260,
                        key: (lens) => Schemas.igdbComingFor(lens, Date.now()).key,
                        fetch: async (lens, page = 1) => {
                            if (page !== 1) return [];
                            const now = Date.now();
                            comingSummary = "";
                            const rows = annotate(await igdb(Schemas.igdbComingFor(lens, now).body)).map((row) => ({ ...row, coming_date: Schemas.comingDate(row, "game") })).filter((row) => Schemas.inComingWindow(row.coming_date, now));
                            if (rows.length >= 50) comingSummary = "50 most anticipated";
                            return Schemas.sortComing(rows, (row) => row.coming_date);
                        }
                    },
                    item: comingItem,
                    empty: ({ error, lens, clear, retry }) => error
                        ? { icon: "wifi-off", title: searchFailure(error), actions: [{ text: "Try again", onClick: retry }] }
                        : { icon: "gamepad-2", title: "No upcoming games match", actions: lens.tokens.length ? [{ text: "Clear filters", onClick: clear }] : [] }
                },
                local: {
                    label: "Library",
                    schema: Schemas.gameLibrarySchema(Lens),
                    lens: { text: options.initialSearch || "", tokens: target ? [{ key: "status", negate: true, op: "is", values: [target] }] : [] },
                    facets: ["status", "platform", "genre", "franchise", "decade", "mode"],
                    flags: ["favorite", "started", "steam"],
                    placeholder: () => `Search ${(counts.game ??= gameNotes().length)} games`,
                    rows: localNotes,
                    preview,
                    item: (row) => {
                        const fm = row.frontmatter;
                        const hours = Number(fm["Time Played"]) || Number(fm["Steam Playtime Hours"]) || 0;
                        return {
                            title: title(fm.Title || row.file.basename),
                            year: String(fm["Release Year"] || "").slice(0, 4),
                            meta: [Schemas.names(fm["Primary Platform"])[0], Schemas.names(fm.Franchise)[0], hours ? `${Math.round(hours * 10) / 10}h played` : ""].filter(Boolean).join(" · "),
                            metaShort: Schemas.names(fm["Primary Platform"])[0] || "",
                            cover: coverOf(fm, row.file),
                            icon: "gamepad-2",
                            badge: statusOf(fm),
                            badgeTone: tone(statusOf(fm))
                        };
                    },
                    empty: ({ lens, clear }) => ({ icon: "gamepad-2", title: "No games match", actions: lens.tokens.length ? [{ text: "Clear filters", onClick: clear }] : [] })
                }
            },
            commit: async (rows, destination, current) => {
                if (!playlist) {
                    try {
                        return await submitScoped(rows, destination, current);
                    } catch (error) {
                        services.queue.toast(addProblem(error, "Check the game and its folder before continuing."), [], 4000);
                        return { handedOff: true };
                    }
                }
                if (playlist.submitted || rows.some(existing)) return { handedOff: true };
                if (rows.length !== 1) { new tp.obsidian.Notice("Add one title at a time"); return { handedOff: true }; }
                return addNew(current, rows[0], destination);
            }
        });
        if (manualAvailable) {
            const onClose = sheet.onClose.bind(sheet);
            sheet.onClose = () => {
                closed = true;
                releaseSearch();
                onClose();
            };
        }
        choices.attach(sheet);
        if (playlist) playlist.attach(sheet, { keyOf, existing: existing, resolve: resolveLink, source: "igdb", toast: services.queue.toast });
        else if (options.pasted) window.setTimeout(() => onPaste(options.pasted, sheet), 60);
        return sheet;
    } catch (error) {
        console.error("Library: Add game failed");
        new tp.obsidian.Notice("Couldn’t open Add game. Check the Games folder in Library settings.");
        return null;
    }
}

module.exports = gameAddLens;
