import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import {createMockApp, installObsidianDom, type TFile} from './obsidian-mock';
import {TvFinishForm} from '../src/tv-sheets';
import {TvReviewRecoveryError, writeTvReview} from '../src/tv-log-write';
import type {TvLogCapture} from '../src/tv-log-scope';

// Mock only the host controls and filesystem. Exercise real paired publication,
// recovery ownership, toast handlers and form disposal together.
const notices = vi.hoisted(() => vi.fn());
vi.mock('obsidian', async original => {
    const base = await original<object>();
    const {ButtonComponent, DropdownComponent, TextComponent, TextAreaComponent, ToggleComponent} = await import('./obsidian-controls');
    class Setting {
        settingEl: HTMLElement;
        controlEl: HTMLElement;
        constructor(parent: HTMLElement) {this.settingEl = parent.createDiv({cls: 'setting-item'}); this.controlEl = this.settingEl.createDiv();}
        setName(name: string) {this.settingEl.createDiv({text: name}); return this;}
        setClass(name: string) {this.settingEl.addClass(name); return this;}
        addToggle(run: (control: InstanceType<typeof ToggleComponent>) => void) {run(new ToggleComponent(this.controlEl)); return this;}
        addTextArea(run: (control: InstanceType<typeof TextAreaComponent>) => void) {run(new TextAreaComponent(this.controlEl)); return this;}
        addDropdown(run: (control: InstanceType<typeof DropdownComponent>) => void) {run(new DropdownComponent(this.controlEl)); return this;}
        addText(run: (control: InstanceType<typeof TextComponent>) => void) {
            const input = new TextComponent(this.controlEl);
            Object.assign(input, {onChanged: () => input.inputEl.dispatchEvent(new Event('input'))});
            run(input);
            return this;
        }
    }
    class SettingGroup {
        constructor(private readonly parent: HTMLElement) {}
        addSetting(run: (setting: Setting) => void) {run(new Setting(this.parent)); return this;}
    }
    class Notice {
        containerEl = document.body.createDiv();
        messageEl = this.containerEl.createDiv();
        constructor(message?: string) { notices(message); if (typeof message === 'string') this.messageEl.setText(message); }
        hide() {this.containerEl.remove();}
    }
    return {...base, ButtonComponent, Setting, SettingGroup, Notice};
});

const defaultProse = 'The harbour.  \n[[Pier|The ferry]] returned.';
const warning = 'This draft may be the only copy.';
const retryLabel = 'Retry recovery';
const controls = (label: string, scope: ParentNode = document) =>
    Array.from(scope.querySelectorAll('button')).filter(button => button.textContent === label);
function only(label: string, scope: ParentNode = document) {
    const buttons = controls(label, scope);
    expect(buttons).toHaveLength(1);
    return buttons[0];
}

beforeEach(() => {notices.mockClear(); installObsidianDom();});
afterEach(() => {document.body.empty();});

