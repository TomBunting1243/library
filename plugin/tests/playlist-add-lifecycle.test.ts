import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import {fixture, load} from './playlist-add-script-fixture';
import LibraryPlugin from '../src/main';
import {MediaCreationWriter} from '../src/media-creation';
import {createMockApp, installObsidianDom, Notice, TFile} from './obsidian-mock';
beforeEach(() => {installObsidianDom(); vi.useFakeTimers(); Notice.shown = [];});
afterEach(() => {vi.useRealTimers(); vi.unstubAllGlobals(); document.body.replaceChildren();});
describe('actual Add scripts forward creation presentation', () => {
    for (const medium of ['movie', 'book', 'game'] as const) it.each([true, false])(`${medium} playlist=%s forwards only its intended silent setting`, async playlist => {
        const f = fixture(medium, playlist), spec = await f.open();
        const provider = medium === 'book' ? f.tp.user.bookSearchProvider(f.m.app, f.tp, {}) : null;
        const row = provider ? provider.toPlaylistItem((await provider.search('Book')).items[0]) : f.meta[medium];
        await spec.commit([row], 'Backlog', f.sheet); expect(f.jobs).toHaveLength(1); await f.jobs[0].run();
        if (medium === 'book') {
            expect(f.details).toHaveBeenCalledExactlyOnceWith(f.meta.book.key);
            expect(f.add.mock.calls[0][0]).toMatchObject({metadata: {id: f.meta.book.key, openLibrary: f.meta.book.key, title: 'Book', authors: ['Author']}});
        }
        expect(f.add).toHaveBeenCalledOnce();
        if (medium === 'book') {
            expect(Boolean(f.jobs[0].silent)).toBe(playlist);
            expect(f.add.mock.calls[0][2]).toEqual(expect.any(Function));
            expect(f.plugin.productionAdd).not.toHaveBeenCalled();
        } else expect(Boolean((f.add.mock.calls[0][2] as {silent?: boolean} | undefined)?.silent)).toBe(playlist);
        f.sheet.close();
    });
});
describe('playlist selection across actual JackPicker sources', () => {
    for (const medium of ['movie', 'book', 'game'] as const) {
        const rows = () => medium === 'book' ? [{title: 'A', key: '/works/OL940602W', firstPublished: true}, {title: 'B', key: '/works/OL940603W', firstPublished: true}] : medium === 'movie' ? [{id: 940600, title: 'A'}, {id: 940603, title: 'B'}] : [{id: 940601, name: 'A'}, {id: 940603, name: 'B'}];
        it(`${medium}: cross-source B replaces A, toggle semantics remain, and exactly one created note is appended`, async () => {
            const f = fixture(medium, true, false, undefined, true), spec = await f.open(), [a, b] = rows();
            f.sheet.select([a]); f.sheet.source = medium === 'book' ? 'local' : 'coming';
            spec.onSource?.(f.sheet.source, f.sheet); f.sheet.pick(b);
            expect(f.sheet.selectedRows()).toEqual([b]);
            f.sheet.pick(b); expect(f.sheet.selectedRows()).toEqual([]);
            f.sheet.select([a]); f.sheet.pick(b); expect(f.sheet.selectedRows()).toEqual([b]);
            await f.sheet.commit(); expect(f.jobs).toHaveLength(1); const result = await f.jobs[0].run();
            expect(f.add).toHaveBeenCalledOnce(); expect(result.files).toHaveLength(1);
            await f.jobs[0].done({files: result.files, failures: []}); expect(f.handoff.added).toHaveBeenCalledExactlyOnceWith(result.files[0]);
            f.sheet.close();
        });
        it(`${medium}: programmatic single select clears other sources and a refused existing row keeps the chosen title`, async () => {
            const f = fixture(medium, true, false, undefined, true); await f.open(); const [a, b] = rows();
            f.sheet.select([a]); f.sheet.source = medium === 'book' ? 'local' : 'coming'; f.sheet.select([b]);
            expect(f.sheet.selectedRows()).toEqual([b]); f.sheet.pick({file: f.m.addFile('Library/Movies/Existing.md', ''), title: 'Existing'});
            expect(f.sheet.selectedRows()).toEqual([b]); expect(Notice.shown.at(-1)?.message).toContain('Already in Library');
            f.sheet.close();
        });
        it(`${medium}: forced multirow playlist commit shows the native Notice and enqueues nothing`, async () => {
            const f = fixture(medium, true, false, undefined, true); await f.open(); const [a, b] = rows();
            f.sheet.selected.set('forced-a', {row: a, source: f.sheet.source}); f.sheet.selected.set('forced-b', {row: b, source: f.sheet.source});
            await f.sheet.commit(); expect(Notice.shown.map(n => n.message)).toEqual(['Add one title at a time']);
            expect(f.jobs).toHaveLength(0); expect(f.add).not.toHaveBeenCalled(); expect(f.handoff.added).not.toHaveBeenCalled(); f.sheet.close();
        });
        it(`${medium}: ordinary Add retains the existing selection across sources`, async () => {
            const f = fixture(medium, false, false, undefined, true); await f.open(); const [a, b] = rows();
            f.sheet.select([a]); f.sheet.source = medium === 'book' ? 'local' : 'coming'; f.sheet.pick(b);
            expect(f.sheet.selectedRows()).toEqual([a, b]); f.sheet.close();
        });
    }
});
it('still appends a verified scoped Book if the sheet closes while creation is publishing', async () => {
    const f = fixture('book', true);
    const {playlistSession} = load('playlist-session');
    const session = playlistSession(f.m.app, f.handoff, 'book');
    session.attach(f.sheet, {keyOf: () => '', existing: () => false, resolve: () => Promise.resolve(null), source: 'search', toast: vi.fn()});
    let publish!: () => void, started!: () => void;
    const entered = new Promise<void>(resolve => {started = resolve;});
    const release = new Promise<void>(resolve => {publish = resolve;});
    const finish = vi.fn();
    const job = session.job(async (_writer: unknown, guard: () => void) => {
        guard();
        started();
        await release;
        const created = f.m.addFile('Catalog/Books/New book.md', '---\nType: Book\n---\n');
        return {files: [created], createdPath: created.path};
    }, finish, () => ({}));
    const pending = job.run();
    await entered;
    f.sheet.close();
    publish();
    const {files} = await pending;
    await job.done({files, failures: []});
    expect(finish).toHaveBeenCalledOnce();
    expect(finish.mock.calls[0][0]).toBe(files[0]);
});
describe('Add sheet and preselection lifetime', () => {
    it.each([0, 60])('keeps a deliberate movie pick made %i ms after opening', async pickAt => {
        const f = fixture('movie', true, true, undefined, true);
        await f.open();
        const preselectRequests = () => f.request.mock.calls.filter(([endpoint]) => endpoint === 'movie/940600');
        await vi.advanceTimersByTimeAsync(pickAt);
        expect(preselectRequests()).toHaveLength(pickAt === 60 ? 1 : 0);
        const chosen = {id: 940603, title: 'Chosen movie', release_date: '2026-02-01'};
        f.sheet.pick(chosen);
        expect(f.sheet.selectedRows()).toEqual([chosen]);
        f.resolveDetails(f.meta.movie);
        await vi.advanceTimersByTimeAsync(60 - pickAt);
        expect(f.sheet.selectedRows()).toEqual([chosen]);
        expect(f.pin).not.toHaveBeenCalled();
        expect(preselectRequests()).toHaveLength(pickAt === 60 ? 1 : 0);

        f.details.mockResolvedValueOnce(chosen);
        await f.sheet.commit();
        expect(f.jobs).toHaveLength(1);
        await f.jobs[0].run();
        expect(f.details).toHaveBeenLastCalledWith('movie', chosen.id);
        expect(f.add).toHaveBeenCalledExactlyOnceWith(
            expect.objectContaining({metadata: chosen}), 'Added Chosen movie', {silent: true});
        f.sheet.close();
    });

    it.each(['movie', 'book', 'game'] as const)('%s drops a pending details continuation after sheet close', async medium => {
        const f = fixture(medium, true, true); await f.open(); await vi.advanceTimersByTimeAsync(60);
        // Mobile close can leave the modal connected during its exit animation.
        f.close.mockImplementation(() => {}); f.sheet.close(); expect(f.sheet.modalEl.isConnected).toBe(true); f.resolveDetails(medium === 'game' ? [f.meta.game] : f.meta[medium]); await vi.advanceTimersByTimeAsync(0);
        expect(f.select).not.toHaveBeenCalled(); expect(f.pin).not.toHaveBeenCalled(); expect(f.services.queue.toast).not.toHaveBeenCalled();
    });
    it.each(['movie', 'book', 'game'] as const)('%s cancels the 60ms preselection when closed first', async medium => {
        const f = fixture(medium, true); await f.open(); f.sheet.close(); const before = f.request.mock.calls.length; await vi.advanceTimersByTimeAsync(100);
        expect(f.details).not.toHaveBeenCalled(); expect(f.request.mock.calls).toHaveLength(before); expect(f.select).not.toHaveBeenCalled();
    });
    function pluginFixture(entry: (tp: any, options: any) => Promise<any>) {
        const m = createMockApp(), plugin = new LibraryPlugin(m.app, {} as never);
        let entered!: () => void; const started = new Promise<void>(done => {entered = done;});
        const context = {app: m.app, file: {create_new: vi.fn()}, user: {gameAddLens: (...args: [any, any]) => {entered(); return entry(...args);}}};
        Object.assign(plugin, {api: {providers: {}, require: vi.fn(), images: {}}, compat: {create: async () => context}});
        const deps = plugin.headerDeps().playlist!;
        // The mock Component runs cleanup callbacks but does not invoke Plugin.onunload.
        const unload = () => {plugin.onunload(); plugin.unload();};
        return {unload, started, open: () => deps.openAdd('game', {title: 'Work', pick: {source: 'igdb', medium: 'game', id: 'test-game'}, added: vi.fn()})};
    }
    it('unload before the lazy launch starts prevents entry and any late notice', async () => {
        const entry = vi.fn(async () => ({close: vi.fn()})), host = pluginFixture(entry);
        const pending = host.open(); host.unload(); await pending;
        expect(entry).not.toHaveBeenCalled(); expect(Notice.shown).toHaveLength(0);
    });
    it('plugin unload closes a returned Add sheet while details are pending', async () => {
        const f = fixture('game', true, true); const host = pluginFixture(async () => {await f.open(); return f.sheet;});
        await host.open(); await vi.advanceTimersByTimeAsync(60); host.unload();
        expect(f.close).toHaveBeenCalledOnce(); f.resolveDetails([f.meta.game]); await vi.advanceTimersByTimeAsync(0);
        expect(f.select).not.toHaveBeenCalled(); expect(f.services.queue.toast).not.toHaveBeenCalled(); expect(Notice.shown).toHaveLength(0);
    });
    it('an entry returning after unload is closed immediately without a notice', async () => {
        let release!: (sheet: any) => void; const host = pluginFixture(() => new Promise(done => {release = done;}));
        const pending = host.open(); await host.started; host.unload(); const close = vi.fn(); release({close}); await pending;
        expect(close).toHaveBeenCalledOnce(); expect(Notice.shown).toHaveLength(0);
    });
    it('reports an Add entry failure once while the originating runtime is active', async () => {
        const host = pluginFixture(async () => {throw Error('Fixture failure');});
        await expect(host.open()).resolves.toBeUndefined();
        expect(Notice.shown.map(notice => notice.message)).toEqual(['Couldn’t do that · add sheet unavailable']);
        host.unload();
    });
    it('an entry rejecting after unload creates no late notice', async () => {
        let reject!: (error: Error) => void; const host = pluginFixture(() => new Promise((_done, fail) => {reject = fail;}));
        const pending = host.open(); await host.started; host.unload(); reject(Error('late')); await pending; expect(Notice.shown).toHaveLength(0);
    });
});

