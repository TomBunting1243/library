import {afterEach, describe, expect, it, vi} from 'vitest';
import type {App, TFile} from 'obsidian';
import {createMockApp, installObsidianDom} from './obsidian-mock';
vi.mock('../src/mobile-sheet', async importOriginal => ({...await importOriginal<typeof import('../src/mobile-sheet')>(), MobileModal: class {
    modalEl = document.createElement('div'); contentEl = document.createElement('div');
    open() {document.body.append(this.modalEl); this.onOpen();}
    close() {this.onClose(); this.modalEl.remove();} onOpen() {} onClose() {}
}}));
import {openBookProgressSheet} from '../src/book-sheets';
import {updateBookProgress, splitMedia, completeBook, rereadBook} from '../src/media-add-writer';
import {BookProductionBridge} from '../src/production-bridge-book';
import {MediaCreationWriter} from '../src/media-creation';
import {ProductionEdits} from '../src/production-edits';
import {noteDates} from '../src/header-dates';
installObsidianDom();
const today = '2026-11-01', path = 'Library/Books/Start fixture.md';
const log = '## Reading log\r\n\r\n| Date | Page | Note |\r\n| --- | --- | --- |\r\n| 2026-10-01 | 10 | My &#124; note |\r\n';
const content = (start = '') => '---\r\nType: book\r\nTitle: Start fixture\r\nStatus: Reading\r\nPages: 100\r\nCurrent Page: 20\r\nProgress: 20\r\n' + start + 'custom: "human" # keep\r\n---\r\n## Review\r\n\r\nHuman prose.  \r\n\r\n' + log + '\r\n## Highlights\r\n\r\n> Quote.  \r\n';
afterEach(() => {vi.useRealTimers(); vi.restoreAllMocks(); document.body.replaceChildren();});

type Row = {key: string; name: string; type: string; value: unknown; onChange: (value: string) => void};
type SheetSpec = {groups: Row[][]; onPrimary: () => void; primaryText: string};
function progressSheet(fields: Record<string, unknown>) {
    vi.useFakeTimers(); vi.setSystemTime(new Date(2026, 10, 1, 12));
    let spec!: SheetSpec; let cancel!: () => void;
    const setError = vi.fn(), setPrimary = vi.fn();
    const S = {finishModal: (_owner: unknown, _api: unknown, value: Record<string, unknown>) => {
        spec = value as unknown as SheetSpec; cancel = () => (_owner as {close(): void}).close();
        return {setError, setPrimary, show: vi.fn(), destroy: vi.fn(), settings: {}};
    }};
    const app = {metadataCache: {getFileCache: () => ({frontmatter: fields})}} as unknown as App;
    const result = openBookProgressSheet(app, S, {}, {basename: 'Book'} as TFile, {note: true});
    return {spec, result, setError, cancel: () => cancel(), started: () => spec.groups[0].find(row => row.key === 'started')!};
}

it.each([true,false])('keeps initial page focus inside the sheet document and respects early typing elsewhere (%s)',async move=>{
    const frame=document.body.appendChild(document.createElement('iframe')),doc=frame.contentDocument!;
    const timer=vi.spyOn(doc.defaultView!,'setTimeout');
    const input=doc.createElement('input'),note=doc.createElement('textarea');
    input.type='number';
    let close!:()=>void;
    const S={finishModal:(owner: {contentEl:HTMLElement; close:()=>void})=>{
        close=()=>owner.close();
        doc.body.append(owner.contentEl);
        owner.contentEl.append(input,note);
        return {setError:vi.fn(),setPrimary:vi.fn(),show:vi.fn(),destroy:vi.fn(),settings:{}};
    }};
    const result=openBookProgressSheet({} as App,S as unknown as Parameters<typeof openBookProgressSheet>[1],{}, {basename:'Book'} as TFile,{frontmatter:{Pages:125}});
    if(move)note.focus();
    await new Promise(resolve=>setTimeout(resolve,15));
    expect(doc.activeElement).toBe(move?note:input);
    expect(timer).toHaveBeenCalled();
    close();
    await expect(result).resolves.toBeNull();
});

