import {statusMirrors} from './status-change-core';
import type {App, TFile} from 'obsidian';
import {splitMediaFrontmatter, preserveMediaFrontmatter} from './media-frontmatter';
import {resolveMediaFolder, pathKey, type MediaFolderRevision} from './media-folders';
import {isTrackingFrontmatter, isTrackingNote, matchesRetainedWriteKind} from './tracking-write-retired';
import {isReservedHubPath} from './hub-ownership';
import type {LibraryIndex} from './lens-index';
import type {Medium} from './media-lens-schemas';
import {isScopedMovieNote} from './movie-note-eligibility';
import {isScopedGameNote} from './game-note-eligibility';
import {isScopedTvPath, tvImportSeriesIdentity} from './tv-import-scope';
import {tvToday} from './tv-writer-core';
import {applyHubChange, checkHubEditors, exactHubTarget, type HubChange} from './native-hub-write';

type Kind = Exclude<Medium, 'book'>;
const scalar = (value: unknown) => typeof value === 'string' ? value.trim().replace(/^(['"])(.*)\1$/u, '$2') : '';
const oldBacklog = {movie: ['upcoming'], game: ['upcoming'], tv: ['upcoming', 'want to watch', 'waiting', 'unwatched', 'planning']};

type Target = {kind: Kind; root: string};
type ScopeIndex = Partial<Pick<LibraryIndex, 'scopedFolderPath' | 'isScopedMember' | 'mediaScopeRevision'>> & Pick<LibraryIndex, 'rows'>;

function titlePath({kind, root}: Target, path: string, configDir = ''): boolean {
    if (!path.endsWith('.md') || isReservedHubPath(path) || !isScopedTvPath(root, path, configDir)) return false;
    const parts = path.slice(root.length + 1).split('/');
    if (['dashboards', 'resources', 'playlists'].includes(pathKey(parts[0]))) return false;
    if (parts.length === 1) return pathKey(path) !== 'library/tv/tv shows.md';
    return kind === 'tv' && parts.length === 2 && parts[1] === parts[0] + '.md';
}

/** Capture before lazy loading the action. A changed selection cannot retarget a pending review. */
export function captureLifecycleScope(app: App, kind: Medium, index: ScopeIndex,
    read: () => MediaFolderRevision, preview: (file: TFile) => boolean) {
    if (kind === 'book') throw Error('Library: unsupported release sync');
    const {selection, revision} = read(), generation = index.mediaScopeRevision;
    const selected = resolveMediaFolder(app.vault, kind, selection);
    if (!('folder' in selected)) throw Error('Library: unavailable folder');
    const {path: root, folder} = selected;
    const target = {kind, root} as const;
    const current = () => {
        const latest = read(), resolved = resolveMediaFolder(app.vault, kind, latest.selection);
        return latest.revision === revision && generation === index.mediaScopeRevision && generation !== undefined
            && index.scopedFolderPath?.(kind) === root && folder.path === root
            && 'folder' in resolved && resolved.folder === folder && resolved.path === root;
    };
    if (!current()) throw Error('Library: folder changed');
    const files = index.rows(kind).map(({file}) => file);
    const accepts = (file: TFile) => titlePath(target, file.path, app.vault.configDir)
        && index.isScopedMember?.(kind, file) === true && !preview(file) && !isTrackingNote(app, file);
    return {...target, files, current, accepts};
}
export type LifecycleScope = ReturnType<typeof captureLifecycleScope>;

export function planLifecycle(target: Target, path: string, before: string, today: string): {after: string; summary: string} | undefined {
    const {kind, root} = target;
    if (!titlePath(target, path) || !/^\uFEFF?---\r?\n/u.test(before)) return;
    const {fm, body} = splitMediaFrontmatter(before);
    if (Object.hasOwn(fm, 'jack_preview_of') || fm['Playlist Kind'] !== undefined || isTrackingFrontmatter(fm)) return;
    if (kind !== 'tv' && !matchesRetainedWriteKind(fm, kind)
        || kind === 'movie' && !isScopedMovieNote(fm, path)
        || kind === 'game' && !isScopedGameNote(fm, root)
        || kind === 'tv' && !tvImportSeriesIdentity(fm, path)) return;
    const status = scalar(fm.Status) || scalar(fm.status), normalized = status.toLowerCase();
    const next = oldBacklog[kind].includes(normalized) ? 'Backlog' : ['complete', 'finished'].includes(normalized) ? 'Completed' : status;
    const phase = scalar(fm['Release Phase']) || scalar(fm.releasePhase);
    const date = kind === 'tv' ? scalar(fm['First Aired']) || scalar(fm.first_aired) || scalar(fm.firstAired)
        : scalar(fm['Release Date']) || scalar(fm.releaseDate) || scalar(fm.ReleaseDate);
    const parsed = new Date(date);
    const exact = /^\d{4}-\d{2}-\d{2}$/u.test(date) && Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === date;
    const release = ['completed', 'abandoned'].includes(next.toLowerCase()) ? 'Released'
        : exact ? (date > today ? 'Dated' : 'Released') : phase === 'Announced' || normalized === 'upcoming' && !date ? 'Announced' : '';
    if (Object.hasOwn(fm, 'status') && Object.hasOwn(fm, 'Status') && fm.status !== fm.Status) return;
    const nextFm = {...fm};
    const summary: string[] = [];
    if (next && next !== status) {
        const mirrors = statusMirrors(fm, next, kind);
        if (Object.hasOwn(fm, 'Status')) {
            nextFm.Status = next;
            summary.push(`Status ${status} → ${next}`);
        }
        Object.assign(nextFm, mirrors);
        if (Object.hasOwn(mirrors, 'status')) summary.push(`status ${status} → ${next}`);
        if (Object.hasOwn(mirrors, 'tags')) summary.push(`Status/${status} → Status/${next}`);
    }
    if (release && release !== fm['Release Phase']) {nextFm['Release Phase'] = release; summary.push(`Release Phase → ${release}`);}
    else if (!release && Object.hasOwn(fm, 'Release Phase')) {delete nextFm['Release Phase']; summary.push('Remove Release Phase');}
    return summary.length ? {after: preserveMediaFrontmatter(before, nextFm, body), summary: summary.join(' · ')} : undefined;
}

export interface LifecycleChange extends HubChange {summary: string; admitted: () => boolean;}
export async function reviewHubLifecycle(app: App, active: () => boolean, hub: TFile, hubPath: string, scope: LifecycleScope): Promise<{changes: LifecycleChange[]; skipped: number}> {
    const today = tvToday(), changes: LifecycleChange[] = [];
    let skipped = 0;
    const live = () => active() && scope.current();
    for (const file of scope.files) {
        exactHubTarget(app, hub, hubPath, live);
        const path = file.path;
        if (file === hub || !scope.accepts(file)) continue;
        const admitted = () => scope.current() && scope.accepts(file);
        try {
            exactHubTarget(app, file, path, () => active() && admitted());
            const before = await app.vault.adapter.read(path);
            const plan = planLifecycle(scope, path, before, today);
            if (plan) {
                exactHubTarget(app, file, path, () => active() && admitted());
                checkHubEditors(app, file, before);
                changes.push({file, path, before, admitted, ...plan});
            }
        } catch {skipped++;}
    }
    exactHubTarget(app, hub, hubPath, live);
    return {changes, skipped};
}

export async function syncHubLifecycle(app: App, changes: LifecycleChange[], active: () => boolean, session: () => boolean) {
    const written: LifecycleChange[] = [];
    let skipped = 0;
    for (const entry of changes) {
        try {await applyHubChange(app, entry, () => active() && entry.admitted()); written.push(entry);}
        catch {skipped++;}
    }
    const changed = written.length;
    const undo = async () => {
        for (let index = written.length - 1; index >= 0; index--) {
            const {file, path, before, after, admitted} = written[index];
            await applyHubChange(app, {file, path, before: after, after: before}, () => session() && admitted());
            written.splice(index, 1);
        }
    };
    return {changed, skipped, undo};
}