// The production queue survives a Library reload; these cases execute its real Retry handler.
describe('one creation token and originating runtime per playlist handoff', () => {
    const row = (medium: string, name: string) => medium === 'book' ? {title: name, key: name === 'A' ? '/works/OL940602W' : '/works/OL940603W', firstPublished: true} : medium === 'movie' ? {id: 940600, title: name} : {id: 940601, name};
    async function drain() {await vi.advanceTimersByTimeAsync(0);}
    const toasts = (text: string) => Notice.shown.map(n => n.message as unknown).filter((message): message is DocumentFragment => message instanceof DocumentFragment && Boolean(message.textContent?.includes(text)));
    function retryForA(reason: string) {
        const notice = toasts("Couldn't add A").at(-1)!;
        expect(notice).toBeDefined();
        expect(notice.textContent).toContain(reason);
        expect(notice.textContent).not.toMatch(/fixture failure/i);
        const buttons = [...notice.querySelectorAll('button')];
        expect(buttons.map(button => button.textContent)).toEqual(['Retry']);
        return buttons[0]!;
    }
    function realQueue(f: ReturnType<typeof fixture>) {
        vi.stubGlobal('__jackMediaServices', undefined);
        Object.assign(f.m.raw.metadataCache, {on: f.m.raw.vault.on, offref: f.m.raw.vault.offref});
        const prior = Object.getOwnPropertyDescriptor(DocumentFragment.prototype, 'createDiv');
        Object.defineProperty(DocumentFragment.prototype, 'createDiv', {configurable: true, value: HTMLElement.prototype.createDiv});
        const services = load('JackMediaServices')(f.m.app, {Notice, TFile}); f.services.queue = services.queue;
        return {services, dispose() {services.dispose(); if (prior) Object.defineProperty(DocumentFragment.prototype, 'createDiv', prior); else delete (DocumentFragment.prototype as any).createDiv;}};
    }
    for (const medium of ['movie', 'book', 'game'] as const) {
        it(`${medium}: delayed creation A owns commit, swipe and reopened sheet; only A appends once`, async () => {
            const f = fixture(medium, true, false, undefined, true), spec = await f.open();
            let release!: (value: any) => void; f.add.mockImplementation(() => new Promise(done => {release = done;}));
            f.sheet.select([row(medium, 'A')]); await f.sheet.commit(); expect(f.jobs).toHaveLength(1);
            const pending = f.jobs[0].run(); await drain(); expect(f.add).toHaveBeenCalledOnce();
            f.sheet.select([row(medium, 'B')]); await f.sheet.commit(); await spec.swipe.right.run(row(medium, 'B'), f.sheet);
            f.sheet.close(); f.sheet.open(); await spec.commit([row(medium, 'B')], 'Backlog', f.sheet);
            expect(f.jobs).toHaveLength(1); expect(f.add).toHaveBeenCalledOnce();
            const file = f.m.addFile('Library/Movies/A.md', 'A'); release({files: [file], undo: async () => {}});
            const result = await pending; await f.jobs[0].done({...result, failures: []}); await f.jobs[0].done({...result, failures: []});
            expect(f.handoff.added).toHaveBeenCalledExactlyOnceWith(file); expect(f.add).toHaveBeenCalledOnce();
        });
        it.each(['synchronous', 'while-running'] as const)(`${medium}: double actual Retry (%s) creates one note while metadata is delayed`, async activation => {
            const f = fixture(medium, true), q = realQueue(f), writer = new MediaCreationWriter(f.m.app, medium, 'production', () => true);
            try {
                const runtime = new LibraryPlugin(f.m.app, {} as never); Object.assign(runtime, {creationWriter: async () => writer});
                const production: any = (await runtime.productionAdd(medium))!, creator = vi.fn((...args: any[]) => production.add(...args));
                vi.spyOn(f.m.app.metadataCache, 'getFileCache').mockReturnValue(null);
                let release!: () => void; const pending = new Promise<void>(done => {release = done;});
                f.add.mockImplementation(async (...args: unknown[]) => {await pending; return creator(...args);}).mockRejectedValueOnce(Error('Retry fixture failure'));
                const spec = await f.open(), selected = {...row(medium, 'A'), ...(medium === 'book' ? {authors: ['Author']} : {})};
                await spec.commit([selected], 'Backlog', f.sheet); await drain();
                const retry = retryForA('Check the selected notes and folder before continuing.');
                retry.click(); if (activation === 'while-running') await drain(); retry.click(); await drain();
                expect(f.add).toHaveBeenCalledTimes(2); release();
                await vi.waitFor(() => expect(q.services.queue.status()).toEqual({running: null, pending: 0}));
                const paths = f.m.writes.filter(write => write.operation === 'create').map(write => write.path); expect(paths).toHaveLength(1);
                expect(creator).toHaveBeenCalledOnce(); expect(f.add).toHaveBeenCalledTimes(2);
                const file = f.m.app.vault.getFileByPath(paths[0])!; expect(f.m.app.metadataCache.getFileCache(file)).toBeNull();
                if (medium === 'book') expect(f.handoff.added).toHaveBeenCalledExactlyOnceWith(file,{file,path:file.path,text:f.m.texts.get(file.path)});
                else expect(f.handoff.added).toHaveBeenCalledExactlyOnceWith(file);
                expect(medium === 'book' ? f.openBook : f.plugin.productionAdd).toHaveBeenCalledOnce();
                // Even the original stale Retry button cannot create again after terminal success.
                retry.click(); await drain(); expect(creator).toHaveBeenCalledOnce(); expect(f.handoff.added).toHaveBeenCalledOnce();
                expect(f.m.writes.filter(write => write.operation === 'create')).toHaveLength(1); f.sheet.close();
            } finally {writer.dispose(); q.dispose();}
        });
        it(`${medium}: direct concurrent executions coalesce before the first creator await and cache terminal success`, async () => {
            const f = fixture(medium, true), spec = await f.open(); let release!: (value: any) => void;
            const pending = new Promise<any>(done => {release = done;}); f.add.mockImplementation(() => pending);
            await spec.commit([row(medium, 'A')], 'Backlog', f.sheet); const job = f.jobs[0], first = job.run(), concurrent = job.run(), coalesced = concurrent === first;
            await drain();
            const file = f.m.addFile('Library/Movies/A.md', 'A'); release({files: [file], undo: async () => {}});
            const result = await first; expect(await concurrent).toBe(result); expect(coalesced).toBe(true); expect(f.add).toHaveBeenCalledOnce(); await job.done({...result, failures: []});
            expect(await job.run()).toBe(result); expect(f.add).toHaveBeenCalledOnce(); expect(f.handoff.added).toHaveBeenCalledOnce(); f.sheet.close();
        });
        it(`${medium}: failed A stays bound to the same job and writer through native Retry`, async () => {
            const f = fixture(medium, true), q = realQueue(f);
            try {
                const spec = await f.open(); f.add.mockRejectedValueOnce(Error('Fixture failure'));
                await spec.commit([row(medium, 'A')], 'Backlog', f.sheet); await drain();
                await spec.commit([row(medium, 'B')], 'Backlog', f.sheet); expect(f.add).toHaveBeenCalledOnce();
                const retry = retryForA('Check the selected notes and folder before continuing.');
                retry.click(); retry.click(); await drain();
                expect(f.add).toHaveBeenCalledTimes(2); expect(f.add.mock.calls[0][0]).toEqual(f.add.mock.calls[1][0]);
                expect(medium === 'book' ? f.openBook : f.plugin.productionAdd).toHaveBeenCalledOnce(); expect(f.handoff.added).toHaveBeenCalledOnce();
                expect(q.services.queue.status()).toEqual({running: null, pending: 0}); f.sheet.close();
            } finally {q.dispose();}
        });
        it(`${medium}: queued creation and Retry across reload never adopt a new writer and show failure`, async () => {
            const f = fixture(medium, true), q = realQueue(f);
            try {
                let release!: () => void; q.services.queue.enqueue({label: 'Blocker', quiet: true, expectFiles: false, run: () => new Promise(done => {release = () => done({files: []});})});
                const spec = await f.open(); await spec.commit([row(medium, 'A')], 'Backlog', f.sheet); await drain();
                const replacement = {productionAdd: vi.fn(async () => ({add: vi.fn()}))}; f.unload(); f.replaceRuntime(replacement); release(); await drain();
                expect(f.add).not.toHaveBeenCalled(); expect(replacement.productionAdd).not.toHaveBeenCalled(); expect(f.handoff.added).not.toHaveBeenCalled();
                const retry = retryForA('Reopen the playlist to add a new title.');
                retry.click(); await drain();
                expect(f.add).not.toHaveBeenCalled(); expect(replacement.productionAdd).not.toHaveBeenCalled();
                expect(toasts("Couldn't add A")).toHaveLength(2); f.sheet.close();
            } finally {q.dispose();}
        });
        if (medium !== 'book') it(`${medium}: reload during provider details cannot reach the captured writer's add`, async () => {
            const f = fixture(medium, true, true), spec = await f.open();
            await spec.commit([row(medium, 'A')], 'Backlog', f.sheet); const pending = f.jobs[0].run(); await drain();
            expect(f.details).toHaveBeenCalledOnce(); f.unload(); f.replaceRuntime({productionAdd: vi.fn()});
            f.resolveDetails(f.meta[medium]); await expect(pending).rejects.toThrow("Library can't add new titles here yet");
            expect(f.add).not.toHaveBeenCalled(); expect(f.handoff.added).not.toHaveBeenCalled(); f.sheet.close();
        });
        it(`${medium}: cancellation while the originating writer loads prevents creation even without replacement`, async () => {
            const f = fixture(medium, true), spec = await f.open(); let release!: (value: any) => void;
            if (medium === 'book') {
                // The scoped writer is captured synchronously. Its scan is the first pending vault check.
                f.bookScan.mockImplementation(() => new Promise(done => {release = () => done({rows: [], verify() {}});}));
            } else f.plugin.productionAdd.mockImplementation(() => new Promise(done => {release = done;}));
            await spec.commit([row(medium, 'A')], 'Backlog', f.sheet); const pending = f.jobs[0].run(); await drain();
            f.unload(); release({add: f.add}); await expect(pending).rejects.toThrow("Library can't add new titles here yet");
            expect(f.add).not.toHaveBeenCalled(); expect(f.handoff.added).not.toHaveBeenCalled(); f.sheet.close();
        });
    }
});

