import type {TFolder, Vault} from 'obsidian';
import type LibraryPlugin from './main';
import {createStandardMediaFolder, planStandardMediaFolder, standardState} from './media-folder-create';
import {LEGACY_MEDIA_FOLDERS} from './media-folders';
import type {Medium} from './media-lens-schemas';

type Host = Pick<LibraryPlugin, 'app' | 'readMediaFolders' | 'saveMediaFolders'>;
export interface StandardFolderPreview {
    readonly choices: readonly {readonly medium: Medium; readonly path: string}[];
    readonly createParent: boolean;
}
interface Outcome {saved: boolean; created: readonly string[]; message: string}
interface Snapshot {
    plugin: Host;
    vault: Vault;
    root: TFolder;
    parent: TFolder | null;
    children: Map<Medium, TFolder>;
}
const previews = new WeakMap<StandardFolderPreview, Snapshot>();
const choices = Object.freeze((Object.keys(LEGACY_MEDIA_FOLDERS) as Medium[]).map(medium =>
    Object.freeze({medium, path: LEGACY_MEDIA_FOLDERS[medium]})));

// The first explicit selection replaces implicit defaults, including unselected ones.
// Require the entire original inventory, plus only this batch's confirmed writes.
function matches(snapshot: Snapshot) {
    const {vault, root, parent, children} = snapshot;
    return snapshot.plugin.app.vault === vault && choices.every(({medium, path}) => {
        const state = standardState(vault, path);
        return state?.root === root && state.parent === parent && state.folder === (children.get(medium) ?? null);
    });
}

async function diskMatches({vault, parent, children}: Snapshot) {
    const checks = [vault.adapter.exists('Library').then(found => found === Boolean(parent)),
        ...choices.map(async ({medium, path}) => await vault.adapter.exists(path) === children.has(medium))];
    return (await Promise.all(checks)).every(Boolean);
}

async function unchanged(snapshot: Snapshot, active: () => boolean) {
    return active() && await diskMatches(snapshot) && active() && await snapshot.plugin.readMediaFolders() === undefined
        && active() && matches(snapshot);
}

export async function previewStandardFolders(plugin: Host, active: () => boolean): Promise<StandardFolderPreview | null> {
    try {
        const {vault} = plugin.app;
        if (!active() || typeof vault.adapter?.exists !== 'function') return null;
        const root = vault.getRoot();
        if (root.path !== '/') return null;
        const snapshot: Snapshot = {plugin, vault, root, parent: vault.getFolderByPath('Library'), children: new Map()};
        if (!await unchanged(snapshot, active)) return null;
        for (const {medium} of choices) {
            const plan = planStandardMediaFolder(vault, medium, {});
            if ('problem' in plan || plan.folder) return null;
        }
        const preview = Object.freeze({choices, createParent: !snapshot.parent});
        previews.set(preview, snapshot);
        return preview;
    } catch {return null;}
}

export async function createStandardFolders(plugin: Host, preview: StandardFolderPreview, selected: readonly Medium[],
    active: () => boolean): Promise<Outcome> {
    const snapshot = previews.get(preview);
    const requested = choices.filter(({medium}) => selected.includes(medium));
    const created: string[] = [];
    let attempted = false;
    const stop = (reason: string): Outcome => ({
        saved: false, created,
        message: [created.length ? 'Created ' + created.join(', ') + '.' : '', reason,
            attempted ? 'Some folders may already exist and Add may use them.' : '',
            'Review your folder choices before continuing.'].filter(Boolean).join(' '),
    });
    const changed = 'Your folder choices or paths changed.';
    if (!snapshot || snapshot.plugin !== plugin || !requested.length || requested.length !== selected.length) return stop(changed);
    previews.delete(preview);
    const {vault, children} = snapshot;
    const paths = Object.fromEntries(requested.map(({medium, path}) => [medium, path]));
    let issue = changed;
    try {
        for (const {medium, path} of requested) {
            if (!await unchanged(snapshot, active) || !matches(snapshot)) return stop(changed);
            // Plans bind the parent identity. Only our own Library creation may change it.
            const plan = planStandardMediaFolder(vault, medium, paths);
            if ('problem' in plan || plan.folder) return stop(changed);
            issue = 'Couldn’t verify the folder at ' + path + '.';
            attempted = true;
            const result = await createStandardMediaFolder(vault, plan, active, async parent => {
                snapshot.parent = parent;
                created.push('Library');
                return unchanged(snapshot, active);
            });
            if ('problem' in result) {
                if (result.problem === 'parent-created' && !created.length) created.push('Library');
                return stop(issue);
            }
            children.set(medium, result.folder);
            created.push(path);
            issue = changed;
        }
        if (!await unchanged(snapshot, active) || !active() || !matches(snapshot)) return stop(changed);
        issue = 'Couldn’t confirm the saved folder choices.';
        // The settings queue can yield before it invokes the guarded edit.
        const result = await plugin.saveMediaFolders(undefined, {version: 1, paths},
            () => active() && matches(snapshot), () => diskMatches(snapshot));
        if (result.kind === 'conflict') return stop('Your folder settings changed.');
        if (result.kind !== 'saved' || !matches(snapshot)) return stop(issue);
        return {saved: true, created, message: 'Media folders saved.'};
    } catch {return stop(issue);}
}
