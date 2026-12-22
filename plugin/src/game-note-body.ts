import type {DocumentBlock} from './document-derived';
import {Keymap, type App, type Component, type TFile} from 'obsidian';
import {displayDate} from './display-format';
import {gameBodyFacts, sessionCaptions, type GameFact} from './game-note-body-model';
import {button} from './kit/button';

type Fields = Record<string, unknown>;
export interface GameNoteOptions {
    app: App;
    file: TFile;
    kind: string;
    text: string;
    fm: Fields;
    scope: Component;
    current: () => boolean;
    includes?: (block: DocumentBlock) => boolean;
    separateCredits?: boolean;
}

const native = '[data-library-plain], .markdown-source-view:not(.is-live-preview)';
const reserved = /(?:^|\/)RESUME_SESSION(?:\.md)?$/iu;

/** Reading passes a block at a time. Live Preview passes the rendered play
 * section. Leave Markdown, links, folding and nested thoughts where they are. */
export function enhanceGameSessions(el: HTMLElement, text: string, fm: Fields, lineStart?: number): void {
    if (el.closest(native)) return;
    const titles = el.querySelectorAll<HTMLElement>(':scope > h4:not(.library-game-session)');
    if (!titles.length) return;
    const {captions, first, firstLine} = sessionCaptions(text, fm);
    let labelled = !!el.querySelector('.library-game-journal');
    for (const title of titles) {
        const key = title.textContent?.trim() ?? '', entry = captions.get(key);
        if (!entry?.count || [...title.children].some(child => !child.classList.contains('heading-collapse-indicator'))) continue;
        const original = [...title.childNodes].find(node => node.nodeType === 3 && node.textContent?.trim() === key);
        if (!original) continue;
        title.classList.add('library-game-session', 'library-kit');
        if (el.childElementCount === 1) el.classList.remove('library-section-hidden');
        // Keep the original label available when the styled view is disabled.
        const raw = title.createSpan({cls: 'game-session-source'});
        raw.appendChild(original);
        const label = title.createSpan({cls: 'game-session-label'});
        if (!labelled && key === first && (entry.count <= titles.length || lineStart === firstLine)) {
            label.createSpan({cls: 'library-game-journal', text: 'Session journal'});
            labelled = true;
        }
        label.createEl('time', {text: displayDate(entry.date), attr: {datetime: entry.date}});
        label.createEl('small', {text: entry.detail});
        entry.count--;
    }
}

const mounts = new WeakMap<HTMLElement, AbortController>();

/** The standard header owns the screenshot chooser and play actions. The note body holds the images.
 * Link only an explicit wiki target which resolves to a current local note. */
export function mountGameNoteBody(root: HTMLElement, options: GameNoteOptions): void {
    if (!options.current()) return;
    mounts.get(root)?.abort();
    const {app, file, scope, kind, text, fm, includes = () => true, separateCredits} = options;
    if (kind !== 'game' || reserved.test(file.path) || root.closest(native)) return;
    const path = file.path, stamp = file.stat.mtime;
    const owner = new (root.ownerDocument.defaultView?.AbortController ?? AbortController)();
    const {signal} = owner;
    const current = () => !signal.aborted && options.current() && file.path === path && file.stat.mtime === stamp
        && app.vault.getFileByPath(path) === file;
    if (!current()) return;
    const {progress, details, companies, title} = gameBodyFacts(text, fm);
    if (!progress.length && !details.length && !companies.length) return;
    const body = root.ownerDocument.createElement('div');
    body.className = 'library-game-body library-kit fd';
    const value = (parent: HTMLElement, item: string) => {
        const match = /^\[\[([^\]|#\r\n]+)(?:\|([^\]\r\n]+))?\]\]$/u.exec(item);
        const link = match?.[1].trim() ?? '';
        const label = match?.[2]?.trim() || link.split('/').pop()?.replace(/\.md$/iu, '') || item;
        const target = link && !reserved.test(link) && !link.includes(':') && app.metadataCache.getFirstLinkpathDest(link, path);
        if (!target || target.extension !== 'md' || reserved.test(target.path) || target === file) {
            parent.createSpan({text: label});
            return;
        }
        const destination = target.path;
        button(parent, {kind: 'link', label, signal, onClick: event => {
            if (!current() || target.path !== destination || app.vault.getFileByPath(destination) !== target
                || app.metadataCache.getFirstLinkpathDest(link, path) !== target) return;
            void app.workspace.getLeaf(Keymap.isModEvent(event)).openFile(target);
        }});
    };
    const group = (title: string, facts: GameFact[]) => {
        if (!facts.length) return;
        const section = body.createEl('section');
        section.createEl('h2', {text: title});
        const list = section.createEl('dl');
        if (facts[0][0] === 'Original release' && facts[1]?.[0] === 'First platform') list.addClass('game-release-pair');
        for (const [label, items] of facts) {
            const row = list.createDiv();
            row.createEl('dt', {text: label});
            const dd = row.createEl('dd');
            for (const [i, item] of items.entries()) {
                if (i) dd.append(', ');
                value(dd, item);
            }
        }
    };
    if (includes('progress')) group('Progress', progress);
    // Keep the legacy combined record unless Credits has its own placement.
    if (includes('details')) group(title, separateCredits ? details : [...details, ...companies]);
    if (separateCredits && includes('credits')) group('Credits', companies);
    if (!current() || !body.childElementCount) return;
    mounts.set(root, owner);
    signal.addEventListener('abort', () => body.remove(), {once: true});
    scope.register(() => owner.abort());
    root.appendChild(body);
}
