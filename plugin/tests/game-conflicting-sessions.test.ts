import {expect, it} from 'vitest';
import {END, gameHistoryTable} from '../src/game-edits-core';
import {inspectFolderGame, prepareFolderPlay} from '../src/game-folder-session-state';
import {gameTitleHistory} from '../src/game-title-history';
import {captureGameCreationScope} from '../src/media-folders';
import {splitMediaFrontmatter} from '../src/media-frontmatter';
import {GameProductionBridge} from '../src/production-bridge-game';
import {resolveFrontmatter} from '../src/props';
import {clearRecentChanges} from '../src/undo-toast';
import {createMockApp, installObsidianDom, Notice, TFolder} from './obsidian-mock';

const root = 'Collection/Games', path = root + '/Signal.md';
const start = '2026-12-02', prior = '2026-12-08', today = '2026-12-11';
const personal = '## Review\n\nMy [[words]].  \n\n';
const fresh = '---\nType: game\nTitle: Signal\nStatus: Backlog\n---\n' + personal
    + '## Playthroughs\n\n' + gameHistoryTable([]) + '\n\n## Details\n\nLeave this alone.\n';
const caption = '#### Playthrough 1 · ' + prior + ' · Session · 1.25 h';
const sessions = (source: string) => {
    const {fm, body} = splitMediaFrontmatter(source);
    return gameTitleHistory(resolveFrontmatter(fm), body).filter(row => row.label === 'Played');
};

const cases = [
    {name: 'two identical real submissions', change: (s: string) => s, date: prior, hours: 1.25, notes: 'Previous thought.'},
    {name: 'copied caption exceeding active total', change: (s: string) => s.replace(caption, caption + '\n\n' + caption)},
    {name: 'caption claiming excess hours', change: (s: string) => s.replace('Session · 1.25 h', 'Session · 2 h')},
    {name: 'authored lifetime precision', change: (s: string) => s.replace('Time Played: 1.25', 'Time Played: 1.251')},
    {name: 'uncredited caption dated like the next submission', change: (s: string) => s.replace(caption, caption.replace(prior, today))},
];

it.each(cases)('scoped next session preserves evidence or explicitly refuses — $name', async scenario => {
    installObsidianDom();
    const playing = prepareFolderPlay(fresh, root, 'start', {mode: 'start', date: start}, today).after;
    const logged = prepareFolderPlay(playing, root, 'session',
        {mode: 'session', date: prior, hours: 1.25, notes: 'Previous thought.'}, today).after;
    expect(logged).toContain(caption);
    const before = scenario.change(logged), control = scenario.date === prior;
    if (!control) expect(before).not.toBe(logged);
    const previous = sessions(before);
    expect(previous).toHaveLength(control || scenario.name === 'authored lifetime precision' ? 1 : 0);
    const date = scenario.date ?? today, hours = scenario.hours ?? 0.5, notes = scenario.notes ?? 'New thought.';
    const {app, raw, addFile, files, texts, writes} = createMockApp();
    files.set(root, new TFolder(root));
    addFile(path, before);
    const file = app.vault.getFileByPath(path)!;
    Object.assign(raw.vault, {
        configDir: '.obsidian',
        getFolderByPath: (name: string) => files.get(name) instanceof TFolder ? files.get(name) : null,
        readBinary: async (target: typeof file) => new TextEncoder().encode(await raw.vault.adapter.read(target.path)).buffer,
    });
    const scope = captureGameCreationScope(app.vault, () => ({revision: 1, selection: {version: 1, paths: {game: root}}}));
    const bridge = new GameProductionBridge({
        app, today: () => today, alive: () => true, edits: {} as never, kindOf: () => 'game',
        playSheet: async (_file, mode, _context, check) => {
            check?.();
            expect(mode).toBe('session');
            return {mode: 'session', date, hours, notes};
        },
    });
    const count = Notice.shown.length;
    try {
        let undo: unknown;
        try {
            undo = await bridge.playInFolder(file, scope, 'session');
        } catch (error) {
            if (control) throw error;
            expect(String(error)).toMatch(/history needs review|conflicting session|inconsistent hours/iu);
            expect(writes).toEqual([]);
            expect(texts.get(path)).toBe(before);
            return;
        }
        if (typeof undo !== 'function') throw Error('Expected a verified save with Undo or an explicit refusal');
        const saved = await app.vault.read(file);
        const {fm, body} = splitMediaFrontmatter(saved);
        const oldBody = splitMediaFrontmatter(before).body;
        const insert = '\n\n#### Playthrough 1 · ' + date + ' · Session · ' + hours + ' h\n\n' + notes + '\n';
        expect(body.slice(body.indexOf(END) + END.length)).toBe(insert + oldBody.slice(oldBody.indexOf(END) + END.length));
        expect(body).toContain(personal);
        expect(body).toContain('| ' + (1.25 + hours) + ' | — |');
        expect(fm['Time Played']).toBeCloseTo(Number(splitMediaFrontmatter(before).fm['Time Played']) + hours, 9);
        expect(fm['Played On']).toEqual(control ? [prior] : [prior, today]);
        expect(fm['Last Session Date']).toBe(date);
        const projected = sessions(saved);
        // Ambiguous old captions may stay native. Adding today's date to Played On
        // must never turn a previously uncredited caption into another logged event.
        if (control || projected.length || previous.length) {
            expect(projected).toEqual([{date, label: 'Played', detail: 'Playthrough 1 · ' + hours + ' h', note: notes}, ...previous]);
        }
        await undo();
        expect(texts.get(path)).toBe(before);
        expect(writes.map(write => write.content)).toEqual([saved, before]);
    } finally {
        clearRecentChanges();
        Notice.shown.length = count;
    }
});

