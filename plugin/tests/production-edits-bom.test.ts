import {afterEach, describe, expect, it, vi} from 'vitest';
import {MarkdownView, type TFile} from 'obsidian';
import {ProductionEdits} from '../src/production-edits';
import {clearReportedErrors} from '../src/error-report';
import {LEGACY_MEDIA_FOLDERS} from '../src/media-folders';
import {recoveryJournal} from '../src/queue-journal';
import {createMockApp, TFolder} from './obsidian-mock';

const bom = '\uFEFF';
const flipMark = (text: string) => text.startsWith(bom) ? text.slice(1) : bom + text;
type Route = 'patch' | 'replace';

function fixture(marked = true, newline = '\r\n', kind: 'movie' | 'tv' | 'game' = 'movie') {
    const h = createMockApp(), root = LEGACY_MEDIA_FOLDERS[kind];
    h.files.set(root, new TFolder(root));
    Object.assign(h.raw.vault, {configDir: '.obsidian', getFolderByPath: (path: string) => h.files.get(path) ?? null});
    Object.assign(h.raw.metadataCache, {getFileCache: () => ({frontmatter: {Type: kind, Rating: 'A'}})});
    ProductionEdits.beginSession(h.app, {scopedBooks: true, readMediaFolders: () => ({
        revision: 1, selection: {version: 1, paths: {[kind]: root}},
    })});
    const before = (marked ? bom : '') + [
        '---', 'Type: ' + kind, 'Title: "Synthetic" # retain', 'Rating: A', '---', '', 'My [[words]]  ', '',
    ].join(newline);
    const grade = (text: string) => text.replace('Rating: A', 'Rating: B');
    const after = grade(before);
    const [file, peer] = ['One', 'Two'].map(name => h.addFile(root + '/' + name + '.md', before) as unknown as TFile);
    const notice = vi.fn(), edits = new ProductionEdits(h.app, notice);
    const save = async (route: Route, files = [file]) => {
        if (route === 'replace') {
            // Real callers may only have Vault.read's unmarked text, even for a marked note.
            const docs = await Promise.all(files.map(async file => {
                const visible = await h.app.vault.read(file);
                return {file, before: visible, after: grade(visible)};
            }));
            return edits.replace(docs, 'Saved');
        }
        return files.length === 1 ? edits.edit(files[0], {Rating: 'B'}, 'Saved')
            : edits.editMany(files.map(file => ({file, patch: {Rating: 'B'}})), 'Saved');
    };
    return {...h, before, after, file, peer, notice, edits, save, publish: h.raw.vault.process.bind(h.raw.vault)};
}

afterEach(() => {vi.restoreAllMocks(); clearReportedErrors();});