describe('BOOK-START actual progress sheet handlers', () => {
    it.each([{}, {'Current Page': 20, Progress: 20}, {'Date Started': 'bad'}, {'Date Started': '2026-11-02'}])('starts blank without guessing and leaves untouched fields out of the result: %j', async fields => {
        const s = progressSheet({Pages: 100, ...fields});
        expect(s.spec.groups[0].map(row => [row.name, row.type])).toEqual([['Current page', 'number'], ['Started', 'date']]);
        expect(s.started().value).toBe('');
        s.spec.onPrimary(); expect(await s.result).not.toHaveProperty('started');
    });
    it('seeds a valid stored start without silently resubmitting it', async () => {
        const s = progressSheet({'Date Started': '2026-10-01'});
        expect(s.started().value).toBe('2026-10-01'); s.spec.onPrimary();
        expect(await s.result).not.toHaveProperty('started');
    });
    it.each(['2026-10-20', ''])('reports explicit replacement/clear %j separately from untouched', async started => {
        const s = progressSheet({'Current Page': 20, 'Date Started': 'malformed'});
        s.started().onChange(started); s.spec.onPrimary();
        expect(await s.result).toMatchObject({page: 20, started});
    });
    it('rejects invalid/future dates, stays open, and allows correction', async () => {
        const s = progressSheet({}); let closed = false; void s.result.then(() => {closed = true;});
        for (const started of ['2026-02-30', '2026-11-02']) {
            s.started().onChange(started);
            expect(s.setError).toHaveBeenLastCalledWith('Choose a date no later than today.');
            s.spec.onPrimary();
            expect(s.setError).toHaveBeenLastCalledWith('Choose a date no later than today.');
            await Promise.resolve(); expect(closed).toBe(false);
        }
        s.started().onChange('2026-10-01'); expect(s.setError).toHaveBeenLastCalledWith('');
        s.spec.onPrimary(); expect(await s.result).toMatchObject({started: '2026-10-01'});
    });
    it('picking a start then cancelling returns no draft', async () => {
        const s = progressSheet({}); s.started().onChange('2026-10-01');
        // Closing the actual sheet owner represents cancel; no Save handler runs.
        s.cancel(); expect(await s.result).toBeNull();
        expect(s.setError.mock.calls.every(([text]) => text === '')).toBe(true);
    });
});

