import {readFileSync} from 'node:fs';
import * as ts from 'typescript';
import {vi} from 'vitest';
import {HiddenStore} from '../src/hidden-store';
import {MediaFolderSettings} from '../src/media-folder-settings';
import {normalizeSettings} from '../src/settings-model';
import {refreshWishlist} from '../src/wishlist';
import {createSortedStoreHost, type SortedStoreHost} from '../src/sorted-store-host';
import {sortedHostHarness} from './sorted-host-harness';

// Execute the actual production snapshot/apply method, without starting the plugin or an Obsidian vault.
const source = ts.createSourceFile('main.ts', readFileSync('src/main.ts', 'utf8'), ts.ScriptTarget.Latest, true);
const plugin = source.statements.find((node): node is ts.ClassDeclaration => ts.isClassDeclaration(node) && node.name?.text === 'LibraryPlugin')!;
const method = plugin.members.find((node): node is ts.MethodDeclaration => ts.isMethodDeclaration(node) && node.name.getText(source) === 'onExternalSettingsChange')!;
const field = (name: string) => plugin.members.find((node): node is ts.PropertyDeclaration => ts.isPropertyDeclaration(node) && node.name.getText(source) === name)!;
const compiled = ts.transpileModule(`class ProductionReload {${method.getText(source)}}`, {compilerOptions: {target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None}}).outputText;
const prototype = new Function('normalizeSettings', 'useQaPlans', 'refreshWishlist', `${compiled}; return ProductionReload.prototype;`)(normalizeSettings, () => {}, refreshWishlist) as {onExternalSettingsChange(sortedOnly?: boolean): Promise<void>};
const factorySource = ts.transpileModule(`function productionHost() {return ${field('sortedHost').initializer!.getText(source)};}`, {compilerOptions: {target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None}}).outputText;
const folderSource = ts.transpileModule(`function productionFolders() {return ${field('mediaFolderSettings').initializer!.getText(source)};}`, {compilerOptions: {target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None}}).outputText;
const folderFactory = new Function('MediaFolderSettings', `${folderSource}; return productionFolders;`)(MediaFolderSettings) as () => MediaFolderSettings;
export function deferred<T>() {let resolve!: (value: T) => void; const promise = new Promise<T>(done => {resolve = done;}); return {promise, resolve};}
export const settle = () => new Promise(resolve => setTimeout(resolve, 0));

export function settingsReloadHarness(initial: Record<string, string[]> = {'a.md': ['before']}) {
    const context = {settings: normalizeSettings({sorted: structuredClone(initial), hoverCards: false}), sortedHost: undefined as unknown as SortedStoreHost,
        settingsRefreshStarted: 0, settingsRefreshSettled: 0, mediaFolderSettings: undefined as unknown as MediaFolderSettings,
        get disposed(): boolean {return !h.active();},
        app: {vault: {adapter: undefined as unknown as ReturnType<typeof sortedHostHarness>['adapter'], configDir: 'fixture'}},
        saveSettings: async () => {throw Error('Unexpected settings initialization');},
        onExternalSettingsChange: (sortedOnly = false): Promise<void> => reload(sortedOnly),
        requireReady: async () => {if (!h.active()) throw Error('Runtime closed');},
        loadData: vi.fn(async (): Promise<unknown> => {const snapshot = JSON.parse(h.disk()) as unknown; const gate = loads.shift(); if (gate) {gate.captured = snapshot; gate.started.resolve(); await gate.release.promise;} return snapshot;}),
        hidden: {changed: vi.fn()}, sorted: {changed: vi.fn()}, moreLikeHidden: {changed: vi.fn()}, titleWikipedia: {changed: vi.fn()}, settingTab: undefined};
    const loads: Array<{captured?: unknown; started: ReturnType<typeof deferred<void>>; release: ReturnType<typeof deferred<void>>}> = [];
    const reload = (sortedOnly = false) => prototype.onExternalSettingsChange.call(context, sortedOnly);
    const refreshFailed = vi.fn(), h = sortedHostHarness(initial, {read: () => context.settings.sorted, set: next => {context.settings.sorted = next;}});
    context.app.vault.adapter = h.adapter;
    const factory = new Function('createSortedStoreHost', 'reportError', `${factorySource}; return productionHost;`)(createSortedStoreHost, (_kind: string, error: unknown) => refreshFailed(error)) as () => SortedStoreHost;
    h.host = factory.call(context);
    context.sortedHost = h.host;
    context.mediaFolderSettings = folderFactory.call(context);
    const deferLoad = () => {const gate = {started: deferred<void>(), release: deferred<void>(), captured: undefined as unknown}; loads.push(gate); return gate;};
    return {...h, context, reload, deferLoad, refreshFailed, store: new HiddenStore(h.host), dispose: () => {h.setActive(false); return h.host.close();}};
}
