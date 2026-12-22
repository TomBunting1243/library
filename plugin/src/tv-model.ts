import {reviewProse, tvToday, TV_PREVIEW_ROOT} from "./tv-writer";
import {App, TFile, TFolder, moment} from 'obsidian';
import {stringValue} from './lens';
import {GRADES} from './media-lens-schemas';
import {consistentTvNumbers, isScopedTvPath, scopedTvLink, tvEpisodeLinks, tvImportSeriesIdentity} from './tv-import-scope';
import {normalizeTvLink, tvIdentity} from './tv-schema';
import {reviewBody} from './review-order';
import {tvEpisodeSections, tvInlineReview} from './tv-inline-review';
import {calendarDate} from './watch-dates';
import {tvDateKeys} from './tv-season-review';
import {resolveProperty} from './props';
import {hasTrackingSource, isTrackingNote} from './tracking-write-retired';

type Frontmatter = Record<string, unknown>;
export interface TvModelHooks {noteKind?: (file: TFile) => string; frontmatter?: (file: TFile) => Frontmatter; readText?: (file: TFile) => Promise<string | null>; admit?: (file: TFile) => boolean; followPreviewSource?: boolean; libraryRoot?: () => string | null | undefined;}
export interface Episode {n: number; title: string; still: string; aired: string; runtime: string; summary: string; ambiguousGuide?: boolean; legacyGrade?: string; legacyDate?: string; legacyText?: string; note: TFile | null; grade: string; reviewText: string; favorite: boolean; watched: boolean; watchedDate: string; plays: number; code: string;}
export interface SeasonProgress {season: TFile; watched: number; total: number; done: boolean; episodes: Episode[];}
export interface ShowProgress {seasons: SeasonProgress[]; watched: number; total: number; next: (Episode & {season: TFile}) | null;}
const clean = (value: unknown) => stringValue(value ?? '').trim();
const gradeOf = (value: unknown) => {const grade = clean(value).replace(/−/gu, '-'); return GRADES.includes(grade) ? grade : '';};

export function tvSeasonIsComplete(fm: Frontmatter): boolean {
    const statusOf = (value: unknown) => {const text = clean(value); return text.startsWith('`') ? '' : text;};
    return /^(?:completed?|finished)$/iu.test(statusOf(fm.Status) || statusOf(fm.status));
}

/** Infer only airings covered by a recorded, unambiguous season finish. */
export function seasonCoversEpisode(fm: Frontmatter, guide: string | undefined, own?: unknown): boolean {
    if (!tvSeasonIsComplete(fm)) return false;
    const aired = calendarDate(guide || own);
    if (!aired || (own != null && own !== '' && calendarDate(own) !== aired)) return false;
    const dates = tvDateKeys('tv-season', 'finished').map(key => fm[key]).filter(value => value != null && value !== '');
    const finished = calendarDate(dates[0]);
    return !!finished && finished <= tvToday() && aired <= finished && dates.every(value => calendarDate(value) === finished);
}

