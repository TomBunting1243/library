import {afterMotion, motionClass} from './motion-runtime';
import {libraryMotionReduced} from './motion-preference';



import {Component, Keymap, Menu, Notice, setIcon, type App, type TFile} from 'obsidian';
import {displayDate} from './display-format';
import {stringValue} from './lens';
import {EPISODE_ROW_HEIGHT, arrive, longPress} from './tv-page-widgets';

import type {HiddenStore} from './hidden-store';
import {undoNotice} from './production-edits';

export interface PlayLine {show?: string; date: string; note: string; title: string; url: string; length: string; state: string;}
export interface PlaysActions {
    favorite(file: TFile, on: boolean): Promise<unknown>;
}
export interface PlaysPageDeps {
    app: App;
    /** Null on previews, or before Library's bridge is ready: rows are then read-only. */
    actions?(): PlaysActions | null;
    cover(file: TFile): string;
    isMobile(): boolean;
}
/** How many rows a show's list draws before Show all (the newest first). */
export const PLAYS_SHOWN = 10;
const LINE = /^- (\d{4}-\d{2}-\d{2}) · (?:\[\[([^\]|]+)\|([^\]]+)\]\]|\[([^\]]+)\]\(([^)\s]+)\)|([^·]+?))(?: · (\d+h(?: \d{2}m)?|\d+m))?(?: · (finished|just started|.+ in))?\s*$/u;

/** The managed list's lines, newest first as written. Lines that aren't plays are skipped. */
export function parsePlays(lines: readonly string[]): PlayLine[] {
    const out: PlayLine[] = [];
    let inside = false;
    for (const line of lines) {
        if (line.includes('folio-plays: begin')) {inside = true; continue;}
        if (line.includes('folio-plays: end')) break;
        if (!inside) continue;
        const m = LINE.exec(line);
        if (!m) continue;
        out.push({date: m[1], note: m[2] ?? '', title: (m[3] ?? m[4] ?? m[6] ?? '').trim(), url: m[5] ?? '', length: m[7] ?? '', state: m[8] ?? 'finished'});
    }
    return out;
}
export const playsListEstimate = (count: number): number => Math.min(Math.max(count, 1), PLAYS_SHOWN) * EPISODE_ROW_HEIGHT + (count > PLAYS_SHOWN ? 36 : 0);

const videoId = (url: string): string => /[?&]v=([\w-]{6,})/u.exec(url)?.[1] ?? '';
const openNote = (app: App, file: TFile, evt: MouseEvent | KeyboardEvent): void => {void app.workspace.getLeaf(Keymap.isModEvent(evt)).openFile(file);};

function still(parent: HTMLElement, src: string, square: boolean, icon: string): void {
    const box = parent.createDiv({cls: 'library-ep-still' + (square ? ' is-square' : '')});
    if (!src) {setIcon(box, icon); box.addClass('is-empty'); return;}
    const img = box.createEl('img', {attr: {src, alt: '', loading: 'lazy', decoding: 'async'}});
    img.addEventListener('load', () => box.addClass('is-loaded'), {once: true});
    img.addEventListener('error', () => {img.remove(); setIcon(box, icon); box.addClass('is-empty');}, {once: true});
}

