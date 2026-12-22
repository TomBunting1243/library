import {describe, expect, it} from 'vitest';
import {gameHistoryTable} from '../src/game-edits-core';
import {inspectFolderGame, prepareFolderPlay} from '../src/game-folder-session-state';
import {DISCARD_STATUSES} from '../src/game-library-edits';
import {splitMediaFrontmatter} from '../src/media-frontmatter';
import {bindWishlist, wishlistChoices} from '../src/wishlist';
import {createMockApp} from './obsidian-mock';

const root = 'Games', today = '2026-12-21';
const source = '---\nType: game\nStatus: Wishlist\nstatus: Wishlist\ntags: [personal, Status/Wishlist]\n---\n'
    + '## Playthroughs\n\n' + gameHistoryTable([]) + '\n\n## Notes\n\nKeep this.\n';

describe('saved Wishlist games', () => {
    it('can still start after reloading with Wishlist disabled', () => {
        const {app} = createMockApp();
        const choices = () => wishlistChoices(app, 'game', DISCARD_STATUSES);
        const unload = bindWishlist(app, () => true);
        expect(choices()).toContain('Wishlist');
        unload();
        const dispose = bindWishlist(app, () => false);
        try {
            expect(choices()).not.toContain('Wishlist');
            expect(inspectFolderGame(source, root, 'start', today).frontmatter.Status).toBe('Wishlist');
            const {after} = prepareFolderPlay(source, root, 'start', {mode: 'start', date: today}, today);
            expect(splitMediaFrontmatter(after).fm).toMatchObject({
                Status: 'In Progress', status: 'In Progress', tags: ['personal', 'Status/In Progress'],
            });
            expect(after.endsWith('## Notes\n\nKeep this.\n')).toBe(true);
            expect(inspectFolderGame(after, root, 'session', today).playthrough).toBe(1);
        } finally {dispose();}
    });

    it.each(['In Progress Count: 2', 'Played On: [2026-12-01]', 'Date Completed: 2026-11-01'])(
        'refuses to start over a conflicting %s', field => {
            const conflict = source.replace('Type: game', 'Type: game\n' + field);
            expect(() => inspectFolderGame(conflict, root, 'start', today)).toThrow();
        });
});
