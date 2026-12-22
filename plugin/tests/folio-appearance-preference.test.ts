import {afterEach, expect, it, vi} from 'vitest';
import {connectFolioAppearancePreference, type FolioAppearancePreference} from '../src/folio-appearance-preference';

const key = 'folio.appearance.v1';
const connections: FolioAppearancePreference[] = [];
const keep = (preference: FolioAppearancePreference) => {
    connections.push(preference);
    return preference;
};

afterEach(() => {
    for (const connection of connections.splice(0).reverse()) connection.dispose();
});

function storage(initial?: unknown) {
    const data = new Map([[key, initial]]);
    return {
        data,
        loadLocalStorage: vi.fn((name: string) => data.get(name)),
        saveLocalStorage: vi.fn((name: string, value: unknown) => { data.set(name, value); }),
    };
}

it.each(['jack-library', 'folio-views'] as const)('shares a persisted choice with independent copies and reloads when %s opens first', async first => {
    const second = first === 'jack-library' ? 'folio-views' : 'jack-library';
    vi.resetModules();
    const other = await import('../src/folio-appearance-preference');
    expect(other.connectFolioAppearancePreference).not.toBe(connectFolioAppearancePreference);
    const app = storage();
    const one = keep(connectFolioAppearancePreference(app, first));
    const two = keep(other.connectFolioAppearancePreference(app, second));
    const root = document.createElement('section');
    two.bind(root);
    expect(root.getAttribute('data-folio-appearance')).toBe('obsidian');
    expect(app.saveLocalStorage).not.toHaveBeenCalled();
    expect(one.choose('apple')).toEqual({persisted: true});
    expect(two.choose('obsidian')).toEqual({persisted: true});
    expect(one.current()).toBe('obsidian');
    expect(root.getAttribute('data-folio-appearance')).toBe('obsidian');
    expect(app.saveLocalStorage.mock.calls).toEqual([[key, 'apple'], [key, 'obsidian']]);
    two.dispose();
    one.dispose();
    expect(keep(other.connectFolioAppearancePreference(app, second)).current()).toBe('obsidian');
    expect(keep(connectFolioAppearancePreference(app, first)).current()).toBe('obsidian');
    expect(app.saveLocalStorage).toHaveBeenCalledTimes(2);
});

it('persists a choice made by a subscriber after the choice that notified it', () => {
    const app = storage('apple');
    const one = keep(connectFolioAppearancePreference(app, 'jack-library'));
    const two = keep(connectFolioAppearancePreference(app, 'folio-views'));
    const observed: string[] = [];
    one.subscribe(value => {
        if (value === 'obsidian') expect(two.choose('apple')).toEqual({persisted: true});
    });
    two.subscribe(value => observed.push(value));
    expect(one.choose('obsidian')).toEqual({persisted: true});
    expect(observed).toEqual(['obsidian', 'apple']);
    expect(two.current()).toBe('apple');
    expect(app.data.get(key)).toBe('apple');
    expect(app.saveLocalStorage.mock.calls).toEqual([[key, 'obsidian'], [key, 'apple']]);
});

it('rejects invalid choices and refuses saves through disposed controls', () => {
    const app = storage('corrupt');
    const one = keep(connectFolioAppearancePreference(app, 'jack-library'));
    const two = keep(connectFolioAppearancePreference(app, 'folio-views'));
    expect(one.current()).toBe('obsidian');
    expect(() => one.choose('corrupt' as 'apple')).toThrow(TypeError);
    one.dispose();
    expect(one.choose('apple')).toEqual({persisted: false});
    expect(two.current()).toBe('obsidian');
    expect(app.data.get(key)).toBe('corrupt');
    expect(app.saveLocalStorage).not.toHaveBeenCalled();
});

