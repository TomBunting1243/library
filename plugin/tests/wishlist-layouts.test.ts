import {expect, it, vi} from 'vitest';
import type LibraryPlugin from '../src/main';
import {previewBatch} from '../src/document-batch';
import {bindWishlist} from '../src/wishlist';
import {bindDocumentDefaults} from '../src/document-defaults';
import {parseTemplate, stockTemplate, wrapWriting} from '../src/document-template';
import {exampleNote} from '../src/document-actions';
import {arrangeExisting, describeArrangement} from '../src/document-layout';
import {hubMarkdown} from '../src/hub-markdown';
import {hubDefinition} from '../src/library-nav';
import {createSetupPages, previewSetupPages} from '../src/setup-pages';
import {createMockApp} from './obsidian-mock';

vi.mock('../src/undo-toast', async original => ({
    ...await original<typeof import('../src/undo-toast')>(), undoToast: vi.fn(),
}));
const live = () => true;
const wish = '{{ block:wishlist }}';
function fixture() {
    const f = createMockApp();
    Object.assign(f.app.vault, {
        getAllLoadedFiles: () => [...f.files.values()],
        readBinary: async (file: {path: string}) => new TextEncoder().encode(f.texts.get(file.path)).buffer,
    });
    Object.assign(f.app.workspace, {iterateAllLeaves: vi.fn()});
    return {...f, create: (path:string) => createSetupPages(f.app, [path], live, live)};
}

