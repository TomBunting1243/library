import type {Vault} from 'obsidian';
import {pathKey, protectedMediaFolderPath, resolveMediaFolder, validComponent, type MediaFolderRevision} from './media-folders';
import {isResearchRunPath} from './tracking-fence';
import {normalizeTvLink, tvIdentity} from './tv-schema';
import {resolveProperty} from './props';

/** Restrict discovery and imports to title material in the exact selected tree. */
export function isScopedTvPath(root: string, path: string, configDir = ''): boolean {
    if (!path.startsWith(root + '/') || protectedMediaFolderPath(path, configDir) || isResearchRunPath(path)) return false;
    const parts = path.slice(root.length + 1).split('/');
    return pathKey(parts[0]) !== 'playlists' && pathKey(parts[parts.length - 1]) !== 'resume_session.md'
        && parts.every(validComponent);
}

/** Capture at confirmation, before queueing or provider work. */
export function captureTvImportScope(vault: Vault, readSelection: () => MediaFolderRevision) {
    const {selection, revision} = readSelection();
    const selected = resolveMediaFolder(vault, 'tv', selection);
    if (!('folder' in selected) || isResearchRunPath(selected.path)) {
        throw new Error('Library: selected TV folder is unavailable');
    }
    const {path: root, folder} = selected;
    function checkOriginal() {
        if (folder.path !== root || vault.getFolderByPath(root) !== folder || protectedMediaFolderPath(root, vault.configDir)) {
            throw new Error('Library: selected TV folder moved or was replaced');
        }
    }
    function checkCurrent() {
        checkOriginal();
        const latest = readSelection();
        const resolved = resolveMediaFolder(vault, 'tv', latest.selection);
        if (latest.revision !== revision || !('folder' in resolved) || resolved.path !== root || resolved.folder !== folder) {
            throw new Error('Library: selected TV folder settings changed');
        }
    }
    const contains = (path: string) => isScopedTvPath(root, path, vault.configDir);
    function requirePath(path: string) {
        if (!contains(path)) throw new Error(`Library: invalid TV import path · ${path}`);
    }
    function seasonPaths(seriesFolder: string, seasonName: string) {
        requirePath(seriesFolder);
        if (!validComponent(seasonName)) throw new Error('Library: invalid TV season name');
        const folderPath = `${seriesFolder}/${seasonName}`;
        const linkPath = `${folderPath}/${seasonName}`;
        const notePath = `${linkPath}.md`;
        const legacyNotePath = `${seriesFolder}/${seasonName}.md`;
        requirePath(notePath);
        return {folderPath, linkPath, notePath, legacyNotePath};
    }
    return {root, folder, checkOriginal, checkCurrent, contains, requirePath, seasonPaths};
}

export type TvImportScope = ReturnType<typeof captureTvImportScope>;

/** One explicit target. A wikilink's printed label never identifies a series. */
export function scopedTvLink(value: unknown): string | null {
    const item: unknown = Array.isArray(value) && value.length === 1 ? value[0] : value;
    if (typeof item !== 'string' || /[\r\n]/u.test(item)) return null;
    const raw = item.trim();
    if (/[[\]|]/u.test(raw) && !/^!?\[\[[^[\]|]+(?:\|[^[\]]*)?\]\]$/u.test(raw)) return null;
    const target = normalizeTvLink(raw);
    return target && target.split('/').every(validComponent) ? target : null;
}

/** A fallback code must never override a contradictory explicit season, episode or filename. */
export function consistentTvNumbers(fm: Record<string, unknown>, path: string, season: number, episode?: number): boolean {
    const scalar = (value: unknown) => typeof value === 'number' || typeof value === 'string' ? String(value).trim() : '';
    if (fm.Season !== undefined) {
        const match = /^(\d+)(?:\/(?:\d+|\?))?$/u.exec(scalar(fm.Season));
        if (!match || Number(match[1]) !== season) return false;
    }
    const name = path.slice(path.lastIndexOf('/') + 1).replace(/(?: \(Folio\))?\.md$/iu, '');
    if (episode === undefined) {
        const match = /\(Season (\d+)\)$/iu.exec(name);
        return !match || Number(match[1]) === season;
    }
    const matches = (code: RegExpExecArray | null) => code !== null && Number(code[1]) === season && Number(code[2]) === episode;
    const named = /(?:^| - )S(\d+)E(\d+)(?: - |$)/iu.exec(name);
    return (!named || matches(named)) && (fm.Code === undefined || matches(/^S(\d+)E(\d+)$/iu.exec(scalar(fm.Code))))
        && [fm['Episode Number'], fm.Episode].every(value => value === undefined
            || (/^\d+$/u.test(scalar(value)) && Number(value) === episode));
}

/** Both legacy Show and current Series are evidence. A flat guide needs at least one. */
export function tvEpisodeLinks(fm: Record<string, unknown>, required: boolean, matches: (target: string) => boolean): boolean {
    const fields = [fm.Show, fm.Series].filter(value => value !== undefined);
    return (!required || fields.length > 0) && fields.every(field => {
        const target = scopedTvLink(field);
        return target !== null && matches(target);
    });
}

/** Picker rows and current-byte import matching use the same series rule. */
export function tvImportSeriesIdentity(fm: Record<string, unknown>, path: string) {
    const declared = resolveProperty(fm, 'Type').value;
    const type = typeof declared === 'string' ? declared.trim().toLowerCase() : declared;
    if (type && type !== 'tv' && type !== 'tv-show') return null;
    const identity = tvIdentity({...fm, Type: type}, path);
    return identity.kind === 'tv-show' && fm.Season === undefined ? identity : null;
}