it('keeps storage and standalone connection state scoped to each App', () => {
    const app = storage('obsidian');
    const other = storage('apple');
    const one = keep(connectFolioAppearancePreference(app, 'jack-library'));
    const two = keep(connectFolioAppearancePreference(other, 'folio-views'));
    expect(one.current()).toBe('obsidian');
    expect(two.current()).toBe('apple');
    expect(two.choose('obsidian')).toEqual({persisted: true});
    expect(app.saveLocalStorage).not.toHaveBeenCalled();
    expect(other.saveLocalStorage.mock.calls).toEqual([[key, 'obsidian']]);
});

it.each(['missing', 'throws', 'mismatch'] as const)('applies in memory when storage is %s', failure => {
    const app = storage('apple');
    if (failure === 'throws') {
        app.loadLocalStorage.mockImplementation(() => { throw new Error('Cannot read'); });
        app.saveLocalStorage.mockImplementation(() => { throw new Error('Cannot write'); });
    }
    if (failure === 'mismatch') app.saveLocalStorage.mockImplementation(() => {});
    const host = failure === 'missing' ? {} : app;
    const one = keep(connectFolioAppearancePreference(host, 'jack-library'));
    expect(one.choose('obsidian')).toEqual({persisted: false});
    const two = keep(connectFolioAppearancePreference(host, 'folio-views'));
    one.dispose();
    expect(two.current()).toBe('obsidian');
    expect(app.saveLocalStorage).toHaveBeenCalledTimes(failure === 'missing' ? 0 : 1);
});

it('keeps the session choice when readback throws', () => {
    const app = storage();
    app.loadLocalStorage.mockImplementation(() => { throw new Error('Cannot read'); });
    const preference = keep(connectFolioAppearancePreference(app, 'jack-library'));
    expect(preference.choose('obsidian')).toEqual({persisted: false});
    expect(preference.unsaved).toBe('obsidian');
    expect(preference.current()).toBe('obsidian');
    expect(app.saveLocalStorage.mock.calls).toEqual([[key, 'obsidian']]);
    expect(app.loadLocalStorage.mock.calls).toEqual([[key], [key]]);
});

it('cannot confirm storage without a reader', () => {
    const preference = keep(connectFolioAppearancePreference({saveLocalStorage: vi.fn()}, 'jack-library'));
    expect(preference.choose('obsidian')).toEqual({persisted: false});
    expect(preference.unsaved).toBe('obsidian');
    expect(preference.current()).toBe('obsidian');
});

it('updates an older implicit FolioViews root without saving or blocking a later stored choice', () => {
    const app = storage();
    const peer = keep(connectFolioAppearancePreference(app, 'folio-views'));
    const registry = Reflect.get(window.globalThis, Symbol.for(key)) as {hosts: WeakMap<object, {value: string}>};
    registry.hosts.get(app)!.value = 'apple';
    const root = document.createElement('section');
    peer.bind(root);
    expect(root.getAttribute('data-folio-appearance')).toBe('apple');
    const changed = vi.fn();
    peer.subscribe(changed);
    const library = keep(connectFolioAppearancePreference(app, 'jack-library'));
    expect(changed).toHaveBeenCalledWith('obsidian');
    expect(root.getAttribute('data-folio-appearance')).toBe('obsidian');
    app.data.set(key, 'apple');
    keep(connectFolioAppearancePreference(app, 'folio-views'));
    expect(library.current()).toBe('apple');
    expect(app.saveLocalStorage).not.toHaveBeenCalled();
});

it('preserves an unsaved Apple selection when Library joins FolioViews', () => {
    const app = storage();
    app.saveLocalStorage.mockImplementationOnce(() => { throw new Error('device full'); });
    const peer = keep(connectFolioAppearancePreference(app, 'folio-views'));
    expect(peer.choose('apple')).toEqual({persisted: false});
    expect(keep(connectFolioAppearancePreference(app, 'jack-library')).current()).toBe('apple');
    expect(peer.unsaved).toBe('apple');
    expect(app.saveLocalStorage).toHaveBeenCalledTimes(1);
});
