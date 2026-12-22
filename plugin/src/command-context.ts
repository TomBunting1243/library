import type {App} from 'obsidian';
import type {TemplaterContext} from './templater-compat';
export function canonicalNotePath(path: unknown): path is string {
    return typeof path === 'string' && path.length > 0 && path === path.trim()
        && !/[\\:]/u.test(path) && [...path].every(char => char.charCodeAt(0) > 31) && !path.startsWith('/')
        && path.split('/').every(segment => segment !== '' && segment !== '.' && segment !== '..');
}

// Keep host file identities for selection checks. Only the independent, scoped
// writers own mutations. This protects direct command APIs, not arbitrary code.
const vaultReads = new Set([
    'getName', 'getFileByPath', 'getFolderByPath', 'getAbstractFileByPath', 'getRoot',
    'read', 'cachedRead', 'readBinary', 'getResourcePath', 'getAllLoadedFiles',
    'getAllFolders', 'getMarkdownFiles', 'getFiles', 'on', 'offref',
]);
const adapterReads = new Set(['getName', 'exists', 'stat', 'list', 'read', 'readBinary', 'getResourcePath']);
const managerReads = new Set(['getNewFileParent', 'generateMarkdownLink']);

export function guardCommandApp(app: App, available: () => boolean): App {
    const refuse = (): never => {
        if (!available()) throw new Error('Library: media command context is disposed.');
        throw new Error('Library: media command storage is read-only.');
    };
    const reader = <T extends object>(source: T, methods: ReadonlySet<string>, fields: Record<string, unknown> = {}): T =>
        new Proxy(Object.create(null) as T, {
            get(_target, key) {
                if (typeof key !== 'string') return undefined;
                if (Object.hasOwn(fields, key)) return fields[key];
                const value: unknown = Reflect.get(source, key);
                if (typeof value !== 'function') return undefined;
                return methods.has(key) ? value.bind(source) as unknown : refuse;
            },
            set: refuse, defineProperty: refuse, deleteProperty: refuse,
        });
    const adapter = reader(app.vault.adapter, adapterReads);
    const vault = reader(app.vault, vaultReads, {adapter, configDir: app.vault.configDir});
    const fileManager = reader(app.fileManager, managerReads);
    return new Proxy(app, {get(target, key) {
        if (key === 'vault') return vault;
        if (key === 'fileManager') return fileManager;
        const value: unknown = Reflect.get(target, key);
        return typeof value === 'function' ? value.bind(target) as unknown : value;
    }, set: refuse, defineProperty: refuse, deleteProperty: refuse});
}
export function commandContext(tp: TemplaterContext, available: () => boolean): TemplaterContext {
    const {obsidian, date, config, user} = tp;
    return {obsidian, date, config, user, app: guardCommandApp(tp.app, available)};
}