describe.each(['patch', 'replace'] as const)('raw callback receipts for %s', route => {
    for (const newline of ['\n', '\r\n']) for (const marked of [false, true]) {
        const variant = (marked ? 'marked' : 'unmarked') + (newline === '\n' ? ' LF' : ' CRLF');
        it('restores untouched ' + variant + ' bytes exactly', async () => {
            const h = fixture(marked, newline), undo = await h.save(route);
            expect(await h.app.vault.read(h.file)).toBe(h.after.replace(/^\uFEFF/u, ''));
            expect(await h.app.vault.adapter.read(h.file.path)).toBe(h.after);
            await undo();
            expect(h.writes.map(write => write.content)).toEqual([h.after, h.before]);
            expect(h.texts.get(h.file.path)).toBe(h.before);
        });
        it.each(['preflight', 'callback'])('refuses a BOM-only change at %s on ' + variant, async stage => {
            const h = fixture(marked, newline), undo = await h.save(route), foreign = flipMark(h.after);
            const process = vi.spyOn(h.raw.vault, 'process');
            if (stage === 'preflight') h.texts.set(h.file.path, foreign);
            else process.mockImplementationOnce(async (target, change) => {
                h.texts.set(target.path, foreign);
                return h.publish(target, change);
            });
            await expect(undo()).rejects.toThrow('Library: newer edits prevent Undo');
            expect(process).toHaveBeenCalledTimes(stage === 'preflight' ? 0 : 1);
            expect(h.writes.map(write => write.content)).toEqual([h.after]);
            expect(h.texts.get(h.file.path)).toBe(foreign);
        });
    }

    it('preflights the whole group before restoring a still-current peer', async () => {
        const h = fixture(), undo = await h.save(route, [h.file, h.peer]);
        h.texts.set(h.file.path, flipMark(h.after));
        await expect(undo()).rejects.toThrow('Library: newer edits prevent Undo · ' + h.file.path);
        expect(h.writes).toHaveLength(2);
        expect(h.texts.get(h.file.path)).toBe(flipMark(h.after));
        expect(h.texts.get(h.peer.path)).toBe(h.after);
    });

    it('refuses replacement of the original handle during raw preflight', async () => {
        const h = fixture(), undo = await h.save(route);
        vi.spyOn(h.raw.vault.adapter, 'read').mockImplementationOnce(async path => {
            h.addFile(path, h.after);
            return h.after;
        });
        await expect(undo()).rejects.toThrow('Library: newer edits prevent Undo');
        expect(h.writes).toHaveLength(1);
        expect(h.texts.get(h.file.path)).toBe(h.after);
    });

    it('never restores across a changed mark after a rejected save acknowledgement', async () => {
        const h = fixture(), lost = Error('Lost acknowledgement'), journal = recoveryJournal(h.app);
        vi.spyOn(h.raw.vault, 'process').mockImplementationOnce(async (target, change) => {
            const offered = await h.publish(target, change);
            h.texts.set(target.path, flipMark(offered));
            throw lost;
        });
        try {
            const error: unknown = await h.save(route).catch(error => error);
            if (route === 'patch') {
                expect(error).toBeInstanceOf(AggregateError);
                expect((error as AggregateError).cause).toBe(lost);
                expect(journal.status().undoEntries).toBe(1);
                await expect(h.notice.mock.calls[0][1]()).rejects.toThrow('file changed');
            } else {
                // Unacknowledged foreign replacements were never admitted for automatic recovery.
                expect(error).toBe(lost);
                expect(journal.status().undoEntries).toBe(0);
            }
            expect(h.writes.map(write => write.content)).toEqual([h.after]);
            expect(h.texts.get(h.file.path)).toBe(flipMark(h.after));
        } finally {journal.dispose();}
    });

    it('keeps the raw receipt through a refused batch rollback and two stale retries', async () => {
        const h = fixture(), lost = Error('Second write failed'), journal = recoveryJournal(h.app);
        const foreign = flipMark(h.after);
        const process = vi.spyOn(h.raw.vault, 'process').mockImplementationOnce(h.publish)
            .mockImplementationOnce(async () => {
                h.texts.set(h.file.path, foreign);
                throw lost;
            });
        try {
            const error: unknown = await h.save(route, [h.file, h.peer]).catch(error => error);
            expect(error).toBeInstanceOf(AggregateError);
            expect((error as AggregateError).cause).toBe(lost);
            expect(process).toHaveBeenCalledTimes(2);
            expect(h.notice).toHaveBeenCalledOnce();
            const retry = h.notice.mock.calls[0][1];
            await expect(retry()).rejects.toThrow('file changed');
            expect(process).toHaveBeenCalledTimes(2);
            h.texts.set(h.file.path, h.after);
            process.mockImplementationOnce(async (target, change) => {
                h.texts.set(target.path, foreign);
                return h.publish(target, change);
            });
            await expect(retry()).rejects.toThrow('file changed');
            expect(h.texts.get(h.file.path)).toBe(foreign);
            expect(h.writes.map(write => write.content)).toEqual([h.after]);
            expect(journal.status().undoEntries).toBe(1);
            h.texts.set(h.file.path, h.after);
            await retry();
            expect(journal.status().undoEntries).toBe(0);
            expect(h.writes.map(write => [write.path, write.content])).toEqual([[h.file.path, h.after], [h.file.path, h.before]]);
            expect(h.texts.get(h.peer.path)).toBe(h.before);
        } finally {journal.dispose();}
    });
});