describe('BOOK-START pure writer', () => {
    it('writes a chosen start and exactly one current-date progress row, with no backfill or inferred zero', () => {
        const before = content();
        const after = updateBookProgress(before, {page: 40, date: today, started: '2026-09-01'}, today);
        expect(splitMedia(after).fm).toMatchObject({'Date Started': '2026-09-01', 'Current Page': 40, Progress: 40});
        expect(after).toContain(log); expect(after).toContain('| 2026-11-01 | 40 |  |');
        expect(after).not.toContain('| 2026-09-01 |'); expect(after).not.toContain('| 2026-11-01 | 0 |');
        expect(after).toContain('custom: "human" # keep\r\n'); expect(after).toContain('Human prose.  \r\n');
    });
    it.each(['', 'Date Started: "malformed" # keep exact\r\n', 'Date Started: 2026-10-01\r\n'])('page-only leaves the start fact untouched: %j', line => {
        const after = updateBookProgress(content(line), {page: 0, date: today}, today);
        if (line) expect(after).toContain(line); else expect(splitMedia(after).fm).not.toHaveProperty('Date Started');
    });
    it.each(['Started', 'In Progress Started', 'StartedWatching'])('explicit clear cannot be resurrected from legacy alias %s', alias => {
        const before = content('Date Started: 2026-10-01\r\n' + alias + ': 2026-09-01\r\n');
        expect(splitMedia(updateBookProgress(before, {page: 40, date: today, started: ''}, today)).fm).not.toHaveProperty('Date Started');
    });
    it('explicit clear removes the key and page zero can accompany an explicit start', () => {
        expect(splitMedia(updateBookProgress(content('Date Started: bad\r\n'), {page: 0, date: today, started: ''}, today)).fm).not.toHaveProperty('Date Started');
        expect(splitMedia(updateBookProgress(content(), {page: 0, date: today, started: '2026-10-01'}, today)).fm).toMatchObject({'Date Started': '2026-10-01', 'Current Page': 0});
    });
    it.each(['2026-02-30', '2026-11-02', '2026-10', null, 42])('rejects a nonempty invalid/future submitted start %j', started => {
        expect(() => updateBookProgress(content(), {page: 40, date: today, started} as never, today)).toThrow('Choose a date no later than today.');
    });
    it('preserves start on Reading finish/last page', () => {
        const before = content('Date Started: 2026-10-01\r\n');
        expect(splitMedia(completeBook(before, {date: today, grade: ''}, today)).fm['Date Started']).toBe('2026-10-01');
        expect(splitMedia(updateBookProgress(before, {page: 100, date: today, started: '2026-09-01'}, today)).fm['Date Started']).toBe('2026-09-01');
    });
    it('archives the start on Start fixture’s dated first read before logging a direct reread', () => {
        const before = content('Date Started: 2026-10-01\r\nDate Completed: 2026-10-20\r\n').replace('Status: Reading', 'Status: Completed');
        const saved = rereadBook(before, {date: today, grade: ''}, today);
        expect(splitMedia(saved).fm).not.toHaveProperty('Date Started');
        expect(saved).toContain('| 2026-11-01 | - |  |\r\n| 2026-10-20 | - | First read · Started 2026-10-01 |');
        expect(saved).toContain(log);
        expect(saved).toContain('Human prose.  \r\n');
    });
    it('retains an undated first read when no start needs archiving', () => {
        const saved = rereadBook(content().replace('Status: Reading', 'Status: Completed'), {date: today, grade: ''}, today);
        expect(splitMedia(saved).fm).not.toHaveProperty('Date Started');
        expect(saved).toContain('| 2026-11-01 | - |  |\r\n| — | - | First read |');
    });
    it('refuses a direct reread without an earlier finish to match the recorded start', async () => {
        const before = content('Date Started: 2026-10-01\r\n').replace('Status: Reading', 'Status: Completed');
        const draft = {date: today, grade: ''};
        expect(() => rereadBook(before, draft, today)).toThrow('Rereads table needs review');
        const h = createMockApp(), file = h.addFile(path, before) as unknown as TFile;
        const writer = new MediaCreationWriter(h.app, 'book', 'production', () => true);
        try {
            await expect(writer.bookChange(file, before, {kind: 'reread', draft}, today)).rejects.toThrow('Rereads table needs review');
            expect(h.writes).toEqual([]);
            expect(h.texts.get(path)).toBe(before);
        } finally {writer.dispose();}
    });
});

