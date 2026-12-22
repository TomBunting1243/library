import type {App, TFile} from 'obsidian';
import {stringValue} from './lens';
import type {TheaterReceipt} from './theater-create';
import {isTheaterFile} from './theater-model';
import {theaterLinkPath} from './theater-transaction';

export const WATCH_MODES = ['Service or format', 'Theater'] as const;
export const ADD_THEATER = '\u0000add-theater';
export const CHOOSE_THEATER = 'Choose a theater';
export const THEATER_CHANGED = 'The theater changed. Choose it again.';

export type OpenTheaterChild = (signal: AbortSignal, admit?: () => boolean) => Promise<TheaterReceipt | null>;
export type TheaterChoice = Readonly<{file: TFile; path: string; link: string}>;
export type WatchSource = Readonly<{value: string; theater?: TheaterChoice}>;

export function savedTheaters(app: App): TheaterChoice[] {
    return app.vault.getMarkdownFiles().filter(file => isTheaterFile(app, file))
        .sort((a, b) => a.basename.localeCompare(b.basename))
        .map(file => ({file, path: file.path, link: `[[${file.path.replace(/\.md$/u, '')}|${file.basename}]]`}));
}

export function theaterIsCurrent(app: App, choice: TheaterChoice): boolean {
    return theaterLinkPath(choice.link) === choice.path && choice.file.path === choice.path && app.vault.getFileByPath(choice.path) === choice.file && isTheaterFile(app, choice.file);
}

export function theaterChoice(app: App, receipt: TheaterReceipt): TheaterChoice {
    const choice = {file: receipt.file, path: receipt.file.path, link: receipt.link};
    if (!theaterIsCurrent(app, choice)) throw new Error(THEATER_CHANGED);
    return choice;
}

export function hasSavedWatchSource(value: unknown): boolean {
    return Array.isArray(value) ? value.some(hasSavedWatchSource) : value != null && stringValue(value).trim().length > 0;
}

export function serviceName(value: string): string {
    const name = value.trim();
    return name === '-' || /[\p{Cc}[\]|]/u.test(value) ? '' : name;
}

export function sourceDetailError(mode: string, values: readonly string[]): 'link' | 'missing' | null {
    if (values.length !== 1) return 'missing';
    if (mode === 'Theater') return theaterLinkPath(values[0]) ? null : 'link';
    return mode === 'Service or format' && serviceName(values[0]) ? null : 'missing';
}