it.each(['work', 'edition', 'changed isbn', 'changed year', 'changed title'])('revalidates a %s playlist pick by exact document without title search', async scenario => {
    const f = fixture('book', true);
    const edition = scenario !== 'work', key = edition ? '/books/OL999M' : '/works/OL999W';
    Object.assign(f.handoff.pick, {id: key, title: 'Book', year: '2000', ...(edition ? {isbn: '9780140328721'} : {})});
    const search = vi.fn();
    f.tp.user.addProviders().openLibrary.search = search;
    f.details.mockResolvedValueOnce({key, title: scenario === 'changed title' ? 'Other' : 'Book',
        publish_date: scenario === 'changed year' ? '2020' : '2000', isbn_13: [scenario === 'changed isbn' ? '9780306406157' : '9780140328721']});
    await f.open();
    await vi.advanceTimersByTimeAsync(60);
    expect(f.details).toHaveBeenCalledExactlyOnceWith(key);
    expect(search).not.toHaveBeenCalled();
    if (scenario.startsWith('changed')) expect(f.select).not.toHaveBeenCalled();
    else expect(f.select).toHaveBeenCalledWith([expect.objectContaining({key, title: 'Book', authors: ['Author'], firstPublished: !edition})]);
    expect(f.add).not.toHaveBeenCalled();
    f.sheet.close();
});

