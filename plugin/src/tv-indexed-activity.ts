import {TFile, type App} from 'obsidian';
import {isTitleCandidate} from './manual-title-matches';
import type {MediaFolderRevision} from './media-folders';
import type {HistoryEvent} from './title-history-data';
import {isTrackingFrontmatter} from './tracking-write-retired';
import {captureTvImportScope, consistentTvNumbers, tvEpisodeLinks} from './tv-import-scope';
import {pinTvLogLocation, tvLoggingKind} from './tv-log-scope';
import {createTvModel} from './tv-model';
import {tvEpisodeCode, tvIdentity} from './tv-schema';
import {calendarDate} from './watch-dates';

type Fields = Record<string, unknown>;

/** Cached headings may name a guide-only watch but never supply its date. */
function guideTitles(app: App, guide: TFile) {
    const titles = new Map<number, string>();
    for (const {level, heading} of app.metadataCache.getFileCache(guide)?.headings ?? []) {
        const match = level === 3 && /^Episode[ \t]+(\d+):[ \t]*(.*)$/u.exec(heading);
        if (!match) continue;
        const number = Number(match[1]);
        if (titles.has(number)) return;
        titles.set(number, match[2].trim());
    }
    return titles;
}

/** Dated watches visible in the metadata cache of one admitted series. Never
 * load a guide or review body here. Full title history verifies saved bytes.
 * The observer receives the exact admitted handles and their already-read
 * metadata, or null if discovery could not establish a complete result. */
export function indexedTvActivity(app: App, show: TFile, read: () => MediaFolderRevision,
    observe?: (file: TFile | null, fields?: Fields) => void): HistoryEvent[] {
    const uncertain = (): HistoryEvent[] => {observe?.(null); return [];};
    try {
        const {vault, metadataCache} = app;
        const scope = captureTvImportScope(vault, read);
        const current = pinTvLogLocation(vault, scope, show);
        current();
        const fields = (file: TFile): Fields => metadataCache.getFileCache(file)?.frontmatter ?? {};
        if (!isTitleCandidate({medium: 'tv', folderPath: scope.root}, show, fields(show))) return uncertain();
        const flat = show.parent === scope.folder;
        const directory = flat ? show.path.slice(0, -3) : show.parent!.path;
        const inside = (file: TFile) => (file === show || file.path.startsWith(directory + '/')) && scope.contains(file.path);
        const model = createTvModel(app, {
            admit: file => inside(file) && !isTrackingFrontmatter(fields(file)),
            libraryRoot: () => scope.root, followPreviewSource: false,
            noteKind: file => tvLoggingKind(fields(file), file.path) ?? ''
        });
        const belongs = (file: TFile, fm: Fields, season: number, episode?: number) => {
            pinTvLogLocation(vault, scope, file)();
            const links = episode === undefined && fm.Series === true ? {Show: fm.Show} : fm;
            return !isTrackingFrontmatter(fm) && tvLoggingKind(fm, file.path) === (episode === undefined ? 'tv-season' : 'tv-episode')
                && consistentTvNumbers(fm, file.path, season, episode)
                && tvEpisodeLinks(links, flat, link => link === show.path.slice(0, -3)
                    || link === show.basename && metadataCache.getFirstLinkpathDest(link, file.path) === show);
        };

        const events: HistoryEvent[] = [], seen = new Set<number>();
        for (const guide of model.seasonsOf(show)) {
            const fm = fields(guide), season = tvIdentity(fm, guide.path).seasonNumber;
            if (season === null || seen.has(season) || !guide.parent || !belongs(guide, fm, season)) return uncertain();
            observe?.(guide, fm);
            seen.add(season);
            const titles = guideTitles(app, guide);
            if (!titles) return uncertain();
            const episodes = new Map<number, Fields>();
            for (const file of guide.parent.children) {
                if (!(file instanceof TFile) || file.extension !== 'md' || !inside(file)) continue;
                const note = fields(file), id = tvIdentity(note, file.path);
                if (id.kind !== 'tv-episode') continue;
                const {seasonNumber, episodeNumber} = id;
                if (seasonNumber === null || !episodeNumber || !consistentTvNumbers(note, file.path, seasonNumber, episodeNumber)) return uncertain();
                if (seasonNumber !== season) continue;
                if (episodes.has(episodeNumber) || file.parent !== guide.parent || !belongs(file, note, season, episodeNumber)) return uncertain();
                observe?.(file, note);
                episodes.set(episodeNumber, note);
            }

            // A guide-only Log stores ep-N-watched on the season. A linked
            // episode marked unwatched overrides that fallback, as in tv-model.
            const declared = Number(fm.Episodes) || 0;
            if (!Number.isSafeInteger(declared) || declared < 0 || declared > 10000) return uncertain();
            const numbers = new Set(episodes.keys());
            for (const key of Object.keys(fm)) {
                const match = /^ep-([1-9]\d*)-watched$/u.exec(key);
                if (match) numbers.add(Number(match[1]));
            }
            for (const n of [...numbers].sort((a, b) => a - b)) {
                if (n > 10000) return uncertain();
                const note = episodes.get(n), watched = note?.['Date Watched'];
                if (note?.Completed === false && !watched) continue;
                const date = calendarDate(watched || fm[`ep-${n}-watched`] || note?.plex_last_watched);
                if (!date || date.startsWith('0000-')) continue;
                if (!note && !titles.has(n) && declared > 0 && n > declared) return uncertain();
                const title = titles.get(n) || (typeof note?.Title === 'string' ? note.Title.trim() : '');
                const code = tvEpisodeCode(season, n);
                events.push({date, label: 'Watched', episodeCode: code, detail: [code, title].filter(Boolean).join(' · ')});
            }
        }
        scope.checkCurrent();
        current();
        return events.sort((a, b) => b.date.localeCompare(a.date));
    } catch {return uncertain();} // A missing or replaced handle cannot supply activity.
}
