import {afterEach, describe, expect, it, vi} from 'vitest';
import {MarkdownView, Setting, TextComponent, type TFile} from 'obsidian';
import {changedFinish, finishTarget, mountFinishDateField, saveFinishDate} from '../src/change-finish-date';
import {applyFinishDate, bindFinishDate, expectFinishDate} from '../src/finish-date-state';
import {createMockApp, installObsidianDom, Notice} from './obsidian-mock';

installObsidianDom();
afterEach(() => {document.body.replaceChildren(); vi.restoreAllMocks();});
const note = (kind = 'movie', fields = 'Date Completed: "2008-06-01" # remembered\n', body = '## Review\nMy exact prose.\n') => `---\nType: ${kind}\nTitle: 'My title'\nStatus: Completed\n${fields}Custom: [one, two] # keep\n---\n${body}`;
function nativeRow(group: HTMLElement) {const row = new Setting(group); vi.spyOn(row,'addText').mockImplementation(build => {build(new TextComponent(row.controlEl) as never); return row;}); return row;}
function fixture(text = note()) {const h = createMockApp(), file = h.addFile('Library/Movies/Date test.md', text) as unknown as TFile; return {...h, file};}

describe('finish property planning and byte preservation', () => {
    it.each(['movie','book','game','tv-show','tv-season','tv-episode'])('changes only the %s finish token', kind => {
        const source = note(kind, `${kind === 'tv-episode' ? 'Date Watched' : 'Date Completed'}: "2008-06-01" # remembered\n`);
        expect(changedFinish(source, kind, '2008-09-30').after).toBe(source.replace('2008-06-01', '2008-09-30'));
    });
    it.each(['Finished', 'Date Finished', 'Date-Completed'])('uses the existing %s key without adding a canonical mirror', key => {
        const source = note('book', `${key}: '2008-06-01'\n`);
        expect(changedFinish(source, 'book', '2008-09-30').after).toBe(source.replace('2008-06-01','2008-09-30'));
    });
    it.each([
        'Date Completed: "2001-01-02"\nRewatches: ["2002-02-03", \'2008-06-01\'] # keep\n',
        'Date Completed: "2001-01-02"\nRewatches:\n  - "2002-02-03" # old event\n  - \'2008-06-01\' # latest\n',
    ])('preserves every old event and its exact syntax in an array', fields => {
        const source = note('movie', fields);
        expect(finishTarget(source,'movie')).toMatchObject({key:'Rewatches',index:1,date:'2008-06-01'});
        expect(changedFinish(source,'movie','2008-09-30').after).toBe(source.replace('2008-06-01','2008-09-30'));
        expect(() => changedFinish(source,'movie','2002-02-03')).toThrow(/previous finish/);
    });
    it('keeps BOM, CRLF, EOF and unchanged comments', () => {
        const source = '\uFEFF'+note().replace(/\n/gu,'\r\n').trimEnd();
        expect(changedFinish(source,'movie','2008-09-30').after).toBe(source.replace('2008-06-01','2008-09-30'));
    });
    it.each([
        ['Date Completed: 2008-06-01\nRewatches: [2008-06-01]\n',''],
        ['Date Completed: 2008-06-01\nTimesCompleted: 2\n',''],
        ['Date Completed: 2008-06-01\n','## Rewatches\n| 2008-06-01 |\n'],
        ['Date Completed: 2008-06-01\n','<!-- folio-game-history: begin -->\n'],
        ['Date Completed: 2008-06-01\nRereads: [2008-06-01]\n',''],
        ['Date Completed: 2008-06\n',''],
        ['Rewatches: [2008-06-01, unknown]\n',''],
    ])('refuses ambiguous, incomplete or body-authoritative events', (fields,body) => {
        expect(() => changedFinish(note('movie',fields,body),'movie','2008-09-30')).toThrow(/review|ambiguous/);
    });
    it('refuses duplicate YAML keys, alias effects, and ambiguous literal tokens', () => {
        for (const fields of ['Date Completed: 2008-06-01\nDate Completed: 2009-06-01\n','Date Completed: &day 2008-06-01\nOther: *day\n','Date Completed: 2008-06-01 # also 2008-06-01\n']) expect(() => changedFinish(note('movie',fields),'movie','2008-09-30')).toThrow();
    });
    it.each(['movie','book','game'])('rejects future completion dates on %s, like its log', kind => {
        expect(() => changedFinish(note(kind),kind,'2099-01-01','2026-11-01')).toThrow(/no later than today/);
    });
    it.each(['tv-show','tv-season','tv-episode'])('preserves the existing TV calendar-date policy on %s', kind => {
        const source = note(kind, `${kind === 'tv-episode' ? 'Date Watched' : 'Date Completed'}: 2008-06-01\n`);
        expect(changedFinish(source,kind,'2099-01-01','2026-11-01').after).toContain('2099-01-01');
        expect(() => changedFinish(source,kind,'2026-02-30')).toThrow(/valid date/);
    });
    it('refuses a changed type/status and an unsupported medium', () => {
        expect(() => changedFinish(note('book'),'movie','2008-09-30')).toThrow(/type changed/);
        expect(() => changedFinish(note().replace('Status: Completed','Status: Queue'),'movie','2008-09-30')).toThrow(/isn’t finished any more/);
        expect(() => changedFinish(note('article'),'article','2008-09-30')).toThrow(/no editable/);
    });
});

