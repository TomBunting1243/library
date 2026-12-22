import {Keymap, type App, type TFile} from 'obsidian';
import type {ToastOptions} from './undo-toast';
import {pluginById} from './host-seams';
import {resolveMediaFolder} from './media-folders';
import {isResearchRunPath, isTrackingPath} from './tracking-fence';
import {isReferencePage} from './reference-eligibility';
import {confirmAction} from './confirm-action';
import {reserveCreationPaths} from './creation-lease';
import {PEOPLE, PERSON_ROOTS, personAt, personFileName, personKey, personPath, validPersonName} from './person-paths';
import type {CreditRoots} from './native-hub-person';
import {splitMediaFrontmatter} from './media-frontmatter';
import {chooseTmdbPerson, personPageText, refreshPersonText, tmdbPersonId} from './native-hub-person';
import {applyHubChange, exactHubTarget, undoHubCreation} from './native-hub-write';
import type LibraryPlugin from './main';

export {PEOPLE, personFileName};
const TMDB_PERSON = /^https:\/\/www\.themoviedb\.org\/person\/(\d+)(?=[-/?#]|$)/u;

/** External credits have no local path until the note and TMDB identity are verified. */
export function personTarget(a: HTMLAnchorElement): {path: string | null; name: string} | null {
    if (a.classList.contains('internal-link')) {
        const path = (a.dataset.href ?? a.getAttribute('href') ?? '').split('#')[0].replace(/\.md$/u, '');
        const name = personAt(path);
        return name ? {path, name} : null;
    }
    if (!TMDB_PERSON.test(a.getAttribute('href') ?? '')) return null;
    const name = (a.textContent ?? '').trim();
    return validPersonName(name) ? {path: null, name} : null;
}

type PersonTarget = {path: string; name: string; id?: number};
export interface PersonDeps {app: App; sourcePath: string; active?(): boolean; notice(text: string, undo?: () => unknown, action?: string, options?: ToastOptions): void;}
const making = new WeakMap<App, Set<string>>();
function peopleInFlight(app: App): Set<string> {
    const paths = making.get(app) ?? new Set<string>();
    making.set(app, paths);
    return paths;
}

function personOwner(app: App) {
    return pluginById<Pick<LibraryPlugin, 'api' | 'index' | 'disposed' | 'readMediaFolderRevision'>>(app, 'jack-library');
}

function creditScope(app: App, owner: NonNullable<ReturnType<typeof personOwner>>, destination: string) {
    const {vault} = app;
    const read = () => {
        const {selection, revision} = owner.readMediaFolderRevision();
        const roots: CreditRoots = {}, folders = [];
        const overlaps = (path: string) => {
            const root = personKey(path), target = personKey(destination);
            return root === target || target.startsWith(root + '/') || root.startsWith(target + '/');
        };
        if (selection && selection.version !== 1 || vault.configDir && overlaps(vault.configDir)
            || Object.values(selection?.paths ?? {}).some(overlaps)) throw Error('People folder conflicts with Library settings');
        const all = vault.getAllFolders();
        if (all.some(folder => PERSON_ROOTS.some(root => personKey(folder.path) === personKey(root) && folder.path !== root))) {
            throw Error('Check for conflicting People folders');
        }
        for (const medium of ['movie','tv'] as const) {
            const scope = resolveMediaFolder(vault, medium, selection);
            // A confirmed legacy installation can have just one of the two standard folders.
            if ('problem' in scope && (scope.problem === 'unassigned'
                || (selection === undefined && scope.problem === 'unavailable'))) continue;
            if (!('folder' in scope) || /[#^[\]`]/u.test(scope.path) || isResearchRunPath(scope.path)
                || isTrackingPath(personKey(scope.path)) || all.some(other => other !== scope.folder && personKey(other.path) === personKey(scope.path))) {
                throw Error('Check Library folders');
            }
            roots[medium] = scope.path;
            folders.push(scope.folder);
        }
        return {revision, roots, folders};
    };
    const first = read();
    return {roots:first.roots, current: () => {
        try {
            const now = read();
            return now.revision === first.revision && JSON.stringify(now.roots) === JSON.stringify(first.roots)
                && first.folders.every((folder, i) => folder === now.folders[i]);
        } catch {return false; /* settings are no longer safe */}
    }};
}

export function indexedCredits(app: App): Set<TFile> {
    const owner = personOwner(app);
    if (!owner || owner.disposed || !owner.index) return new Set();
    return new Set([...owner.index.rows('movie'), ...owner.index.rows('tv')].map(row => row.file));
}

export function personShelfRoots(app: App, path: string): CreditRoots | undefined {
    const owner = personOwner(app);
    if (!owner || !personAt(path.replace(/\.md$/u,''))) return;
    try {return creditScope(app, owner, path.slice(0,path.lastIndexOf('/'))).roots;}
    catch {return {}; /* unresolved folders must not broaden the shelf */}
}

function personProperties(path: string, text: string) {
    const fm = /^\uFEFF?---[ \t]*\r?\n/u.test(text) ? splitMediaFrontmatter(text).fm : {};
    if (!isReferencePage(path, fm)) {
        throw Error('Library: another note occupies this person path');
    }
    return fm;
}

export type PersonGeneratorResult = 'success' | 'missing' | 'not-found' | 'cancelled';
export async function runPersonGenerator(app: App, file: TFile, notice?: PersonDeps['notice']): Promise<PersonGeneratorResult> {
    const owner = personOwner(app), providers = owner?.api?.providers.tmdb;
    if (!owner || owner.disposed || !providers) return 'missing';
    const path = file.path;
    if (personAt(path.slice(0,-3)) !== file.basename || personPath(app.vault,file.basename) + '.md' !== path) return 'cancelled';
    const scope = creditScope(app, owner, path.slice(0,path.lastIndexOf('/')));
    const active = () => !owner.disposed && personOwner(app) === owner && scope.current()
        && personPath(app.vault,file.basename) + '.md' === path;
    exactHubTarget(app, file, path, active);
    const before = await app.vault.adapter.read(path);
    const existing = personProperties(path, before);
    const id = tmdbPersonId(existing.tmdb_id);
    if (existing.tmdb_id != null && !id) throw Error('Library: the person’s TMDB ID needs review');
    const matches = id ? [] : await providers.searchPeople(file.basename);
    exactHubTarget(app, file, path, active);
    const choice = id ?? (await chooseTmdbPerson(app, matches))?.id;
    if (!choice) return matches.length ? 'cancelled' : 'not-found';
    exactHubTarget(app, file, path, active);
    const profile = await providers.person(choice);
    if (profile.id !== choice) throw Error('Library: TMDB returned a different person');
    const after = await refreshPersonText(before, profile, scope.roots);
    if (after === before) {
        exactHubTarget(app, file, path, active);
        notice?.('Person details are already current');
        return 'success';
    }
    await applyHubChange(app, {file, path, before, after}, active);
    notice?.(`Refreshed ${file.basename} from TMDB`, () => applyHubChange(app, {file, path, before: after, after: before}, active));
    return 'success';
}

/** Look up the profile before creating the note, so cancels and failed requests leave no empty note. */
export async function createPerson(deps: PersonDeps, target: PersonTarget): Promise<TFile | null> {
    const {app} = deps, pending = peopleInFlight(app);
    const key = personKey(target.name);
    if (personAt(target.path) !== target.name || pending.has(key)) return null;
    const owner = personOwner(app), providers = owner?.api?.providers.tmdb;
    if (!owner || owner.disposed || !providers) {deps.notice('Couldn’t open TMDB · Library is unavailable'); return null;}
    const active = () => !owner.disposed && personOwner(app) === owner;
    const allowed = () => active() && deps.active?.() !== false;
    const path = PEOPLE + '/' + target.name + '.md';
    pending.add(key);
    try {
        const leaf = app.workspace.getLeaf(false), back = (leaf.view as {file?: TFile | null}).file ?? null;
        const {vault} = app;
        if (!allowed()) return null;
        const resolved = personPath(vault, target.name, 'create');
        if (!resolved) throw Error('Ambiguous person');
        const existing = vault.getFileByPath(resolved + '.md');
        if (existing) {
            const text = await vault.read(existing);
            let fm: Record<string, unknown>;
            try {fm = personProperties(existing.path, text);}
            catch {
                deps.notice(`Another note already uses this path. ${existing.path}`);
                return null;
            }
            if (target.id && tmdbPersonId(fm.tmdb_id) !== target.id) throw Error('Different person');
            if (allowed() && personPath(vault,target.name) === resolved && vault.getFileByPath(resolved + '.md') === existing) {
                await leaf.openFile(existing);
                return existing;
            }
            return null;
        }
        if (!allowed()) return null;
        const scope = creditScope(app,owner,PEOPLE);
        const parents = ['Library', PEOPLE].map(at => ({at, folder:vault.getFolderByPath(at)}));
        const check = () => {
            if (!allowed() || !scope.current() || personPath(vault,target.name,'create') !== resolved || vault.getAbstractFileByPath(path)
                || parents.some(({at, folder}) => vault.getAbstractFileByPath(at) !== folder || folder && folder.path !== at
                    || vault.getAllFolders().some(other => other !== folder && personKey(other.path) === personKey(at)))) {
                throw Error('Destination changed');
            }
        };
        const checkDisk = async () => {
            for (const root of PERSON_ROOTS) if (await vault.adapter.exists(root + '/' + target.name + '.md')) throw Error('Occupied');
            check();
        };
        await checkDisk();
        if (!await confirmAction(app, {
            title:'Look up this person on TMDB?',
            body:`Library will send ${target.id ? 'person ID ' + String(target.id) : target.name} to TMDB. You can review the match before saving to ${path}.`,
            cta:'Look up on TMDB',
        })) return null;
        await checkDisk();
        const matches = target.id ? [] : await providers.searchPeople(target.name);
        if (!allowed()) return null;
        if (!target.id && !matches.length) {deps.notice('Couldn’t find that person on TMDB'); return null;}
        const id = target.id ?? (await chooseTmdbPerson(app, matches))?.id;
        if (!id || !allowed()) return null;
        check();
        const profile = await providers.person(id);
        if (profile.id !== id) throw Error('Different person');
        const text = await personPageText(profile,scope.roots);
        check();
        const {movie, tv} = scope.roots;
        const credits = (label: string, root?: string) => root ? `${label} credits link to ${root}.` : `${label} credits stay as plain text.`;
        const body = `Save the TMDB profile for ${profile.name} to ${path}. ` +
            (movie || tv ? credits('Movie', movie) + ' ' + credits('TV', tv) : 'Credits stay as plain text.');
        if (!await confirmAction(app, {title:'Create person note?', body, cta:'Create note'})) return null;
        const release = await reserveCreationPaths(app,[path]);
        let file: TFile;
        try {
            await checkDisk();
            for (const parent of parents) {
                if (parent.folder) continue;
                if (await vault.adapter.exists(parent.at)) throw Error('Occupied folder');
                check();
                parent.folder = await vault.createFolder(parent.at);
                check();
            }
            await checkDisk();
            file = await vault.create(path, text);
        } finally {void release();}
        exactHubTarget(app, file, path, active);
        if (await vault.adapter.read(path) !== text) {
            if (active()) deps.notice(`Created ${path}. Check the note because its contents changed.`);
            return null;
        }
        exactHubTarget(app, file, path, active);
        deps.notice(`Added ${target.name} to People`, undoHubCreation(app, file, path, text, leaf, back, active));
        if (allowed()) await leaf.openFile(file);
        return file;
    } catch {
        if (allowed()) deps.notice(`Couldn’t open the person note for ${target.name}`);
        return null;
    } finally {pending.delete(key);}
}

/**
 * Credit names inside `root` become person links: an existing note opens (⌘-click in a new tab), a missing one is made
 * with Person Generator. Returns how many names were wired.
 */
export function wirePeople(root: HTMLElement, deps: PersonDeps): number {
    let wired = 0;
    for (const a of [...root.querySelectorAll<HTMLAnchorElement>('a')]) {
        if (a.classList.contains('library-person')) continue;
        const target = personTarget(a);
        if (!target) continue;
        if (target.path) {
            const existing = deps.app.vault.getFileByPath(target.path + '.md');
            if (existing && !isReferencePage(existing.path, deps.app.metadataCache.getFileCache(existing)?.frontmatter)) continue;
        } else {
            const resolved = personPath(deps.app.vault, target.name);
            const file = resolved && deps.app.vault.getFileByPath(resolved + '.md');
            const fm = file && deps.app.metadataCache?.getFileCache(file)?.frontmatter;
            const url = a.getAttribute('href') ?? '';
            const id = tmdbPersonId(TMDB_PERSON.exec(url)?.[1]);
            if (!resolved || !fm || !id || tmdbPersonId(fm.tmdb_id) !== id
                || !isReferencePage(resolved + '.md', fm)) continue;
            target.path = resolved;
            a.dataset.tmdb = url;
            a.className = 'internal-link';
            a.removeAttribute('target'); a.removeAttribute('rel');
            a.setAttribute('href', resolved);
            a.dataset.href = resolved;
        }
        a.classList.add('library-person');
        a.classList.toggle('is-unresolved', !deps.app.vault.getFileByPath(target.path + '.md'));
        wired += 1;
    }
    if (wired && !root.dataset.libraryPeople) {
        root.dataset.libraryPeople = 'true';
        // Capture, so Obsidian's own handler never makes an empty note for a missing person.
        root.addEventListener('click', event => {
            const a = (event.target as Element | null)?.closest?.<HTMLAnchorElement>('a.library-person');
            if (!a || !root.contains(a)) return;
            event.preventDefault(); event.stopPropagation();
            const target = personTarget(a);
            // A second click while the note is being made waits for the first.
            if (!target?.path || peopleInFlight(deps.app).has(personKey(target.name))) return;
            const resolved = personPath(deps.app.vault, target.name, a.dataset.tmdb ? 'existing' : 'create');
            if (!resolved || resolved !== target.path) {deps.notice('Check for conflicting People notes'); return;}
            const id = tmdbPersonId(TMDB_PERSON.exec(a.dataset.tmdb ?? '')?.[1]);
            const file = deps.app.vault.getFileByPath(resolved + '.md');
            if (file) {
                const newLeaf = Keymap.isModEvent(event);
                const href = a.dataset.href ?? a.getAttribute('href') ?? resolved;
                void deps.app.vault.read(file).then(text => {
                    const fm = personProperties(file.path, text);
                    if (id && tmdbPersonId(fm.tmdb_id) !== id) throw Error('Different person');
                    if (deps.active?.() !== false && personPath(deps.app.vault,target.name) === resolved
                        && deps.app.vault.getFileByPath(resolved + '.md') === file) {
                        return deps.app.workspace.openLinkText(href, deps.sourcePath, newLeaf);
                    }
                }).catch(() => deps.notice('Check the existing People note'));
            }
            else {
                const source = deps.app.vault.getFileByPath(deps.sourcePath), owner = personOwner(deps.app);
                const active = () => !!source && source.path === deps.sourcePath && root.isConnected && deps.active?.() !== false
                    && deps.app.vault.getFileByPath(deps.sourcePath) === source && !!owner && !owner.disposed
                    && indexedCredits(deps.app).has(source);
                if (!active()) return;
                // Making a note can take a while on a busy Mac: the name dims and says it's busy until the note is filled or fails.
                a.classList.add('is-making'); a.setAttribute('aria-busy', 'true');
                void createPerson({...deps, active}, {path: resolved, name: target.name, id}).then(created => {if (created) a.classList.remove('is-unresolved');}).finally(() => {a.classList.remove('is-making'); a.removeAttribute('aria-busy');});
            }
        }, true);
    }
    return wired;
}
