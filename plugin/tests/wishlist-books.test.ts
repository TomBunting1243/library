import type {TFile} from 'obsidian';
import {afterEach, describe, expect, it, vi} from 'vitest';
import {assertBookMove, renderBook, updateBookProgress} from '../src/media-add-writer-core';
import {withoutBom} from '../src/note-bom';
import {splitMediaFrontmatter} from '../src/media-frontmatter';
import {BookProductionBridge} from '../src/production-bridge-book';
import {ProductionEdits} from '../src/production-edits';
import {bindWishlist} from '../src/wishlist';
import {clearRecentChanges, recentChanges, undoRecent} from '../src/undo-toast';
import {createMockApp, installObsidianDom, MarkdownView, TFolder} from './obsidian-mock';

vi.mock('obsidian', async load => ({
    ...await load<typeof import('./obsidian-mock')>(),
    Notice: class {
        containerEl = document.body.appendChild(document.createElement('div'));
        messageEl = this.containerEl.appendChild(document.createElement('div'));
        hide() {this.containerEl.remove();}
    },
}));
installObsidianDom();
const cleanups: Array<() => void> = [];
afterEach(() => {
    for (const clean of cleanups.splice(0)) clean();
    clearRecentChanges();
    vi.restoreAllMocks();
    document.body.replaceChildren();
});
const today = '2026-01-12';
const original = ['\uFEFF---','Type: book','Title: Arrival','Status: Reading','status: Reading',
    'aliases: [Alternate]', 'tags: [Status/Reading, Status/Loaned, Local]', 'Pages: 200',
    'Current Page: 50','Progress: 25','Date Started: 2025-09-10','Date Completed: 2024-12-12',
    'Rating: A', 'custom: "keep" # exact', '---', '## Notes', '', 'My words.  ', ''].join('\r\n');
const held = original.replaceAll('Reading','Wishlist');
function fixture(before = original, scoped = true, stock = false, nested = false) {
    const h = createMockApp();
    const root = scoped && !stock ? 'Shelves/Fiction' : 'Library/Books';
    let revision = 1;
    h.files.set(root, new TFolder(root));
    const parent = nested ? root + '/Deep' : root;
    if (nested) h.files.set(parent, new TFolder(parent));
    const file = h.addFile(parent + '/Arrival.md', before) as unknown as TFile;
    Object.assign(h.raw.vault, {configDir: '.obsidian',
        getFolderByPath: (path: string) => h.files.get(path) ?? null,
        readBinary: async (target: TFile) => new TextEncoder().encode(await h.raw.vault.adapter.read(target.path)).buffer,
    });
    const content = () => h.texts.get(file.path)!;
    h.raw.metadataCache.getFileCache = () => ({frontmatter: splitMediaFrontmatter(content()).fm});
    const finishSheet = vi.fn();
    const actions = new BookProductionBridge({app: h.app, edits: new ProductionEdits(h.app, vi.fn()), typed: () => true,
        kindOf: () => 'book', progressSheet: vi.fn(), finishSheet,
        bookFolder: scoped ? {readSelection: () => ({selection: stock ? undefined : {version: 1, paths: {book: root}}, revision}), alive: () => true} : undefined,
        openLibrary: {details: vi.fn(), search: vi.fn(), document: vi.fn(), isbn: vi.fn()},
    }).actions({} as never, file);
    let enabled = false;
    const bind = () => {
        const release = bindWishlist(h.app, () => enabled);
        cleanups.push(release);
        return release;
    };
    cleanups.push(() => ProductionEdits.dispose(h.app));
    return {...h, content, file, finishSheet, bind, reselect: () => {revision++;}, toggle: (value: boolean) => {enabled = value;},
        set: (status: string) => actions.setStatus(file, status)};
}