function dirtyPane(h: ReturnType<typeof fixture>) {
    const view = Object.assign(new MarkdownView({} as import('obsidian').WorkspaceLeaf), {file: h.file, getMode: () => 'source', editor: {getValue: () => 'Unpublished'}});
    Object.assign(h.raw.workspace, {getLeavesOfType: () => [{view}]});
}

describe('atomic date writes and exact Undo', () => {
    it('refuses Undo after a new buffer edit', async () => {
        const h = fixture(), undo = await saveFinishDate(h.app, h.file, note(), 'movie', '2008-09-30', vi.fn());
        dirtyPane(h);
        await expect(undo!()).rejects.toThrow('Couldn’t undo. This note has newer changes.');
        expect(h.writes).toHaveLength(1);
    });
    it('leaves a disputed save untouched when the editor changes before compensation', async () => {
        const h = fixture(), notice = vi.fn(), process = h.app.vault.process.bind(h.app.vault);
        vi.spyOn(h.app.vault, 'process').mockImplementationOnce(async (file, transform) => {
            await process(file, transform);
            dirtyPane(h);
            throw Error('Lost response');
        });
        await expect(saveFinishDate(h.app, h.file, note(), 'movie', '2008-09-30', notice)).rejects.toMatchObject({hasPartialWrites: true});
        expect(h.writes).toHaveLength(1);
        expect(notice).not.toHaveBeenCalled();
    });

    it('cancels a deferred atomic save after runtime disposal without bytes or a notice', async () => {
        const h = fixture(), before = h.texts.get(h.file.path)!, notice = vi.fn(); let alive = true;
        const original = h.app.vault.process.bind(h.app.vault); let release!: () => void;
        vi.spyOn(h.app.vault, 'process').mockImplementation(async (file, fn) => {await new Promise<void>(resolve => {release = resolve;}); return original(file, fn);});
        const pending = saveFinishDate(h.app, h.file, before, 'movie', '2008-09-30', notice, () => alive);
        alive = false; release();
        await expect(pending).resolves.toBeNull();
        expect(h.writes).toEqual([]); expect(h.texts.get(h.file.path)).toBe(before); expect(notice).not.toHaveBeenCalled();
    });
    it('cancels a retained Undo before entering the vault after runtime disposal', async () => {
        const h = fixture(), before = h.texts.get(h.file.path)!, notice = vi.fn(); let alive = true;
        const undo = await saveFinishDate(h.app, h.file, before, 'movie', '2008-09-30', notice, () => alive);
        const after = h.texts.get(h.file.path), process = vi.spyOn(h.app.vault, 'process');
        alive = false; await undo!();
        expect(process).not.toHaveBeenCalled(); expect(h.texts.get(h.file.path)).toBe(after); expect(h.writes).toHaveLength(1); expect(notice).toHaveBeenCalledTimes(1);
    });
    it('cancels Undo inside a deferred atomic callback after runtime disposal', async () => {
        const h = fixture(), before = h.texts.get(h.file.path)!, notice = vi.fn(); let alive = true;
        const undo = await saveFinishDate(h.app, h.file, before, 'movie', '2008-09-30', notice, () => alive), after = h.texts.get(h.file.path);
        const original = h.app.vault.process.bind(h.app.vault); let release!: () => void;
        vi.spyOn(h.app.vault, 'process').mockImplementation(async (file, fn) => {await new Promise<void>(resolve => {release = resolve;}); return original(file, fn);});
        const pending = undo!(); alive = false; release(); await pending;
        expect(h.texts.get(h.file.path)).toBe(after); expect(h.writes).toHaveLength(1); expect(notice).toHaveBeenCalledTimes(1);
    });
    it('suppresses a late notice when an already committed save settles after runtime disposal', async () => {
        const h = fixture(), before = h.texts.get(h.file.path)!, notice = vi.fn(); let alive = true;
        const original = h.app.vault.process.bind(h.app.vault); let release!: () => void;
        vi.spyOn(h.app.vault, 'process').mockImplementation(async (file, fn) => {const result = await original(file, fn); await new Promise<void>(resolve => {release = resolve;}); return result;});
        const pending = saveFinishDate(h.app, h.file, before, 'movie', '2008-09-30', notice, () => alive);
        await vi.waitFor(() => expect(release).toBeTypeOf('function'));
        alive = false; release(); const undo = await pending;
        expect(h.texts.get(h.file.path)).toBe(before.replace('2008-06-01', '2008-09-30')); expect(h.writes).toHaveLength(1); expect(notice).not.toHaveBeenCalled();
        await undo!(); expect(h.writes).toHaveLength(1); expect(notice).not.toHaveBeenCalled();
    });
    it('writes one field, produces one Undo toast callback and restores exact bytes', async () => {
        const h = fixture(), notice = vi.fn(), before = await h.app.vault.read(h.file);
        const undo = await saveFinishDate(h.app,h.file,before,'movie','2008-09-30',notice);
        expect(h.texts.get(h.file.path)).toBe(before.replace('2008-06-01','2008-09-30'));
        expect(notice).toHaveBeenCalledTimes(1); expect(notice.mock.calls[0][1]).toBe(undo);
        await undo!(); expect(h.texts.get(h.file.path)).toBe(before);
    });
    it('refuses a newer edit without writing or notifying', async () => {
        const h = fixture(), before = h.texts.get(h.file.path)!, notice = vi.fn();
        h.texts.set(h.file.path,before+'New prose.');
        await expect(saveFinishDate(h.app,h.file,before,'movie','2008-09-30',notice)).rejects.toThrow(/note changed/);
        expect(h.writes).toEqual([]); expect(notice).not.toHaveBeenCalled();
    });
    it('refuses conflicting Undo and same-path file replacement', async () => {
        const h = fixture(), before = h.texts.get(h.file.path)!;
        const undo = await saveFinishDate(h.app,h.file,before,'movie','2008-09-30',vi.fn());
        const after = h.texts.get(h.file.path)!; h.texts.set(h.file.path,after+'New prose.');
        await expect(undo!()).rejects.toThrow(/newer edits/);
        h.texts.set(h.file.path,after); h.addFile(h.file.path,after);
        await expect(undo!()).rejects.toThrow(/newer edits/);
        expect(h.texts.get(h.file.path)).toBe(after);
    });
    it('checks identity again inside the atomic write, including a rename', async () => {
        const h = fixture(), before = h.texts.get(h.file.path)!;
        vi.spyOn(h.app.vault,'process').mockImplementation(async (_file,fn) => {h.file.path='Library/Movies/Renamed.md'; return fn(before);});
        await expect(saveFinishDate(h.app,h.file,before,'movie','2008-09-30',vi.fn())).rejects.toThrow(/note changed/);
        expect(h.writes).toEqual([]);
    });
    it('does not write or notify for an unchanged date', async () => {
        const h = fixture(), notice = vi.fn();
        expect(await saveFinishDate(h.app,h.file,h.texts.get(h.file.path)!,'movie','2008-06-01',notice)).toBeNull();
        expect(h.writes).toEqual([]); expect(notice).not.toHaveBeenCalled();
    });
    it('preserves legacy TV type resolution on the exact source', async () => {
        const before = note('tv','Date Watched: "2008-06-01"\nCode: S01E01\ntags: [TV/Episode]\n');
        const h = fixture(before);
        await saveFinishDate(h.app,h.file,before,'tv-episode','2008-09-30',vi.fn());
        expect(h.texts.get(h.file.path)).toBe(before.replace('2008-06-01','2008-09-30'));
    });
    it.each(['article','podcast','unknown',''])('rejects unsupported or unresolved %j source identity without a write or notice', async type => {
        const before = note(type), h = fixture(before), notice = vi.fn();
        await expect(saveFinishDate(h.app,h.file,before,'movie','2008-09-30',notice)).rejects.toThrow(/type changed/);
        expect(h.writes).toEqual([]); expect(notice).not.toHaveBeenCalled();
    });
});

