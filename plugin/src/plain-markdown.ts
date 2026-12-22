import {editorLivePreviewField, type MarkdownView, type TFile} from 'obsidian';
import type LibraryPlugin from './main';
import {editorViewOf} from './host-seams';
import {isScopedMovieNote} from './movie-note-eligibility';
import {isScopedGameNote} from './game-note-eligibility';
import {isScopedTvPath} from './tv-import-scope';
import {isScopedBookPath} from './book-folder-scope';
import {LEGACY_MEDIA_FOLDERS, resolveMediaFolder} from './media-folders';
import {isResearchRunPath, isTrackingPath} from './tracking-fence';
import {isTrackingFrontmatter} from './tracking-write-retired';
import {tvNoteKind} from './tv-schema';
import type {LibrarySettings} from './settings';

type Presentation = Pick<LibrarySettings, 'plainMarkdown' | 'mediaFolders'>;

// A folder alone never marks a user note. The Movie and Game indexes
// also recognise some titles written before the Type property existed.
function titleMedium(fields: Record<string, unknown>, path: string) {
    const type = fields.Type ?? fields.type ?? '';
    if (typeof type !== 'string') return;
    const declared = type.trim().toLowerCase();
    if (declared === 'movie' || declared === 'book') return declared;
    if (declared === 'game' || declared === 'video game') return 'game';
    if (['tv', 'tv-show', 'tv-season', 'tv-episode'].includes(declared)) return 'tv';
    if (declared) return;
    if (tvNoteKind(fields, path)) return 'tv';
    if (isScopedMovieNote(fields, path)) return 'movie';
    if (path.startsWith(LEGACY_MEDIA_FOLDERS.game + '/') && isScopedGameNote(fields, LEGACY_MEDIA_FOLDERS.game)) return 'game';
}

/** A presentation decision only. Existing Library sections can still be displayed in
 * the original folders after reassignment. Never use this to grant a writer. */
export function plainMediaPage(plugin: LibraryPlugin, file: TFile, settings: Presentation = plugin.settings,
    frontmatter?: Record<string, unknown> | null): boolean {
    if (!settings.plainMarkdown) return false;
    const {path} = file;
    if (!path.endsWith('.md') || path.toLowerCase().endsWith('/resume_session.md') || isTrackingPath(path) || isResearchRunPath(path)) return false;
    const fields: Record<string, unknown> = frontmatter ?? plugin.app.metadataCache.getFileCache(file)?.frontmatter ?? {};
    if (isTrackingFrontmatter(fields)) return false;
    const medium = titleMedium(fields, path);
    if (!medium) return false;
    if (path.startsWith('Projects/Library System/Media Pages/') && fields.jack_preview_of) return true;
    let root = LEGACY_MEDIA_FOLDERS[medium];
    if (!path.startsWith(root + '/')) {
        const selected = settings.mediaFolders?.paths[medium];
        if (!selected || !path.startsWith(selected + '/') || !('folder' in resolveMediaFolder(plugin.app.vault, medium, settings.mediaFolders))) return false;
        root = selected;
    }
    if (medium === 'book') return isScopedBookPath(path, {path: root});
    if (medium === 'tv') return isScopedTvPath(root, path, plugin.app.vault.configDir);
    return path.slice(0, path.lastIndexOf('/')) === root;
}

/** The editor mode name is shared by Live Preview and Source. */
export function sourceMode(view: MarkdownView): boolean {
    if (view.getMode?.() !== 'source') return false;
    return view.getState?.().source === true || editorViewOf(view)?.state.field(editorLivePreviewField, false) === false;
}