it.each(['enriched', 'primary', 'foreign'])('keeps only %s edition author and artwork evidence during handoff', async scenario => {
    const f = fixture('book', true), key = '/books/OL999M';
    const cover = 'https://covers.openlibrary.org/b/id/42-M.jpg';
    Object.assign(f.handoff.pick, {id: key, isbn: '9780140328721', authors: ['Unknown Author', 'Writer'],
        cover: scenario === 'foreign' ? 'https://example.test/unsafe.jpg' : cover});
    const isbn = vi.fn();
    f.tp.user.addProviders().openLibrary.isbn = isbn;
    f.details.mockResolvedValueOnce({key, title: 'Book', isbn_13: ['9780140328721'],
        ...(scenario === 'primary' ? {authors: [{name: 'Primary'}], covers: [99]} : {})});
    await f.open();
    await vi.advanceTimersByTimeAsync(60);
    expect(f.select).toHaveBeenCalledWith([expect.objectContaining({key,
        authors: scenario === 'primary' ? ['Primary'] : ['Writer'],
        cover: scenario === 'primary' ? 'https://covers.openlibrary.org/b/id/99-M.jpg' : scenario === 'foreign' ? '' : cover})]);
    expect(isbn).not.toHaveBeenCalled();
    f.sheet.close();
});

