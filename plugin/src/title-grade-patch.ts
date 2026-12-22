import type {App} from 'obsidian';
import {isReservedHubPath} from './hub-ownership';
import {roleOf} from './media-edit-scope';
import {isScopedBookNote} from './book-folder-scope';
import {isTrackingPath} from './tracking-fence';
import {reconcileMarkdownGrade} from './markdown-grade';

/** A mixed-media batch may include a guide's ep-N-rating or a non-title file.
 * Only the title's own explicit grade edit can publish a Grade section. */
export function projectGradePatch(app: App, path: string, fm: Record<string, unknown>, patch: Record<string, unknown>, before: string, after: string): string {
    if (!Object.hasOwn(patch, 'Rating') && !Object.hasOwn(patch, 'rating')) return after;
    const role = roleOf(path, fm);
    const title = !isReservedHubPath(path) && !isTrackingPath(path) && !Object.hasOwn(fm, 'jack_preview_of')
        && (role || (role === null && isScopedBookNote(fm)));
    return title ? reconcileMarkdownGrade(app, before, after, true) : after;
}
