import {readDocumentDefaults} from './document-defaults';
import {BLOCKS, DEFAULT_SETTINGS, type Block, LibrarySettings, PageKind} from './settings';
import {serverUrl} from './services';
import {storedMediaFolders} from './media-folders';
import {HEADER_LINKS, setLinkEnabled, type LinkMedium} from './header-links';
const record = (value: unknown): Record<string, unknown> => value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
/** Only supported settings enter the runtime. Opaque fields belong to the disk document alone. */
export function normalizeSettings(value: unknown): LibrarySettings {
    const saved = record(value), result = structuredClone(DEFAULT_SETTINGS);
    const templates = readDocumentDefaults(saved.documentTemplates);
    if (templates) result.documentTemplates = templates;
    if (Object.hasOwn(saved, 'mediaFolders')) result.mediaFolders = storedMediaFolders(saved.mediaFolders);
    const caches = record(saved.cacheMinutes), layouts = record(saved.layouts), decorations = record(saved.liveDecorations);
    for (const key of ['metadata','plex'] as const) if (typeof caches[key] === 'number' && Number.isFinite(caches[key]) && caches[key] > 0) result.cacheMinutes[key] = caches[key];
    for (const kind of Object.keys(result.layouts) as PageKind[]) {
        const input = layouts[kind]; if (!Array.isArray(input)) continue;
        const seen = new Set<string>();
        const blocks = input.map(record).filter(block => typeof block.id === 'string' && Object.hasOwn(BLOCKS,block.id) && !seen.has(block.id) && Boolean(seen.add(block.id))).map(block => ({id: String(block.id), on: typeof block.on === 'boolean' ? block.on : true}));
        if (blocks.length) result.layouts[kind] = blocks;
    }
    if (Object.hasOwn(saved, 'wishlistEnabled') && saved.wishlistEnabled === true) result.wishlistEnabled = true;
    if (Object.hasOwn(saved, 'collectionSectionCommands') && saved.collectionSectionCommands === true) result.collectionSectionCommands = true;
    if (Object.hasOwn(saved, 'defaultFinishDate') && saved.defaultFinishDate === 'release') result.defaultFinishDate = 'release';
    if (Object.hasOwn(saved, 'markdownOnlyNewNotes') && saved.markdownOnlyNewNotes === true) result.markdownOnlyNewNotes = true;
    if (Object.hasOwn(saved, 'downloadNewPosters') && saved.downloadNewPosters === true) result.downloadNewPosters = true;
    if (Object.hasOwn(saved, 'writeMarkdownGrade') && saved.writeMarkdownGrade === false) result.writeMarkdownGrade = false;
    if (Object.hasOwn(saved, 'plainMarkdown') && saved.plainMarkdown === true) result.plainMarkdown = true;
    if (Object.hasOwn(saved, 'showMediaTitles') && saved.showMediaTitles === false) result.showMediaTitles = false;
    if (Object.hasOwn(saved, 'linkIcons') && saved.linkIcons === true) result.linkIcons = true;
    const links = record(saved.headerLinks);
    for (const medium of Object.keys(HEADER_LINKS) as LinkMedium[]) for (const label of HEADER_LINKS[medium]) {
        const key = medium + '/' + label, on = links[key];
        if (Object.hasOwn(links, key) && typeof on === 'boolean') setLinkEnabled(result, medium, label, on);
    }
    if (typeof saved.renderBlocks === 'boolean') result.renderBlocks = saved.renderBlocks;
    if (typeof saved.hoverCards === 'boolean') result.hoverCards = saved.hoverCards;
    if (Object.hasOwn(saved, 'checkTvEpisodes') && saved.checkTvEpisodes === true) result.checkTvEpisodes = true;
    if (typeof saved.productionHeader === 'boolean') {
        result.productionHeader = saved.productionHeader;
        if (saved.productionHeaderChosen === true) result.productionHeaderChosen = true;
    }
    for (const key of ['desktop','mobile'] as const) if (typeof decorations[key] === 'boolean') result.liveDecorations[key] = decorations[key];
    for (const field of ['hidden','sorted','moreLikeHidden','titleWikipedia'] as const) for (const [path, keys] of Object.entries(record(saved[field]))) {
        if (!path.endsWith('.md') || !Array.isArray(keys)) continue;
        const kept = [...new Set(keys.filter((key): key is string => typeof key === 'string' && key.length > 0 && key.length <= 2048))].slice(0, 500);
        if (kept.length) result[field][path] = kept;
    }
    return result;
}

/** What goes to disk: an empty `hidden` or `sorted` is left out, so a mark and its Undo leave data.json byte for byte as it was. */
export function persistedSettings(settings: LibrarySettings): Partial<LibrarySettings> {
    const result: Partial<LibrarySettings> = normalizeSettings(settings);
    // Existing documents without an opt-in stay compatible across unrelated saves.
    if (!result.checkTvEpisodes) delete result.checkTvEpisodes;
    if (!result.wishlistEnabled) delete result.wishlistEnabled;
    if (!result.collectionSectionCommands) delete result.collectionSectionCommands;
    if (!result.markdownOnlyNewNotes) delete result.markdownOnlyNewNotes;
    if (!result.downloadNewPosters) delete result.downloadNewPosters;
    if (result.writeMarkdownGrade) delete result.writeMarkdownGrade;
    if (!result.plainMarkdown) delete result.plainMarkdown;
    if (!Object.keys(result.hidden ?? {}).length) delete result.hidden;
    if (!Object.keys(result.sorted ?? {}).length) delete result.sorted;
    if (!Object.keys(result.moreLikeHidden ?? {}).length) delete result.moreLikeHidden;
    if (!Object.keys(result.titleWikipedia ?? {}).length) delete result.titleWikipedia;
    return result;
}