it.each(['document', 'fallback', 'foreign'])('uses validated work artwork and genres from %s at playlist handoff', async scenario => {
    const f = fixture('book', true), key = '/works/OL999W';
    const cover = 'https://covers.openlibrary.org/b/id/42-M.jpg';
    Object.assign(f.handoff.pick, {id: key, categories: ['Fiction', 'form:hidden'], cover: scenario === 'foreign' ? 'https://example.test/fake.jpg' : cover});
    f.details.mockResolvedValueOnce({key, title: 'Book', ...(scenario === 'document' ? {subjects: ['Novel', 'nyt:hidden'], covers: [99]} : {})});
    await f.open();
    await vi.advanceTimersByTimeAsync(60);
    expect(f.select).toHaveBeenCalledWith([expect.objectContaining({key,
        categories: scenario === 'document' ? ['Novel'] : ['Fiction'],
        cover: scenario === 'document' ? 'https://covers.openlibrary.org/b/id/99-M.jpg' : scenario === 'foreign' ? '' : cover})]);
    f.sheet.close();
});

it.each(['hidden', 'inert parent', 'changed selection'])('does not adopt a delayed standalone Google preselection after %s', async reason => {
    const f = fixture('book', true), {playlistSession} = load('playlist-session');
    const modal = f.sheet.modalEl, parent = document.body.createDiv(); parent.append(modal);
    let finish!: (value: unknown) => void;
    const resolve = vi.fn(() => new Promise(done => {finish = done;}));
    const session = playlistSession(f.m.app, f.handoff, 'book'), toast = vi.fn();
    session.attach(f.sheet, {keyOf: () => '', existing: () => false, resolve, source: 'search', toast});
    await vi.advanceTimersByTimeAsync(61); expect(resolve).toHaveBeenCalledOnce();
    if (reason === 'hidden') modal.hidden=true;
    if (reason === 'inert parent') parent.setAttribute('inert','');
    if (reason === 'changed selection') f.sheet.select([{id:'different'}]);
    f.select.mockClear(); finish({title:'Delayed',googleBooksId:'volA'}); await vi.advanceTimersByTimeAsync(1);
    expect(f.pin).not.toHaveBeenCalled(); expect(f.select).not.toHaveBeenCalled(); expect(toast).not.toHaveBeenCalled(); expect(f.jobs).toHaveLength(0);
});

