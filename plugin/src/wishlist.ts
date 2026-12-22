import type {App} from 'obsidian';

import {reportError} from './error-report';

/** Bind each vault to its own loaded plugin. */
interface Binding {
    read: () => boolean;
    confirmed: boolean;
    listeners: Set<() => void>;
}
const preferences = new WeakMap<App, Binding>();

export function bindWishlist(app: App, read: () => boolean): () => void {
    const binding = {read, confirmed: read() === true, listeners: new Set<() => void>()};
    preferences.set(app, binding);
    return () => {
        binding.listeners.clear();
        if (preferences.get(app) === binding) preferences.delete(app);
    };
}

export function wishlistEnabled(app?: App | null): boolean {
    return !!app && preferences.get(app)?.read() === true;
}

/** Only a confirmed change should redraw an open status menu or index. */
export function refreshWishlist(app: App): void {
    const binding = preferences.get(app);
    const enabled = wishlistEnabled(app);
    if (!binding || binding.confirmed === enabled) return;
    binding.confirmed = enabled;
    for (const listener of [...binding.listeners]) {
        try { listener(); } catch (error) { reportError('runtime', error); }
    }
}

export function watchWishlist(app: App, listener: () => void): () => void {
    const binding = preferences.get(app);
    binding?.listeners.add(listener);
    return () => { binding?.listeners.delete(listener); };
}

export class WishlistDisabledError extends Error {
    constructor() { super('Wishlist is off. Choose another status or turn on Wishlist in Settings → Library.'); }
}

/** Recognition of stored Status values is independent of offering a new destination. */
export function wishlistDestinationAllowed(app: App | null | undefined, medium: string, value: string, current = ''): boolean {
    return value !== 'Wishlist' || ((medium === 'book' || medium === 'game') && (current === value || wishlistEnabled(app)));
}

export function wishlistChoices<T extends string>(app: App | null | undefined, medium: string, values: readonly T[], current = ''): T[] {
    return values.filter(value => wishlistDestinationAllowed(app, medium, value, current));
}

export function assertWishlistDestination(app: App | null | undefined, medium: string, value: string, current = ''): void {
    if (!wishlistDestinationAllowed(app, medium, value, current)) {
        throw new WishlistDisabledError();
    }
}
