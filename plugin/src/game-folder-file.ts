import type {TFile, Vault} from 'obsidian';
import {checkOriginalGameRoot, validComponent, type GameCreationScope} from './media-folders';
import {isScopedGameCreationCandidate} from './game-note-eligibility';

export type GameFileTarget = Readonly<{file: TFile; path: string}>;
const decoder = new TextDecoder('utf-8', {fatal: true, ignoreBOM: true});
export const gameFileStamp = (file: TFile) => ({path: file.path, ...file.stat});
export type GameFileStamp = ReturnType<typeof gameFileStamp>;

/** Start and moves can delete or replace a position. Preserve any other authored value. */
export function checkGameQueuePosition(value: unknown): void {
    if (value == null || value === '') return;
    if (typeof value === 'number' || (typeof value === 'string' && /^\d+(?:\.\d+)?$/u.test(value.trim()))) {
        const position = Number(value);
        if (Number.isFinite(position) && position > 0 && (!Number.isInteger(position) || Number.isSafeInteger(position))) return;
    }
    throw new Error('Library: check Queue Position before changing this game.');
}

export function scopedGameFiles(vault: Vault, scope: GameCreationScope) {
    const admitted = (file: TFile) => isScopedGameCreationCandidate(file, scope) && validComponent(file.name);
    const check = ({file, path}: GameFileTarget) => {
        checkOriginalGameRoot(vault, scope);
        if (!admitted(file) || file.path !== path || vault.getFileByPath(path) !== file) {
            throw new Error('Library: the Game moved or was replaced');
        }
    };
    return {admitted, ...guardedGameFiles(vault, check)};
}

export function guardedGameFiles(vault: Vault, check: (target: GameFileTarget) => void,
    readText = async ({file}: GameFileTarget) => decoder.decode(await vault.readBinary(file)),
) {
    const checkStamp = (file: TFile, expected: GameFileStamp, changed: () => Error) => {
        check({file, path: expected.path});
        const {mtime, ctime, size} = file.stat;
        if (mtime !== expected.mtime || ctime !== expected.ctime || size !== expected.size) throw changed();
    };
    const read = async (target: GameFileTarget) => {
        check(target);
        const text = await readText(target);
        check(target);
        return text;
    };

    /** Matching bytes after a rejected process call confer no ownership. */
    const publish = async (target: GameFileTarget, expected: string, next: string, verify: (current: string) => void,
        action: 'save' | 'restore', changed: () => Error) => {
        let entered = false, offered = false;
        try {
            const saved = await vault.process(target.file, current => {
                entered = true;
                check(target);
                if (current !== expected) throw changed();
                verify(current);
                offered = true;
                return next;
            });
            const stamp = gameFileStamp(target.file);
            if (!offered || saved !== next || await read(target) !== next) {
                throw new Error('Library: Game write was not acknowledged');
            }
            checkStamp(target.file, stamp, changed);
            return stamp;
        } catch (error) {
            if (entered && !offered) throw error;
            throw Object.assign(new Error(`Library: could not confirm the Game ${action} · check ${target.path}`, {cause: error}), {
                hasPartialWrites: true,
            });
        }
    };
    return {check, checkStamp, read, publish};
}