async function interrupted(mobile = true, retireAfterEpisode = false, peerConflict = false, prose = defaultProse) {
    const f = createMockApp();
    function note(path: string, before: string) {return {path, before, file: f.addFile(path, before)};}
    const episode = note('E1.md', '---\nCode: S01E01\nStatus: Watching\nRating: ""\n---\nMy notes.\n');
    const season = note('Season.md', '---\nSeason: 1\nStatus: Watching\n---\n# Guide\n### Episode 1: First\n\n#### Review\n' +
        prose + '\n\n### Episode 2: Second\n');
    const original = new Map(f.texts);
    const state = {active: true, unreadable: false};
    const capture = {
        target: season, season, episodes: [{n: 1, note: episode.file}],
        episodeNote: (file: TFile) => file === episode.file ? episode : undefined,
        active: () => state.active, checkCurrent() {}, verify: async () => {},
        checkOriginal(n: typeof episode) {
            if (peerConflict && n === episode && f.writes.length === 2) throw Error('Library: TV logging target changed · ' + n.path);
        },
        owns: (n: unknown) => n === episode || n === season,
        readOriginal: async (n: typeof episode) => {
            if (state.unreadable) throw Error('Unavailable');
            return f.texts.get(n.path)!;
        },
    } as unknown as TvLogCapture;
    const process = f.raw.vault.process;
    f.raw.vault.process = async (file, transform) => {
        const saved = await process(file, transform);
        if (retireAfterEpisode && file === episode.file && f.writes.length === 1) {
            state.active = false;
            state.unreadable = true;
            form.retire();
            sheet.remove();
        }
        if (file === season.file && f.writes.length === 2) {
            if (peerConflict) f.texts.set(episode.path, f.texts.get(episode.path)! + 'Independent edit.');
            throw Error('Second acknowledgement lost');
        }
        return saved;
    };
    const sheet = document.body.createDiv({cls: mobile ? 'modal library-mobile-sheet' : 'modal'});
    const body = sheet.createDiv();
    let problem: unknown;
    const form = new TvFinishForm(body, {
        title: 'Review episode', itemTitle: 'First', subtitle: 'Show · S1 E1', primary: 'Save',
        episode: true, required: false, date: '2026-01-04', grade: 'B', review: prose,
        retainDraft: error => error instanceof TvReviewRecoveryError,
        save: async value => {
            try {await writeTvReview(f.app, capture, 1, value, 'Reviewed');}
            catch (error) {problem = error; throw error;}
        },
    }, () => {form.retire(); sheet.remove();}, sheet);
    form.mount();
    const group = body.querySelector<HTMLElement>('.library-finish-group:not(.is-review)')!;
    Object.defineProperty(group, 'hide', {value: () => {group.style.display = 'none';}});
    const field = body.querySelector('textarea')!;
    const status = body.querySelector<HTMLElement>('.library-finish-error')!;
    const footer = body.querySelector<HTMLElement>('.library-finish-actions')!;
    if (mobile) sheet.append(footer);
    await form.submit();
    const paths = () => f.writes.map(w => w.path);
    expect(problem).toBeInstanceOf(TvReviewRecoveryError);
    expect(f.texts.get(episode.path)).toContain(prose);
    if (!retireAfterEpisode) {
        expect(paths()).toEqual([episode.path, season.path]);
        expect(f.texts.get(season.path)).not.toContain(prose);
        expect(status.textContent).toContain(season.path);
    }
    function guarded() {
        expect(form.preventDismissal()).toBe(true);
        expect(field.isConnected && field.readOnly).toBe(true);
        expect(field.value).toBe(prose);
        expect(status.textContent).toContain(warning);
        expect(field.getAttribute('aria-describedby')).toBe(status.id);
        expect(controls('Save')).toHaveLength(0);
        expect(only('Copy draft', footer).disabled).toBe(false);
        expect(only('Discard draft', footer).disabled).toBe(false);
    }
    if (!retireAfterEpisode) guarded();
    const discard = () => {only('Discard draft', footer).click(); expect(sheet.isConnected).toBe(false);};
    return {f, capture, episode, season, state, original, paths, sheet, body, field, group, status, guarded, discard, form, problem};
}

