import {createPackagedPageHelpers, type PackagedPageActions} from './bundled-page-helpers';
import {runHubSectionCommand} from './hub-section-commands';
import {reportedErrors, reportError} from './error-report';
import {withMobileSheetApi} from './mobile-sheet';
import * as obsidian from 'obsidian';
import {App, TFile} from 'obsidian';
import {ModuleLoader} from './module-loader';
import {createKeys} from './keys';
import {LibraryIndex} from './lens-index';
import {api as lens} from './lens';
import {schema,api as schemas} from './media-lens-schemas';
import type {createProviders} from './providers';
import {WriteQueue, createWriteQueueFacade} from './write-queue';
import {createImages} from './images';
import {createProps} from './props';
import {byLastEngaged, engagedAge, lastEngaged} from './engaged';
import {createPageModel} from './page-model';
import {createPageCore} from './page-core';
import {TemplaterCompat} from './templater-compat';
import {showToast, undoToast} from './undo-toast';
import type {LibrarySettings, PageKind} from './settings';
import {MEDIA_COMMANDS, type CommandRunOptions} from './media-commands';

export type Medium = 'movie'|'tv'|'book'|'game';

type Providers = ReturnType<typeof createProviders>;
type ProvidersChunk = typeof import('./chunks/providers');
const PROVIDERS = ['tmdb','igdb','openLibrary','googleBooks'] as const;



function lazyProviders(load: () => Promise<Providers>): Providers {
    let real: Providers | null = null, loading: Promise<Providers> | null = null, disposed = false;
    const unavailable = () => new Error('Library: providers are disposed.');
    const get = (): Promise<Providers> => {
        if (disposed) return Promise.reject(unavailable());
        if (loading) return loading;
        const pending = Promise.resolve().then(() => {
            if (disposed) throw unavailable();
            return load();
        }).then(value => {
            if (disposed) {value.dispose(); throw unavailable();}
            real = value;
            return value;
        });
        loading = pending;
        // A failed initialization is retryable on the next explicit lookup; active callers still share its rejection.
        void pending.catch(error => {reportError('providers', error); if (loading === pending) loading = null;});
        return pending;
    };
    const facade = (name: typeof PROVIDERS[number]) => new Proxy({}, {get: (_target, method) => typeof method === 'string' ? async (...args: unknown[]) => {
        const value = await get();
        if (disposed) throw unavailable();
        return (value[name] as unknown as Record<string, (...a: unknown[]) => unknown>)[method](...args);
    } : undefined});
    return {...Object.fromEntries(PROVIDERS.map(name => [name, facade(name)])), clearCache: () => real?.clearCache(), dispose: () => {if (disposed) return; disposed = true; real?.dispose();}} as unknown as Providers;
}


export function createApi(app: App, modules: ModuleLoader, index: LibraryIndex, compat: TemplaterCompat, settings: () => LibrarySettings, runCommand?: (id: string, options?: CommandRunOptions) => Promise<void>, pageActions?: PackagedPageActions) {
    const keys=createKeys(app),providers=lazyProviders(()=>modules.chunk<ProvidersChunk>('providers').then(chunk=>chunk.createProviders(keys,settings))),queue=new WriteQueue(app);
    let libraryReady=false,disposed=false;
    const pages=createPageCore(app,modules,()=>libraryReady,()=>index.scopedFolderPath?.('tv')), pageModel=createPageModel(app,pages);
    const ready=async()=>{await index.start();libraryReady=true;};
    const assertAvailable = () => {
        if (!ownerActive()) throw new Error('Library is unavailable; reopen this widget.');
    };
    const obsidianApi = withMobileSheetApi(obsidian);
    const ownerActive = () => !disposed && (pageActions?.active?.() ?? true);
    const pageHelpers = createPackagedPageHelpers(app, pageModel, obsidianApi, ownerActive, pageActions);
    const api = {
        get errors() {return reportedErrors();},
        search: {multiKind: true as const},
        commands: {run: (id: string, options?: CommandRunOptions) => {
            if (!ownerActive()) return Promise.reject(new Error('Library: commands are not ready'));
            if (typeof id !== 'string') return Promise.reject(new Error('Library: invalid command'));
            return runHubSectionCommand(app, id, ownerActive)
                ?? (runCommand ? runCommand(id, options) : Promise.reject(new Error('Library: commands are not ready')));
        }},
        obsidian: obsidianApi, keys, pages, pageModel, pageHelpers, props:createProps(app), images:createImages(app),
        index: {
            rows: (medium: Medium) => index.rows(medium),
            episodes: (file: TFile) => index.episodesOf(file), showProgress: (file: TFile) => index.showProgress(file),
            on: index.on.bind(index),
        },
        lens: {...lens,schema}, schemas, providers,

        media: {lastEngaged, byLastEngaged, engagedAge},
        queue: createWriteQueueFacade(queue),
        settings: {layout: (kind: PageKind) => settings().layouts[kind].map(block => ({...block})), get cacheMinutes() { return {...settings().cacheMinutes}; }},
        templater: () => {assertAvailable(); return compat;},

        toast: {undo: undoToast, show: showToast},
    };
    // Third-party callers only get the same interactive Add and navigation
    // commands as the palette. Never accept file paths or export the host model.
    let ownsPublication: (() => boolean) | undefined;
    const live = () => ownerActive() && libraryReady && ownsPublication?.() === true;
    const published = Object.freeze({
        commands: Object.freeze({
            async run(id: string): Promise<void> {
                if (!live()) throw new Error('Library: commands are not ready');
                if (arguments.length !== 1 || typeof id !== 'string') throw new Error('Library: invalid command');
                const navigation = runHubSectionCommand(app, id, live);
                if (navigation) return navigation;
                const bare = id.startsWith('jack-library:') ? id.slice('jack-library:'.length) : id;
                if (!MEDIA_COMMANDS.some(command => command.id === bare)) throw new Error('Library: invalid command');
                if (!runCommand) throw new Error('Library: commands are not ready');
                await runCommand(id, undefined);
            },
        }),
    });
    return {
        api, published, ready,
        bindPublication(current: () => boolean) {ownsPublication = current;},
        dispose() {
            disposed = true;
            libraryReady = false;
            ownsPublication = undefined;
            providers.dispose();
            queue.dispose();
        },
    };
}