describe('Wishlist on books', () => {
    it('renders an unstarted title without adding any dates of activity or tags', () => {
        const {content} = renderBook({id:'', manual:true, title:'Arrival', authors:[]}, 'Wishlist', {date:today, grade:'A'}, today, []);
        const {fm} = splitMediaFrontmatter(content);
        expect(fm.Status).toBe('Wishlist');
        for (const key of ['Date Started','Date Completed','Rating','Progress','Queue Position','tags','Wishlist']) expect(fm).not.toHaveProperty(key);
    });
    it('refuses an ambiguous old start before any progress or status change', () => {
        const ambiguous = held.replace('2025-09-10','2024-09-10');
        expect(() => assertBookMove(ambiguous, 'Reading', today)).toThrow(/Rereads/u);
        expect(() => updateBookProgress(withoutBom(ambiguous), {page:60, date:today}, today)).toThrow(/Rereads/u);
    });
    it.each([true, false])('keeps history and restores exact bytes with Wishlist off, scoped = %s', async scoped => {
        const f = fixture(original, scoped);
        await expect(f.set('Wishlist')).rejects.toThrow(/Wishlist is off/u);
        expect(f.writes).toEqual([]);
        f.bind();
        f.toggle(true);
        const undo = await f.set('Wishlist') as () => Promise<void>;
        expect(splitMediaFrontmatter(f.content())).toEqual(splitMediaFrontmatter(held));
        expect(f.content()).toContain('custom: "keep" # exact\r\n');
        f.toggle(false);
        if (scoped) await undoRecent(recentChanges()[0].id);
        else await undo();
        expect(f.content()).toBe(original);
    });
    it('preserves an existing lowercase status without a write, then permits moving out and Undo', async () => {
        const before = held.replace('Status: Wishlist\r\n','');
        const f = fixture(before);
        await f.set('Wishlist');
        expect(f.writes).toEqual([]);
        await f.set('Reading');
        expect(splitMediaFrontmatter(f.content())).toEqual(splitMediaFrontmatter(original));
        await undoRecent(recentChanges()[0].id);
        expect(f.content()).toBe(before);
    });
    it.each(['type: project', 'jack_preview_of: Other', 'status: Queue'])('rejects ambiguous book metadata (%s)', async marker => {
        const before = original.replace('status: Reading', marker);
        const f = fixture(before);
        f.bind();
        f.toggle(true);
        await expect(f.set('Wishlist')).rejects.toThrow();
        expect(f.writes).toEqual([]);
        expect(f.content()).toBe(before);
    });
    it('does not undo over a newer edit after Wishlist is disabled', async () => {
        const f = fixture();
        f.bind();
        f.toggle(true);
        const undo = await f.set('Wishlist') as () => Promise<void>;
        f.toggle(false);
        const newer = f.content() + 'Later edit.';
        f.texts.set(f.file.path, newer);
        await expect(undo()).rejects.toThrow();
        expect(f.content()).toBe(newer);
        expect(f.writes).toHaveLength(1);
    });
    it('refuses to restore a finish that predates the paused read', async () => {
        const f = fixture(held);
        await expect(f.set('Completed')).rejects.toThrow(/resume Reading/u);
        expect(f.finishSheet).not.toHaveBeenCalled();
        expect(f.writes).toEqual([]);
    });
    it.each([true, false])('restores the recorded finish with no new reading or lost dates, scoped = %s', async scoped => {
        const before = held.replace('2025-09-10','2024-09-10');
        const f = fixture(before, scoped);
        const undo = await f.set('Completed') as () => Promise<void>;
        expect(f.finishSheet).not.toHaveBeenCalled();
        expect(splitMediaFrontmatter(f.content())).toEqual(splitMediaFrontmatter(before.replaceAll('Wishlist','Completed')));
        await undo();
        expect(f.content()).toBe(before);
    });
    it.each([true, false])('checks the live preference inside the write callback, scoped = %s', async scoped => {
        const f = fixture(original, scoped);
        f.bind();
        f.toggle(true);
        const process = f.app.vault.process.bind(f.app.vault);
        const attempted = vi.spyOn(f.app.vault, 'process').mockImplementation((file, transform) => {
            f.toggle(false);
            return process(file, transform);
        });
        await expect(f.set('Wishlist')).rejects.toThrow(/Wishlist is off/u);
        expect(attempted).toHaveBeenCalledOnce();
        expect(f.writes).toEqual([]);
        expect(f.content()).toBe(original);
        expect(recentChanges()).toEqual([]);
    });
    it('refuses a retained choice when the next binding has Wishlist off', async () => {
        const f = fixture();
        const close = f.bind();
        f.toggle(true);
        close();
        f.toggle(false);
        f.bind();
        await expect(f.set('Wishlist')).rejects.toThrow(/Wishlist is off/u);
        expect(f.writes).toEqual([]);
    });
});

const marked = original + '## Highlights\r\n' + Array.from({length:340}, (_, i) => `> ${i}: Two � marks 🪐 �.  \r\n`).join('')
    + Array.from({length:8}, (_, i) => `Authored note ${i}\r\n`).join('') + '\r\n  ';


