import {beforeEach, describe, expect, it, vi} from 'vitest';
import {stringifyYaml, type TFile} from 'obsidian';
import {createMockApp} from './obsidian-mock';
import {BookProductionBridge} from '../src/production-bridge-book';
import {ProductionEdits} from '../src/production-edits';
import {splitMediaFrontmatter} from '../src/media-frontmatter';
import {googleBookUpdatePatch} from '../src/book-update-google';
import type {GoogleVolume} from '../src/providers/types';
import type {UpdateSheetPlan} from '../src/tv-sheets';

type Sheet = {load(): Promise<UpdateSheetPlan>; save(plan: UpdateSheetPlan): Promise<void>; checked(): Promise<void>; provider: string; close?: () => void};
const sheets = vi.hoisted(() => [] as Sheet[]);
vi.mock('../src/tv-sheets', () => ({TvUpdateSheet: class {
    constructor(_app: unknown, _title: string, load: Sheet['load'], save: Sheet['save'], provider: string, checked: Sheet['checked'], _edition?: unknown, close?: () => void) {
        sheets.push({load, save, checked, provider, close});
    }
    open() {}
}}));
const id = 'Edition_1', url = 'https://books.google.com/books?id=' + id;
const volume = (): GoogleVolume => ({source: 'googleBooks', id, sourceUrl: url, volumeInfo: {
    title: 'Catalog title', authors: ['Catalog Author'], publisher: 'Press', publishedDate:'2001-07-31', pageCount: 300,
    description:'Never persist this description.', imageLinks:{thumbnail:'https://books.google.com/cover-private'},
    industryIdentifiers:[{type:'ISBN_10',identifier:'0306406152'},{type:'ISBN_13',identifier:'9780306406157'}],
}});
function fixture(extra: Record<string, unknown>) {
    const h = createMockApp(), body = '\n## Review\nOnly my own prose.\n';
    const original = '---\n' + stringifyYaml({Type:'book',Title:'Private title',Author:'[[Private author]]',...extra}) + '---\n' + body;
    const file = h.addFile('Library/Books/Private.md', original) as unknown as TFile;
    h.raw.metadataCache.getFileCache = () => ({frontmatter:splitMediaFrontmatter(h.texts.get(file.path)!).fm});
    const ol = {document:vi.fn(),details:vi.fn(),isbn:vi.fn(),search:vi.fn()};
    const google = {configured:vi.fn(async () => true),volume:vi.fn(async (_id: string) => volume())};
    const notify = vi.fn();
    const bridge = new BookProductionBridge({app:h.app,edits:new ProductionEdits(h.app,notify),kindOf:()=>'book',
        openLibrary:ol,googleBooks:google,progressSheet:vi.fn(),finishSheet:vi.fn()});
    const open = () => bridge.actions({} as never).updateInfo!(file);
    function noOl() {for (const call of Object.values(ol)) expect(call).not.toHaveBeenCalled();}
    return {h, file, body, original, google, notify, open, noOl, ol};
}
beforeEach(() => {sheets.length = 0;});
describe('Update info: pinned Google edition', () => {
    it('sends only the exact saved ID; previews and saves only bibliographic fields, and supports exact Undo', async () => {
        const f = fixture({'Google Books ID':id,'Google Books URL':url,'ISBN 13':'9780306406157',Status:'Reading',Pages:200,'Current Page':150,Progress:75});
        await f.open(); const s = sheets[0], p = await s.load();
        expect(s.provider).toBe('Google Books'); expect(p.googleBooks).toEqual({id}); f.noOl();
        expect(f.google.volume.mock.calls).toEqual([[id]]); expect(f.h.writes).toEqual([]);
        expect(p.documents[0].content).not.toMatch(/Never persist|cover-private|Catalog Author|Catalog title|Open Library/i);
        await s.save(p);
        const after = await f.h.app.vault.read(f.file);
        expect(splitMediaFrontmatter(after)).toMatchObject({body:f.body, fm:{Pages:300,Progress:50,Title:'Private title',Author:'[[Private author]]',
            Publisher:'Press',release_date_type:'Publication date (edition)',release_date_source:url,'Release Date':'2001-07-31'}});
        await (f.notify.mock.calls[0][1] as () => Promise<void>)();
        expect(await f.h.app.vault.read(f.file)).toBe(f.original);
    });
    it.each([
        {field:'Google Books ID',raw:false},{field:'Google Books ID',raw:0},{field:'Google Books ID',raw:'not an id!'},
        {field:'Google Books ID',raw:['wrong']},{field:'Google Books URL',raw:'books.google.com/books?id=Edition_1'},
        {field:'URL',raw:'[Book]('+url+')'},{field:'URL',raw:'<'+url+'>'},{field:'URL',raw:'//books.google.com/books?id=Edition_1'},
        {field:'URL',raw:'www.googleapis.com/books/v1/volumes/Edition_1'},{field:'release_date_source',raw:['//books.google.com/books?id=Edition_1']},
        {field:'URL',raw:'https://books.googleapis.com/books/v1/volumes/Edition_1'},
        {field:'URL',raw:'[[https://books%2Egoogle.com/books?id=Edition_1|Private title]]'},
        {field:'URL',raw:'[Book](https://%62ooks.google.com/books?id=Edition_1)'},
        {field:'release_date_source',raw:'//books%2egoogle.com/books?id=Edition_1'},
        {field:'URL',raw:'https://www%2Egoogleapis.com/books/v1/volumes/Edition_1'},
        {field:'URL',raw:'https://www.googleapis.com/other/../books/v1/volumes/Edition_1'},
        {field:'release_date_source',raw:['[[https://books%2Egoogleapis.com/books/v1/volumes/Edition_1|Title]]']},

    ])('never sends private fields for invalid or ambiguous $field = $raw', async ({field,raw}) => {
        const f = fixture({[field]:raw});
        await expect(f.open()).rejects.toThrow(/source|propert/i);
        expect(f.google.configured).not.toHaveBeenCalled(); expect(f.google.volume).not.toHaveBeenCalled(); f.noOl(); expect(f.h.writes).toEqual([]);
    });
    it('blocks conflicting explicit providers before requests', async () => {
        const f = fixture({'Google Books URL':url,'Open Library Key':'/books/OL1M'});
        await expect(f.open()).rejects.toThrow(/source|propert/i);
        expect(f.google.configured).not.toHaveBeenCalled(); f.noOl();
    });
    it('preserves an explicitly Open Library-owned edition with a retired Google ID', async () => {
        const f = fixture({'Google Books ID':17,'Open Library Key':'/books/OL1M'});
        f.ol.document.mockResolvedValue({key:'/books/OL1M',title:'Open Library edition'});
        await f.open(); await sheets[0].load();
        expect(sheets[0].provider).toBe('Open Library'); expect(f.ol.document).toHaveBeenCalledWith('/books/OL1M'); expect(f.google.configured).not.toHaveBeenCalled();
    });
    it.each(['missing','credentials','404','429','wrong ID','wrong ISBN','missing ISBN','checksum'] as const)('does not fall back on %s', async why => {
        const f = fixture({'Google Books ID':id,'ISBN 10':'0306406152'});
        if (why === 'missing') f.google.configured.mockResolvedValue(false);
        else if (why === 'credentials') f.google.configured.mockRejectedValue(Error('secret'));
        else if (why === '404' || why === '429') f.google.volume.mockRejectedValue(new Error(why));
        else {
            const v = volume();
            if (why === 'wrong ID') v.id = 'Another';
            else v.volumeInfo.industryIdentifiers = why === 'missing ISBN' ? [] : [{type:'ISBN_13',identifier:why === 'checksum' ? '9780306406158' : '9780140327243'}];
            f.google.volume.mockResolvedValue(v);
        }
        await f.open(); await expect(sheets[0].load()).rejects.toThrow();
        if (why === 'missing' || why === 'credentials') expect(f.google.volume).not.toHaveBeenCalled();
        f.noOl(); expect(f.h.writes).toEqual([]);
    });
    it.each(['dismissed', 'edited'])('does not even send the volume ID when the review is %s during key lookup', async why => {
        const f = fixture({'Google Books ID':id});
        await f.open();
        f.google.configured.mockImplementationOnce(async () => {
            if (why === 'dismissed') sheets[0].close!(); else f.h.texts.set(f.file.path, f.original + 'changed');
            return true;
        });
        await expect(sheets[0].load()).rejects.toThrow(/reopen/i);
        expect(f.google.volume).not.toHaveBeenCalled(); f.noOl(); expect(f.h.writes).toHaveLength(0);
    });
    it('rejects edits to the note during lookup without overwriting user text', async () => {
        const f = fixture({'Google Books ID':id});
        f.google.volume.mockImplementationOnce(async () => {f.h.texts.set(f.file.path,f.original+'User edit');return volume();});
        await f.open(); await expect(sheets[0].load()).rejects.toThrow(/reopen/i);
        expect(f.h.writes).toHaveLength(0); f.noOl();
    });
    it('protects work-level and unattributed dates, and rejects incompatible page counts', () => {
        for (const fm of [{'Release Date':'1940',release_date_type:'First published'},{'Release Date':'1940',release_date_source:'user'}]) {
            const {patch}=googleBookUpdatePatch(fm,volume(),'');
            expect(patch).not.toHaveProperty('Release Date'); expect(patch).not.toHaveProperty('Publish Year');
        }
        expect(()=>googleBookUpdatePatch({'Current Page':301,Pages:350},volume(),'')).toThrow(/Current Page/);
    });
});
