import {describe, expect, it, vi} from 'vitest';
import {createHash} from 'node:crypto';
import type {App} from 'obsidian';
import {digestCache, verifyRuntime} from '../src/runtime-proof';

describe('Library package verification across plugin loads', () => {
    it.each(['main.js', 'styles.css'])('hashes the original %s bytes even if a text read would hide the change', async name => {
        const original = new TextEncoder().encode('/* café \uFFFD */');
        const changed = original.slice();
        // An invalid UTF-8 sequence that decodes to the same single replacement character.
        changed[changed.indexOf(0xef)] = 0xf1;
        expect(new TextDecoder().decode(changed)).toBe(new TextDecoder().decode(original));
        const hash = (input: Uint8Array) => createHash('sha256').update(input).digest('hex');
        const files = {'main.js': hash(original), 'styles.css': hash(original)};
        const read = vi.fn(async (path: string) => path.endsWith('/manifest.json')
            ? JSON.stringify({id: 'jack-library', plugin_runtime: {files}})
            : new TextDecoder().decode(original));
        const readBinary = vi.fn(async (_path: string) => original.buffer);
        const saved = new Map<string, unknown>();
        const app = {
            vault: {configDir: 'config', adapter: {read, readBinary, stat: async () => ({mtime: 2, size: original.length})}},
            loadLocalStorage: (key: string) => saved.get(key),
            saveLocalStorage: (key: string, value: unknown) => saved.set(key, value),
        } as unknown as App;
        const start = () => verifyRuntime(app, async bytes => hash(bytes), digestCache(app));
        expect(await start()).toBe(true);
        readBinary.mockImplementation(async path => path.endsWith('/' + name) ? changed.buffer : original.buffer);
        expect(await start()).toBe(false);
        readBinary.mockImplementation(async path => {
            if (path.endsWith('/' + name)) throw new Error('File unavailable');
            return original.buffer;
        });
        expect(await start()).toBe(false);
        readBinary.mockResolvedValue(original.buffer);
        expect(await start()).toBe(true);
        expect(read.mock.calls.flat()).toEqual(Array(4).fill('config/plugins/jack-library/manifest.json'));
        for (const asset of Object.keys(files)) {
            expect(readBinary.mock.calls.flat().filter(p => p === 'config/plugins/jack-library/' + asset)).toHaveLength(4);
        }
    });
    it.each(['main.js', 'styles.css'])('checks %s again after a same-size replacement with preserved timestamps', async name => {
        const bytes: Record<string, string> = {'main.js': 'original', 'styles.css': 'original'};
        const files = {'main.js': 'a'.repeat(64), 'styles.css': 'a'.repeat(64)};
        const local = new Map<string, unknown>();
        const save = vi.fn((key: string, data: unknown) => local.set(key, data));
        const read = vi.fn(async (path: string) => {
            const file = path.split('/').pop()!;
            if (file === 'manifest.json') return JSON.stringify({id: 'jack-library', plugin_runtime: {files}});
            if (!Object.hasOwn(bytes, file)) throw new Error('Unexpected file');
            return bytes[file];
        });
        const app = {
            vault: {configDir: '.obsidian', adapter: {read, stat: async () => ({type: 'file', mtime: 3, size: 8})}},
            loadLocalStorage: (key: string) => local.get(key) ?? null,
            saveLocalStorage: save,
        } as unknown as App;
        const digest = vi.fn(async (b: Uint8Array) => new TextDecoder().decode(b) === 'original' ? files['main.js'] : 'b'.repeat(64));
        const launch = () => verifyRuntime(app, digest, digestCache(app));
        expect(await launch()).toBe(true);
        expect(save).toHaveBeenCalledTimes(2);
        bytes[name] = 'modified';
        expect(await launch()).toBe(false);
        expect(save).toHaveBeenCalledTimes(2);
        bytes[name] = 'original';
        expect(await launch()).toBe(true);
        expect(digest).toHaveBeenCalledTimes(6);
        expect(save).toHaveBeenCalledTimes(2);
        expect(read).toHaveBeenCalledTimes(9);
    });
});
