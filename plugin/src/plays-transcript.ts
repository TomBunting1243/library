


import type {App, TFile} from 'obsidian';
import {preserveMediaFrontmatter, splitMediaFrontmatter} from './media-frontmatter';
import {loadChunk} from './module-loader';
import {stringValue} from './lens';

type MenuChunk = typeof import('./chunks/transcript-menu');
export type TranscriptPatch = {Transcript?: string; Speakers?: string};
export type TranscriptWrite = (file: TFile, patch: TranscriptPatch, label: string) => Promise<unknown>;
export type TranscriptState = 'none' | 'asked' | 'there' | 'missing';
export interface TranscriptReading {state: TranscriptState; date: string; section: boolean;}
export interface TranscriptDeps {app: App; file: TFile; kind: string; title: string; speakers: string; write: TranscriptWrite; run: (work: () => unknown) => Promise<void>;}

const WORDS: Readonly<Record<TranscriptState, string>> = {none: 'Ask for transcript', asked: 'Transcript asked for', there: 'Transcript added', missing: 'No transcript yet'};

/** The note's own answer: `Transcript: wanted`, the sync's `filled 2026-10-23` or `unavailable (checked 2026-10-23)`, and the section itself. */
export function readTranscript(fm: Record<string, unknown>, headings: ReadonlyArray<{heading: string; level: number}>): TranscriptReading {
    const raw = stringValue(fm.Transcript ?? '').trim(), section = headings.some(h => h.level === 2 && h.heading === 'Transcript');
    const state = raw === 'wanted' ? 'asked' : section ? 'there' : raw.startsWith('unavailable') ? 'missing' : 'none';
    return {state, date: /\d{4}-\d{2}-\d{2}/u.exec(raw)?.[0] ?? '', section};
}
/** The note with only these properties changed (undefined takes one away); every other byte stays. */
export function patchedNote(text: string, patch: TranscriptPatch): string {
    const {fm, body} = splitMediaFrontmatter(text);
    return preserveMediaFrontmatter(text, {...fm, ...patch}, body);
}
/** The header tool: none asks at once, with Undo. Every other state opens its menu. */
export function transcriptTool(deps: TranscriptDeps, reading: TranscriptReading): {label: string; icon: string; on: boolean; go(pill: HTMLElement): void} {
    let current = reading;
    const paint = (pill: HTMLElement, state: TranscriptState) => {
        pill.setAttr('data-tool', WORDS[state]);
        pill.querySelector('.lh-tool-label')?.setText(WORDS[state]);
        pill.toggleClass('is-on', state === 'asked' || state === 'there');
    };
    return {label: WORDS[reading.state], icon: 'scroll-text', on: reading.state === 'asked' || reading.state === 'there', go: pill => {
        if (pill.dataset.busy) return;
        pill.dataset.busy = '1';
        const before = current;
        const work = current.state === 'none' ? async () => {
            current = {...current, state: 'asked'}; paint(pill, 'asked');
            try {await deps.write(deps.file, {Transcript: 'wanted'}, `${deps.title} · transcript asked for`);}
            catch (error) {current = before; paint(pill, before.state); throw error;}
        } : async () => (await loadChunk<MenuChunk>('transcript-menu')).openTranscriptMenu(deps, current, pill);
        void deps.run(work).finally(() => {delete pill.dataset.busy;});
    }};
}