/** One play as a row. `note` is the episode note when it resolves; without one the row is still (no actions). */
export function playRow(parent: HTMLElement, deps: PlaysPageDeps, showFile: TFile, play: PlayLine, note: TFile | null, actions: PlaysActions | null, extraMenu?: (menu: Menu) => void): HTMLElement {
    const {app} = deps, heard = showFile.path.startsWith('Library/Podcast/'), fm = note ? app.metadataCache.getFileCache(note)?.frontmatter ?? {} : {};
    const fav0 = fm.Favorite === true;
    const live = Boolean(actions && note);
    const row = parent.createDiv({cls: 'library-ep-row is-play' + (play.state === 'finished' ? ' is-watched' : '') + (live ? ' is-live' : '')});
    row.dataset.path = note?.path ?? '';
    if (note) {row.tabIndex = 0; row.setAttr('role', 'link'); row.addEventListener('click', evt => openNote(app, note, evt)); row.addEventListener('keydown', evt => {if (evt.key === 'Enter' || evt.key === ' ') {evt.preventDefault(); openNote(app, note, evt);}});}
    else row.addClass('is-static');
    const url = (extraMenu ? play.url : '') || stringValue(fm.URL ?? '') || play.url, id = heard ? '' : videoId(url);
    still(row, heard ? deps.cover(showFile) : id ? `https://i.ytimg.com/vi/${id}/mqdefault.jpg` : '', heard, heard ? 'podcast' : 'youtube');
    const copy = row.createDiv({cls: 'library-ep-copy'});
    copy.createDiv({cls: 'library-ep-title'}).createSpan({text: play.title});
    const when = play.state === 'finished' ? `${heard ? 'Listened' : 'Watched'} ${displayDate(play.date, !extraMenu)}` : `${displayDate(play.date, !extraMenu)} · ${play.state}`;
    copy.createDiv({cls: 'library-ep-meta', text: [play.show, when, play.length].filter(Boolean).join(' · ')});
    const words = stringValue(fm['Quick Note'] ?? '').trim();
    if (words) copy.createDiv({cls: 'library-ep-summary is-yours', text: words});
    const tail = row.createDiv({cls: 'library-ep-tail'});
    const state = {favorite: fav0}, busy = new Set<string>();
    const button = (cls: string, name: string, icon: string) => {
        const b = tail.createEl('button', {cls: `library-ep-action ${cls}`, attr: {type: 'button'}});
        setIcon(b, icon);
        b.createSpan({cls: 'library-visually-hidden', text: name});
        b.addEventListener('click', evt => evt.stopPropagation());
        b.addEventListener('keydown', evt => evt.stopPropagation());
        return b;
    };
    if (!note && !extraMenu) return row;
    const file = note ?? showFile;
    // Optimistic: the control answers at once; a failed write draws the row again from the note.
    const run = (key: string, work: () => Promise<unknown>, shown: () => void) => {
        if (busy.has(key)) return;
        busy.add(key); shown(); row.dataset.shown = '1';
        void work().then(() => busy.delete(key)).catch(() => {busy.delete(key); row.replaceWith(playRow(createDiv(), deps, showFile, play, note, actions, extraMenu));});
    };
    let heart: HTMLButtonElement;
    const fave = () => {const on = !state.favorite; run('favorite', () => actions!.favorite(file, on), () => {state.favorite = on; heart.toggleClass('is-on', on); heart.setAttr('aria-pressed', String(on));});};
    if (note) button('library-ep-review', 'Open episode note', 'notebook-pen').addEventListener('click', evt => openNote(app, note, evt));
    if (live) {
        heart = button('library-ep-favorite' + (fav0 ? ' is-on' : ''), 'Favourite', 'heart');
        heart.setAttr('aria-pressed', String(fav0));
        heart.addEventListener('click', fave);
    }
    const menuAt = (at: {x: number; y: number}) => {
        const menu = new Menu();
        if (live) menu.addItem(item => item.setTitle(state.favorite ? 'Remove from favourites' : 'Add to favourites').setIcon('heart').onClick(fave));
        menu.addSeparator();
        menu.addItem(item => item.setTitle('Open in new tab').setIcon('file-plus').onClick(() => {void app.workspace.getLeaf('tab').openFile(file);}));
        if (url) menu.addItem(item => item.setTitle(heard ? 'Open in Podcasts' : 'Open on YouTube').setIcon('external-link').onClick(() => window.open(url, '_blank', 'noopener')));
        extraMenu?.(menu);
        menu.showAtPosition(at, row.ownerDocument);
    };
    row.addEventListener('contextmenu', evt => {evt.preventDefault(); evt.stopPropagation(); menuAt({x: evt.clientX, y: evt.clientY});});
    if (extraMenu) longPress(row, menuAt);
    return row;
}

/** Under the show's "Episodes" heading: the newest ten plays, then Show all. A row redraws when its note changes. */
export function mountPlaysList(root: HTMLElement, showFile: TFile, lines: readonly string[], deps: PlaysPageDeps, scope: Component): number {
    const plays = parsePlays(lines);
    root.addClass('library-ep-rows', 'library-plays-rows', 'library-ui');
    if (!plays.length) {root.remove(); return 0;}
    const {app} = deps;
    const resolve = (play: PlayLine) => play.note ? app.metadataCache.getFirstLinkpathDest(play.note, showFile.path) : null;
    const draw = (play: PlayLine) => playRow(root, deps, showFile, play, resolve(play), null);
    const shown = plays.slice(0, PLAYS_SHOWN);
    for (const play of shown) draw(play);
    if (plays.length > PLAYS_SHOWN) {
        const more = root.createEl('button', {cls: 'library-plays-more is-row', text: `Show all ${plays.length}`, attr: {type: 'button'}});
        more.addEventListener('click', () => {more.remove(); for (const play of plays.slice(PLAYS_SHOWN)) draw(play); arrive(root);});
    }
    scope.registerEvent(app.metadataCache.on('changed', file => {
        const play = plays.find(p => resolve(p)?.path === file.path), old = [...root.children].find(el => (el as HTMLElement).dataset.path === file.path);
        if (!play || !old) return;
        const next = playRow(createDiv(), deps, showFile, play, file, null);
        if (!(old as HTMLElement).dataset.shown) motionClass(next, 'is-updated');
        old.replaceWith(next);
    }));
    arrive(root);
    return shown.length;
}