describe('standalone Book picker to production Add', () => {
    const ids = [{type:'ISBN_10',identifier:'0140328726'},{type:'ISBN_13',identifier:'9780140328721'}];
    const sample = (identifiers: typeof ids) => ({source:'googleBooks',id:'volFixture',sourceUrl:'https://books.google.com/books?id=volFixture',
        volumeInfo:{title:'Fixture',authors:['Writer'],industryIdentifiers:identifiers,publishedDate:'2001-02',publisher:'Fixture Press'}});
    it.each(['stable','added ISBN','removed ISBN','changed edition'])('rechecks the actual scoped Book creation before writing: %s',async scenario=>{
        const f=fixture('book',true), {googleVolumeRow}=load('bookSearchProvider');
        const volume=vi.fn(async()=>sample(ids)), expected=googleVolumeRow(sample(scenario==='added ISBN'?[ids[0]]:ids));
        const client={configured:async()=>true,volume};
        const providers=f.tp.user.addProviders(); f.tp.user.addProviders=()=>({...providers,googleBooks:client});
        Object.assign(f.handoff.pick,{source:'googlebooks',medium:'book',id:'volFixture',title:'Fixture',reviewedGoogle:expected});
        volume.mockResolvedValueOnce(sample(scenario==='added ISBN'?[ids[0]]:ids));
        const created=f.m.addFile('Library/Books/Fixture.md','actual committed text');
        f.add.mockResolvedValue({files:[created],createdPath:created.path,createdText:'actual committed text',undo:async()=>{}} as never);
        const spec=await f.open(); await vi.advanceTimersByTimeAsync(80);
        expect(f.pin).toHaveBeenCalledOnce();
        const row=f.pin.mock.calls[0][0][0];
        if(scenario==='removed ISBN') volume.mockResolvedValueOnce(sample([ids[0]]));
        if(scenario==='changed edition') volume.mockResolvedValueOnce({...sample(ids),id:'other'});
        await spec.commit([row],'Index',f.sheet);expect(f.jobs).toHaveLength(1);
        if(scenario!=='stable'){
            await expect(f.jobs[0].run()).rejects.toThrow();expect(f.add).not.toHaveBeenCalled();expect(f.handoff.added).not.toHaveBeenCalled();return;
        }
        const saved=await f.jobs[0].run();
        expect(f.add.mock.calls[0][0]).toMatchObject({metadata:{source:'googleBooks',googleBooksId:'volFixture'}});
        await f.jobs[0].done({files:saved.files,failures:[]});
        expect(f.handoff.added).toHaveBeenCalledExactlyOnceWith(created,{file:created,path:created.path,text:'actual committed text'});
    });
    it('passes the actual scoped Open Library postimage for a Book with a downloaded artwork path',async()=>{
        const f=fixture('book',true),spec=await f.open(), provider=f.tp.user.bookSearchProvider(f.m.app,f.tp,{});
        const row=provider.toPlaylistItem((await provider.search('Book')).items[0]),after='---\ndisplay_cover: "[[Artwork/Book.jpg]]"\n---\n';
        const created=f.m.addFile('Library/Books/Book.md',after);
        f.add.mockResolvedValue({files:[created],createdPath:created.path,createdText:after,undo:async()=>{}} as never);
        await spec.commit([row],'Index',f.sheet);const saved=await f.jobs[0].run();await f.jobs[0].done({files:saved.files,failures:[]});
        expect(f.handoff.added).toHaveBeenCalledExactlyOnceWith(created,{file:created,path:created.path,text:after});
    });
});
