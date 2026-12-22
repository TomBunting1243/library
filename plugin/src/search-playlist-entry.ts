import {Notice, type TFile} from 'obsidian';
import type {MediaRow} from './lens-index';
import type {SnapshotSource} from './search-playlist-write';

type Entry = Omit<SnapshotSource, 'files'> & {
    name: string;
    rows: MediaRow[];
    pending: (verifiedPlaylist?: TFile) => boolean;
    results: (baseline: Map<TFile, MediaRow>) => MediaRow[];
    unchanged?: () => (() => boolean) | undefined;
    filter?: {query: string; total: number};
    close: (file: TFile) => void;
};

export function offerPlaylist(entry: Entry) {
    const {app, medium, read, active, name, filter} = entry;
    if (entry.pending()) return void new Notice('Wait for indexing to finish, then create the playlist.');
    const files = [...new Set(entry.rows.map(row => row.file))];
    if (!files.length) return void new Notice('Change the search or filter to match at least one title.');
    const paths = files.map(file => file.path), parents = files.map(file => file.parent);
    // A negative playlist filter may otherwise remove our own edits from the snapshot.
    const baseline = new Map(entry.rows.map(row => [row.file, row]));
    let reason = '';
    const refuse = (why: string) => {reason = why; return false;};
    let unchanged: (() => boolean) | undefined, applied = 0;
    const current = (writing = false, created?: TFile, verified?: ReadonlySet<TFile>) => {
        try {
            if (!active()) return refuse('Library closed.');
            if (!entry.current()) return refuse(entry.failureReason?.() || 'The search changed.');
            if (entry.pending(created)) return refuse('The library is indexing titles.');
            const count = writing ? verified?.size ?? 0 : 0;
            if (applied === count && unchanged?.()) return true;
            const owned = new Map<TFile, MediaRow>();
            if (writing && verified) for (const file of verified) {
                const row = baseline.get(file);
                if (!row || app.vault.getFileByPath(file.path) !== file || !file.parent
                    || app.vault.getFolderByPath(file.parent.path) !== file.parent) return refuse('A written title moved.');
                owned.set(file, row);
            }
            const fresh = [...new Set(entry.results(owned).map(row => row.file))];
            if (fresh.length !== files.length) return refuse('The number of matches changed.');
            if (!fresh.every((file, i) => file === files[i] && file.path === paths[i] && file.parent === parents[i])) return refuse('The matching titles or their order changed.');
            applied = count;
            unchanged = entry.unchanged?.();
            return true;
        } catch {return refuse('Could not verify the search.');}
    };
    void import('./search-playlist-sheet').then(({openSearchPlaylist}) => {
        if (!current()) return void new Notice('The results changed. Review the search and try again.');
        openSearchPlaylist({app, medium, files, read, active, current, failureReason: () => reason}, name, filter, file => {
            if (!active() || app.vault.getFileByPath(file.path) !== file) return;
            entry.close(file);
            void app.workspace.getLeaf(false).openFile(file).catch(() => {new Notice('Playlist created. Open it from your saved items.');});
        });
    }).catch(() => {new Notice('Couldn’t load the playlist. Review the search and try again.');});
}

export function snapshotRows(rows: MediaRow[], baseline: Map<TFile, MediaRow>) {
    return baseline.size ? rows.map(row => baseline.has(row.file)
        ? {...row, playlists: baseline.get(row.file)?.playlists, frontmatter: {...row.frontmatter, Playlists: baseline.get(row.file)?.frontmatter.Playlists}} : row) : rows;
}