export interface EpisodeMatch {note: TFile; show: TFile | null; play: PlayLine;}
export interface EpisodeLookup {forNote(path: string): Promise<EpisodeMatch[]>;}
export interface ListenedDeps extends PlaysPageDeps {episodes: EpisodeLookup; hidden: HiddenStore;}
/** Supporting Material's heard episodes. The same rows and synced hide keys as the existing surfaces. */
export async function mountListened(root: HTMLElement, file: TFile, deps: ListenedDeps, alive = () => true): Promise<{destroy(): void} | null> {
    let all;
    try {all = await deps.episodes.forNote(file.path);} catch {root.remove(); return null;}
    if (!alive() || !all.length) {root.remove(); return null;}
    root.addClass('library-listened', 'library-ui');
    const heading = root.createDiv({cls: 'markdown-rendered'}).createEl('h3', {text: 'Listened'});
    const count = heading.createSpan({cls: 'library-listened-count'});
    const list = root.createDiv({cls: 'library-ep-rows library-plays-rows'});
    const quiet = root.createDiv({cls: 'library-marginalia library-marginalia-reader library-marginalia-hidden'});
    const title = stringValue(deps.app.metadataCache.getFileCache(file)?.frontmatter?.Title ?? file.basename).replace(/\s*\(\d{4}\)\s*$/u, '');
    let expanded = false, showHidden = false, fading = false, destroyed = false;
    const paint = () => {
        if (destroyed || fading) return;
        const keys = deps.hidden.keys(file.path), visible = all.filter(row => !keys.has(row.note.path)), hidden = all.filter(row => keys.has(row.note.path));
        count.setText(visible.length ? String(visible.length) : ''); list.empty(); quiet.empty();
        const draw = (entry: typeof all[number], off: boolean) => {
            const row = playRow(list, deps, entry.show ?? entry.note, entry.play, entry.note, deps.actions?.() ?? null, menu => {
                menu.addItem(item => item.setTitle(off ? 'Show on this note' : 'Hide from this note').setIcon(off ? 'eye' : 'eye-off').onClick(() => {
                    if (fading) return;
                    fading = true;
                    const motion = !off && !libraryMotionReduced(row);
                    if (motion) row.addClass('is-leaving');
                    const fade = motion ? new Promise<void>(resolve => {afterMotion(row, 140, resolve);}) : Promise.resolve();
                    void deps.hidden.set(file.path, entry.note.path, !off).then(async undo => {
                        await fade; fading = false; paint();
                        const name = entry.play.title.length > 48 ? entry.play.title.slice(0, 47) + '…' : entry.play.title;
                        undoNotice(off ? `Showing ${name} on ${title}` : `Hidden from ${title} · ${name}`, undo);
                    }, () => {fading = false; row.removeClass('is-leaving'); new Notice(off ? 'Couldn’t show that · try again' : 'Couldn’t hide that · try again');});
                }));
            });
            if (off) {row.addClass('is-hidden'); row.createSpan({cls: 'library-visually-hidden', text: 'Hidden from this note'});}
        };
        for (const entry of visible.slice(0, expanded ? undefined : 5)) draw(entry, false);
        if (!expanded && visible.length > 5) list.createEl('button', {cls: 'library-plays-more is-row', text: `Show all ${visible.length}`, attr: {type: 'button'}}).addEventListener('click', () => {expanded = true; paint();});
        if (showHidden) for (const entry of hidden) draw(entry, true);
        quiet.toggleClass('library-section-hidden', !hidden.length);
        if (hidden.length) {
            quiet.createSpan({cls: 'library-marginalia-reader-text', text: `${hidden.length} hidden · `});
            quiet.createEl('button', {cls: 'library-marginalia-reader-action', text: showHidden ? 'Hide' : 'Show', attr: {type: 'button', 'aria-expanded': String(showHidden)}}).addEventListener('click', () => {showHidden = !showHidden; paint();});
        }
    };
    paint(); arrive(list);
    const off = deps.hidden.subscribe(paint);
    const changed = deps.app.metadataCache.on('changed', note => {if (all.some(row => row.note.path === note.path)) paint();});
    return {destroy: () => {destroyed = true; off(); deps.app.metadataCache.offref(changed); root.empty(); root.remove();}};
}
