import type {Vault} from 'obsidian';
import {validComponent} from './media-folders';

export const PEOPLE = 'Library/People';
export const PERSON_ROOTS = [PEOPLE, 'Areas/Film/People'] as const;
export const personKey = (path: string) => path.normalize('NFKC').toLowerCase();
export const personFileName = (name: string) => name.replace(/[\\/:*?"<>|#^[\]]/gu, '').replace(/\s+/gu, ' ').trim();
export const validPersonName = (name: string) => validComponent(name) && validComponent(name + '.md')
    && !/[#^|[\]]/u.test(name) && personKey(name) !== 'people' && personKey(name) !== 'resume_session';

export function personAt(path: string): string | undefined {
    const root = PERSON_ROOTS.find(folder => path.startsWith(folder + '/'));
    const name = root && path.slice(root.length + 1);
    return name && validPersonName(name) ? name : undefined;
}

/** Only a single exact file may win. Never redirect a case variant or duplicate. */
export function personPath(vault: Vault, name: string, mode: 'existing' | 'create' = 'existing'): string | null {
    if (!validPersonName(name)) return null;
    let result: string | undefined;
    for (const root of PERSON_ROOTS) {
        const path = root + '/' + name, full = path + '.md', key = personKey(full);
        const folder = vault.getFolderByPath?.(root);
        if (folder && (folder.path !== root || folder.children.some(child => child.path !== full && personKey(child.path) === key))) return null;
        const file = vault.getFileByPath(full);
        if (!file && !vault.getAbstractFileByPath?.(full)) continue;
        if (result || file?.path !== full) return null;
        result = path;
    }
    return result ?? (mode === 'create' ? PEOPLE + '/' + name : null);
}

export function moviePersonLink(label: string, vault?: Vault): string {
    const path = vault && personPath(vault, label);
    return path ? `[[${path}|${label}]]` : label;
}
