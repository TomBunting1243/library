import {App} from 'obsidian';
type RuntimeManifest = {id?: unknown; plugin_runtime?: {files?: Record<string,unknown>}};
type Digest = {mtime: number; size: number; hash: string};
/** An unchanged stat can reuse a verified digest within the same plugin load. */
export interface DigestCache {get(name: string): Digest | null; set(name: string, digest: Digest): void;}
const KEY = 'jack-library-runtime-digests';
/** Each load verifies both files. An update can preserve the previous size and mtime.
 * The device record avoids identical storage writes and remains readable by older versions. */
export function digestCache(app: App): DigestCache {
    const verified = new Map<string, Digest>();
    const read = (): Record<string, Digest> => {const value: unknown = app.loadLocalStorage(KEY); return value && typeof value === 'object' ? value as Record<string, Digest> : {};};
    return {
        get: name => verified.get(name) ?? null,
        set: (name, digest) => {
            const records = read(), old = records[name];
            if (old?.mtime !== digest.mtime || old.size !== digest.size || old.hash !== digest.hash) {
                app.saveLocalStorage(KEY, {...records, [name]: digest});
            }
            verified.set(name, digest);
        },
    };
}
export async function verifyRuntime(app: App, digest: (bytes: Uint8Array<ArrayBuffer>) => Promise<string> = async bytes => {
    const hash = await window.crypto.subtle.digest('SHA-256', bytes);
    return Array.from(new Uint8Array(hash),value => value.toString(16).padStart(2,'0')).join('');
}, cache?: DigestCache) {
    const root = `${app.vault.configDir}/plugins/jack-library`;
    try {
        const manifest = JSON.parse(await app.vault.adapter.read(`${root}/manifest.json`)) as RuntimeManifest;
        if (manifest.id !== 'jack-library') return false;
        const names = ['main.js','styles.css'];
        const expected = names.map(name => manifest.plugin_runtime?.files?.[name]);
        if (expected.some(value => typeof value !== 'string' || !/^[a-f0-9]{64}$/u.test(value))) return false;
        // Keep the two file reads and digests in parallel.
        const matches = await Promise.all(names.map(async (name,index) => {
            const path = `${root}/${name}`, stat = cache ? await app.vault.adapter.stat(path) : null, known = stat && cache ? cache.get(name) : null;
            // Only a successful proof may use the stat shortcut. A rejected digest can outlive a Sync repair whose
            // replacement kept the same mtime and size, so it must be checked against the bytes again.
            // A digest from a previous load is never in this cache.
            if (stat && known && known.mtime === stat.mtime && known.size === stat.size && known.hash === expected[index]) return true;
            // Hash the installed bytes directly. A decode/encode round trip can hide invalid UTF-8.
            // A failed binary read must fail verification, even if the text is still readable.
            const adapter = app.vault.adapter;
            const bytes = typeof adapter.readBinary === 'function'
                ? new Uint8Array(await adapter.readBinary(path))
                : new TextEncoder().encode(await adapter.read(path));
            const actual = await digest(bytes);
            if (actual === expected[index] && stat && cache) cache.set(name, {mtime: stat.mtime, size: stat.size, hash: actual});
            return actual === expected[index];
        }));
        return matches.every(Boolean);
    } catch { return false; }
}
