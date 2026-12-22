import {describe, expect, it, vi} from 'vitest';
import {settingsReloadHarness, deferred, settle} from './settings-reload-harness';

describe('production snapshot application versus sorted ownership', () => {
    it('a write without a crossing snapshot causes no refresh load or refresh repaint',async()=>{
        const h=settingsReloadHarness(), changed=vi.fn();h.store.subscribe(changed);await h.store.update('a.md',{new:true});await settle();
        expect(h.context.loadData).not.toHaveBeenCalled();expect(h.context.sorted.changed).not.toHaveBeenCalled();expect(changed).toHaveBeenCalledTimes(1);
        expect(h.memory()['a.md']).toEqual(['before','new']);expect(h.writes).toHaveLength(1);
    });
    it('keeps a newer publication when an older production load applies and refreshes sorted after settlement', async () => {
        const h = settingsReloadHarness(), old = h.deferLoad(), reload = h.reload(); await old.started.promise;
        const ack = deferred<void>(); h.gate(1, ack.promise); const saved = h.store.update('a.md', {new: true}); await settle();
        old.release.resolve(); await reload;
        expect(h.context.settings.sorted['a.md']).toEqual(['before', 'new']);
        expect(h.context.loadData).toHaveBeenCalledTimes(1); ack.resolve(); await saved; await settle();
        expect(h.context.loadData).toHaveBeenCalledTimes(2); expect(h.context.settings.sorted).toEqual(JSON.parse(h.disk()).sorted);
    });
    it('applies every other normalized setting from a stale snapshot while preserving sorted', async () => {
        const h = settingsReloadHarness(); h.external({sorted:{'a.md':['before']},hoverCards:true,productionHeader:false,productionHeaderChosen:true},false);
        const old = h.deferLoad(), reload = h.reload(); await old.started.promise; const ack=deferred<void>();h.gate(1,ack.promise);const saved=h.store.update('a.md',{new:true});await settle();
        old.release.resolve();await reload;expect(h.context.settings.hoverCards).toBe(true);expect(h.context.settings.productionHeader).toBe(false);expect(h.context.settings.sorted['a.md']).toEqual(['before','new']);
        ack.resolve();await saved;await settle();
    });
    it('coalesces concurrent owners and admits a genuine foreign image in a sorted-only refresh', async () => {
        const h=settingsReloadHarness(), old=h.deferLoad(), reload=h.reload();await old.started.promise;
        const parent=deferred<void>();h.host.track(parent.promise);const ack=deferred<void>();h.gate(1,ack.promise);
        const a=h.store.update('a.md',{new:true});await settle();const b=h.store.update('b.md',{other:true});await b;
        old.release.resolve();await reload;expect(h.context.loadData).toHaveBeenCalledTimes(1);ack.resolve();await a;
        expect(h.context.loadData).toHaveBeenCalledTimes(1);h.external({sorted:{'a.md':['foreign'],'c.md':['device']},hoverCards:false},false);parent.resolve();await settle();
        expect(h.context.loadData).toHaveBeenCalledTimes(2);expect(h.context.settings.sorted).toEqual({'a.md':['foreign'],'c.md':['device']});expect(h.context.settings.hoverCards).toBe(true);
    });
    it('a fresh snapshot adopts sorted and unrelated settings normally', async()=>{
        const h=settingsReloadHarness();h.external({sorted:{'a.md':['device']},hoverCards:true},false);await h.reload();expect(h.memory()).toEqual({'a.md':['device']});expect(h.context.settings.hoverCards).toBe(true);
    });
    it('never overlaps refreshes, and replaces a refresh crossed by a newer write once',async()=>{
        const h=settingsReloadHarness(), crossed=h.deferLoad(), reload=h.reload();await crossed.started.promise;await h.store.update('a.md',{first:true});const old=h.deferLoad();crossed.release.resolve();await reload;await old.started.promise;
        await h.store.update('a.md',{second:true});expect(h.context.loadData).toHaveBeenCalledTimes(2);const latest=structuredClone(h.memory());
        old.release.resolve();await settle();expect(h.context.loadData).toHaveBeenCalledTimes(3);expect(h.memory()).toEqual(latest);expect(h.writes).toHaveLength(2);
    });
    it('disposal cancels an in-flight refresh application without delaying owned storage close',async()=>{
        const h=settingsReloadHarness(), crossed=h.deferLoad(), reload=h.reload();await crossed.started.promise;await h.store.update('a.md',{new:true});const old=h.deferLoad();crossed.release.resolve();await reload;await old.started.promise;const before=structuredClone(h.context.settings),changed=h.context.sorted.changed.mock.calls.length;
        await h.dispose();expect(h.host.storageClosed).toBe(true);old.release.resolve();await settle();expect(h.context.settings).toEqual(before);expect(h.context.sorted.changed).toHaveBeenCalledTimes(changed);expect(h.refreshFailed).not.toHaveBeenCalled();expect(h.context.loadData).toHaveBeenCalledTimes(2);
    });
    it('a failed refresh is reported once without retrying writes or reads',async()=>{
        const h=settingsReloadHarness(), old=h.deferLoad(),reload=h.reload();await old.started.promise;await h.store.update('a.md',{new:true});h.context.loadData.mockRejectedValueOnce(Error('Read failed'));old.release.resolve();await reload;await settle();
        expect(h.context.loadData).toHaveBeenCalledTimes(2);expect(h.refreshFailed).toHaveBeenCalledTimes(1);expect(h.writes).toHaveLength(1);expect(h.memory()['a.md']).toEqual(['before','new']);
    });
});