describe('exact-image in-place header updates', () => {
    it('updates live bindings for save and Undo, and falls back for unrelated bytes', () => {
        const h = fixture(), changed = vi.fn(() => true), off = bindFinishDate(h.file,changed);
        expectFinishDate(h.file,'before','after','2008-06-01','2008-09-30');
        expect(applyFinishDate(h.file,'after')).toBe(true); expect(changed).toHaveBeenLastCalledWith('2008-09-30');
        expect(applyFinishDate(h.file,'before')).toBe(true); expect(changed).toHaveBeenLastCalledWith('2008-06-01');
        expect(applyFinishDate(h.file,'unrelated')).toBe(false);
        expect(applyFinishDate(h.file,'after')).toBe(false); off();
    });
    it('does not claim disposed or renamed bindings', () => {
        const h = fixture(), changed = vi.fn(() => true), off = bindFinishDate(h.file,changed);
        expectFinishDate(h.file,'before','after','2008-06-01','2008-09-30'); off();
        expect(applyFinishDate(h.file,'after')).toBe(false); expect(changed).not.toHaveBeenCalled();
        bindFinishDate(h.file,changed); expectFinishDate(h.file,'before','after','old','new'); h.file.path+=' moved';
        expect(applyFinishDate(h.file,'after')).toBe(false); expect(changed).not.toHaveBeenCalled();
    });
});

