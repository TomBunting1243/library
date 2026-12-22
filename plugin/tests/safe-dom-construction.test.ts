import {expect, it, vi} from 'vitest';
import movieClasses from '../vendor/add-media/MovieGeneratorClasses.js';
import JackPicker from '../vendor/add-media/JackPicker.js';
import {JackLens, defineSchema} from '../src/lens';
import {installObsidianDom, setIcon} from './obsidian-mock';

it('keeps literal angle brackets and entity text in the active picker title', () => {
    installObsidianDom();
    const host = document.createElement('div');
    const title = 'A & B <Edition> — &lt;';
    const picker = JackPicker().mount(host, {
        obsidian: {setIcon}, Lens: JackLens, schema: defineSchema({text: ['title']}),
        id: 'safe-title', title, rows: [], item: (row: unknown) => row, onPick: vi.fn(),
    });
    try {
        expect(host.querySelector('.jp-title')?.textContent).toBe(title);
        expect(host.querySelector('edition')).toBeNull();
    } finally { picker.destroy(); }
});

it('submits literal movie details to the captured file without constructing another modal', async () => {
    const modal = vi.fn();
    const replaceExistingMovie = vi.fn().mockResolvedValue('receipt');
    const tp = {obsidian: {Modal: class {constructor() {modal();}}}, user: {
        MovieReviewUtils: vi.fn(), MovieLibraryUtils: () => ({replaceExistingMovie}),
    }};
    const helpers = movieClasses({}, tp);
    expect(helpers).not.toHaveProperty('MovieGeneratorModal');
    const file = {path: 'Movies/Film.md'}, scopedExisting = {file};
    const quickNote = 'Film <Edition> & Co';
    const details = {quickNote, playlistLinks: ['[[Lists/Film]]']};
    const selectedTheater = {path: 'Theaters/One.md'};
    const finish = {date: '2026-01-02', rating: 'A', selectedTheater, viewingMode: 'Theater', theater: ['[[Theaters/One]]']};
    await expect(helpers.writeExisting({file}, 'Completed', finish, details, {scopedExisting}, false)).resolves.toBe('receipt');
    expect(replaceExistingMovie).toHaveBeenCalledWith(file, expect.objectContaining({
        status: 'Completed', quickNote, playlists: details.playlistLinks, theater: finish.theater,
        rating: 'A', dateCompleted: finish.date,
    }), expect.objectContaining({scopedExisting, selectedTheater}));
    await expect(helpers.writeExisting({file: {...file}}, 'Queue', null, details, {scopedExisting}, false)).rejects.toThrow('unavailable');
    expect(replaceExistingMovie).toHaveBeenCalledTimes(1);
    expect(tp.user.MovieReviewUtils).not.toHaveBeenCalled();
    expect(modal).not.toHaveBeenCalled();
});

it('keeps keyboard hints and their text order in the empty picker footer', () => {
    installObsidianDom();
    const host = document.createElement('div');
    const picker = JackPicker().mount(host, {
        obsidian: {setIcon}, Lens: JackLens, schema: defineSchema({text: ['title']}),
        id: 'safe-dom', title: 'Pick', rows: [], item: (row: unknown) => row, onPick: vi.fn(),
    });
    try {
        expect(host.querySelector('.jp-hint')?.textContent).toBe('↑↓ move · ↵ pick · ⌘↵ add');
        expect(host.querySelectorAll('.jp-hint kbd')).toHaveLength(3);
    } finally { picker.destroy(); }
});