for (const medium of ['book','game'] as const) {
    const kind = `${medium}-index` as const;
    const {hubNote:path, statuses} = hubDefinition(medium);
    const name = path.split('/').at(-1)!.slice(0,-3);
    it(`${medium} stock page follows the vault preference and leaves an existing page alone`, async () => {
        const f = fixture(), other = fixture();
        const off = stockTemplate(kind), on = stockTemplate(kind,true);
        expect(off).not.toContain(wish);
        expect(on).toContain('{{ block:backlog }}\n\n' + wish + '\n\n{{ block:index }}');
        const stop = bindWishlist(f.app,live);
        try {
            expect((await previewSetupPages(f.app,live)).find(row => row.path === path)?.status).toBe('ready');
            expect(f.writes).toEqual([]);
            expect(await f.create(path)).toEqual([{path,status:'created'}]);
            expect(await other.create(path)).toEqual([{path,status:'created'}]);
            expect(other.texts.get(path)).toBe(exampleNote(kind,off).content);
            const actual = f.texts.get(path)!;
            expect(actual).toBe(exampleNote(kind,on).content);
            expect(actual.match(/^## Wishlist$/gmu)).toHaveLength(1);
            expect(actual).toContain('"hubStatus":"Wishlist"');
            expect(actual).not.toContain('## Find');
            stop();
            const writes = f.writes.slice();
            expect(await f.create(path)).toEqual([{path,status:'existing'}]);
            expect(f.writes).toEqual(writes);
            expect(f.texts.get(path)).toBe(actual);
        } finally {stop();}
    });
    it(`${medium} adds a section only after explicit preview and Apply, then undoes after the switch turns off`, async () => {
        const f = fixture(), source = hubMarkdown(name,medium,statuses);
        const file = f.addFile(path,source);
        const owner = {app:f.app,runtimeReady:true,disposed:false} as unknown as LibraryPlugin;
        Object.assign(f.raw.metadataCache,{resolvedLinks:{}, getFileCache:()=>({frontmatter:{}})});
        Object.assign(f.raw.vault.adapter,{stat:async () => ({type:'file',...file.stat})});
        const process = f.raw.vault.process;
        vi.spyOn(f.raw.vault,'process').mockImplementation(async (target,fn) => {
            const value = await process(target,fn);
            target.stat.size = new TextEncoder().encode(value).length;
            target.stat.mtime++;
            return value;
        });
        const stop = bindWishlist(f.app,live);
        try {
            const plan = await previewBatch(owner,kind,[file] as never,stockTemplate(kind,true),live);
            expect(plan.rows[0]).toMatchObject({status:'ready',changes:['Place Wishlist']});
            expect(f.writes).toEqual([]);
            const result = await plan.apply();
            expect(result.rows[0].status).toBe('written');
            expect(f.texts.get(path)).toBe(hubMarkdown(name,medium,statuses,true));
            stop();
            const restored = await result.undo!();
            expect(restored.rows[0].status).toBe('undone');
            expect(f.texts.get(path)).toBe(source);
        } finally {stop();}
    });
    it(`${medium} refuses stale stock content before creating the file and picks up the new default on reload`, async () => {
        const f = fixture(), release = bindWishlist(f.app,live);
        const create = f.raw.vault.createFolder;
        vi.spyOn(f.raw.vault,'createFolder').mockImplementationOnce(async folder => {
            release();
            return create(folder);
        });
        try {
            expect(await f.create(path)).toEqual([{path,status:'failed',message:'The index layout changed. Check the template before creating the page.'}]);
            expect(f.texts.has(path)).toBe(false);
            expect(f.writes.every(w => w.operation === 'folder')).toBe(true);
            const reload = bindWishlist(f.app,() => false);
            try {
                expect(await f.create(path)).toEqual([{path,status:'created'}]);
                expect(f.texts.get(path)).not.toContain('## Wishlist');
            } finally {reload();}
        } finally {release();}
    });
    it.each([false,true])(`${medium} keeps an explicit saved layout even with the opposite preference (row %s)`, async include => {
        const f = fixture(), body = stockTemplate(kind,include).split('\n\n').reverse().join('\n\n');
        const template = {version:1 as const,revision:7,body};
        const release = bindDocumentDefaults(f.app,() => ({[kind]:template}));
        const stop = bindWishlist(f.app,() => !include);
        try {
            expect(await f.create(path)).toEqual([{path,status:'created'}]);
            expect(f.texts.get(path)).toBe(exampleNote(kind,body).content);
            expect(f.texts.get(path)!.includes('## Wishlist')).toBe(include);
            expect(template).toEqual({version:1,revision:7,body});
        } finally {stop();release();}
    });
    it(`${medium} previews one missing Wishlist and keeps an authored section intact`, () => {
        const draft = stockTemplate(kind,true), off = stockTemplate(kind);
        const source = hubMarkdown(name,medium,statuses).replaceAll('\n','\r\n');
        const after = arrangeExisting(kind,draft,source);
        expect(after).toBe(hubMarkdown(name,medium,statuses,true).replaceAll('\n','\r\n'));
        expect(describeArrangement(kind,draft,source,after).changes).toEqual(['Place Wishlist']);
        expect(arrangeExisting(kind,draft,after)).toBe(after);
        const authored = source.replace('## Index','## Wishlist\r\n\r\nMy personal list.\r\n\r\n## Index');
        expect(arrangeExisting(kind,draft,authored)).toBe(authored);
        expect(arrangeExisting(kind,off,authored)).toBe(authored);
    });
}

it('keeps existing Books template writing that already used a Wishlist heading', () => {
    const writing = wrapWriting('## Wishlist\n\nMy own section.');
    const draft = stockTemplate('book-index') + '\n\n' + writing;
    expect(parseTemplate('book-index',draft).at(-1)?.writing).toContain('My own section.');
    const content = exampleNote('book-index',draft).content;
    expect(content).not.toContain('"hubStatus":"Wishlist"');
    expect(() => parseTemplate('book-index',draft + '\n\n' + wish)).toThrow('different heading');
    const literal = stockTemplate('book-index') + '\n\n' + wrapWriting('## Wishlist\n\nI wrote {{ block:wishlist }} as an example.');
    expect(parseTemplate('book-index',literal).at(-1)?.writing).toContain('{{ block:wishlist }}');
    expect(arrangeExisting('book-index',stockTemplate('book-index',true),content)).toBe(content);
});
