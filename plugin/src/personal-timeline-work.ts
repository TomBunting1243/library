import type {App, CachedMetadata, TFile, TFolder} from 'obsidian';

// Match the index's 8 ms work slices. Even on a coarse clock, give input
// a turn before inspecting a whole large collection. Never wait for a frame
// (an obscured renderer may have none), or depend on a microtask for yielding.
export function timelineWork(win: Window, signal: AbortSignal) {
    let since = performance.now(), visited = 0;
    return {
        due: () => ++visited >= 256 || performance.now() - since >= 8,
        async pause() {
            if (signal.aborted) return false;
            // A boosted chain of scheduler.yield continuations can still run
            // across multiple animation frames during the return transition.
            await new Promise<void>(resolve => {
                let timer: number | undefined, channel: MessageChannel | undefined;
                const finish = () => {
                    if (timer !== undefined) win.clearTimeout(timer);
                    channel?.port1.close();
                    channel?.port2.close();
                    signal.removeEventListener('abort', finish);
                    resolve();
                };
                signal.addEventListener('abort', finish, {once: true});
                if (typeof MessageChannel === 'undefined') {timer = win.setTimeout(finish, 0); return;}
                channel = new MessageChannel();
                channel.port1.onmessage = finish;
                channel.port2.postMessage(null);
            });
            since = performance.now();
            visited = 0;
            return !signal.aborted;
        }
    };
}

// A change can precede its event. Keep one set of guards with the result,
// including TV children. Check the same evidence after the last yield so a
// change behind the cursor cannot silently replace an earlier title.
export function timelinePins({vault, metadataCache}: App) {
    const files: Array<() => boolean> = [];
    const folders = new Map<TFolder, () => boolean>();
    const image = (cache: CachedMetadata | null) => JSON.stringify([cache?.frontmatter,
        cache?.headings?.map(({level, heading}) => [level, heading])]);
    return {
        pin(file: TFile, tv = false) {
            const {path, parent, stat: {ctime, mtime, size}} = file;
            const cache = metadataCache.getFileCache(file), stamp = image(cache);
            files.push(() => file.path === path && file.parent === parent && vault.getFileByPath(path) === file &&
                file.stat.ctime === ctime && file.stat.mtime === mtime && file.stat.size === size &&
                image(metadataCache.getFileCache(file)) === stamp);
            if (parent && !folders.has(parent)) {
                const folder = parent.path, children = tv ? parent.children.slice() : undefined;
                folders.set(parent, () => parent.path === folder && vault.getFolderByPath(folder) === parent &&
                    (!children || (parent.children.length === children.length && children.every((child, i) => parent.children[i] === child))));
            }
            return cache;
        },
        current: () => files.every(check => check()) && Array.from(folders.values()).every(check => check()),
    };
}