describe('native immediate-save date field', () => {
    it('resets to the confirmed date when a split editor has unsaved changes', async () => {
        const h = mounted();
        await vi.waitFor(() => expect(h.input.value).toBe('2008-06-01'));
        dirtyPane(h);
        const count = Notice.shown.length;
        h.input.value = '2008-09-30';
        h.input.dispatchEvent(new Event('change'));
        await vi.waitFor(() => expect(h.input.disabled).toBe(false));
        expect(h.input.value).toBe('2008-06-01');
        expect(h.writes).toHaveLength(0);
        expect(Notice.shown.slice(count).map(item => item.message)).toEqual(['This note has unsaved changes in another editor. Save or discard them there, then try again.']);
        h.binding.dispose();
    });

    function mounted(runtimeActive?: () => boolean) {
        const h = fixture(), group = document.body.createDiv({cls:'library-qs-group'}), row = nativeRow(group);
        let completed = true;
        const binding = mountFinishDateField(h.app,h.file,'movie',row,() => completed,runtimeActive);
        return {...h,row,binding,group,get input() {return row.controlEl.querySelector('input')!;},setCompleted:(v:boolean) => {completed=v;}};
    }
    it('passes runtime disposal into an in-flight quick pick and suppresses cancellation notices', async () => {
        let alive = true; const h = mounted(() => alive);
        await vi.waitFor(() => expect(h.input.value).toBe('2008-06-01'));
        const before = h.texts.get(h.file.path), notices = Notice.shown.length, original = h.app.vault.process.bind(h.app.vault);
        let release!: () => void, settled = false;
        vi.spyOn(h.app.vault, 'process').mockImplementation(async (file, fn) => {await new Promise<void>(resolve => {release = resolve;}); try {return await original(file, fn);} finally {settled = true;}});
        h.row.settingEl.querySelector<HTMLButtonElement>('.is-day-earlier')!.click();
        alive = false; h.binding.dispose(); release();
        await vi.waitFor(() => expect(settled).toBe(true));
        expect(h.texts.get(h.file.path)).toBe(before); expect(h.writes).toEqual([]); expect(Notice.shown).toHaveLength(notices);
    });
    it('allows an accepted pick to finish after ordinary sheet-field disposal while its runtime remains active', async () => {
        const h = mounted(() => true); await vi.waitFor(() => expect(h.input.value).toBe('2008-06-01'));
        const notices = Notice.shown.length, original = h.app.vault.process.bind(h.app.vault); let release!: () => void;
        vi.spyOn(h.app.vault, 'process').mockImplementation(async (file, fn) => {await new Promise<void>(resolve => {release = resolve;}); return original(file, fn);});
        h.row.settingEl.querySelector<HTMLButtonElement>('.is-day-earlier')!.click();
        h.binding.dispose(); h.group.remove(); release();
        await vi.waitFor(() => expect(h.writes).toHaveLength(1));
        expect(h.texts.get(h.file.path)).toContain('2008-05-31'); expect(Notice.shown).toHaveLength(notices + 1);
    });
    it('one chip tap writes once and ignores taps until the pending write settles', async () => {
        const h = mounted(); await vi.waitFor(() => expect(h.input.value).toBe('2008-06-01'));
        const original = h.app.vault.process.bind(h.app.vault);
        let finish!: () => void;
        const process = vi.spyOn(h.app.vault, 'process').mockImplementation(async (file, fn) => {await new Promise<void>(resolve => {finish = resolve;}); return original(file, fn);});
        const buttons = [...h.row.settingEl.querySelectorAll<HTMLButtonElement>('.library-quick-dates button')];
        buttons.find(b => b.textContent === 'Yesterday')!.click();
        expect(process).toHaveBeenCalledTimes(1); expect(buttons.every(b => b.disabled)).toBe(true);
        const picked = h.input.value;
        for (const button of buttons) button.click();
        expect(h.input.value).toBe(picked); expect(process).toHaveBeenCalledTimes(1);
        finish(); await vi.waitFor(() => expect(h.input.disabled).toBe(false));
        expect(h.writes).toHaveLength(1); expect(h.texts.get(h.file.path)).toContain(picked);
        expect(buttons.find(b => b.textContent === 'Yesterday')!.getAttribute('aria-pressed')).toBe('true');
        h.binding.dispose();
    });
    it('seeds the date, ignores unfinished input, saves a committed change, and reflects a refreshed preimage', async () => {
        const h = mounted();
        await vi.waitFor(() => expect(h.input.value).toBe('2008-06-01'));
        expect(h.input.type).toBe('date'); expect(h.input.max).not.toBe('');
        h.input.value='2008-09-30'; h.input.dispatchEvent(new Event('input')); expect(h.writes).toHaveLength(0);
        h.input.dispatchEvent(new Event('change'));
        await vi.waitFor(() => expect(h.writes).toHaveLength(1));
        await vi.waitFor(() => expect(h.input.disabled).toBe(false));
        expect(h.texts.get(h.file.path)).toContain('2008-09-30');
        h.texts.set(h.file.path,note()); await h.binding.refresh(); expect(h.input.value).toBe('2008-06-01');
        h.binding.dispose();
    });
    it('hides outside Completed and after the finish disappears', async () => {
        const h = mounted(); await vi.waitFor(() => expect(h.row.settingEl.hidden).toBe(false));
        h.setCompleted(false); await h.binding.refresh(); expect(h.row.settingEl.hidden).toBe(true); expect(h.group.hidden).toBe(false);
        h.setCompleted(true); h.texts.set(h.file.path,note('movie','')); await h.binding.refresh(); expect(h.row.settingEl.hidden).toBe(true); expect(h.group.hidden).toBe(false); h.binding.dispose();
    });
    it('ignores a late read after disposal and removes its change listener', async () => {
        const h = fixture(), group = document.body.createDiv(), row = nativeRow(group);
        let resolve!:(text:string) => void; vi.spyOn(h.app.vault,'read').mockImplementation(() => new Promise(r => {resolve=r;}));
        const binding = mountFinishDateField(h.app,h.file,'movie',row,() => true); binding.dispose(); resolve(note());
        await Promise.resolve();
        expect(row.settingEl.hidden).toBe(true); expect(row.controlEl.querySelector('input')).toBeNull(); expect(h.writes).toEqual([]);
    });
    it('removes controls when an external edit adds history and restores them on Undo', async () => {
        const h = mounted(); await h.binding.refresh();
        const old = h.input, chip = h.row.controlEl.querySelector<HTMLButtonElement>('.is-day-earlier')!;
        const before = note('movie','Date Completed: 2008-06-01\n','## Completion History\nOld event\n');
        h.texts.set(h.file.path,before); await h.binding.refresh();
        expect(h.row.settingEl.hidden).toBe(true); expect(h.input).toBeNull();
        expect(h.row.controlEl.querySelector('button')).toBeNull();
        h.texts.set(h.file.path,note()); await h.binding.refresh();
        old.value='2008-09-30'; old.dispatchEvent(new Event('change')); chip.click();
        expect(h.input.value).toBe('2008-06-01'); expect(h.writes).toEqual([]); h.binding.dispose();
    });
});

