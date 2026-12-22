

import {ButtonComponent, Menu, Notice, SettingGroup, type App} from 'obsidian';
import {displayDate} from './display-format';
import {MobileModal} from './mobile-sheet';
import type {TranscriptDeps, TranscriptPatch, TranscriptReading} from './plays-transcript';

const BEGIN = '<!-- folio-transcript: begin -->', END = '<!-- folio-transcript: end -->';
export interface SpeakerRow {n: number; name: string;}

/** Reads the Speakers property the way the sync does: `1: Adam Kempenaar; 2: Josh Larsen`. */
export function parseSpeakers(raw: string): Map<number, string> {
    const names = new Map<number, string>();
    for (const part of raw.split(/[;,]\s*/u)) {
        const match = /^\s*(\d+)\s*[:=]\s*(.+?)\s*$/u.exec(part);
        if (match) names.set(Number(match[1]), match[2]);
    }
    return names;
}
/** The sync splits on `;` and `,`, so a name can't hold either. Blank rows are dropped; no names at all means no property. */
export function formatSpeakers(rows: readonly SpeakerRow[]): string | undefined {
    const parts = rows.map(row => ({n: row.n, name: row.name.replace(/[;,]/gu, ' ').replace(/\s+/gu, ' ').trim()})).filter(row => row.name);
    return parts.length ? parts.map(row => `${row.n}: ${row.name}`).join('; ') : undefined;
}
/** Everyone the transcript numbers and everyone already named; two blank rows before there's a transcript to go by. */
export function speakerRows(raw: string, text: string): SpeakerRow[] {
    const names = parseSpeakers(raw), from = text.indexOf(BEGIN), to = text.indexOf(END);
    const heard = from >= 0 && to > from ? [...text.slice(from, to).matchAll(/^\*\*Speaker (\d+) · /gmu)].map(match => Number(match[1])) : [];
    const numbers = [...new Set([...names.keys(), ...heard])].sort((a, b) => a - b);
    return (numbers.length ? numbers : [1, 2]).map(n => ({n, name: names.get(n) ?? ''}));
}

class SpeakerNamesModal extends MobileModal {
    private busy = false; private focusFrame = 0;
    constructor(app: App, private readonly title: string, private readonly rows: SpeakerRow[], private readonly save: (rows: readonly SpeakerRow[]) => Promise<unknown>) {super(app);}
    onOpen(): void {
        this.setTitle('Speaker names');
        this.titleEl.createSpan({cls: 'library-modal-context', text: this.title});
        this.modalEl.addClass('library-finish-modal', 'library-speaker-names', 'library-ui');
        const list = this.contentEl.createDiv({cls: 'library-finish-group'}), group = new SettingGroup(list);
        const add = (row: SpeakerRow) => {group.addSetting(setting => {setting.setName(`Speaker ${row.n}`).addText(text => {text.setPlaceholder('Name').setValue(row.name).onChange(value => {row.name = value;});});});};
        this.rows.forEach(add);
        const buttons = this.contentEl.createDiv({cls: 'modal-button-container library-finish-actions'});
        new ButtonComponent(buttons).setButtonText('Add speaker').onClick(() => {
            const row = {n: Math.max(0, ...this.rows.map(r => r.n)) + 1, name: ''};
            this.rows.push(row); add(row);
            [...list.querySelectorAll('input')].at(-1)?.focus();
        });
        const run = () => {
            if (this.busy) return;
            this.busy = true; save.setDisabled(true);
            void this.save(this.rows).then(() => this.close()).catch((error: unknown) => {this.busy = false; save.setDisabled(false); new Notice(error instanceof Error ? error.message : 'Couldn’t save the names · try again');});
        };
        const save = new ButtonComponent(buttons).setButtonText('Save').setCta().onClick(run);
        for (const mods of [[], ['Mod']] as const) this.scope.register([...mods], 'Enter', evt => {evt.preventDefault(); run(); return false;});
        const win = this.modalEl.ownerDocument.defaultView;
        this.focusFrame = win?.requestAnimationFrame(() => {this.focusFrame = 0; [...list.querySelectorAll('input')].find(input => !input.value)?.focus({preventScroll: true});}) ?? 0;
    }
    onClose(): void {if (this.focusFrame) this.modalEl.ownerDocument.defaultView?.cancelAnimationFrame(this.focusFrame); this.focusFrame = 0; this.contentEl.empty();}
}

/** What saving names writes. A transcript already drawn only takes new names when the sync draws it again, so it's asked for again. */
export function speakersPatch(before: string, rows: readonly SpeakerRow[], managed: boolean, reading: TranscriptReading): TranscriptPatch | null {
    const next = formatSpeakers(rows);
    if ((next ?? '') === before) return null;
    return {Speakers: next, ...(managed && reading.state === 'there' ? {Transcript: 'wanted'} : {})};
}
const namedLabel = (title: string, rows: readonly SpeakerRow[]): string => {
    const count = parseSpeakers(formatSpeakers(rows) ?? '').size;
    return count ? `${title} · ${count} speaker${count === 1 ? '' : 's'} named` : `${title} · speaker names cleared`;
};

export async function openTranscriptMenu(deps: TranscriptDeps, reading: TranscriptReading, pill: HTMLElement): Promise<void> {
    const {app, file, title, write, run} = deps, heard = deps.kind === 'podcast-episode', text = await app.vault.cachedRead(file), managed = text.includes(BEGIN);

    const drawable = managed || !reading.section, when = reading.date ? displayDate(reading.date, false) : '';
    // One line each: a phone's menu cuts a long one off, and the fix is the part that matters.
    const lines = reading.state === 'asked' ? ['Comes with the next sync'] : reading.state === 'there' ? (when ? [`Added ${when}`] : [])
        : heard ? [when ? `Not found ${when}` : 'Not found', 'Open its transcript once in Podcasts'] : [when ? `No captions found ${when}` : 'No captions found'];
    const menu = new Menu();
    for (const line of lines) menu.addItem(item => item.setTitle(line).setDisabled(true));
    if (lines.length) menu.addSeparator();
    if (reading.section) menu.addItem(item => item.setTitle('Go to transcript').setIcon('scroll-text').onClick(() => void app.workspace.openLinkText(`${file.path}#Transcript`, file.path, false)));
    if (heard && drawable) menu.addItem(item => item.setTitle('Speaker names…').setIcon('users').onClick(() => void run(async () => {
        const fresh = await app.vault.read(file);
        new SpeakerNamesModal(app, title, speakerRows(deps.speakers, fresh), async rows => {
            const patch = speakersPatch(deps.speakers, rows, fresh.includes(BEGIN), reading);
            if (patch) await write(file, patch, namedLabel(title, rows));
        }).open();
    })));
    if (reading.state === 'asked') menu.addItem(item => item.setTitle('Cancel request').setIcon('x-circle').onClick(() => void run(() => write(file, {Transcript: undefined}, `${title} · transcript request cancelled`))));
    else if (drawable) menu.addItem(item => item.setTitle('Ask again').setIcon('rotate-ccw').onClick(() => void run(() => write(file, {Transcript: 'wanted'}, `${title} · transcript asked for`))));
    const box = pill.getBoundingClientRect();
    menu.showAtPosition({x: box.left, y: box.bottom + 4}, pill.ownerDocument);
}
