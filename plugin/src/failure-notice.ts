import {Notice} from 'obsidian';
import {WishlistDisabledError} from './wishlist';
import {PropertiesFormatError} from './properties-format-error';

export class QuickNoteConflictError extends Error {
    constructor() {super('The Quick Note property and Markdown contain different drafts. Reconcile them in the note before editing.');}
}

const visible = new Map<string, Notice>();
export function failureMessage(error: unknown, fallback?: string): string {
    if (error instanceof WishlistDisabledError) return new WishlistDisabledError().message;
    if (error instanceof QuickNoteConflictError) return 'Quick note has two drafts. In Source mode, merge both into the note’s Quick note, then clear the Quick Note property.';
    if (error instanceof PropertiesFormatError) {
        const title = error.title.replace(/[\r\n]/gu, ' '), location = error.line === null ? '' : ` on line ${error.line}`;
        return `Couldn’t change ${title}: its properties have a formatting error${location}. Open the note to fix it.`;
    }
    return fallback ?? 'Couldn’t do that · ' + (error instanceof Error ? error.message : 'try again');
}
/** Reuse a visible native Notice; expired elements are pruned only on the next call. */
export function showFailure(error: unknown, fallback?: string): void {
    for (const [message, notice] of visible) if (!notice.messageEl?.isConnected) visible.delete(message);
    const message = failureMessage(error, fallback);
    if (!visible.has(message)) visible.set(message, error instanceof QuickNoteConflictError ? new Notice(message, 12000) : new Notice(message));
}