function bridgeFixture(typed: boolean, result: {page: number; note: string; started?: string} | null, whileOpen?: (h: ReturnType<typeof createMockApp>, file: TFile) => void) {
    const h = createMockApp(), before = content(), file = h.addFile(path, before) as unknown as TFile;
    h.raw.metadataCache.getFileCache = target => ({frontmatter: splitMedia(h.texts.get(target.path)!).fm});
    const notice = vi.fn(), edits = new ProductionEdits(h.app, notice);
    const writer = new MediaCreationWriter(h.app, 'book', 'production', () => true);
    const bookChange = vi.spyOn(writer, 'bookChange');
    const progressSheet = vi.fn(async () => {whileOpen?.(h, file); return result;});
    const bridge = new BookProductionBridge({app: h.app, edits, kindOf: () => 'book', openLibrary: {details: vi.fn(), search: vi.fn(), document: vi.fn(), isbn: vi.fn()}, progressSheet, finishSheet: vi.fn(), typed: () => typed,
        writer: async () => writer});
    return {...h, before, file, writer, bookChange, notice, progressSheet, actions: bridge.actions({} as never)};
}
describe.each([true, false])('BOOK-START actual bridge and writer handlers, typed=%s', typed => {
    it('saves start/page atomically, confirms persistence and exactly Undoes once', async () => {
        const h = bridgeFixture(typed, {page: 40, note: 'A note', started: '2026-10-01'});
        const receipt = await h.actions.noteControls(h.file, 'progress');
        expect(splitMedia(await h.app.vault.read(h.file)).fm).toMatchObject({'Current Page': 40, 'Date Started': '2026-10-01'});
        expect(h.writes).toHaveLength(1);
        const undo = typed ? async () => h.writer.undo((receipt as {id: string}).id) : h.notice.mock.calls[0][1];
        // Typed commits expose their normal receipt; the bridge must return it.
        await undo(); expect(await h.app.vault.read(h.file)).toBe(h.before);
        h.writer.dispose();
    });
    it('does not adopt bytes edited while the sheet was open', async () => {
        const h = bridgeFixture(typed, {page: 40, note: '', started: '2026-10-01'}, host => host.texts.set(path, content() + 'Newer prose'));
        await expect(h.actions.noteControls(h.file, 'progress')).rejects.toThrow(/changed/u);
        expect(h.texts.get(path)).toBe(content() + 'Newer prose'); expect(h.writes).toHaveLength(0); h.writer.dispose();
    });
    it.each(['replace', 'rename'])('refuses original identity changes during the sheet: %s', action => {
        const h = bridgeFixture(typed, {page: 40, note: '', started: ''}, (host, file) => {
            if (action === 'replace') host.addFile(path, content()); else file.path = 'Library/Books/Renamed.md';
        });
        return expect(h.actions.noteControls(h.file, 'progress')).rejects.toThrow().finally(() => h.writer.dispose());
    });
    it('refuses an identity swap inside the atomic callback even with identical bytes', async () => {
        const h = bridgeFixture(typed, {page: 40, note: '', started: '2026-10-01'});
        const process = h.raw.vault.process;
        h.raw.vault.process = async (file, transform) => {
            h.addFile(path, h.before);
            return process(file, transform);
        };
        await expect(h.actions.noteControls(h.file, 'progress')).rejects.toThrow();
        expect(h.texts.get(path)).toBe(h.before); expect(h.writes).toHaveLength(0); h.writer.dispose();
    });
    it('refuses bytes changed inside the atomic callback and refuses Undo over newer prose', async () => {
        const h = bridgeFixture(typed, {page: 40, note: '', started: '2026-10-01'});
        const process = h.raw.vault.process;
        h.raw.vault.process = async (file, transform) => {
            h.texts.set(path, h.before + 'Newer words');
            return process(file, transform);
        };
        await expect(h.actions.noteControls(h.file, 'progress')).rejects.toThrow(/changed/u);
        expect(h.texts.get(path)).toBe(h.before + 'Newer words'); expect(h.writes).toHaveLength(0);
        h.writer.dispose();
        const saved = bridgeFixture(typed, {page: 40, note: '', started: ''});
        const receipt = await saved.actions.noteControls(saved.file, 'progress');
        const after = saved.texts.get(path)! + 'Later edit'; saved.texts.set(path, after);
        const undo = typed ? () => saved.writer.undo((receipt as {id: string}).id) : saved.notice.mock.calls[0][1];
        await expect(undo()).rejects.toThrow(/newer/u); expect(saved.texts.get(path)).toBe(after); saved.writer.dispose();
    });
    it.each([
        ['Date Started: "malformed" # unchanged\r\n', undefined, 'malformed'],
        ['Date Started: 2026-10-01\r\n', '', undefined],
        ['Date Started: malformed\r\n', '2026-09-01', '2026-09-01'],
        ['', undefined, undefined],
    ] as const)('keeps untouched/replacement/clear semantics through the real writer: %j / %j', async (line, started, expected) => {
        const h = bridgeFixture(typed, {page: 40, note: '', ...(started !== undefined ? {started} : {})});
        const original = content(line); h.texts.set(path, original);
        const receipt = await h.actions.noteControls(h.file, 'progress');
        const saved = await h.app.vault.read(h.file);
        expect(splitMedia(saved).fm['Date Started']).toBe(expected);
        if (line.includes('# unchanged')) expect(saved).toContain(line);
        expect(saved).toContain(log); expect(h.writes).toHaveLength(1);
        const undo = typed ? () => h.writer.undo((receipt as {id: string}).id) : h.notice.mock.calls[0][1];
        await undo(); expect(await h.app.vault.read(h.file)).toBe(original); h.writer.dispose();
    });
    it.each(['Started', 'In Progress Started', 'StartedWatching'].flatMap(alias => ['', '2026-08-01'].map(started => [alias, started] as const)))('explicit mutation with alias %s to %j persists correct book dates and exactly Undoes', async (alias, started) => {
        const h = bridgeFixture(typed, {page: 40, note: '', started});
        const original = content('Date Started: 2026-10-01\r\n' + alias + ': 2026-09-01\r\n'); h.texts.set(path, original);
        const receipt = await h.actions.noteControls(h.file, 'progress');
        const saved = splitMedia(await h.app.vault.read(h.file)).fm;
        expect(noteDates('book', saved).start).toBe(started);
        expect(saved).not.toHaveProperty(alias);
        if (!started) expect(saved).not.toHaveProperty('Date Started');
        const undo = typed ? () => h.writer.undo((receipt as {id: string}).id) : h.notice.mock.calls[0][1];
        await undo(); expect(await h.app.vault.read(h.file)).toBe(original); h.writer.dispose();
    });
    it('takes the actual sheet Save result through the actual bridge and writer', async () => {
        const h = bridgeFixture(typed, null);
        h.progressSheet.mockImplementationOnce(async () => {
            const s = progressSheet({'Current Page': 20, Pages: 100});
            s.started().onChange('2026-10-01'); s.spec.onPrimary(); return s.result;
        });
        await h.actions.noteControls(h.file, 'progress');
        expect(splitMedia(await h.app.vault.read(h.file)).fm).toMatchObject({'Date Started': '2026-10-01', 'Current Page': 20});
        expect(h.writes).toHaveLength(1); h.writer.dispose();
    });
    it('cancel writes nothing', async () => {
        const h = bridgeFixture(typed, null); await h.actions.noteControls(h.file, 'progress');
        expect(h.writes).toHaveLength(0); expect(h.bookChange).not.toHaveBeenCalled(); h.writer.dispose();
    });
});

