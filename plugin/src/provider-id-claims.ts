import type {Vault} from 'obsidian';
import {pathKey} from './media-folders';

// Claims cover every Library writer using this vault and selected folder.
const providerClaims = new WeakMap<Vault, Map<string, Set<string>>>();

export function claimProviderIds(vault: Vault, path: string, ids: ReadonlySet<string>): () => void {
    const root = pathKey(path);
    let roots = providerClaims.get(vault);
    if (!roots) providerClaims.set(vault, roots = new Map<string, Set<string>>());
    let claimed = roots.get(root);
    if (!claimed) roots.set(root, claimed = new Set());
    for (const id of ids) {
        if (claimed.has(id)) throw new Error('Library: provider item is already being added');
    }
    ids.forEach(id => claimed.add(id));
    return () => {
        ids.forEach(id => claimed.delete(id));
        if (!claimed.size) roots.delete(root);
    };
}
