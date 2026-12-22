import type {Component, TFile} from 'obsidian';

// Both Reading view and Live Preview may own a header for the same file. Only
// the live owner of this exact DOM node can vouch for a duplicate notification.
const owners = new WeakMap<HTMLElement, (file: TFile, source: string) => boolean>();
export function bindPlaylistHeader(body: HTMLElement, scope: Component, same: (file: TFile, source: string) => boolean) {
    owners.set(body, same);
    scope.register(() => {owners.delete(body);});
}
export function unchangedPlaylistHeader(host: HTMLElement, file: TFile, source: string): boolean {
    const body = host.querySelector<HTMLElement>('.library-playlist-header');
    if (!body || typeof source !== 'string') return false;
    try {return owners.get(body)?.(file, source) === true;}
    catch {return false;}
}
