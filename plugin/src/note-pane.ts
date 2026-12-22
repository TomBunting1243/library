import type {WorkspaceLeaf} from 'obsidian';

// These built-in navigation panes track the active file without owning edits.
// A deferred or custom view can hold a file without exposing its editor.
export function unresolvedNotePath(leaf: WorkspaceLeaf): string | undefined {
    const {type, state} = leaf.getViewState();
    if (type === 'backlink' || type === 'outgoing-link' || type === 'outline') return;
    const path = state?.file;
    return typeof path === 'string' ? path : undefined;
}