const bookHistory = note('book','Date Completed: 2008-06-01\nRereads: [2008-06-01]\n',
    '## Rereads\n| Date | Grade | Notes |\n| --- | --- | --- |\n| 2008-06-01 | A | prose |\n');
const gameHistory = note('game','Date Completed: 2008-06-01\n',
    '<!-- folio-game-history: begin -->\n| # | Outcome | Started | Finished | Days | Hours | Grade |\n| --- | --- | --- | --- | --- | --- | --- |\n| 1 | Completed | — | 2008-06-01 | — | — | A |\n<!-- folio-game-history: end -->\n');

describe('Quick actions history dates', () => {
    async function open(kind: string, source: string, supported = true) {
        const h = fixture(source), row = nativeRow(document.body.createDiv());
        const description = vi.spyOn(row, 'setDesc');
        const binding = mountFinishDateField(h.app,h.file,kind,row,() => true,() => true,undefined,undefined,() => supported);
        await binding.refresh();
        return {...h,row,binding,description};
    }
    it.each([
        ['book',bookHistory,'Page actions → Edit finish'],
        ['book',note('book','Date Completed: 2008-06-01\nRereads: []\n'),'Page actions → Edit finish'],
        ['book',bookHistory.replace('A | prose |','A | prose |\n| — | - | first |'),'Page actions → Edit finish'],
        ['game',gameHistory,'Recorded in playthrough history'],
    ])('shows verified %s history as text without an edit control', async (kind,source,hint) => {
        expect(() => finishTarget(source,kind)).toThrow(/history/);
        const h = await open(kind,source);
        expect(h.row.settingEl.hidden).toBe(false);
        expect(h.row.settingEl.querySelector('input, button, [tabindex], .library-quick-dates')).toBeNull();
        expect(h.row.controlEl.textContent).toContain('1 Jun 2008');
        expect(h.description).toHaveBeenLastCalledWith(hint);
        expect(h.writes).toEqual([]); h.binding.dispose();
    });
    it('only suggests the available Book action and clears history text when the note becomes editable', async () => {
        const h = await open('book',bookHistory,false);
        expect(h.row.controlEl.textContent).toContain('1 Jun 2008'); expect(h.description).toHaveBeenLastCalledWith('');
        h.texts.set(h.file.path,note('book')); await h.binding.refresh();
        expect(h.row.controlEl.querySelector('input')?.value).toBe('2008-06-01');
        h.row.controlEl.querySelector<HTMLButtonElement>('.is-day-earlier')!.click();
        await vi.waitFor(() => expect(h.texts.get(h.file.path)).toBe(note('book').replace('2008-06-01','2008-05-31')));
        h.binding.dispose();
    });
    it.each([
        ['book',bookHistory.replace('A | prose','A | Started 2009-01-01')],
        ['book',bookHistory.replace('Rereads: [2008','Rereads: [2007')],
        ['game',gameHistory.replace('Date Completed: 2008','Date Completed: 2009')],
        ['game',gameHistory.replace('Completed | — | 2008-06-01','Completed | — | —')],
        ['game',gameHistory.replace('history: end','history: broken')],
        ['movie',note('movie','Date Completed: 2008-06-01 # 2008-06-01\n')],
        ['movie',note('movie','Date Completed: [2008-06-01, 2008-06-01]\n')],
        ['book',note('book').replace('Status: Completed','Status: Reading')],
    ])('omits unverifiable %s dates', async (kind,source) => {
        const h = await open(kind,source);
        expect(h.row.settingEl.hidden).toBe(true); expect(h.row.controlEl.childElementCount).toBe(0);
        expect(h.writes).toEqual([]); h.binding.dispose();
    });
});

it.each(['Date Started','Started','In Progress Started'])('keeps a Book finish on or after %s and permits a deliberate repair', key => {
    const before = note('book', key + ': 2008-06-10\nDate Completed: "2008-06-01" # remembered\n');
    expect(() => changedFinish(before, 'book', '2008-06-09')).toThrow(/start/iu);
    expect(changedFinish(before, 'book', '2008-06-10').after).toBe(before.replace('2008-06-01','2008-06-10'));
});
