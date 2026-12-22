// TV writes require a folder-bound port captured by the sheet or reviewed list.
async function tvAddShowByStatus() {
    throw new Error("Library: separate TV Add is unavailable for the selected TV folder");
}

function sanitizeFileName(name) {
    return name
        .replace(/[\\/:*?"<>|]/g, "")
        .replace(/\s+/g, " ")
        .trim();
}

function seriesDisplayTitle(name) {
    return String(name || "").replace(/\s*\(\d{4}\)\s*$/u, "").trim();
}

function seriesFileBase(name) {
    return sanitizeFileName(seriesDisplayTitle(name));
}

function yamlQuote(value) {
    if (value === undefined || value === null) return '""';
    return `"${String(value).replace(/"/g, '\\"')}"`;
}

function formatYamlListProperty(name, values) {
    const normalized = (Array.isArray(values) ? values : [])
        .map((value) => String(value || "").trim())
        .filter(Boolean);
    if (!normalized.length) return `${name}: []`;
    return `${name}:\n${normalized.map((value) => `  - ${yamlQuote(value)}`).join("\n")}`;
}

const scopedCompletions = new WeakMap();

function askForCompletion(DatePickerModal, app, tp, showName, defaultDate, releaseDate) {
    const picker = new DatePickerModal(app, `Rate & Date - ${showName}`, defaultDate || tp.date.now("YYYY-MM-DD"), { releaseDate });
    return new Promise((resolve) => {
        picker.onClose = () => resolve(picker.result || null);
        picker.open();
    });
}

function validScopedCompletion({ rating, date }) {
    if (typeof rating !== "string" || !/^(?:[ABC][+-]?|D|F)$/u.test(rating)
        || typeof date !== "string" || !/^\d{4}-\d{2}-\d{2}$/u.test(date)) return false;
    const timestamp = new Date(`${date}T00:00:00.000Z`);
    return Number.isFinite(timestamp.getTime()) && timestamp.toISOString().slice(0, 10) === date;
}

tvAddShowByStatus.importShowsToStatus = async function importShowsToStatus(tp, targetStatus = "Queue", shows = [], options = {}) {
    if (typeof options.scopedImport !== "function" || !Array.isArray(shows)) {
        throw new Error("Library: selected TV folder requires a confirmed import");
    }
    const { app } = tp;
    const scoped = options.scopedImport(app);
    const { writer, root: tvRoot } = scoped;
    const today = tp.date.now("YYYY-MM-DD");
    const releasePhaseValue = targetStatus === "Upcoming" ? "Dated" : "";

    // Apply the TV metadata schema to a local draft. The guarded writer publishes it once.
    async function shapeSeriesDraft(target, before, update) {
        let text = update ? tp.user.editMediaFrontmatter(before, update) : before;
        const schema = tp.user.mediaNoteCreationSchema({
            fileManager: { processFrontMatter: async (_file, edit) => { text = tp.user.editMediaFrontmatter(text, edit); } }
        }, tp);
        await schema.ensureTVSeries(target);
        return text;
    }
    const seasonFolders = tp.user.tvSeasonFolderNotes(app, tp);
    const noteShape = typeof tp.user.libraryNoteShape === "function" ? tp.user.libraryNoteShape() : null;
    const shapeNote = (text, kind) => {
        const shaped = noteShape?.shape(text, kind);
        if (typeof shaped !== "string" || !shaped.trim() || shaped.includes("[!note-toolbar")) {
            throw new Error("Library: could not prepare TV note");
        }
        return shaped;
    };

    function releaseDatePrecision(value) {
        const text = String(value || "").trim();
        if (/^\d{4}-\d{2}-\d{2}$/u.test(text)) return "day";
        if (/^\d{4}-\d{2}$/u.test(text)) return "month";
        if (/^\d{4}$/u.test(text)) return "year";
        return "unknown";
    }

    function requireIdentity(matches) {
        if (!matches) throw new Error("Library: TV provider identity mismatch");
    }

    function positiveId(value) {
        return Number.isSafeInteger(value) && value > 0;
    }

    async function fetchDetails(id) {
        requireIdentity(positiveId(id));
        const tmdb = tp.user.addProviders()?.tmdb;
        if (typeof tmdb?.request !== "function") throw new Error("Library: TV provider unavailable");
        const details = await tmdb.request(`tv/${id}`, {language: "en-US", append_to_response: "credits"});
        requireIdentity(details?.id === id && (details.show_id === undefined || details.show_id === id));
        requireIdentity(Array.isArray(details.seasons ?? []));
        const seasonNumbers = new Set(), seasonIds = new Set();
        for (const season of details.seasons ?? []) {
            // TMDB season zero is a special and is never imported.
            if (season?.season_number === 0) continue;
            requireIdentity(positiveId(season?.season_number) && !seasonNumbers.has(season.season_number)
                && (season.id === undefined || (positiveId(season.id) && !seasonIds.has(season.id)))
                && (season.show_id === undefined || season.show_id === id));
            seasonNumbers.add(season.season_number);
            if (season.id !== undefined) seasonIds.add(season.id);
        }
        return details;
    }

    function getShowMeta(show, details) {
        const genres = (details?.genres || []).map((genre) => String(genre.name || "").trim()).filter(Boolean);
        const creators = (details?.created_by || []).map((person) => String(person.name || "").trim()).filter(Boolean);
        const networks = (details?.networks || []).map((network) => String(network.name || "").trim()).filter(Boolean);
        return {
            // The stored provider detail is authoritative. Editorial/discovery
            // dates can be article dates or stale cached values.
            firstAired: details?.first_air_date || show.date || "",
            lastAired: details?.last_air_date || "",
            network: networks[0] || "Unknown",
            creators,
            genres: genres.length ? genres : ["TV"],
            totalSeasons: details?.number_of_seasons || "",
            totalEpisodes: details?.number_of_episodes || "",
            airingStatus: details?.status || "Unknown"
        };
    }

    function cleanText(value) {
        return String(value || "")
            .replace(/\r?\n/g, " ")
            .replace(/\|/g, "\\|")
            .trim();
    }

    // Keep provider placeholders out of the opening paragraph. The note shaper
    // leaves those above Quick note instead of converting them to a summary.
    function overviewParagraph(primary, fallback) {
        for (const value of [primary, fallback]) {
            const text = cleanText(value);
            if (text && !/^(?:No overview available\.?|No summary (?:yet|available)\.?|None)$/iu.test(text)) return `*${text}*`;
        }
        return "";
    }

    function seasonStatusFromTarget(status) {
        if (status === "Completed") return "Finished";
        if (status === "Watching") return "Watching";
        if (status === "Abandoned") return "Dropped";
        return "Planning";
    }

    async function fetchSeasonDetails(showId, season) {
        const seasonNumber = season.season_number;
        const tmdb = tp.user.addProviders()?.tmdb;
        if (typeof tmdb?.season !== "function") throw new Error("Library: TV provider unavailable");
        const details = await tmdb.season(showId, seasonNumber);
        requireIdentity(details?.season_number === seasonNumber
            && (season.id === undefined || details.id === season.id)
            && (details.id === undefined || positiveId(details.id))
            && (details.show_id === undefined || details.show_id === showId));
        requireIdentity(Array.isArray(details.episodes ?? []));
        const episodeNumbers = new Set(), episodeIds = new Set();
        for (const episode of details.episodes ?? []) {
            requireIdentity(positiveId(episode?.episode_number) && !episodeNumbers.has(episode.episode_number)
                && (episode.id === undefined || (positiveId(episode.id) && !episodeIds.has(episode.id)))
                && (episode.show_id === undefined || episode.show_id === showId)
                && (episode.season_id === undefined || episode.season_id === details.id)
                && (episode.season_number === undefined || episode.season_number === seasonNumber));
            episodeNumbers.add(episode.episode_number);
            if (episode.id !== undefined) episodeIds.add(episode.id);
        }
        return details;
    }

    function buildSeasonNoteContent({
        show,
        showNoteLinkPath,
        season,
        seasonDetails,
        totalSeasons,
        meta,
        targetStatus
    }) {
        const seasonNumber = Number(season.season_number || seasonDetails?.season_number || 0);
        const seasonStatus = seasonStatusFromTarget(targetStatus);
        const seasonPoster = season.poster_path
            ? `https://image.tmdb.org/t/p/original${season.poster_path}`
            : show.poster;
        const episodes = Array.isArray(seasonDetails?.episodes) ? seasonDetails.episodes : [];
        const seasonOverview = overviewParagraph(seasonDetails?.overview, season.overview);
        const showLink = `[[${showNoteLinkPath}|${show.name}]]`;

        const episodeBlocks = episodes.map((episode) => {
            const episodeNumber = Number(episode.episode_number || 0);
            const title = cleanText(episode.name || `Episode ${episodeNumber}`);
            const stillImage = episode.still_path
                ? `https://image.tmdb.org/t/p/original${episode.still_path}`
                : "";
            const runtime = Number(episode.runtime);
            const runtimeText = Number.isFinite(runtime) && runtime > 0 ? ` • ${runtime}m` : "";
            const overview = cleanText(episode.overview || "No summary yet.");
            const stillLine = stillImage ? `> ![](${stillImage})\n` : "";
            const reviewBlock = Number.isSafeInteger(episodeNumber) && episodeNumber > 0
                ? `\`\`\`library
view tv-episode-review {"episodeNumber":${episodeNumber}}
\`\`\`
`
                : "";

            return `### Episode ${episodeNumber}: ${title}

> [!success] **${title}**
${stillLine}> *${episode.air_date || "TBA"}${runtimeText}*
> ${overview}
>
${reviewBlock}`;
        }).join("\n");

        return `---
Title: ${yamlQuote(`${show.name} (Season ${seasonNumber})`)}
Cover: ${yamlQuote(seasonPoster || "")}
Type: tv-season
Status: ${seasonStatus}
Show: ${yamlQuote(showLink)}
Season: ${seasonNumber}/${totalSeasons || "?"}
Episodes: ${episodes.length || season.episode_count || 0}
Network: ${yamlQuote(meta.network)}
Created By: ${yamlQuote(meta.creators.join(", "))}
Date Aired: ${season.air_date || ""}
---

${seasonOverview}

## Episodes
${episodeBlocks || "_No episode data available yet._"}
`;
    }

    function buildShowSeasonsSection(seasonSummaries) {
        if (!seasonSummaries.length) {
            return "_No season notes generated yet._";
        }

        return seasonSummaries.map((season) => {
            return `### Season ${season.number}

> [!todo]- **[[${season.linkPath}|Season ${season.number}]]**
> ${season.poster ? `![](${season.poster})` : ""}
> *${season.year} • ${season.episodes} Episodes*
> ${season.overview}
`;
        }).join("\n");
    }

    function creditName(person) {
        const name = cleanText(person.name || "Unknown");
        return positiveId(person.id)
            ? `[${name}](https://www.themoviedb.org/person/${person.id})`
            : name;
    }

    function buildShowNoteContent(show, meta, details, completedMeta, queueLine, seasonSection) {
        const cast = (details?.credits?.cast || [])
            .slice(0, 5)
            .map((person) => {
                const role = cleanText(person.character || "Cast");
                return `**${role}**: ${creditName(person)}`;
            })
            .join("  \n");

        const crew = (details?.credits?.crew || [])
            .slice(0, 10)
            .map((person) => {
                const job = cleanText(person.job || "Crew");
                return `**${job}:** ${creditName(person)}`;
            })
            .join("  \n");

        const overview = overviewParagraph(show.overview, details?.overview);
        const completedValue = targetStatus === "Completed" ? (completedMeta?.date || today) : "";
        const ratingValue = targetStatus === "Completed" ? (completedMeta?.rating || "") : "";
        const collectionsBlock = formatYamlListProperty("Collections", show.collectionLinks || []);
        const firstAiredPrecision = releaseDatePrecision(meta.firstAired);
        const releaseSource = show.id ? `https://www.themoviedb.org/tv/${show.id}` : "";

        return `---
Title: ${yamlQuote(seriesDisplayTitle(show.name))}
Type: tv
"TV Schema Version": 1
Status: ${targetStatus}
"Quick Note": ""
${releasePhaseValue ? `Release Phase: ${releasePhaseValue}\n` : ""}Series: true
First Aired: ${meta.firstAired}
Last Aired: ${meta.lastAired}
release_date_precision: ${firstAiredPrecision}
release_date_type: "Series first air date"
release_date_source: ${yamlQuote(releaseSource)}
Network: ${yamlQuote(meta.network)}
Created By: ${yamlQuote(meta.creators.join(", "))}
Genres:
${meta.genres.map((genre) => `  - ${yamlQuote(genre)}`).join("\n")}
Total Seasons: ${meta.totalSeasons}
Total Episodes: ${meta.totalEpisodes}
Airing Status: ${yamlQuote(meta.airingStatus)}
Progress: ${targetStatus === "Completed" ? 100 : 0}
Rating: ${yamlQuote(ratingValue)}
Started: ""
Date Completed: ${completedValue}
Favorite: false
${queueLine}Date Added: ${today}
Date Modified: ${today}
${collectionsBlock}
Cover: ${yamlQuote(show.poster)}
Banner: ${yamlQuote(show.backdrop)}
tmdb_id: ${show.id}
---

${overview}

## Seasons
${seasonSection}

## Credits
### Cast
${cast || "No cast data available."}

### Production
${crew || "No production data available."}

## Supporting Material
`;
    }

    function positiveSeasons(details) {
        return (details?.seasons || [])
            .filter((season) => Number(season.season_number) > 0)
            .sort((a, b) => Number(a.season_number) - Number(b.season_number));
    }

    async function ensureSeasonNotes(show, folderPath, showNoteLinkPath, meta, details, targetStatus, planned) {
        const seasons = positiveSeasons(details);
        let folderReady = false;
        if (seasons.length) writer.checkCurrent();

        const seasonSummaries = [];
        for (const season of seasons) {
            const number = Number(season.season_number || 0);
            if (!Number.isFinite(number) || number <= 0) continue;

            const displayName = seriesFileBase(show.name);
            const seasonFileName = planned ? null : seasonFolders.resolveSeasonFileName(folderPath, displayName, number);
            const seasonPaths = planned ? planned.get(number) : scoped.seasonPaths(folderPath, seasonFileName);
            const canonical = scoped.noteAt(seasonPaths.notePath);
            // A bulk import must not move an existing flat season or trigger link rewrites.
            const legacy = !canonical && scoped.noteAt(seasonPaths.legacyNotePath);
            const seasonLinkPath = legacy ? seasonPaths.legacyNotePath.replace(/\.md$/i, "") : seasonPaths.linkPath;
            const seasonPoster = season.poster_path
                ? `https://image.tmdb.org/t/p/original${season.poster_path}`
                : show.poster;

            seasonSummaries.push({
                number,
                linkPath: seasonLinkPath,
                poster: seasonPoster,
                year: String(season.air_date || "").slice(0, 4) || "TBA",
                episodes: season.episode_count || 0,
                overview: cleanText(season.overview || "No overview available.")
            });

            if (canonical || legacy) continue;

            const seasonDetails = await fetchSeasonDetails(show.id, season);
            const content = buildSeasonNoteContent({
                show,
                showNoteLinkPath,
                season,
                seasonDetails,
                totalSeasons: meta.totalSeasons,
                meta,
                targetStatus
            });
            const shaped = shapeNote(content, "tv-season");
            // Rollback retains folders. Wait for a verified season before creating its parent.
            if (!folderReady) {
                await writer.ensureFolder(folderPath);
                folderReady = true;
            }
            await writer.ensureFolder(seasonPaths.folderPath);
            await writer.create(seasonPaths.notePath, shaped);
        }

        return seasonSummaries;
    }

    function applyCanonicalMetadata(fm, show, meta, completedMeta, queueRef) {
        fm.Title = seriesDisplayTitle(show.name);
        fm.Type = "tv";
        fm["TV Schema Version"] = 1;
        if (fm["Quick Note"] === undefined) fm["Quick Note"] = "";
        fm.Series = true;
        fm["First Aired"] = meta.firstAired;
        fm["Last Aired"] = meta.lastAired;
        fm.release_date_precision = releaseDatePrecision(meta.firstAired);
        fm.release_date_type = "Series first air date";
        fm.release_date_source = show.id ? `https://www.themoviedb.org/tv/${show.id}` : "";
        fm.Network = meta.network;
        // Existing values can be hand-curated Markdown, including aliased links.
        if (fm["Created By"] === undefined) fm["Created By"] = meta.creators.join(", ");
        if (fm.Genres === undefined) fm.Genres = meta.genres;
        fm["Total Seasons"] = meta.totalSeasons;
        fm["Total Episodes"] = meta.totalEpisodes;
        fm["Airing Status"] = meta.airingStatus;
        fm.tmdb_id = show.id;
        applyStatusMetadata(fm, completedMeta, queueRef);
    }

    function applyStatusOnlyMetadata(fm, completedMeta, queueRef) {
        if (fm.Series === undefined) {
            fm.Series = true;
        }
        fm.Type = "tv";
        fm["TV Schema Version"] = 1;
        if (fm["Quick Note"] === undefined) fm["Quick Note"] = "";
        applyStatusMetadata(fm, completedMeta, queueRef);
    }

    function applyStatusMetadata(fm, completedMeta, queueRef) {
        Object.assign(fm, tp.user.statusMirrors(fm, targetStatus, "tv"));
        fm.Status = targetStatus;
        fm["Date Modified"] = today;

        if (fm["Date Added"] === undefined) {
            fm["Date Added"] = today;
        }
        if (fm.Favorite === undefined) {
            fm.Favorite = false;
        }
        if (fm.Collections === undefined) {
            fm.Collections = [];
        }

        if (releasePhaseValue) {
            fm["Release Phase"] = releasePhaseValue;
        } else if (fm["Release Phase"] !== undefined) {
            delete fm["Release Phase"];
        }

        if (targetStatus === "Completed") {
            fm.Progress = 100;
            if (completedMeta?.rating !== undefined && completedMeta.rating !== "") {
                fm.Rating = completedMeta.rating;
            } else if (fm.Rating === undefined) {
                fm.Rating = "";
            }
            Object.assign(fm, tp.user.tvFinishPatch(fm, completedMeta?.date || today));
        } else {
            if (!Number.isFinite(Number(fm.Progress))) {
                fm.Progress = 0;
            }
            if (fm.Rating === undefined) {
                fm.Rating = "";
            }
            if (fm["Date Completed"] === undefined) {
                fm["Date Completed"] = "";
            }
        }

        if (targetStatus === "Queue") {
            const current = Number(fm["Queue Position"]);
            if (!Number.isFinite(current) || current <= 0) {
                if (Number.isFinite(queueRef.value)) {
                    fm["Queue Position"] = queueRef.value;
                    queueRef.value += 1;
                } else {
                    fm["Queue Position"] = 999;
                }
            }
        } else if (fm["Queue Position"] !== undefined) {
            delete fm["Queue Position"];
        }
    }

    async function completeLocalSeries(show, completedMeta, queueRef) {
        const match = await scoped.findSeries(show.id);
        if (!match) throw new Error("Library: selected TV series is unavailable");
        const { file, path } = match;
        await writer.edit(file, (before) => {
            if (before !== match.before || file.path !== path) {
                throw new Error(`Library: TV series changed during import · ${path}`);
            }
            return shapeSeriesDraft(file, before, (fm) => applyStatusOnlyMetadata(fm, completedMeta, queueRef));
        });
        return file;
    }

    async function upsertShow(show, completedMeta = null, queueRef = { value: null }) {
        writer.checkCurrent();
        if (!Number.isSafeInteger(show.id) || show.id <= 0) throw new Error("Library: invalid TV provider ID");
        const details = await fetchDetails(show.id);
        const meta = getShowMeta(show, details);
        const safeTitle = seriesFileBase(show.name);
        const canonicalYear = String(show.year || meta.firstAired || "").match(/\b\d{4}\b/u)?.[0] || "";
        const fileName = canonicalYear ? `${safeTitle} (${canonicalYear})` : safeTitle;
        const folderPath = `${tvRoot}/${fileName}`;
        const filePath = `${folderPath}/${fileName}.md`;
        const legacyFilePath = `${tvRoot}/${fileName}.md`;
        const match = await scoped.findSeries(show.id, filePath, legacyFilePath);
        if (match) {
            const { file: existingFile, path: existingPath } = match;
            const update = (fm) => applyCanonicalMetadata(fm, show, meta, completedMeta, queueRef);
            let planned;
            if (existingPath.slice(0, existingPath.lastIndexOf("/")) === tvRoot) {
                // Freeze every exact destination before editing the show. Never adopt a season by filename.
                const sibling = existingPath.replace(/\.md$/i, "");
                planned = new Map();
                for (const season of positiveSeasons(details)) {
                    const number = Number(season.season_number);
                    const name = seasonFolders.resolveSeasonFileName(sibling, safeTitle, number);
                    planned.set(number, scoped.seasonPaths(sibling, name));
                }
                writer.planFlatSeasons(match, show.id, sibling, planned);
            }
            await writer.edit(existingFile, (before) => {
                if (before !== match.before || existingFile.path !== existingPath) {
                    throw new Error(`Library: TV series changed during import · ${existingPath}`);
                }
                return shapeSeriesDraft(existingFile, before, update);
            });
            const showNoteLinkPath = existingPath.replace(/\.md$/i, "");
            const existingSeriesFolder = planned ? showNoteLinkPath : existingPath.slice(0, existingPath.lastIndexOf("/"));
            await ensureSeasonNotes(show, existingSeriesFolder, showNoteLinkPath, meta, details, targetStatus, planned);
            return existingFile;
        }

        const queuePosition = targetStatus === "Queue"
            ? (Number.isFinite(queueRef.value) ? queueRef.value : 999)
            : null;
        const queueLine = queuePosition !== null ? `Queue Position: ${queuePosition}\n` : "";
        if (targetStatus === "Queue" && Number.isFinite(queueRef.value)) {
            queueRef.value += 1;
        }

        const showNoteLinkPath = filePath.replace(/\.md$/i, "");
        const seasonSummaries = await ensureSeasonNotes(
            show,
            folderPath,
            showNoteLinkPath,
            meta,
            details,
            targetStatus
        );
        const seasonSection = buildShowSeasonsSection(seasonSummaries);
        const content = buildShowNoteContent(
            show,
            meta,
            details || {},
            completedMeta,
            queueLine,
            seasonSection
        );

        const shaped = shapeNote(content, "tv-show");
        const draft = await shapeSeriesDraft({path: filePath, basename: fileName}, shaped);
        await writer.ensureFolder(folderPath);
        if (await scoped.findSeries(show.id, filePath, legacyFilePath)) {
            throw new Error(`Library: a matching TV series appeared during import · ${filePath}`);
        }
        return await writer.create(filePath, draft);
    }

    const files = [];
    try {
        // Validate every consent before the first scoped Completed write.
        const completions = targetStatus === "Completed" ? shows.map(show => {
            const entry = scopedCompletions.get(show);
            if (entry?.app !== app) throw new Error("Library: confirm the rating and date for every TV show");
            scopedCompletions.delete(show);
            return entry.metadata;
        }) : null;
        const queueRef = {
            value: targetStatus !== "Queue" ? null : await scoped.nextQueuePosition()
        };
        for (const [index, show] of shows.entries()) {
            const completed = completions?.[index] ?? null;
            files.push(completed && show.source === "local"
                ? await completeLocalSeries(show, completed, queueRef)
                : await upsertShow(show, completed, queueRef));
        }
        await writer.verifyCommit();
        if (options.suppressOpen === false && files.length) await app.workspace.getUnpinnedLeaf().openFile(files[files.length - 1]);
        return { files, failures: [], undo: writer.undo };
    } catch (error) {
        let message = error?.message || String(error);
        try { await writer.rollback(); }
        catch (failure) { message += ` · ${failure.message}`; }
        return { files: [], failures: [{message}], undo: writer.undo, hasPartialWrites: writer.hasPartialWrites() };
    }
};

tvAddShowByStatus.confirmScopedCompletion = async function confirmScopedCompletion(tp, show, bindTvCompletion, dates) {
    const { app } = tp;
    const MovieUtils = tp.user.MovieUtils();
    const { DatePickerModal } = tp.user.MovieGeneratorClasses(app, tp, MovieUtils);
    let release;
    class ScopedDatePicker extends DatePickerModal {
        onOpen() {
            super.onOpen();
            release = bindTvCompletion?.(this.modalEl);
        }
        submit() {
            if (!this.selectedRating) {
                new tp.obsidian.Notice("Please select a rating");
                return;
            }
            super.submit();
        }
    }
    let selected;
    try { selected = await askForCompletion(ScopedDatePicker, app, tp, show.name, dates?.date, dates?.releaseDate); }
    finally { release?.(); }
    if (!selected) return null;
    if (!validScopedCompletion(selected)) throw new Error("Library: a rating and completion date are required");
    const confirmed = Object.freeze({ ...show });
    scopedCompletions.set(confirmed, { app, metadata: { rating: selected.rating, date: selected.date } });
    return confirmed;
};

module.exports = tvAddShowByStatus;