const startKeys = ['Date Started', 'Started', 'In Progress Started', 'StartedWatching'] as const;
const untouchedStarts = ['Started', 'In Progress Started', 'StartedWatching'].flatMap(alias => [
    {name: alias + ' only', pairs: alias + ':  "2026-09-01" # keep alias\r\n', seed: ''},
    {name: alias + ' malformed', pairs: '"' + alias + '": >-\r\n  not a date\r\n', seed: ''},
    {name: alias + ' future', pairs: alias + ": '2027-02-01' # future alias\r\n", seed: ''},
    {name: alias + ' conflicts with canonical', pairs: 'Date Started:  "2026-10-01" # canonical\r\n' + alias + ': "2026-10-20" # later alias\r\n', seed: '2026-10-01'},
    {name: alias + ' with malformed canonical', pairs: '"Date Started": |-\r\n  not a canonical date\r\n' + alias + ': "2026-09-01" # valid alias\r\n', seed: ''},
    {name: alias + ' with future canonical', pairs: "Date Started: '2027-01-01' # future canonical\r\n" + '"' + alias + '": {bad: alias} # malformed alias\r\n', seed: ''},
    {name: alias + ' with null canonical', pairs: 'Date Started: null # explicit null\r\n' + alias + ': "" # explicit empty\r\n', seed: ''},
]).concat([
    {name: 'all aliases conflict without canonical', pairs: 'Started:  "2026-09-01" # first alias\r\n"In Progress Started": \'2026-10-20\' # latest\r\nStartedWatching: 2026-10-10 # last alias\r\n', seed: ''},
    {name: 'all start keys absent', pairs: '', seed: ''},
]);