describe('TV mobile recovery ownership', () => {
    it('retains code indentation through the episode form, publication check and interrupted transfer', async () => {
        const t = await interrupted(true, false, false, '    Example\n    Last line  ');
        t.guarded();
    });

    it.each([true, false])('names the unverified Season once and explains confirmation on mobile=%s', async mobile => {
        const t = await interrupted(mobile);
        const message = 'Could not verify the TV write · ' + t.season.path + ' · Review recovery needs confirmation';
        expect(t.status.textContent).toContain(message);
        expect(t.status.textContent!.split(t.season.path)).toHaveLength(2);
        expect((t.problem as Error).message).toBe(message);
        if (mobile) t.discard();
        expect(only(retryLabel).closest('.library-toast')?.querySelector('.library-toast-label')?.textContent).toBe(message);
    });

    it('keeps both paths when the changed Episode and unconfirmed Season differ', async () => {
        const t = await interrupted(true, false, true);
        expect(t.status.textContent).toContain('TV logging target changed · ' + t.episode.path +
            ' · Review recovery needs confirmation · ' + t.season.path);
        expect(t.f.texts.get(t.episode.path)).toContain('Independent edit.');
        t.guarded();
    });

    it('publishes no initial Retry after runtime disposal between the Episode write and failed rollback', async () => {
        const t = await interrupted(true, true);
        expect(t.state.active).toBe(false);
        expect(t.sheet.isConnected).toBe(false);
        expect(t.paths()).toEqual(['E1.md']);
        expect(t.f.texts.get(t.season.path)).toBe(t.original.get(t.season.path));
        expect(t.problem).toBeInstanceOf(TvReviewRecoveryError);
        expect((t.problem as Error & {takeRetry?: unknown}).takeRetry).toBeUndefined();
        expect(notices).not.toHaveBeenCalled();
        expect(controls(retryLabel)).toHaveLength(0);
    });

    it.each(['inline', 'returned notice'])('retains %s Retry while another writer holds the pair without writing', async owner => {
        const t = await interrupted();
        if (owner === 'returned notice') t.discard();
        const button = only(retryLabel);
        expect(t.body.contains(button)).toBe(owner === 'inline');
        const before = new Map(t.f.texts);
        let unblock!: () => void;
        const gate = new Promise<void>(resolve => {unblock = resolve;});
        const verify = vi.fn(async () => {await gate; throw Error('Blocker cancelled before writing');});
        const blocker = writeTvReview(t.f.app, {...t.capture, verify}, 1,
            {date: '2026-01-04', grade: 'B', review: 'A different draft.'}, 'Blocked');
        try {
            expect(verify).toHaveBeenCalledTimes(1);
            button.click();
            await vi.waitFor(() => expect(document.body.textContent).toContain('already in progress'));
            expect(only(retryLabel).disabled).toBe(false);
            expect(t.paths()).toEqual(['E1.md', 'Season.md']);
            expect(t.f.texts).toEqual(before);
            if (owner === 'inline') t.guarded();
        } finally {
            unblock();
            await expect(blocker).rejects.toThrow('Blocker cancelled before writing');
        }
        expect(t.paths()).toEqual(['E1.md', 'Season.md']);
        only(retryLabel).click();
        await vi.waitFor(() => expect(t.f.texts).toEqual(t.original));
        expect(t.paths()).toEqual(['E1.md', 'Season.md', 'Season.md', 'E1.md']);
        expect(controls(retryLabel)).toHaveLength(0);
        if (owner === 'inline') {t.guarded(); t.discard();}
    });

    it('keeps one described Retry in the scrollable body and restores both images once on double activation', async () => {
        const t = await interrupted();
        const button = only(retryLabel);
        expect(button.parentElement).toBe(t.body);
        expect(button.getAttribute('aria-describedby')).toBe(t.status.id);
        expect(t.group.hidden || t.group.style.display === 'none').toBe(true);
        expect(document.querySelector('.library-toast-action')).toBeNull();
        button.focus();
        button.click();
        expect(button.disabled).toBe(true);
        button.click();
        await vi.waitFor(() => expect(button.isConnected).toBe(false));
        expect(document.activeElement).toBe(t.field);
        expect(t.status.textContent).toContain('Recovery complete');
        expect(t.paths()).toEqual(['E1.md', 'Season.md', 'Season.md', 'E1.md']);
        expect(t.f.texts).toEqual(t.original);
        t.guarded();
        t.discard();
        expect(controls(retryLabel)).toHaveLength(0);
    });

    it.each(['E1.md', 'Season.md'])('preserves the newer %s and retires the conflicting Retry', async path => {
        const t = await interrupted();
        t.f.texts.set(path, t.f.texts.get(path)! + 'Another edit.\n');
        const before = new Map(t.f.texts);
        only(retryLabel, t.sheet).click();
        await vi.waitFor(() => expect(t.status.textContent).toContain('target changed'));
        expect(t.status.textContent).toContain(path);
        t.guarded();
        t.discard();
        expect(controls(retryLabel)).toHaveLength(0);
        expect(t.f.texts).toEqual(before);
        expect(t.paths()).toEqual(['E1.md', 'Season.md']);
    });

    it('allows a retryable read failure to settle and returns the unspent action once on Discard', async () => {
        const t = await interrupted();
        const button = only(retryLabel, t.body);
        t.state.unreadable = true;
        button.click();
        expect(button.disabled).toBe(true);
        await vi.waitFor(() => expect(button.disabled).toBe(false));
        expect(only(retryLabel)).toBe(button);
        expect(t.paths()).toEqual(['E1.md', 'Season.md']);
        t.guarded();
        t.discard();
        t.form.retire();
        button.click();
        t.state.unreadable = false;
        const returned = only(retryLabel);
        expect(returned.closest('.library-toast')).not.toBeNull();
        returned.click();
        await vi.waitFor(() => expect(t.f.texts).toEqual(t.original));
        expect(t.paths()).toEqual(['E1.md', 'Season.md', 'Season.md', 'E1.md']);
        expect(controls(retryLabel)).toHaveLength(0);
    });

    it('returns the offer only after an in-flight failed read settles following disposal', async () => {
        const t = await interrupted();
        t.state.unreadable = true;
        only(retryLabel, t.body).click();
        t.discard();
        expect(controls(retryLabel)).toHaveLength(0);
        await vi.waitFor(() => expect(controls(retryLabel)).toHaveLength(1));
        expect(only(retryLabel).closest('.library-toast')).not.toBeNull();
        expect(t.paths()).toEqual(['E1.md', 'Season.md']);
    });

    it('reports a terminal refusal after dismissal without offering a stale Retry', async () => {
        const t = await interrupted();
        t.f.texts.set('Season.md', t.f.texts.get('Season.md')! + 'Newer text.');
        const before = new Map(t.f.texts);
        only(retryLabel, t.body).click();
        t.discard();
        await vi.waitFor(() => expect(document.body.textContent).toContain('target changed'));
        expect(document.body.textContent).toContain('Season.md');
        expect(controls(retryLabel)).toHaveLength(0);
        expect(t.f.texts).toEqual(before);
        expect(t.paths()).toEqual(['E1.md', 'Season.md']);
    });

    it('never hands off an unused action to a retired runtime', async () => {
        const t = await interrupted();
        const button = only(retryLabel, t.body);
        t.state.active = false;
        t.discard();
        button.click();
        expect(controls(retryLabel)).toHaveLength(0);
        expect(t.paths()).toEqual(['E1.md', 'Season.md']);
    });

    it('cannot resume or republish after runtime retirement', async () => {
        const t = await interrupted();
        const button = only(retryLabel, t.body);
        t.state.active = false;
        button.click();
        await vi.waitFor(() => expect(button.isConnected).toBe(false));
        t.guarded();
        t.discard();
        expect(controls(retryLabel)).toHaveLength(0);
        expect(t.paths()).toEqual(['E1.md', 'Season.md']);
    });

    it('keeps the desktop notice usable and refuses takeover by a foreign document', async () => {
        const t = await interrupted(false);
        const original = only(retryLabel);
        expect(original.closest('.library-toast')).not.toBeNull();
        expect(t.sheet.contains(original)).toBe(false);
        const error = t.problem as Error & {takeRetry?: (doc: Document) => unknown};
        expect(error.takeRetry?.(document.implementation.createHTMLDocument())).toBeUndefined();
        t.discard();
        expect(only(retryLabel)).toBe(original);
        original.click();
        await vi.waitFor(() => expect(t.f.texts).toEqual(t.original));
        expect(t.paths()).toEqual(['E1.md', 'Season.md', 'Season.md', 'E1.md']);
    });
});
