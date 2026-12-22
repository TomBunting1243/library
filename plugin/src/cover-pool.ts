


const pool = new Map<string, HTMLImageElement>(), LIMIT = 512;
/** Appends to `parent` the cover image for `url`: the kept one when it is loaded and on no card, else a new one. */
export function coverImage(parent: HTMLElement, url: string, onError: () => void, eager = false): HTMLImageElement {
    const kept = pool.get(url);
    pool.delete(url);
    if (kept && !kept.isConnected && kept.ownerDocument === parent.ownerDocument && kept.complete && kept.naturalWidth > 0) {kept.onerror = onError; pool.set(url, kept); parent.append(kept); return kept;}
    const img = parent.createEl('img');

    img.loading = eager ? 'eager' : 'lazy'; if (eager) img.setAttribute('fetchpriority', 'low');
    img.decoding = 'async'; img.alt = ''; img.src = url; img.onerror = onError;
    pool.set(url, img);
    if (pool.size > LIMIT) pool.delete(pool.keys().next().value!);
    return img;
}