it('admits repeated backdated half-hundredths, orders by played date and exactly undoes each save', async () => {
    installObsidianDom();
    const playing = prepareFolderPlay(fresh, root, 'start', {mode: 'start', date: start}, today).after;
    const before = prepareFolderPlay(playing, root, 'session',
        {mode: 'session', date: prior, hours: 1.25, notes: 'Previous thought.'}, today).after;
    const draft = {mode: 'session', date: '2026-12-05', hours: '0.005', notes: 'Backfilled thought.'} as const;
    const original = {date: prior, label: 'Played', detail: 'Playthrough 1 · 1.25 h', note: 'Previous thought.'};
    const backfilled = {date: draft.date, label: 'Played', detail: 'Playthrough 1 · 0.01 h', note: draft.notes};
    const {app, raw, addFile, files, texts, writes} = createMockApp();
    files.set(root, new TFolder(root));
    addFile(path, before);
    const file = app.vault.getFileByPath(path)!;
    Object.assign(raw.vault, {
        configDir: '.obsidian',
        getFolderByPath: (name: string) => files.get(name) instanceof TFolder ? files.get(name) : null,
        readBinary: async (target: typeof file) => new TextEncoder().encode(await raw.vault.adapter.read(target.path)).buffer,
    });
    const scope = captureGameCreationScope(app.vault, () => ({revision: 1, selection: {version: 1, paths: {game: root}}}));
    const bridge = new GameProductionBridge({
        app, today: () => today, alive: () => true, edits: {} as never, kindOf: () => 'game',
        playSheet: async (_file, mode, context, check) => {
            check?.();
            expect(mode).toBe('session');
            expect(context.sessionError?.(draft)).toBe('');
            return draft;
        },
    });
    const count = Notice.shown.length;
    try {
        const images = [before];
        const undos: Array<() => Promise<void>> = [];
        expect(sessions(before)).toEqual([original]);
        for (const total of [1.26, 1.27]) {
            const {after} = prepareFolderPlay(images[images.length - 1], root, 'session', draft, today);
            expect(sessions(after)).toEqual(images.length === 1 ? [original, backfilled] : [original, backfilled, backfilled]);
            const {fm, body} = splitMediaFrontmatter(after);
            expect(fm).toMatchObject({'Time Played': total, 'Last Session Date': draft.date, 'Played On': [draft.date, prior]});
            expect(body).toContain('| 1 | In Progress | ' + start + ' | — | 3 | ' + total + ' | — |');
            const undo = await bridge.playInFolder(file, scope, 'session');
            if (typeof undo !== 'function') throw Error('Expected a verified session and Undo');
            expect(texts.get(path)).toBe(after);
            images.push(after);
            undos.push(async () => {await undo();});
        }
        await undos[1]();
        expect(texts.get(path)).toBe(images[1]);
        expect(sessions(await app.vault.read(file))).toEqual([original, backfilled]);
        await undos[0]();
        expect(texts.get(path)).toBe(before);
        expect(writes.map(write => write.content)).toEqual([images[1], images[2], images[1], before]);
    } finally {
        clearRecentChanges();
        Notice.shown.length = count;
    }
});

it('rechecks lifetime eligibility before dismissal when only the session hours change', () => {
    const before = [
        '---', 'Type: game', 'Title: Signal', 'Status: In Progress', 'Date Started: ' + start,
        'In Progress Count: 2', 'Time Played: 1.25', 'Last Session Date: ' + prior,
        'Played On: [2026-11-30, 2026-12-08]', '---', '## Playthroughs', '',
        gameHistoryTable([
            {id: 1, status: 'Completed', started: '2026-11-29', ended: '2026-11-30', days: 1, hours: 1.5, grade: '', origin: ''},
            {id: 2, status: 'In Progress', started: start, ended: '', days: 6, hours: 1.25, grade: '', origin: ''},
        ]),
        '', '#### Playthrough 2 · ' + prior + ' · Session · 1.25 h', '', 'Active thought.', '', '',
        '#### Playthrough 1 · 2026-11-30 · Session · 1.5 h', '', 'Previously uncredited.', '',
    ].join('\n');
    const existing = {label: 'Played', date: prior, detail: 'Playthrough 2 · 1.25 h', note: 'Active thought.'};
    expect(sessions(before)).toEqual([existing]);
    const sheet = inspectFolderGame(before, root, 'session', today);
    const draft = (hours: string) => ({mode: 'session' as const, date: today, hours, notes: 'New thought.'});
    const small = draft('0.005');
    expect(sheet.sessionError?.(small)).toBe('');
    for (const hours of ['0.5', '0.245']) {
        // 0.245 rounds to 0.25, exactly reaching the hidden earlier run's threshold.
        expect(sheet.sessionError?.(draft(hours))).toMatch(/conflicting session/iu);
        expect(() => prepareFolderPlay(before, root, 'session', draft(hours), today)).toThrow(/history needs review/iu);
        expect(sheet.sessionError?.(small)).toBe('');
    }
    const {after} = prepareFolderPlay(before, root, 'session', small, today);
    expect(splitMediaFrontmatter(after).fm['Time Played']).toBe(1.26);
    expect(sessions(after)).toEqual([{label: 'Played', date: today, detail: 'Playthrough 2 · 0.01 h', note: 'New thought.'}, existing]);
});