describe('mark writes own only the requested note', () => {
    it('keeps unknown preferences and non-note records on disk through a mark, reload and exact Undo', async () => {
        const h = settingsReloadHarness({});
        const sorted = {'Old/Record.json': ['future', 'kept'], 'Example.md': ['prior']};
        const data = {sorted, extra: {nested: [true, 'keep']}, collectionSectionCommands: false,
            servers: {plexUrl: '', radarrUrl: 'https://example.invalid'}, cacheMinutes: {plex: 17}};
        const before = JSON.stringify(data, null, '\t') + '\r\n';
        h.externalText(before);
        await h.reload();
        expect(h.memory()).toEqual({'Example.md': ['prior']});
        const undo = await h.store.update('Example.md', {read: true});
        expect(JSON.parse(h.disk())).toStrictEqual({...data, sorted: {...sorted, 'Example.md': ['prior', 'read']}});
        await h.reload();
        expect(h.memory()).toEqual({'Example.md': ['prior', 'read']});
        await undo();
        expect(h.disk()).toBe(before);
        expect(h.memory()).toEqual({'Example.md': ['prior']});
        await h.dispose();
    });

    it.each([
        {nested: [{apiKey: 'fixture-value'}]},
        {servers: {sonarrUrl: 'https://example.invalid/?session=fixture-value'}},
        {nested: {old: 'Bearer fixture-value'}},
    ])('refuses unsafe settings before a mark and permits recovery after the document is safe', async legacy => {
        const h = settingsReloadHarness(), sorted = {'a.md': ['before']};
        const before = JSON.stringify({...legacy, sorted});
        h.externalText(before);
        await expect(h.store.update('a.md', {read: true})).rejects.toThrow('Library cannot safely save these settings');
        expect(h.disk()).toBe(before);
        expect(h.memory()).toEqual(sorted);
        expect(h.writes).toEqual([]);
        h.externalText(JSON.stringify({sorted}));
        const undo = await h.store.update('a.md', {read: true});
        await undo();
        expect(h.disk()).toBe(JSON.stringify({sorted}));
        await h.dispose();
    });

    it('refuses Undo if unsafe fields arrive after a mark, without blocking a later safe Undo', async () => {
        const h = settingsReloadHarness(), undo = await h.store.update('a.md', {read: true});
        const after = h.disk(), newer = JSON.stringify({...JSON.parse(after), auth: 'fixture-value'});
        h.externalText(newer);
        await expect(undo.checkPersisted()).rejects.toThrow('Library cannot safely save these settings');
        await expect(undo()).rejects.toThrow('Library cannot safely save these settings');
        expect(h.disk()).toBe(newer);
        expect(h.writes).toEqual([after]);
        h.externalText(after);
        await undo();
        expect(h.memory()).toEqual({'a.md': ['before']});
        await h.dispose();
    });

    it('refuses to republish a newly arrived credential during compensation', async () => {
        const h = settingsReloadHarness();
        h.rejectAfter.add(1);
        h.beforeProcess(count => {
            if (count === 2) h.externalText(JSON.stringify({...JSON.parse(h.disk()), password: 'fixture-value'}));
        });
        await expect(h.store.update('a.md', {read: true})).rejects.toThrow('Library: settings rollback failed');
        expect(h.writes).toHaveLength(1);
        expect(h.writes[0]).not.toContain('fixture-value');
        expect(JSON.parse(h.disk())).toEqual({...JSON.parse(h.writes[0]), password: 'fixture-value'});
        expect(h.memory()).toEqual({'a.md': ['before', 'read']});
        await h.dispose();
    });
});
