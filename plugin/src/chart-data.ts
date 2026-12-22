import type {TFile, Vault} from 'obsidian';
import {pathKey, validComponent} from './media-folders';

export const SALES_UNAVAILABLE = 'Sales data isn’t available. Check the data file linked from this note.';
export const SALES_EMPTY = 'No sales milestones are recorded.';

/** Bind both ends of a data link for the lifetime of one chart. */
export function captureChartData(vault: Vault, file: TFile, admitted: () => boolean) {
    const unchanged = (entry: TFile) => {
        const name = entry.path, {mtime, ctime, size} = entry.stat;
        return () => entry.path === name && vault.getFileByPath(name) === entry &&
            entry.stat.mtime === mtime && entry.stat.ctime === ctime && entry.stat.size === size;
    };
    const sameNote = unchanged(file);
    let sameData = () => true;
    const current = () => {
        try {return sameNote() && sameData() && admitted();}
        catch {return false;}
    };
    return {current, async readJson(dataPath: string) {
        const invalid = () => Error('Choose a visible JSON file in this vault.');
        const visible = () => {
            const config = pathKey(vault.configDir), key = pathKey(dataPath);
            return /\.json$/iu.test(dataPath) && dataPath.split('/').every(validComponent)
                && key !== config && !key.startsWith(config + '/');
        };
        if (!current() || typeof dataPath !== 'string' || !visible()) throw invalid();
        const data = vault.getFileByPath(dataPath);
        if (!data || data.path !== dataPath) throw invalid();
        const stable = unchanged(data);
        sameData = () => visible() && stable();
        const source = await vault.read(data);
        if (!current()) throw invalid();
        try {return JSON.parse(source) as unknown;}
        catch {throw Error('Invalid chart JSON.');}
    }};
}
