import {describe, expect, it, vi} from 'vitest';
import {createMockApp, installObsidianDom, TFolder} from './obsidian-mock';
import {bindWishlist, refreshWishlist, watchWishlist, wishlistEnabled} from '../src/wishlist';
import {MediaCreationWriter, type CreationRequest} from '../src/media-creation';
import {failureMessage} from '../src/failure-notice';

installObsidianDom();
function setup(medium: 'game'|'book') {
    const host = createMockApp();
    const parent = medium === 'book' ? 'Library/Books' : 'Library/Video Games';
    for (const dirname of ['Library', parent]) host.files.set(dirname, new TFolder(dirname));
    Object.assign(host.raw.fileManager, {trashFile: async (f: {path: string}) => {
        host.files.delete(f.path);
        host.texts.delete(f.path);
    }});
    const writer = new MediaCreationWriter(host.app, medium, 'production', () => true);
    const request = (id: number, status = 'Wishlist'): CreationRequest => {
        const title = 'The Long Road ' + id, today = '2026-09-01', finish = {date: today, grade: ''};
        return medium === 'book'
            ? {medium, metadata: {title, id: String(id), authors: ['Jo Vale']}, status, today, finish}
            : {medium, metadata: {id, name: title, platforms: []}, status, today, finish};
    };
    return {...host, request, writer};
}

describe('Wishlist publication', () => {
    it('separates vaults and notifies mounted controls once per confirmed change', () => {
        const {app} = createMockApp(), other = createMockApp().app;
        let enabled = false;
        const stop = bindWishlist(app, () => enabled), changed = vi.fn(), dispose = watchWishlist(app, changed);
        refreshWishlist(app);
        expect(changed).not.toHaveBeenCalled();
        enabled = true;
        refreshWishlist(app);
        refreshWishlist(app);
        expect(wishlistEnabled(app)).toBe(true);
        expect(wishlistEnabled(other)).toBe(false);
        expect(changed).toHaveBeenCalledTimes(1);
        dispose();
        enabled = false;
        refreshWishlist(app);
        expect(changed).toHaveBeenCalledTimes(1);
        const remove = bindWishlist(app, () => true);
        stop();
        expect(wishlistEnabled(app)).toBe(true);
        remove();
        expect(wishlistEnabled(app)).toBe(false);
    });

    for (const medium of ['book', 'game'] as const) {
        it(medium + ' blocks a new wishlist draft when disabled and explains what to do', async () => {
            const {writer, request, writes} = setup(medium);
            const error: unknown = await writer.prepare(request(1)).then(() => null, reason => reason);
            expect(error).toBeInstanceOf(Error);
            expect(failureMessage(error, 'No change')).toBe('Wishlist is off. Choose another status or turn on Wishlist in Settings → Library.');
            expect(writes).toEqual([]);
        });
        it(medium + ' rechecks a prepared draft after settings change and at the final publication step', async () => {
            const {writer, request, writes, app, files} = setup(medium);
            let enabled = true;
            bindWishlist(app, () => enabled);
            const draft = await writer.prepare(request(1));
            expect(draft.content).toContain('Status: Wishlist');
            enabled = false;
            await expect(writer.commit([draft])).rejects.toThrow('Wishlist is off');
            expect(writes).toEqual([]);
            enabled = true;
            await expect(writer.commit([draft], 'Add', {beforeCreate: () => {enabled = false;}})).rejects.toThrow('Wishlist is off');
            expect(files.has(draft.path)).toBe(false);
            expect(writes).toEqual([]);
        });
        it(medium + ' recovers an earlier file when the choice disappears during batch creation', async () => {
            const {writer, request, app, files} = setup(medium);
            let enabled = true, seen = 0;
            bindWishlist(app, () => enabled);
            const a = await writer.prepare(request(2, 'Index')), b = await writer.prepare(request(3));
            await expect(writer.commit([a,b], 'Add', {beforeCreate: () => {if (++seen === 2) enabled = false;}})).rejects.toThrow('Wishlist is off');
            expect(seen).toBe(2);
            expect(files.has(a.path) || files.has(b.path)).toBe(false);
        });
        it(medium + ' keeps Undo after turning Wishlist off', async () => {
            const {writer, request, app, texts} = setup(medium);
            const disable = bindWishlist(app, () => true);
            const doc = await writer.prepare(request(1));
            const result = await writer.commit([doc], 'Add', {silent:true});
            disable();
            expect(texts.get(doc.path)).toBe(doc.content);
            await writer.undo(result.id);
            expect(texts.has(doc.path)).toBe(false);
        });
    }
});