/** App-owned TV model: no legacy/global app access and no writes. */
export function createTvModel(app: App, hooks: TvModelHooks = {}) {
    const admit = hooks.admit ?? ((file: TFile) => !isTrackingNote(app, file));
    const fmOf = (file: TFile | null): Frontmatter => file ? hooks.frontmatter?.(file) ?? app.metadataCache.getFileCache(file)?.frontmatter ?? {} : {};
    const readText = hooks.readText ?? ((file: TFile) => app.vault.cachedRead(file));
    const linkPath = (value: unknown, from = ''): TFile | null => {
        const target = clean(Array.isArray(value) ? value[0] : value).replace(/^!?\[\[/u, '').replace(/\]\]$/u, '').split('|')[0].split('#')[0].trim();
        if (!target) return null;
        const file = app.vault.getAbstractFileByPath(target) ?? app.vault.getAbstractFileByPath(target + '.md') ?? app.metadataCache.getFirstLinkpathDest(target, from);
        return file instanceof TFile && admit(file) ? file : null;
    };
    const sourceOf = (file: TFile): TFile => hooks.followPreviewSource !== false && file.path.startsWith('Projects/Library System/Media Pages/') && fmOf(file).jack_preview_of ? linkPath(fmOf(file).jack_preview_of, file.path) ?? file : file;
    const kindOf = (file: TFile): string => {
        if (!admit(file)) return '';
        if (hooks.noteKind) return hooks.noteKind(file);
        const fm = fmOf(file), tags = (Array.isArray(fm.tags) ? fm.tags : [fm.tags]).map(String);

        if (/^(?:podcast|youtube)-/u.test(clean(fm.Type).toLowerCase())) return '';
        if (tvIdentity(fm, file.path).kind === 'tv-episode') return 'tv-episode';
        if (tags.includes('TV/Season') || /\(Season \d+\)( \(Folio\))?$/iu.test(file.basename) || (fm.Show && fm.Season !== undefined)) return 'tv-season';
        if (fm.Series === true || stringValue(fm.Series).toLowerCase() === 'true' || tags.includes('TV/Series') || clean(fm.Type).toLowerCase() === 'tv') return 'tv-show';
        return '';
    };
    const resource = (raw: unknown, from = ''): string => {
        const target = clean(Array.isArray(raw) ? raw[0] : raw).replace(/^!?\[\[/u, '').replace(/\]\]$/u, '').split('|')[0].trim();
        if (!target) return '';
        if (/^https?:/iu.test(target)) return target.replace(/^http:/iu, 'https:').replace(/\/t\/p\/(original|w500|w780|w1280)\//u, '/t/p/w342/');
        const file = app.vault.getAbstractFileByPath(target) ?? app.metadataCache.getFirstLinkpathDest(target, from);
        return file instanceof TFile ? app.vault.getResourcePath(file) : '';
    };
    // A flat series may keep several seasons and their episodes in one directory.
    function seasonOfEpisode(episode: TFile | null): TFile | null {
        if (!episode?.parent || !admit(episode)) return null;
        const fm = fmOf(episode), identity = tvIdentity(fm, episode.path);
        const candidates = episode.parent.children.filter((child): child is TFile =>
            child instanceof TFile && child.extension === 'md' && kindOf(child) === 'tv-season'
            && (identity.seasonNumber === null || seasonNumber(child) === identity.seasonNumber));
        if (candidates.length !== 1) return null;
        const guide = candidates[0], show = inScopedTvTree(episode) && showForSeason(guide);
        if (show) {
            const guard = guideGuard(show, guide);
            if (!guard.current() || !guard.belongs(episode, identity.episodeNumber ?? 0)) return null;
        }
        return guide;
    }
    const showInFolder = (folder: TFolder | null | undefined): TFile | null => folder?.children.find((child): child is TFile => child instanceof TFile && child.extension === 'md' && kindOf(child) === 'tv-show') ?? null;
    const inScopedTvTree = (file: TFile): boolean => {
        const root = hooks.libraryRoot?.();
        return Boolean(root && isScopedTvPath(root, file.path, app.vault.configDir));
    };
    // The historical preview path is also a legal user-selected collection.
    // Its name alone must never bypass the active or former folder's checks.
    const externalPreview = (file: TFile, selected: string | null) => {
        if (!file.path.startsWith(TV_PREVIEW_ROOT + '/') || selected && file.path.startsWith(selected + '/')) return false;
        const source = fmOf(file).jack_preview_of;
        return typeof source === 'string' && source.trim().length > 0;
    };
    const explicitShow = (season: TFile, field: unknown = fmOf(season).Show): TFile | null => {
        const target = scopedTvLink(field);
        if (!target) return null;
        // An imported flat show shares its extensionless path with a folder. Resolve the note.
        const file = target.includes('/') ? app.vault.getFileByPath(target + '.md')
            : app.metadataCache.getFirstLinkpathDest(target, season.path);
        return file && inScopedTvTree(file) && app.vault.getFileByPath(file.path) === file && kindOf(file) === 'tv-show' ? file : null;
    };
    const flatSeasonOf = (show: TFile, season: TFile) => {
        const fm = fmOf(season), type = clean(resolveProperty(fm, 'Type').value).toLowerCase();
        const number = tvIdentity(fm, season.path).seasonNumber;
        return (!type || type === 'tv' || type === 'tv-season') && !fm.jack_preview_of && inScopedTvTree(season)
            && number !== null && consistentTvNumbers(fm, season.path, number) && explicitShow(season) === show
            && (fm.Series === undefined || fm.Series === true || explicitShow(season, fm.Series) === show);
    };
    const showForSeason = (season: TFile): TFile | null => {
        const field = fmOf(season).Show;
        if (!inScopedTvTree(season)) return linkPath(field, season.path) ?? showInFolder(season.parent?.parent);
        const linked = explicitShow(season);
        if (linked) return linked;
        const name = normalizeTvLink(field);
        if (name.includes('/') || season.parent?.parent?.path === hooks.libraryRoot?.()) return null;
        const nearby = season.parent?.parent?.children.filter((child): child is TFile => child instanceof TFile
            && inScopedTvTree(child) && kindOf(child) === 'tv-show'
            && (!name || child.basename === name || clean(fmOf(child).Title) === name)) ?? [];
        return nearby.length === 1 ? nearby[0] : null;
    };
    const showOf = (file: TFile | null): TFile | null => {
        if (!file || !admit(file)) return null;
        const source = sourceOf(file), kind = kindOf(source);
        if (kind === 'tv-show') return source;
        if (kind === 'tv-season') return showForSeason(source);
        if (kind === 'tv-episode') return showOf(seasonOfEpisode(source));
        return null;
    };

function seasonNumber(file: TFile): number {
    const fm = fmOf(file);
    const identity = tvIdentity(fm, file.path);
    // Episode codes identify their owner, but aren't explicit Season fields in the page API.
    if (identity.kind === 'tv-episode' && fm.Season === undefined) return 0;
    return identity.seasonNumber ?? 0;
}

function seasonsOf(show: TFile): TFile[] {
    if (!show || !admit(show)) return [];
    const configured = hooks.libraryRoot?.();
    if (configured !== undefined && !inScopedTvTree(show) && !externalPreview(show, configured)) return [];
    const root = show.parent;
    const flat = root && root.path === configured;
    const seasons: TFile[] = [];
    const walk = (folder: TFolder, depth: number) => {
        for (const child of folder.children ?? []) {
            if (flat && (child.parent !== folder || child.path !== folder.path + '/' + child.name
                || !isScopedTvPath(root.path, child.path, app.vault.configDir)
                || app.vault.getAbstractFileByPath(child.path) !== child)) continue;
            if (child instanceof TFolder && depth < 2) walk(child, depth + 1);
            else if (child instanceof TFile && child.extension === "md" && kindOf(child) === "tv-season") {
                if (flat) {
                    if (flatSeasonOf(show, child)) seasons.push(child);
                } else if (inScopedTvTree(show)) {
                    if (inScopedTvTree(child) && showForSeason(child) === show) seasons.push(child);
                } else {
                    const linked = linkPath(fmOf(child).Show, child.path);
                    if (!linked || linked.path === show.path) seasons.push(child);
                }
            }
        }
    };
    if (flat) {
        const path = root.path + '/' + show.basename;
        if (!inScopedTvTree(show) || show.path !== path + '.md' || !isScopedTvPath(root.path, path, app.vault.configDir)
            || app.vault.getFolderByPath(root.path) !== root || app.vault.getFileByPath(show.path) !== show
            || !tvImportSeriesIdentity(fmOf(show), show.path)) return [];
        const sibling = app.vault.getFolderByPath(path);
        if (sibling && sibling.path === path && sibling.parent === root) walk(sibling, 0);
    } else if (root && root.path !== 'Library/TV') walk(root, 0);
    return seasons.sort((a, b) => seasonNumber(a) - seasonNumber(b));
}

function episodeNumberOf(file: TFile): number {
    return tvIdentity(fmOf(file), file.path).episodeNumber ?? 0;
}

// The sibling can hold notes for multiple seasons. Pin each admitted guide before any read.
function guideGuard(show: TFile, season: TFile) {
    const root = show.parent, parent = season.parent, path = season.path, series = show.path;
    const selected = hooks.libraryRoot?.(), flat = root?.path === selected;
    const matches = (file: TFile, target: string) => {
        const linked = explicitShow(file, target);
        return linked === show || (!flat && !linked && target === show.basename);
    };
    const number = tvIdentity(fmOf(season), path).seasonNumber;
    const folders = new Map<TFolder, string>();
    for (let folder = parent; folder; folder = folder.parent) {
        folders.set(folder, folder.path);
        if (folder === root) break;
    }
    const sameGuide = () => {
        if (flat) return flatSeasonOf(show, season);
        const fm = fmOf(season);
        const links = fm.Series === true ? {Show: fm.Show} : fm;
        return number !== null && consistentTvNumbers(fm, path, number) && showForSeason(season) === show
            && tvEpisodeLinks(links, false, link => matches(season, link));
    };
    const current = () => root && parent && show.parent === root && hooks.libraryRoot?.() === selected
        && season.parent === parent && season.path === path && show.path === series
        && app.vault.getFileByPath(path) === season && app.vault.getFileByPath(series) === show
        && [...folders].every(([folder, location]) => folder.path === location && app.vault.getFolderByPath(location) === folder)
        && kindOf(season) === 'tv-season' && tvIdentity(fmOf(season), path).seasonNumber === number && sameGuide();
    const belongs = (file: TFile, n: number) => {
        if (!parent || file.parent !== parent || file.path !== parent.path + '/' + file.name || !inScopedTvTree(file)
            || app.vault.getFileByPath(file.path) !== file || !admit(file)) return false;
        const fm = fmOf(file), identity = tvIdentity(fm, file.path);
        const type = clean(resolveProperty(fm, 'Type').value).toLowerCase();
        return (!type || type === 'tv' || type === 'tv-episode') && !fm.jack_preview_of && number !== null
            && identity.seasonNumber === number && identity.episodeNumber === n && n > 0
            && consistentTvNumbers(fm, file.path, number, n)
            && tvEpisodeLinks(fm, flat, target => matches(file, target));
    };
    return {current, belongs};
}

/** Episodes of a season: the season note's guide, merged with episode notes and Plex dates. */
async function readEpisodes(season: TFile, guard?: ReturnType<typeof guideGuard>): Promise<Episode[] | null> {
    if (!season || !admit(season) || (guard && !guard.current())) return null;
    const path = season.path;
    const fm = fmOf(season);
    const text = await readText(season);
    if (text === null || hasTrackingSource(text) || season.path !== path || !admit(season) || (guard && !guard.current())) return null;
    const guide = new Map<number, Pick<Episode, "n" | "title" | "still" | "aired" | "runtime" | "summary" | "legacyGrade" | "legacyDate" | "legacyText">>();
    const body = text.replace(/^\uFEFF?---\r?\n(?:[^\n]*\n)*?---(?:\r?\n|$)/u, "");
    let ambiguousGuide = false;
    // Only the visible guide preamble can supply air dates. A review or a code
    // example is personal writing even when a line looks exactly like metadata.
    for (const episode of tvEpisodeSections(body)) {
        const n = episode.number, section = body.slice(episode.after, episode.end);
        if (guide.has(n)) ambiguousGuide = true;
        const still = section.match(/!\[\]\((https?:[^)]+)\)/u)?.[1] ?? "";
        const quoted: string[] = [];
        for (const line of episode.lines) {
            if (episode.stops.has(line.at)) break;
            if (line.literal || !/^ {0,3}>/u.test(line.text)) continue;
            const quote = line.text.trimStart();
            if (/^>\s*(?:\x60{3}|~{3})/u.test(quote)) break;
            quoted.push(quote);
        }
        const metaAt = quoted.findIndex(line => /^>\s*\*[^*]+\*\s*$/u.test(line));
        const meta = quoted[metaAt]?.match(/^>\s*\*([^*]+)\*\s*$/u)?.[1] ?? "";
        const [aired = "", runtime = ""] = meta.split("•").map((part) => clean(part));
        // The synopsis is the quoted line after "*date • runtime*" in the episode callout.
        const summary = metaAt >= 0 ? (quoted.slice(metaAt + 1).find((line) => /^>\s*\S/u.test(line) && !/^>\s*[!*[-]/u.test(line)) ?? "").replace(/^>\s?/u, "") : "";
        // Legacy inline reviews (written into the season note by the old helper).
        const inline = tvInlineReview(episode);
        const fields = new Set(inline.rows.filter(line => /^[ \t]*- \*\*(Rating|Date Watched):\*\*/u.test(line.text)).map(line => line.at));
        const review = inline.prose.map(line =>
            body.slice(fields.has(line.at) ? line.at + line.text.length : line.at, line.after)).join("");
        const legacyGrade = inline.grade?.value ?? "";
        const legacyDate = inline.date?.value ?? "";
        const legacyText = clean(review);
        guide.set(n, { n, title: clean(episode.title), still: still.replace("/t/p/original/", "/t/p/w300/"), aired: /\d{4}-\d{2}-\d{2}/u.test(aired) ? aired : "", runtime, summary: clean(summary), legacyGrade, legacyDate, legacyText });
    }
    const notes = new Map<number, TFile>();
    for (const child of season.parent?.children ?? []) {
        if (child instanceof TFile && child.extension === "md" && kindOf(child) === "tv-episode") {
            const id = tvIdentity(fmOf(child), child.path);
            const n = id.episodeNumber;
            if (!n || (id.seasonNumber !== null && id.seasonNumber !== seasonNumber(season))) continue;
            if (guard && !guard.belongs(child, n)) continue;
            if (notes.has(n)) return null;
            notes.set(n, child);
        }
    }
    const count = Number(fm.Episodes) || 0;
    if (!Number.isSafeInteger(count) || count < 0 || count > 10000) throw new Error("Library: invalid episode count");
    const episodes: Episode[] = [];
    // Episode numbers are identities. A sparse guide can omit a number or start above one.
    const numbers = new Set([...guide.keys(), ...notes.keys()]);
    if ([...numbers].some(n => !Number.isSafeInteger(n) || n < 1 || n > 10000)) throw new Error("Library: invalid episode number");
    if (!guide.size || count > numbers.size) {
        for (let n = 1; n <= count; n += 1) numbers.add(n);
    }
    for (const n of [...numbers].sort((a, b) => a - b)) {
        const note = notes.get(n) ?? null;
        if (guard && note && (!guard.current() || !guard.belongs(note, n))) return null;
        const reviewSource = note && admit(note) ? await readText(note) : null;
        if (guard && note && (!guard.current() || !guard.belongs(note, n))) return null;
        if (season.path !== path || !admit(season) || (note && (reviewSource === null || hasTrackingSource(reviewSource) || !admit(note)))) return null;
        const efm = fmOf(note);
        const base = guide.get(n) ?? { n, title: clean(efm.Title) || `Episode ${n}`, still: "", aired: "", runtime: "", summary: "" };
        // Marked unwatched on its note (Completed false, no watch date): that beats every inference below.
        const explicitUnwatched = efm.Completed === false && !clean(efm["Date Watched"]);
        const watchedDate = explicitUnwatched ? "" : clean(efm["Date Watched"]).slice(0, 10) || base.legacyDate || clean(fm[`ep-${n}-watched`]).slice(0, 10) || clean(efm.plex_last_watched).slice(0, 10);
        // Keep explicit evidence independent of any season finish date.
        const grade = gradeOf(resolveProperty(efm, "Rating").value) || gradeOf(base.legacyGrade) || gradeOf(fm[`ep-${n}-rating`]);
        const graded = Boolean(grade);
        const watched = !explicitUnwatched && Boolean(watchedDate || efm.Completed === true || Number(efm.plex_play_count || fm[`ep-${n}-plex-play-count`] || 0) > 0 || graded || seasonCoversEpisode(fm, base.aired, efm['Date Aired']));
        episodes.push({
            ...base,
            aired: base.aired || calendarDate(efm['Date Aired']) || '',
            ...(ambiguousGuide ? {ambiguousGuide: true} : {}),
            title: base.title || clean(efm.Title),
            still: base.still || resource(efm.display_cover??efm.Cover, note?.path ?? ""),

            summary: clean(efm.Summary) || base.summary,
            note,
            grade,
            reviewText: note ? (reviewProse(reviewBody(reviewSource ?? "")) || base.legacyText || "") : base.legacyText || "",

            favorite: note ? resolveProperty(efm, "Favorite").value === true : fm[`ep-${n}-favorite`] === true,
            watched,
            watchedDate,
            plays: Number(efm.plex_play_count || fm[`ep-${n}-plex-play-count`] || 0),
            code: `S${stringValue(seasonNumber(season)).padStart(2, "0")}E${stringValue(n).padStart(2, "0")}`
        });
    }
    return episodes.every(episode => !episode.note || admit(episode.note)) ? episodes : null;
}

async function episodesOf(season: TFile): Promise<Episode[]> {
    if (!season) return [];
    const root = hooks.libraryRoot?.();
    if (root !== undefined && !externalPreview(season, root)) {
        // A retained season can outlive its folder or parent. Only a confirmed
        // hierarchy may use the ordinary sibling reader in a scoped library.
        if (!inScopedTvTree(season) || !admit(season) || app.vault.getFileByPath(season.path) !== season) return [];
        const show = showForSeason(season);
        if (!show || !show.parent || app.vault.getFileByPath(show.path) !== show
            || !season.path.startsWith(show.parent.path + '/')) return [];
        const matches = seasonsOf(show).filter(item => seasonNumber(item) === seasonNumber(season));
        if (matches.length !== 1 || matches[0] !== season) return [];
        return (await readEpisodes(season, guideGuard(show, season))) ?? [];
    }
    return (await readEpisodes(season)) ?? [];
}


function isAired(episode: Episode): boolean {
    if (!episode.aired) return true;
    const clock = moment as unknown as (value?: string, format?: string) => {isSameOrBefore(other: unknown, unit: string): boolean};
    return clock(episode.aired, "YYYY-MM-DD").isSameOrBefore(clock(), "day");
}

/** Show progress: episodes watched across seasons, and the next one to watch. */
async function showProgress(show: TFile): Promise<ShowProgress> {
    const path = show.path, seasons = seasonsOf(show);
    const guards = inScopedTvTree(show)
        ? new Map(seasons.map(season => [season, guideGuard(show, season)])) : null;
    if (guards && new Set(seasons.map(seasonNumber)).size !== seasons.length) return {seasons: [], watched: 0, total: 0, next: null};
    let watched = 0;
    let total = 0;
    const perSeason: SeasonProgress[] = [];
    for (const season of seasons) {
        const episodes = await readEpisodes(season, guards?.get(season));
        if (!episodes || !admit(season)) continue;
        const sfm = fmOf(season);
        const seasonWatched = episodes.length ? episodes.filter((episode) => episode.watched).length : Number(sfm.plex_episode_watched || 0);
        const seasonTotal = episodes.length || Number(sfm.plex_episode_total || sfm.Episodes || 0);
        watched += seasonWatched;
        total += seasonTotal;
        perSeason.push({ season, watched: seasonWatched, total: seasonTotal, done: seasonTotal > 0 && seasonWatched >= seasonTotal, episodes });
    }
    // Prefer an aired episode. Keep an undated guide available for navigation
    // when none is dated. The logging action independently requires a confirmed air date.
    const choose = (dated: boolean) => {
        const available = (entry: SeasonProgress) => entry.episodes.find(episode => !episode.watched && !episode.ambiguousGuide
            && (!dated || !!calendarDate(episode.aired)) && isAired(episode));
        const started = [...perSeason].reverse().find(entry => entry.watched > 0 && available(entry));
        const target = started ?? perSeason.find(available);
        const candidate = target && available(target);
        return candidate ? {...candidate, season: target.season} : null;
    };
    const next = choose(true) ?? choose(false);
    // A folder, child handle or explicit Show link can change while the guide text is being read.
    if (show.path !== path || !admit(show) || perSeason.some(({season, episodes}) => {
        const guard = guards?.get(season);
        return (guard && !guard.current()) || !admit(season)
            || episodes.some(({note, n}) => note && (!admit(note) || (guard && !guard.belongs(note, n))));
    })) {
        return {seasons: [], watched: 0, total: 0, next: null};
    }
    const sfm = fmOf(show);
    if (!total && Number(sfm.plex_episode_total)) { watched = Number(sfm.plex_episode_watched || 0); total = Number(sfm.plex_episode_total); }
    return { seasons: perSeason, watched, total, next };
}


return {showOf, seasonsOf, seasonOfEpisode, seasonNumber, episodeNumberOf, episodesOf, showProgress, isAired, sourceOf, kindOf};
}
