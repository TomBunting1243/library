import {setIcon, type App, type TFile} from 'obsidian';
import type {Medium} from './media-lens-schemas';
import type {MediaRow} from './lens-index';
import {MEDIA, hubSub} from './dashboard-media';
import {KEEP_DAYS, KEEP_MARK, engagedAge, keepMark, lastEngaged} from './engaged';
import type {HiddenStore} from './hidden-store';
import type {ProductionEdits} from './production-edits';
import {openOneAtATime, type SheetStep, type SheetWrite, type Undo} from './one-at-a-time';




export interface StalledEntry {row: MediaRow; medium: Medium;}
export interface StalledActions {
    setStatus(file: TFile, status: string): Promise<unknown>;
    /** The title leaves "in progress" for this status, with no sheet: a game's playthrough ends in its history. */
    shelve(file: TFile, status: string, edits: ProductionEdits): Promise<unknown>;
}
export interface StalledDeps extends StalledActions {
    sorted: HiddenStore;
    cover(file: TFile): string;
}

const KEEP_WORD: Partial<Record<Medium, string>> = {tv: 'Keep watching', game: 'Keep playing'};
/** Dropping a show is its own status; a dropped game ends its playthrough and rests in Index (the Abandon action's rule). */
const DROP_STATUS: Partial<Record<Medium, string>> = {tv: 'Abandoned', game: 'Index'};
const CHOICES: ReadonlyArray<{id: 'finish' | 'backlog' | 'drop'; text: string; icon: string}> = [
    {id: 'finish', text: 'Mark finished', icon: 'check-circle'},
    {id: 'backlog', text: 'Back to backlog', icon: 'archive'},
    {id: 'drop', text: 'Drop', icon: 'circle-x'},
];

export const waitingLabel = (count: number): string => `${count.toLocaleString()} waiting on you`;
const undoOf = (result: unknown): Undo | null => (typeof result === 'function' ? result as Undo : null);

/** The hold's writes: earlier holds come off so marks don't pile up, and one Undo puts them all back. */
export function keepWrites(sorted: HiddenStore, path: string, days = KEEP_DAYS, now = Date.now()): SheetWrite[] {
    const earlier = [...sorted.keys(path)].filter(key => key.startsWith(KEEP_MARK));
    return [...earlier.map((key): SheetWrite => () => sorted.set(path, key, false)), () => sorted.set(path, keepMark(now, days), true)];
}

export function openStalledSheet(app: App, entries: readonly StalledEntry[], deps: StalledDeps): void {
    const render = ({row, medium}: StalledEntry, body: HTMLElement, step: SheetStep): void => {
        const file = row.file, write = (status: string): SheetWrite => async () => undoOf(await deps.shelve(file, status, step.edits));
        const answers = {
            finish: () => step.attempt(`${row.title} · finished`, async () => undoOf(await deps.setStatus(file, 'Completed'))),
            backlog: () => step.commit(`${row.title} → Backlog`, [write('Backlog')]),
            drop: () => step.commit(`${row.title} · dropped`, [write(DROP_STATUS[medium] ?? 'Index')]),
        };
        const list = body.createDiv({cls: 'library-stalled-choices'});
        for (const {id, text, icon} of CHOICES) {
            const button = list.createEl('button', {cls: `library-stalled-choice${id === 'drop' ? ' is-drop' : ''}`, attr: {type: 'button'}});
            setIcon(button.createSpan({cls: 'library-stalled-choice-icon', attr: {'aria-hidden': 'true'}}), icon);
            button.createSpan({text});
            button.addEventListener('click', answers[id]);
        }
        step.footer([
            {text: 'Not now', run: () => step.skip()},
            {text: KEEP_WORD[medium] ?? 'Keep', cta: true, run: () => step.commit(`${row.title} · kept for ${KEEP_DAYS} days`, keepWrites(deps.sorted, file.path))},
        ]);
    };
    openOneAtATime(app, {
        heading: 'Waiting on you',
        items: entries,
        key: entry => entry.row.file.path,
        identity: ({row, medium}) => {
            const def = MEDIA[medium], when = lastEngaged(row.frontmatter);
            return {title: row.title, image: deps.cover(row.file), icon: def.icon, meta: [hubSub(def, row), when === null ? 'Not started' : engagedAge(when)].filter(Boolean).join(' · ')};
        },
        render,
        doneText: 'All caught up',
    });
}