describe.each(['ordinary', 'last page', 'last-page reread'] as const)('untouched Started via actual typed sheet/bridge/writer: %s', journey => {
    it.each(untouchedStarts)('$name retains presence, raw pairs and date-reader result through Save/Undo', async state => {
        const page = journey === 'ordinary' ? 40 : 100, h = bridgeFixture(true, null);
        const priorRead = '| 2025-09-01 | A | Prior read \\| keep |\r\n';
        let original = content(state.pairs);
        if (journey === 'last-page reread') original = original.replace('Status: Reading\r\n', 'Status: Reading\r\nDate Completed: 2025-09-01\r\n')
            .replace('Human prose.  \r\n', 'Human prose.  \r\n\r\n### Rereads\r\n| Date | Rating | Notes |\r\n| --- | --- | --- |\r\n' + priorRead);
        h.texts.set(path, original);
        const initial = splitMedia(original).fm, beforeDates = noteDates('book', initial);
        h.progressSheet.mockImplementationOnce(async () => {
            const s = progressSheet(initial);
            expect(s.started().value).toBe(state.seed);
            const pageRow = s.spec.groups[0].find(row => row.key === 'page')!;
            (pageRow.onChange as (value: string, setting: {setDesc: (value: string) => void}) => void)(String(page), {setDesc: vi.fn()});
            s.spec.onPrimary(); const result = await s.result;
            expect(result).not.toHaveProperty('started'); return result;
        });
        try {
            const receipt = await h.actions.noteControls(h.file, 'progress') as {id: string};
            expect(h.bookChange.mock.calls[0][2]).toMatchObject({kind: 'progress', draft: {page, date: today}});
            expect(h.bookChange.mock.calls[0][2].draft).not.toHaveProperty('started');
            const saved = await h.app.vault.read(h.file), fm = splitMedia(saved).fm;
            for (const key of startKeys) {
                expect(Object.hasOwn(fm, key), key + ' presence').toBe(Object.hasOwn(initial, key));
                if (Object.hasOwn(initial, key)) expect(fm[key], key + ' value').toEqual(initial[key]);
            }
            if (state.pairs) expect(saved).toContain(state.pairs);
            expect(noteDates('book', fm).start).toBe(beforeDates.start);
            expect(fm).toMatchObject({'Current Page': page, Progress: page, Status: journey === 'ordinary' ? 'Reading' : 'Completed'});
            expect(saved).toContain(log); expect(saved.split('| ' + today + ' | ' + page + ' |  |')).toHaveLength(2);
            expect(saved).toContain('Human prose.  \r\n'); expect(saved).toContain('> Quote.  \r\n');
            if (journey === 'last-page reread') {
                expect(saved).toContain(priorRead); expect(fm).toMatchObject({'Date Completed': today, TimesCompleted: 2});
                expect(fm.Rereads).toEqual([today, '2025-09-01']);
            }
            expect(h.writes).toHaveLength(1);
            await h.writer.undo(receipt.id); expect(Buffer.from(await h.app.vault.read(h.file))).toEqual(Buffer.from(original));
        } finally {h.writer.dispose();}
    });
    it.each(['', '2026-08-01'])('explicit %j still retires all competing aliases in this journey', async started => {
        const h = bridgeFixture(true, null), page = journey === 'ordinary' ? 40 : 100;
        let original = content('Date Started: 2026-10-01\r\nStarted: 2026-09-01\r\nIn Progress Started: 2026-10-20\r\nStartedWatching: 2026-10-10\r\n');
        if (journey === 'last-page reread') original = original.replace('Status: Reading\r\n', 'Status: Reading\r\nDate Completed: 2025-09-01\r\n');
        h.texts.set(path, original);
        h.progressSheet.mockImplementationOnce(async () => {
            const s = progressSheet(splitMedia(original).fm); s.started().onChange(started);
            const pageRow = s.spec.groups[0].find(row => row.key === 'page')!;
            (pageRow.onChange as (value: string, setting: {setDesc: (value: string) => void}) => void)(String(page), {setDesc: vi.fn()});
            s.spec.onPrimary(); return s.result;
        });
        try {
            const receipt = await h.actions.noteControls(h.file, 'progress') as {id: string}, fm = splitMedia(await h.app.vault.read(h.file)).fm;
            expect(noteDates('book', fm).start).toBe(started);
            for (const key of startKeys.slice(1)) expect(fm).not.toHaveProperty(key);
            if (started) expect(fm['Date Started']).toBe(started); else expect(fm).not.toHaveProperty('Date Started');
            expect(h.writes).toHaveLength(1); await h.writer.undo(receipt.id);
            expect(Buffer.from(await h.app.vault.read(h.file))).toEqual(Buffer.from(original));
        } finally {h.writer.dispose();}
    });
});