describe('selected Book with valid UTF-8 replacement characters in the body', () => {
    it.each(['Index','Queue','Backlog','Wishlist'].flatMap(status => [true,false].map(stock => ({status,stock}))))('sets $status in nested Books (default=$stock) with exact body and Undo', async ({status,stock}) => {
        const f = fixture(marked, true, stock, true);
        f.addFile(f.file.parent!.path + '/Another.md', '---\nType: book\nStatus: Queue\nQueue Position: 7\n---\nother');
        f.bind(); f.toggle(true);
        const undo = await f.set(status) as () => Promise<void>;
        const pre = splitMediaFrontmatter(marked), post = splitMediaFrontmatter(f.content());
        expect(post.fm.Status).toBe(status);
        expect(post.fm.status).toBe(status);
        if (status === 'Queue') expect(post.fm['Queue Position']).toBe(8);
        const allowed = new Set(['Status','status','tags','Queue Position']);
        const other = (fm: Record<string,unknown>) => Object.fromEntries(Object.entries(fm).filter(([k]) => !allowed.has(k)));
        expect(other(post.fm)).toEqual(other(pre.fm));
        expect(new TextEncoder().encode(post.body)).toEqual(new TextEncoder().encode(pre.body));
        expect(f.content()).toContain('custom: "keep" # exact\r\n');
        expect(f.content()).toMatch(/^\uFEFF---\r\n/u);
        await undo();
        expect(f.content()).toBe(marked);
    });
    it.each(['extra: "escaped \\uFFFD"','extra: �','jack_preview_of: Other','type: project','extra: &label value','qUEue_poSition: 5','Queue Position: [7]','status : Queue','\"bad\\uFFFDkey\": 2','extra: 1\r\nextra: 2'])('refuses ambiguous Properties: %s', async prop => {
        const f = fixture(marked.replace('Type: book','Type: book\r\n' + prop));
        await expect(f.set('Index')).rejects.toThrow();
        expect(f.writes).toEqual([]);
    });
    it.each(['Index','Queue'])('writes a missing status explicitly: %s', async status => {
        const legacy = marked.replace('Status: Reading\r\nstatus: Reading\r\n', '').replace('Status/Reading, ', '');
        const f = fixture(legacy);
        const undo = await f.set(status) as () => Promise<void>;
        expect(splitMediaFrontmatter(f.content()).fm.Status).toBe(status);
        await undo();
        expect(f.content()).toBe(legacy);
    });
    it.each(['--- ', '---\u2028', '---\t'])('refuses an ambiguous Properties delimiter (%j)', async bad => {
        const f = fixture(marked.replace('---\r\n## Notes', bad + '\r\n---\r\n## Notes'));
        await expect(f.set('Index')).rejects.toThrow();
        expect(f.writes).toEqual([]);
    });
    it('refuses malformed input bytes, without falling back to the text reader', async () => {
        const f = fixture(marked);
        vi.spyOn(f.app.vault,'readBinary').mockResolvedValue(Uint8Array.from([0xc3,0x28]).buffer);
        await expect(f.set('Index')).rejects.toThrow();
        expect(f.writes).toEqual([]);
    });
    it.each(['parent','handle','settings','stat','editor','body'])('does not publish across a stale %s in the write callback', async race => {
        const f = fixture(marked,true,false,true);
        const process = f.app.vault.process.bind(f.app.vault);
        vi.spyOn(f.app.vault,'process').mockImplementation((file, transform) => {
            if (race === 'parent') f.files.set(file.parent!.path, new TFolder(file.parent!.path));
            if (race === 'handle') f.addFile(file.path, marked);
            if (race === 'settings') f.reselect();
            if (race === 'stat') file.stat.mtime++;
            if (race === 'editor') Object.assign(f.raw.workspace,{getLeavesOfType:() => [{view:Object.assign(new MarkdownView(), {file,
                getMode:()=>'source', editor:{getValue:() => marked + 'draft'}})}]});
            if (race === 'body') f.texts.set(file.path, marked + 'newer');
            return process(file, transform);
        });
        await expect(f.set('Index')).rejects.toThrow();
        expect(f.writes).toEqual([]);
        expect(f.content()).toBe(race === 'body' ? marked + 'newer' : marked);
    });
    it('refuses Undo over an unsaved editor but can retry once the editor agrees', async () => {
        const f = fixture(marked);
        const undo = await f.set('Index') as () => Promise<void>;
        const clean = f.content();
        let editor = clean + 'draft';
        Object.assign(f.raw.workspace,{getLeavesOfType:() => [{view:Object.assign(new MarkdownView(), {file:f.file,
            getMode:()=>'source', editor:{getValue:() => editor}})}]});
        await expect(undo()).rejects.toThrow();
        expect(f.content()).toBe(clean);
        editor = clean;
        await undo();
        expect(f.content()).toBe(marked);
    });
    it.each([
        'title: Another', 'title: "Arrival "', 'author: First\r\nAuthors: [First]',
        'Readwise Book ID: 42\r\nreadwise_book_id: "42"', 'Google Books ID: book-a\r\ngoogle_books_id: book-b',
        'ISBN: true', 'openLibraryKey: OL1W', 'URL: [link]', 'aliases: [one, 2]',
    ])('refuses malformed or contradictory literal identity: %s', async property => {
        const f = fixture(marked.replace('aliases: [Alternate]', property.startsWith('aliases:') ? property : 'aliases: [Alternate]\r\n' + property));
        await expect(f.set('Backlog')).rejects.toThrow();
        expect(f.writes).toEqual([]);
    });
    it.each([
        ['Google Books ID: edition_a', 'Google Books URL: https://books.google.com/books?id=edition_b'],
        ['Google Books ID: edition_a', 'release_date_source: https://books.google.com/books?id=edition_b'],
        ['Google Books URL: https://books.google.com/books?id=edition_a', 'URL: https://books.google.com/books?id=edition_b'],
        ['Google Books ID: edition_a', 'Open Library URL: https://books.google.com/books/?id=edition_b'],
        ['Open Library Key: /works/OL1W', 'Google Books URL: https://openlibrary.org/works/OL2W'],
        ['Open Library Key: /works/OL1W', 'Open Library URL: https://openlibrary.org/works/OL2W'],
        ['Open Library Key: /books/OL1M', 'release_date_source: https://openlibrary.org/books/OL2M'],
    ])('rejects canonical same-provider contradiction in marked Properties: %s / %s', async (id, link) => {
        const original = marked.replace('aliases: [Alternate]', 'aliases: [Alternate]\r\n' + id + '\r\n' + link);
        const f = fixture(original);
        await expect(f.set('Index')).rejects.toThrow(/identity|properties/i); expect(f.writes).toEqual([]); expect(f.content()).toBe(original);
    });
    it.each([
        'Google Books URL: https://books.google.com/books?id=edition_a&id=edition_b',
        'Google Books URL: https://books.google.com/books/?id=edition_a&id=edition_b',
        'URL: https://www.books.google.com/books?id=edition_a&id=edition_b',
        'release_date_source: https://books.google.com/books?%69d=edition_a&id=edition_b',
        'Google Books ID: edition_a\r\nGoogle Books URL: https://books.google.com/books?id=edition_b&id=edition_b',
        'Google Books ID: edition_a\r\nGoogle Books URL: https://books.google.com/books/?id=edition_b&id=edition_b',
    ])('refuses conflicting duplicate id claims in known Google links: %s', async source => {
        const original = marked.replace('aliases: [Alternate]', 'aliases: [Alternate]\r\n' + source);
        const f = fixture(original);
        await expect(f.set('Index')).rejects.toThrow(/identity|properties/i);
        expect(f.writes).toEqual([]); expect(f.content()).toBe(original);
    });
    it.each([
        'Google Books ID: edition_a\r\nGoogle Books URL: https://books.google.com/books?id=edition_a&id=edition_a',
        'Google Books ID: edition_a\r\nGoogle Books URL: https://books.google.com/books/?id=edition_a&id=edition_a',
        'URL: https://example.org/books?id=edition_a&id=edition_b',
    ])('preserves noncontradictory or unrelated URL parameters: %s', async source => {
        const original = marked.replace('aliases: [Alternate]', 'aliases: [Alternate]\r\n' + source);
        const f = fixture(original), undo = await f.set('Index') as () => Promise<void>;
        expect(f.content()).toContain(source);
        await undo(); expect(f.content()).toBe(original);
    });
    it('allows complementary Open Library work and edition links and a retired Google ID', async () => {
        const sources = 'Google Books ID: legacy_a\r\nOpen Library Key: /works/OL1W\r\nOpen Library URL: https://openlibrary.org/works/OL1W\r\nrelease_date_source: https://openlibrary.org/books/OL2M\r\n';
        const original = marked.replace('aliases: [Alternate]', sources + 'aliases: [Alternate]');
        const f = fixture(original), undo = await f.set('Backlog') as () => Promise<void>;
        expect(f.content()).toContain(sources); await undo(); expect(f.content()).toBe(original);
    });
    it('retains literal identity spellings, source syntax and distinct data without rewriting them', async () => {
        const identity = 'title: Arrival\r\nauthor: ["[[A. Example]]"]\r\nAuthors: ["[[A. Example]]"] # untouched\r\nReadwise Book ID: "42"\r\nreadwise_book_id: "42"\r\n';
        const before = marked.replace('Status: Reading', identity + 'Status: Reading');
        const f = fixture(before);
        const undo = await f.set('Index') as () => Promise<void>;
        expect(f.content()).toContain(identity);
        await undo();
        expect(f.content()).toBe(before);
    });
    const queued = marked.replaceAll('Reading','Queue').replace('Status: Queue\r\n','Status: Queue\r\nQueue Position: 6\r\n');
    const peer = (rank: number) => '---\nType: book\nTitle: Peer\nStatus: Queue\nQueue Position: ' + rank + '\n---\n';
    it.each(['same-stat collision','same-stat higher tail','changed membership'])('rolls back exactly when a reservation loses its proof after forward acknowledgment: %s', async race => {
        const f = fixture(marked), other = f.addFile(f.file.parent!.path + '/Peer.md', peer(7));
        const write = f.app.vault.process.bind(f.app.vault);
        let calls = 0;
        vi.spyOn(f.app.vault,'process').mockImplementation(async (file, fn) => {
            const result = await write(file, fn);
            if (++calls === 1) {
                if (race === 'changed membership') f.addFile(f.file.parent!.path + '/New.md',peer(1));
                else f.texts.set(other.path, peer(race === 'same-stat collision' ? 8 : 9)); // bytes changed with no reported stat change
            }
            return result;
        });
        await expect(f.set('Queue')).rejects.toThrow();
        expect(f.content()).toBe(marked);
        expect(f.writes.map(w => w.path)).toEqual([f.file.path, f.file.path]);
        expect(f.texts.get(other.path)).toBe(peer(race === 'changed membership' ? 7 : race === 'same-stat collision' ? 8 : 9));
    });
    it('refuses a preexisting Queue Undo collision but allows unrelated peer changes and a retry', async () => {
        const f = fixture(queued);
        const undo = await f.set('Index') as (() => Promise<void>) & {preflight(): Promise<void>};
        const other = f.addFile(f.file.parent!.path + '/Peer.md', peer(6));
        await expect(undo.preflight()).rejects.toThrow();
        await expect(undo()).rejects.toMatchObject({retryableUndo:true});
        expect(f.writes).toHaveLength(1);
        f.texts.set(other.path, peer(8));
        await undo();
        expect(f.content()).toBe(queued);
    });
    it.each(['collision', 'different rank', 'unconfirmed compensation', 'unreadable peer'])('checks rank after Undo acknowledgment: %s', async condition => {
        const f = fixture(queued), other = f.addFile(f.file.parent!.path + '/Peer.md',peer(8));
        const undo = await f.set('Index') as (() => Promise<void>) & {recoveryState(): string};
        const saved = f.content(), write = f.app.vault.process.bind(f.app.vault);
        let count = 0;
        vi.spyOn(f.app.vault,'process').mockImplementation(async (file, fn) => {
            const result = await write(file,fn);
            file.stat.mtime++;
            if (++count === 1) f.texts.set(other.path, condition === 'unreadable peer' ? '---\nType: book\nStatus: [\n---\n' : peer(condition === 'different rank' ? 9 : 6));
            if (count === 2 && condition === 'unconfirmed compensation') throw Error('lost acknowledgment');
            return result;
        });
        if (condition === 'different rank') {
            await undo();
            expect(f.content()).toBe(queued);
            expect(count).toBe(1);
        } else if (condition === 'collision') {
            await expect(undo()).rejects.toMatchObject({retryableUndo:true});
            expect(f.content()).toBe(saved);
            expect(undo.recoveryState()).toBe('current');
            f.texts.set(other.path,peer(8));
            await undo();
            expect(f.content()).toBe(queued);
        } else {
            await expect(undo()).rejects.toMatchObject({hasPartialWrites:true, uncertainPaths:[f.file.path]});
            expect(undo.recoveryState()).toBe('unconfirmed');
            expect(count).toBe(condition === 'unreadable peer' ? 1 : 2);
        }
    });
    it.each(['"**Queue**"', '"**QueuE**"', "'\"Queue\"'"])('choosing Queue on a formatted current status %s preserves its rank', async spelling => {
        const original = queued.replaceAll('tatus: Queue\r\n', 'tatus: ' + spelling + '\r\n');
        const f = fixture(original), other = f.addFile(f.file.parent!.path + '/Peer.md',peer(8));
        const undo = await f.set('Queue') as () => Promise<void>;
        expect(f.content()).toContain('Queue Position: 6\r\n');
        expect(f.texts.get(other.path)).toBe(peer(8));
        await undo(); expect(f.content()).toBe(original); expect(f.texts.get(other.path)).toBe(peer(8));
    });
    it('refuses normalization of a pre-existing duplicate Queue rank before writing, but permits leaving Queue', async () => {
        const original = queued.replaceAll('tatus: Queue\r\n', 'tatus: "**Queue**"\r\n');
        const f = fixture(original), other = f.addFile(f.file.parent!.path + '/Peer.md',peer(6));
        await expect(f.set('Queue')).rejects.toThrow(/another Book now uses that Queue position/i);
        expect(f.writes).toEqual([]); expect(f.content()).toBe(original); expect(f.texts.get(other.path)).toBe(peer(6));
        await f.set('Index');
        expect(f.content()).not.toContain('Queue Position:');
        expect(f.texts.get(other.path)).toBe(peer(6));
    });
    it.each(['before Undo', 'after acknowledgment'] as const)('protects the exact formatted Queue rank from collision %s and permits a later retry', async when => {
        // These spellings qualify for the allocator but are not literally "Queue".
        const spelling = when === 'before Undo' ? '"**QueuE**"' : "'\"Queue\"'";
        const original = queued.replaceAll('tatus: Queue\r\n', 'tatus: ' + spelling + '\r\n');
        const f = fixture(original), other = f.addFile(f.file.parent!.path + '/Peer.md', peer(8));
        const undo = await f.set('Index') as (() => Promise<void>) & {preflight(): Promise<void>; recoveryState(): string};
        const held = f.content();
        if (when === 'before Undo') {
            f.texts.set(other.path, peer(6)); await expect(undo.preflight()).rejects.toThrow();
        } else {
            const write = f.app.vault.process.bind(f.app.vault);
            vi.spyOn(f.app.vault, 'process').mockImplementationOnce(async (file, transform) => {
                const result = await write(file, transform); file.stat.mtime++; f.texts.set(other.path, peer(6)); return result;
            });
        }
        await expect(undo()).rejects.toMatchObject({retryableUndo: true});
        expect(undo.recoveryState()).toBe('current'); expect(f.content()).toBe(held);
        expect(f.texts.get(other.path)).toBe(peer(6)); // Never "fix" the peer.
        f.texts.set(other.path, peer(8)); await undo();
        expect(f.content()).toBe(original); expect(f.texts.get(other.path)).toBe(peer(8));
    });
    it('does not impose Queue uniqueness on Backlog positions', async () => {
        const before = marked.replaceAll('Reading','Backlog').replace('Status: Backlog\r\n','Status: Backlog\r\nBacklog Position: 6\r\n');
        const f = fixture(before), undo = await f.set('Index') as () => Promise<void>;
        f.addFile(f.file.parent!.path + '/Peer.md',peer(6).replaceAll('Queue','Backlog'));
        await undo();
        expect(f.content()).toBe(before);
    });
    it('rejects unknown destinations and refuses to relax an arbitrary replacement', async () => {
        const f = fixture(marked);
        await expect(f.set('Made up')).rejects.toThrow();
        const {replaceScopedBook} = await import('../src/book-folder-replacement');
        const {captureBookFolderScope} = await import('../src/book-folder-scope');
        const scope = captureBookFolderScope(f.app.vault,() => ({selection:{version:1, paths:{book:'Shelves/Fiction'}},revision:1}));
        for (const after of [marked.replace('Type: book','Type: movie'), marked + 'oops', marked + '\uD800']) {
            await expect(replaceScopedBook(f.app,scope,{file:f.file,path:f.file.path,before:marked,after},()=>true)).rejects.toThrow();
        }
        expect(f.writes).toEqual([]);
    });
    it.each(['Reading','Completed'])('keeps %s history writers strict', async status => {
        const f = fixture(marked);
        await expect(f.set(status)).rejects.toThrow();
        expect(f.writes).toEqual([]);
    });
});
