import {TFile, type App} from 'obsidian';
import {splitMediaFrontmatter} from './media-frontmatter';
import {validWatchDate} from './movie-rewatch';
import type {HistoryEvent} from './title-history-data';
import {isTrackingFrontmatter} from './tracking-write-retired';
import {consistentTvNumbers, tvEpisodeLinks, type TvImportScope} from './tv-import-scope';
import {tvEpisodeSections} from './tv-inline-review';
import {pinTvLogLocation, tvLoggingKind} from './tv-log-scope';
import {createTvModel} from './tv-model';
import {tvIdentity} from './tv-schema';

type Fields = Record<string, unknown>;
const changed = () => new Error('The TV history could not be verified.');

/** Discover only this series' guides and their episode notes. Check every cached
 * relationship before any body read, then use the same rules on saved bytes. */
export function captureTvHistory(app: App, show: TFile, scope: TvImportScope) {
    const {vault, metadataCache} = app;
    const flat = show.parent === scope.folder;
    const directory = flat ? show.path.slice(0, -3) : show.parent!.path;
    const cached = (file: TFile): Fields => metadataCache.getFileCache(file)?.frontmatter ?? {};
    const eligible = (file: TFile) => scope.contains(file.path) && !isTrackingFrontmatter(cached(file));
    const discovery = createTvModel(app, {
        admit: eligible, libraryRoot: () => scope.root, followPreviewSource: false,
        noteKind: file => tvLoggingKind(cached(file), file.path) ?? ''
    });
    const seasons = discovery.seasonsOf(show);
    const guides = new Map<number, TFile>();
    const checks = new Map<TFile, () => void>();
    const groups = new Map<TFile, Map<TFile, number>>();
    const images = new Map<TFile, {fm: Fields; text: string}>();

    function pin(file: TFile, season: number, episode?: number) {
        const location = pinTvLogLocation(vault, scope, file);
        const {mtime, ctime, size} = file.stat;
        const matches = (link: string) => link === show.path.slice(0, -3)
            || (link === show.basename && metadataCache.getFirstLinkpathDest(link, file.path) === show);
        const valid = (fm: Fields) => {
            const id = tvIdentity(fm, file.path);
            const links = episode === undefined && fm.Series === true ? {Show: fm.Show} : fm;
            return !isTrackingFrontmatter(fm) && tvLoggingKind(fm, file.path) === (episode === undefined ? 'tv-season' : 'tv-episode')
                && id.seasonNumber === season && (episode === undefined || id.episodeNumber === episode)
                && consistentTvNumbers(fm, file.path, season, episode) && tvEpisodeLinks(links, flat, matches);
        };
        function check() {
            location();
            if (file.stat.mtime !== mtime || file.stat.ctime !== ctime || file.stat.size !== size) throw changed();
        }
        check();
        if (!valid(cached(file)) || checks.has(file)) throw changed();
        checks.set(file, check);
        return async () => {
            check();
            const text = await vault.read(file);
            check();
            const {fm, body} = splitMediaFrontmatter(text);
            if (!valid(fm)) throw changed();
            if (episode === undefined) {
                const guide = tvEpisodeSections(body);
                if (new Set(guide.map(row => row.number)).size !== guide.length) throw changed();
            }
            images.set(file, {fm, text});
        };
    }

    const reads: (() => Promise<void>)[] = [];
    for (const season of seasons) {
        const n = tvIdentity(cached(season), season.path).seasonNumber;
        if (n === null || guides.has(n) || !season.parent) throw changed();
        guides.set(n, season);
        reads.push(pin(season, n));
        const episodes = new Map<TFile, number>(), numbers = new Set<number>();
        groups.set(season, episodes);
        for (const child of season.parent.children) {
            if (!(child instanceof TFile) || child.extension !== 'md' || !eligible(child)) continue;
            const id = tvIdentity(cached(child), child.path);
            if (id.kind !== 'tv-episode') continue;
            const {seasonNumber, episodeNumber} = id;
            if (seasonNumber === null || !episodeNumber || !consistentTvNumbers(cached(child), child.path, seasonNumber, episodeNumber)) throw changed();
            if (seasonNumber !== n) continue;
            if (numbers.has(episodeNumber) || child.parent !== season.parent) throw changed();
            numbers.add(episodeNumber);
            episodes.set(child, episodeNumber);
            reads.push(pin(child, n, episodeNumber));
        }
    }

    let expired = false;
    return {
        invalidate(paths: string[]) {
            if (paths.some(path => path === directory || path.startsWith(directory + '/'))) expired = true;
        },
        current() {
            if (expired) return false;
            for (const check of checks.values()) check();
            return true;
        },
        async read(active: () => boolean) {
            const rows: HistoryEvent[] = [];
            for (const read of reads) {
                if (expired || !active()) return;
                await read();
            }
            if (expired || !active()) return;
            for (const [number, season] of guides) {
                const episodes = groups.get(season)!;
                // Project the same guide and episode fields as Log. Only the verified
                // notes of this season can participate, even in a shared folder.
                const model = createTvModel(app, {
                    admit: file => file === season || episodes.has(file), followPreviewSource: false,
                    noteKind: file => episodes.has(file) ? 'tv-episode' : '',
                    frontmatter: file => episodes.has(file)
                        ? {...images.get(file)!.fm, 'Episode Number': episodes.get(file)}
                        : file === season ? {...images.get(file)!.fm, Season: number} : {},
                    readText: async file => images.get(file)?.text ?? null
                });
                for (const {watched, watchedDate, title, code} of await model.episodesOf(season)) {
                    if (watched && validWatchDate(watchedDate) && !watchedDate.startsWith('0000-')) {
                        rows.push({date: watchedDate, label: 'Watched', episodeCode: code, detail: [code, title].filter(Boolean).join(' · ')});
                    }
                }
            }
            return rows.sort((a, b) => b.date.localeCompare(a.date));
        }
    };
}