/** Preserve future block IDs in their original slots and attach extension fields to the
 * same known block when the user reorders a layout. Only normalized blocks can move. */
function editLayout(raw: unknown[], blocks: Block[]): unknown[] {
    const known = new Map<string, Record<string, unknown>>();
    const slots = raw.map(value => {
        const block = record(value);
        if (typeof block.id !== 'string' || !Object.hasOwn(BLOCKS, block.id)) return 'unknown';
        if (known.has(block.id)) return 'duplicate';
        known.set(block.id, block);
        return 'known';
    });
    const next = blocks.map(block => ({...known.get(block.id), ...block}));
    const result: unknown[] = [];
    let index = 0;
    raw.forEach((value, i) => {
        if (slots[i] === 'unknown') result.push(value);
        else if (slots[i] === 'known' && index < next.length) result.push(next[index++]);
    });
    return [...result, ...next.slice(index)];
}

/** Apply an allowlisted change to the current JSON object. Its opaque fields never
 * come from the UI, a startup copy, or the in-memory defaults. */
export function editSettingsDocument(raw: unknown, before: unknown, after: unknown): Record<string, unknown> {
    const result = {...record(raw)}, previous = record(before), next = record(after);
    // Store the explicit-choice marker and value together for older readers.
    if (next.productionHeaderChosen === true && previous.productionHeaderChosen !== true && typeof next.productionHeader === 'boolean') {
        result.productionHeader = next.productionHeader;
    }
    for (const key of new Set([...Object.keys(previous), ...Object.keys(next)])) {
        const value = result[key], from = previous[key], to = next[key];
        // Defaults belong to the runtime. Even a whole-model save only owns
        // changed values, including when a nested key was absent on disk.
        if (JSON.stringify(from) === JSON.stringify(to)) continue;
        if (Array.isArray(value) && Array.isArray(to) && to.length && typeof to[0] === 'object') {
            result[key] = editLayout(value, to as Block[]);
        } else if (typeof (to ?? from) === 'object' && !Array.isArray(to ?? from)) {
            const edited = editSettingsDocument(value, from, to);
            if (Object.keys(edited).length) result[key] = edited;
            else delete result[key];
        } else if (to === undefined || ((key === 'wishlistEnabled' || key === 'downloadNewPosters') && to === false) || (key === 'writeMarkdownGrade' && to === true)) delete result[key];
        else result[key] = to;
    }
    return result;
}

// Synced JSON may contain old plaintext service settings or unrecognized nested
// fields. Never promote these to the model, import them, or echo them in errors.
function privateField(key: string, value: unknown): boolean {
    if (Object.hasOwn(Object.prototype, key) || key === 'prototype' || key === 'toJSON') return true;
    const name = key.normalize('NFKC').toLowerCase().replace(/[^a-z0-9]/gu, '');
    if (/^(?:keys?|auth|basicauth|authorization|authentication|bearer|cookies?|sessionid|sessioncookie)$/u.test(name)
        || /(?:providerconfig(?:js|path)?|mediasync(?:json|config|path)?|legacyconfig|plaintextconfig)$/u.test(name)
        || /(?:passwords?|passphrase|passwd|tokens?|secrets?|credentials?|apikeys?|clientid|accesskey|privatekey|auth(?:orization)?header)$/u.test(name)
        || (/^(?:jacklibrary)?(?:tmdb|omdb|igdb|googlebooks|radarr|sonarr|plex)(?:key|config)?$/u.test(name)
            && !(key === 'plex' && typeof value === 'number'))) return true;
    return typeof value === 'string' && (/^\s*(?:bearer\s+\S+|basic\s+[a-z0-9+/]{12,}={0,2})\s*$/iu.test(value)
        || /:\/\/[^/?#\s]*@/u.test(value)
        || /(?:api[-_]?key|token|password|client[-_]?secret|authorization)\s*["']?\s*[:=]/iu.test(value));
}

/** Ordinary saves can clean legacy credentials. Mark edits own only selected paths
 * and must keep the original document safe for exact Undo, so refuse any filtering. */
export function settingsDocumentText(data: Record<string, unknown>, owner: 'preferences' | 'marks' = 'preferences'): string {
    if (owner === 'preferences' && data.collectionSectionCommands === false) delete data.collectionSectionCommands;
    // These obsolete endpoints belong to the raw document only, never the runtime.
    const servers = record(data.servers);
    for (const key of ['plexUrl', 'radarrUrl', 'sonarrUrl']) {
        if (!Object.hasOwn(servers, key) || servers[key] === '' || (typeof servers[key] === 'string' && serverUrl(servers[key]))) continue;
        if (owner === 'marks') throw new Error('Library cannot safely save these settings');
        servers[key] = '';
    }
    let filtered = false;
    const text = JSON.stringify(data, (key, value: unknown) => {
        if (typeof value === 'number' && !Number.isFinite(value)) throw new Error('Invalid Library settings');
        if (!privateField(key, value)) return value;
        if (owner === 'marks') throw new Error('Library cannot safely save these settings');
        filtered = true;
        return undefined;
    }, 2);
    if (filtered && JSON.stringify(normalizeSettings(JSON.parse(text))) !== JSON.stringify(normalizeSettings(data))) {
        throw new Error('Library cannot safely save these settings');
    }
    return text;
}