it.each(['game', 'tv'] as const)('rejects a newer mark on an ordinary %s Grade', async kind => {
    const h = fixture(false, '\n', kind), undo = await h.save('patch');
    h.texts.set(h.file.path, bom + h.after);
    await expect(undo()).rejects.toThrow('Library: newer edits prevent Undo');
    expect(h.writes.map(write => write.content)).toEqual([h.after]);
    expect(h.texts.get(h.file.path)).toBe(bom + h.after);
});

it('preserves later prose and a BOM-only race on a patch with a review', async () => {
    const h = fixture(), undo = await h.edits.editWithReview(h.file, {Rating: 'B'}, 'My review', 'Saved');
    const saved = h.texts.get(h.file.path)!;
    expect(saved.startsWith(bom)).toBe(true);
    expect(saved).toContain('My review');
    for (const foreign of [saved + 'New paragraph\r\n', flipMark(saved)]) {
        h.texts.set(h.file.path, foreign);
        await expect(undo()).rejects.toThrow('Library: newer edits prevent Undo');
        expect(h.texts.get(h.file.path)).toBe(foreign);
        expect(h.writes).toHaveLength(1);
    }
});

const unsaved = 'This note has unsaved changes in another editor. Save or discard them there, then try again.';
const newer = 'Couldn’t undo. This note has newer changes.';
function panes(h: ReturnType<typeof fixture>, current: () => string) {
    const leaf = (file: TFile, mode: string, getValue: () => string) => ({
        view: Object.assign(new MarkdownView({} as import('obsidian').WorkspaceLeaf), {file, getMode: () => mode, editor: {getValue}}),
    });
    const saved = () => h.texts.get(h.file.path)!.replace(/^\uFEFF/u, '').replace(/\r\n/gu, '\n');
    Object.assign(h.raw.workspace, {getLeavesOfType: () => [
        leaf(h.file, 'preview', () => 'stale reading view'),
        leaf(h.peer, 'source', () => 'unrelated draft'),
        leaf(h.file, 'source', saved),
        leaf(h.file, 'source', current),
    ]});
    return saved;
}
describe.each(['patch', 'replace'] as const)('open Markdown panes for %s', route => {
    it('rejects a dirty second editor without a success notice and accepts equivalent saved text', async () => {
        const h = fixture();
        let dirty = true;
        const saved = panes(h, () => dirty ? saved() + 'draft' : saved());
        await expect(h.save(route)).rejects.toThrow(unsaved);
        expect(h.writes).toHaveLength(0);
        expect(h.notice).not.toHaveBeenCalled();
        dirty = false;
        const undo = await h.save(route);
        expect(h.texts.get(h.file.path)).toBe(h.after);
        await undo();
        expect(h.texts.get(h.file.path)).toBe(h.before);
    });
    it('rechecks the editor inside the Undo callback', async () => {
        const h = fixture(), undo = await h.save(route);
        vi.spyOn(h.raw.vault, 'process').mockImplementationOnce(async (target, change) => {
            panes(h, () => 'new draft');
            return h.publish(target, change);
        });
        await expect(undo()).rejects.toThrow(newer);
        expect(h.writes).toHaveLength(1);
    });
    it('guards automatic rollback and retained recovery until the editor agrees', async () => {
        const h = fixture(), journal = recoveryJournal(h.app);
        vi.spyOn(h.raw.vault, 'process').mockImplementationOnce(h.publish).mockImplementationOnce(async () => {
            panes(h, () => 'new draft');
            throw Error('Second write failed');
        });
        try {
            await expect(h.save(route, [h.file, h.peer])).rejects.toBeInstanceOf(AggregateError);
            const retry = h.notice.mock.calls[0][1];
            await expect(retry()).rejects.toThrow(newer);
            expect(h.writes).toHaveLength(1);
            panes(h, () => h.after);
            await retry();
            expect(h.texts.get(h.file.path)).toBe(h.before);
        } finally {journal.dispose();}
    });
});