describe('typed bridge Save retains prepared identity while shared writer queue waits', () => {
    it('rolls an accepted process entry back after a later failure even when approval closes', async () => {
        const h = bridgeFixture(true, null); let approved = true;
        const writer = new MediaCreationWriter(h.app, 'book', 'production', () => approved);
        const second = h.addFile('Library/Books/Rollback second.md', h.before) as unknown as TFile;
        const firstDoc = await writer.bookChange(h.file, h.before, {kind: 'progress', draft: {page: 40, date: today, started: '2026-10-01'}}, today);
        const secondDoc = await writer.bookChange(second, h.before, {kind: 'progress', draft: {page: 10, date: today}}, today);
        const process = h.raw.vault.process, success = vi.fn();
        h.raw.vault.process = async (file, transform) => {
            if (file === second) {approved = false; throw Error('Later process refused');}
            return process(file, transform);
        };
        try {
            await expect(writer.commit([firstDoc, secondDoc], 'Two isolated progress saves', {silent: true}).then(success)).rejects.toThrow('Later process refused');
            expect(success).not.toHaveBeenCalled(); expect(h.writes).toHaveLength(2); // First Save and its exact rollback only.
            expect(Buffer.from(await h.app.vault.read(h.file))).toEqual(Buffer.from(h.before));
            expect(await h.app.vault.read(second)).toBe(h.before);
        } finally {writer.dispose(); h.writer.dispose();}
    });
    it.each(['rename', 'replacement', 'newer bytes', 'unchanged'] as const)('earlier held I/O then %s before queued execution', async mutation => {
        const h = bridgeFixture(true, {page: 40, note: 'Queued progress', started: '2026-10-01'});
        const blockerPath = 'Library/Books/Queue blocker.md', renamedPath = 'Library/Books/Renamed start fixture.md';
        const blocker = h.addFile(blockerPath, content()) as unknown as TFile;
        const blockerDoc = await h.writer.bookChange(blocker, content(), {kind: 'progress', draft: {page: 1, date: today}}, today);
        let release!: () => void, entered!: () => void, submitted!: () => void;
        const hold = new Promise<void>(resolve => {release = resolve;}), inEarlierIo = new Promise<void>(resolve => {entered = resolve;}), queued = new Promise<void>(resolve => {submitted = resolve;});
        const read = h.raw.vault.read;
        h.raw.vault.read = async file => {if (file === blocker) {entered(); await hold;} return read(file);};
        const commit = h.writer.commit.bind(h.writer);
        vi.spyOn(h.writer, 'commit').mockImplementation((docs, label, presentation) => {
            const result = commit(docs, label, presentation);
            if (docs.some(doc => doc.path === path)) submitted();
            return result;
        });
        const success = vi.fn();
        const earlier = h.writer.commit([blockerDoc], 'Earlier isolated write', {silent: true});
        await inEarlierIo;
        const pending = h.actions.noteControls(h.file, 'progress');
        const outcome = pending.then(value => {success(value); return {ok: true as const, value};}, error => ({ok: false as const, error}));
        try {
            await queued;
            expect(h.writes).toHaveLength(0); // The first operation is still held; Save is actually submitted behind it.
            if (mutation === 'rename') {
                h.files.delete(path); h.files.set(renamedPath, h.file as never); h.file.path = renamedPath;
                h.texts.delete(path); h.texts.set(renamedPath, h.before);
                expect(h.app.vault.getFileByPath(renamedPath)).toBe(h.file);
                expect(await h.app.vault.read(h.file)).toBe(h.before); expect(h.app.vault.getFileByPath(path)).toBeNull();
            } else if (mutation === 'replacement') h.addFile(path, h.before);
            else if (mutation === 'newer bytes') h.texts.set(path, h.before + 'Newer prose while queued');
            release(); await earlier;
            const result = await outcome;
            expect(h.writes.filter(write => write.path === blockerPath)).toHaveLength(1);
            if (mutation === 'unchanged') {
                expect(result.ok).toBe(true); if (!result.ok) throw result.error;
                expect(success).toHaveBeenCalledOnce();
                expect(splitMedia(await h.app.vault.read(h.file)).fm).toMatchObject({'Current Page': 40, 'Date Started': '2026-10-01'});
                expect(h.writes.filter(write => write.path === path)).toHaveLength(1);
                await h.writer.undo((result.value as {id: string}).id);
                expect(Buffer.from(await h.app.vault.read(h.file))).toEqual(Buffer.from(h.before));
            } else {
                expect(result.ok).toBe(false); if (result.ok) throw Error('Queued Save incorrectly returned a success receipt');
                expect(result.error).toBeInstanceOf(Error); expect(success).not.toHaveBeenCalled();
                expect(h.writes.filter(write => write.path === path || write.path === renamedPath)).toHaveLength(0);
                expect(h.texts.get(mutation === 'rename' ? renamedPath : path)).toBe(mutation === 'newer bytes' ? h.before + 'Newer prose while queued' : h.before);
            }
        } finally {release(); await earlier.catch(() => undefined); await outcome; h.writer.dispose();}
    });
});
