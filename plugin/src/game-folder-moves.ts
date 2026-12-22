import {assertWishlistDestination} from './wishlist';
import {TFile, type App} from 'obsidian';
import type {GameCreationScope} from './media-folders';
import {checkGameQueuePosition, gameFileStamp as stamp, scopedGameFiles, type GameFileStamp as FileStamp, type GameFileTarget as Target} from './game-folder-file';
import {isGameCreateDestination, isScopedGameNote} from './game-note-eligibility';
import {stringValue} from './lens';
import {splitMediaFrontmatter} from './media-frontmatter';
import {resolveFrontmatter} from './props';

type GameRow = {file: TFile; frontmatter: Record<string, unknown>};
type Move = Target & {before: string; after: string};
type Postimage = (file: TFile, before: string, position: number | undefined) => Promise<string>;
const pending = new WeakSet<GameCreationScope['folder']>();
const status = (fm: Record<string, unknown>) => stringValue(fm.Status ?? '').replace(/[*"]/gu, '').split('·')[0].trim();
const gameProperties = (text: string) => resolveFrontmatter(splitMediaFrontmatter(text).fm);
const message = (error: unknown) => error instanceof Error ? error.message : String(error);

/** Bind rendered rows to one scope. A queued job owns the original row, destination and bytes. */
export function scopedGameMoves(app: App, scope: GameCreationScope, checkCurrent: () => void, alive: () => boolean) {
    const rendered = new WeakMap<GameRow, {file: TFile; expected: FileStamp}>();
    const {admitted, checkStamp: assertStamp, read, publish} = scopedGameFiles(app.vault, scope);
    const changed = () => new Error('Library: the Game changed; reopen Add game');
    const checkStamp = (file: TFile, expected: FileStamp) => assertStamp(file, expected, changed);
    const withFolder = async <T>(run: () => Promise<T>): Promise<T> => {
        if (pending.has(scope.folder)) throw new Error('Library: another Game move is still running');
        pending.add(scope.folder);
        try { return await run(); }
        finally { pending.delete(scope.folder); }
    };

    async function scanQueue() {
        checkCurrent();
        const members = () => scope.folder.children.filter((file): file is TFile => file instanceof TFile && admitted(file));
        const files = new Map(members().map(file => [file, stamp(file)]));
        const verify = () => {
            checkCurrent();
            const now = members();
            if (now.length !== files.size || now.some(file => !files.has(file))) throw changed();
            for (const [file, expected] of files) checkStamp(file, expected);
        };
        let tail = 0;
        for (const [file, expected] of files) {
            checkStamp(file, expected);
            const text = await read({file, path: expected.path});
            checkStamp(file, expected);
            if (!/^\uFEFF?---\r?\n/u.test(text) || /^\uFEFF?---\r?\n---(?:\r?\n|$)/u.test(text)) continue;
            const fm = gameProperties(text);
            if (isScopedGameNote(fm, scope.path) && status(fm) === 'Queue') {
                const position = Number(fm['Queue Position']);
                if (Number.isFinite(position)) tail = Math.max(tail, position);
            }
        }
        verify();
        return {
            verify,
            reserve() {
                const next = tail + 1;
                if (!Number.isFinite(next) || next <= tail) throw new Error('Library: Game queue positions need review');
                tail = next;
                return next;
            },
            acknowledged(file: TFile, expected: FileStamp) { files.set(file, expected); },
        };
    }

    const newer = () => new Error('Library: newer Game edits prevent Undo');
    const restore = (move: Move, verify: () => void) => publish(move, move.after, move.before, verify, 'restore', newer);
    const checkAlive = () => { if (!alive()) throw new Error('Library: Add Game is closed'); };

    return {
        bind: (row: GameRow) => {
            rendered.set(row, {file: row.file, expected: stamp(row.file)});
            return row;
        },
        prepare: async (rows: GameRow[], destination: string, postimage: Postimage) => {
            checkCurrent();
            if (!rows.length || !isGameCreateDestination(destination)) throw new Error('Library: Game move destination is unavailable');
            if (new Set(rows.map(row => row.file)).size !== rows.length) throw new Error('Library: duplicate Game move target');
            const selections: {target: Target; expected: FileStamp; before: string; fm: Record<string, unknown>}[] = [];
            for (const row of rows) {
                const binding = rendered.get(row);
                if (!binding || row.file !== binding.file) throw changed();
                const {file, expected} = binding, target = {file, path: expected.path};
                checkStamp(file, expected);
                const before = await read(target);
                checkCurrent();
                checkStamp(file, expected);
                const fm = gameProperties(before);
                if (!isScopedGameNote(fm, scope.path) || status(fm) !== status(row.frontmatter) || fm.Type !== row.frontmatter.Type) throw changed();
                assertWishlistDestination(app, 'game', destination, status(fm));
                if (status(fm) === 'In Progress') throw new Error('Library: open the game note to finish or discard the active playthrough first.');
                checkGameQueuePosition(fm['Queue Position']);
                if (destination !== 'Backlog') {
                    try {checkGameQueuePosition(fm['Backlog Position']);}
                    catch {throw new Error('Library: check Backlog Position before changing this game.');}
                }
                selections.push({target, expected, before, fm});
            }
            return () => withFolder(async () => {
                checkCurrent();
                const queue = destination === 'Queue' ? await scanQueue() : undefined;
                const planned = [];
                for (const {target, expected, before, fm} of selections) {
                    assertWishlistDestination(app, 'game', destination, status(fm));
                    const position = Number(fm['Queue Position']);
                    const allocated = queue && (status(fm) !== 'Queue' || !Number.isFinite(position) || position <= 0) ? queue.reserve() : undefined;
                    const after = await postimage(target.file, before, allocated);
                    if (before !== after) planned.push({move: {...target, before, after}, expected});
                }
                if (!planned.length) return {files: [], failures: [{message: 'Library: Already in ' + destination}]};
                const acknowledged: Move[] = [];
                const undo = () => withFolder(async () => {
                    checkAlive();
                    for (const move of acknowledged) {
                        if (await read(move) !== move.after) throw newer();
                    }
                    while (acknowledged.length) {
                        await restore(acknowledged.at(-1)!, checkAlive);
                        acknowledged.pop();
                    }
                });
                try {
                    for (const {move, expected} of planned) {
                        const published = await publish(move, move.before, move.after, current => {
                            checkCurrent();
                            checkStamp(move.file, expected);
                            const properties = gameProperties(current);
                            if (!isScopedGameNote(properties, scope.path)) throw changed();
                            assertWishlistDestination(app, 'game', destination, status(properties));
                            queue?.verify();
                        }, 'save', changed);
                        acknowledged.push(move);
                        queue?.acknowledged(move.file, published);
                    }
                } catch (error) {
                    const failures = [message(error)];
                    for (const move of [...acknowledged].reverse()) {
                        try {
                            await restore(move, () => { /* Recovery retains the original folder even if the host closed. */ });
                            acknowledged.splice(acknowledged.indexOf(move), 1);
                        } catch (failure) {
                            failures.push(`${move.path} · ${message(failure)}`);
                        }
                    }
                    const files = acknowledged.map(move => move.file);
                    const hasPartialWrites = files.length > 0 || (error instanceof Error && 'hasPartialWrites' in error);
                    return {files, failures: [{message: failures.join(' · ')}], hasPartialWrites, ...(files.length ? {undo} : {})};
                }
                return {files: acknowledged.map(move => move.file), ...(acknowledged.length ? {undo} : {})};
            });
        },
    };
}
