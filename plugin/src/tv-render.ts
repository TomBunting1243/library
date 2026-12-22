




import {QUICK_NOTE_CALLOUT, notASummary, summaryCallout} from './note-callouts';
export interface TvRenderShow {id: number; name: string; overview?: string; poster: string; backdrop: string; collectionLinks?: string[];}
export interface TvRenderMeta {firstAired: string; lastAired: string; network: string; creators: string[]; genres: string[]; totalSeasons: number | ''; totalEpisodes: number | ''; airingStatus: string;}
export interface TvRenderPerson {id?: number; name?: string; character?: string; job?: string;}
export interface TvRenderDetails {credits?: {cast?: TvRenderPerson[]; crew?: TvRenderPerson[]}; overview?: string;}
export interface TvRenderEpisode {episode_number: number; name?: string; still_path?: string | null; runtime?: number | null; overview?: string | null; air_date?: string | null;}
export interface TvRenderSeason {season_number: number; poster_path?: string | null; overview?: string | null; air_date?: string | null; episode_count?: number; episodes?: TvRenderEpisode[];}
export interface TvSeasonSummary {number: number; linkPath: string; poster: string; year: string; episodes: number; overview: string;}
export interface RenderTvShowInput {show: TvRenderShow; meta: TvRenderMeta; details?: TvRenderDetails; completed?: {date?: string; rating?: string}; status: string; today: string; queuePosition?: number; seasonSummaries: TvSeasonSummary[]; releasePhase?: string; remoteStatus?: string;}
export interface RenderTvSeasonInput {show: TvRenderShow; showNoteLinkPath: string; season: TvRenderSeason; seasonDetails?: TvRenderSeason | null; totalSeasons: number | ''; meta: TvRenderMeta; targetStatus: string; remoteStatus?: string;}

export function sanitizeTvFileName(name: string): string {
    return name
        .replace(/[\\/:*?"<>|]/g, "")
        .replace(/\s+/g, " ")
        .trim();
}

export function seriesDisplayTitle(name: string): string {
    return String(name || "").replace(/\s*\(\d{4}\)\s*$/u, "").trim();
}

export function seriesFileBase(name: string): string {
    return sanitizeTvFileName(seriesDisplayTitle(name));
}

function yamlQuote(value: string | number | null | undefined): string {
    if (value === undefined || value === null) return '""';
    return `"${String(value).replace(/"/g, '\\"')}"`;
}

function formatYamlListProperty(name: string, values: string[]): string {
    const normalized = (Array.isArray(values) ? values : [])
        .map((value) => String(value || "").trim())
        .filter(Boolean);
    if (!normalized.length) return `${name}: []`;
    return `${name}:\n${normalized.map((value) => `  - ${yamlQuote(value)}`).join("\n")}`;
}

    function releaseDatePrecision(value: string): string {
        const text = String(value || "").trim();
        if (/^\d{4}-\d{2}-\d{2}$/u.test(text)) return "day";
        if (/^\d{4}-\d{2}$/u.test(text)) return "month";
        if (/^\d{4}$/u.test(text)) return "year";
        return "unknown";
    }

    function cleanText(value: string | number | null | undefined): string {
        return String(value || "")
            .replace(/\r?\n/g, " ")
            .replace(/\|/g, "\\|")
            .trim();
    }

    function seasonStatusFromTarget(status: string): string {
        if (status === "Completed") return "Finished";
        if (status === "Watching") return "Watching";
        if (status === "Abandoned") return "Dropped";
        return "Planning";
    }

export function renderTvSeason({
        show,
        showNoteLinkPath,
        season,
        seasonDetails,
        totalSeasons,
        meta,
        targetStatus, remoteStatus = ""
    }: RenderTvSeasonInput): string {
        const seasonNumber = Number(season.season_number || seasonDetails?.season_number || 0);
        const seasonStatus = seasonStatusFromTarget(targetStatus);
        const seasonPoster = season.poster_path
            ? `https://image.tmdb.org/t/p/w342${season.poster_path}`
            : show.poster;
        const episodes = Array.isArray(seasonDetails?.episodes) ? seasonDetails.episodes : [];
        const seasonOverview = cleanText(seasonDetails?.overview || season.overview || "No overview available.");
        const showLink = `[[${showNoteLinkPath}|${show.name}]]`;

        const episodeBlocks = episodes.map((episode) => {
            const episodeNumber = Number(episode.episode_number || 0);
            const title = cleanText(episode.name || `Episode ${episodeNumber}`);
            const stillImage = episode.still_path
                ? `https://image.tmdb.org/t/p/w780${episode.still_path}`
                : "";
            const runtime = Number(episode.runtime);
            const runtimeText = Number.isFinite(runtime) && runtime > 0 ? ` • ${runtime}m` : "";
            const overview = cleanText(episode.overview || "No summary yet.");
            const stillLine = stillImage ? `> ![](${stillImage})\n` : "";

            return `### Episode ${episodeNumber}: ${title}

> [!success] **${title}**
${stillLine}> *${episode.air_date || "TBA"}${runtimeText}*
> ${overview}
>
`;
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

${QUICK_NOTE_CALLOUT}${notASummary(seasonOverview) ? "" : "\n\n" + summaryCallout(seasonOverview)}

${remoteStatus ? remoteStatus + "\n" : ""}## Episodes
${episodeBlocks || "_No episode data available yet._\n"}
## Supporting Material
`;
    }

export function renderTvSeasonSummaries(show: TvRenderShow, seasonSummaries: TvSeasonSummary[]): string {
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

function creditName(person: TvRenderPerson): string {
    const name = cleanText(person.name || "Unknown");
    return typeof person.id === "number" && Number.isSafeInteger(person.id) && person.id > 0
        ? `[${name}](https://www.themoviedb.org/person/${person.id})`
        : name;
}

export function renderTvShow(input: RenderTvShowInput): string {
        const {show, meta, details, completed: completedMeta, status: durableTargetStatus, today, releasePhase: releasePhaseValue = "", remoteStatus = ""} = input;
        const queueLine = input.queuePosition === undefined ? "" : `Queue Position: ${input.queuePosition}\n`;
        const seasonSection = renderTvSeasonSummaries(show, input.seasonSummaries);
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

        const overview = cleanText(show.overview || details?.overview || "No overview available.");
        const completedValue = durableTargetStatus === "Completed" ? (completedMeta?.date || today) : "";
        const ratingValue = durableTargetStatus === "Completed" ? (completedMeta?.rating || "") : "";
        const collectionsBlock = formatYamlListProperty("Collections", show.collectionLinks || []);
        const firstAiredPrecision = releaseDatePrecision(meta.firstAired);
        const releaseSource = show.id ? `https://www.themoviedb.org/tv/${show.id}` : "";

        return `---
Title: ${yamlQuote(seriesDisplayTitle(show.name))}
Type: tv
"TV Schema Version": 1
Status: ${durableTargetStatus}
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
Progress: ${durableTargetStatus === "Completed" ? 100 : 0}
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

${QUICK_NOTE_CALLOUT}${notASummary(overview) ? "" : "\n\n" + summaryCallout(overview)}

${remoteStatus ? remoteStatus + "\n" : ""}## Seasons
${seasonSection}

## Credits
### Cast
${cast || "No cast data available."}

### Production
${crew || "No production data available."}

## Supporting Material
`;
    }
