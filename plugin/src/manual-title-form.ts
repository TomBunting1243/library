import type {App} from 'obsidian';
import {button} from './kit/button';
import {card} from './kit/card';
import {list, row} from './kit/row';
import {stateLine} from './kit/state';
import {createManualTitleMatches, isManualProviderUrl, type ManualTitleIndex, type ManualTitleMatch, type ManualTitleScope} from './manual-title-matches';

interface TitleForm {
    input: HTMLInputElement;
    active(): boolean;
    close(): void;
    /** Recompute the original sheet's preview, destination and primary action. */
    refresh(): void;
}

interface Review {
    title: string;
    path: string;
    matches: readonly ManualTitleMatch[];
    signature: string;
    unavailable: boolean;
    providerUrl: boolean;
}

function unchanged(before: Review, after: Review) {
    return before.title === after.title && before.path === after.path && before.unavailable === after.unavailable
        && before.signature === after.signature && before.matches.every((hit, i) => hit.file === after.matches[i]?.file);
}

/** The reviewed choice belongs only to the live Title step. This group never calls a writer. */
export function manualTitleMatches(app: App, index: ManualTitleIndex, scope: ManualTitleScope) {
    const reader = createManualTitleMatches(app, index, scope), revision = index.mediaScopeRevision;
    return {...reader, mount(parent: HTMLElement, form: TitleForm) {
        const {input} = form, host = parent.createDiv({cls: 'library-kit library-manual-matches'});
        host.hidden = true;
        let shown: Review | undefined, controls: AbortController | undefined;
        let separate = false, opening = false, failed = false;

        function review(path: string): Review {
            const title = input.value;
            let unavailable = false;
            if (title.trim()) {
                try {
                    scope.check();
                    unavailable = !index.isReady || index.mediaScopeRevision !== revision || index.scopedFolderPath(scope.medium) !== scope.folderPath;
                } catch {unavailable = true;}
            }
            const matches = unavailable ? [] : reader.find(title, path);
            const signature = JSON.stringify(matches.map(hit =>
                [hit.path, hit.title, hit.detail, hit.reason, hit.blocksSeparate, hit.snapshot]));
            return {title, path, matches, signature, unavailable, providerUrl: isManualProviderUrl(title)};
        }
        const live = (view: Review) => shown === view && view.title === input.value && host.isConnected
            && form.active() && !input.disabled;
        const allowed = (view: Review) => !view.providerUrl && !view.unavailable && !opening && (!view.matches.length || separate);

        async function open(view: Review, match: ManualTitleMatch) {
            if (!live(view) || opening) return;
            opening = true;
            form.refresh();
            const opened = await match.open(() => live(view));
            if (!live(view)) return;
            if (opened) {form.close(); return;}
            opening = false;
            separate = false;
            failed = true;
            form.refresh();
        }

        function draw(view: Review) {
            controls?.abort();
            host.empty();
            host.hidden = !view.providerUrl && !view.unavailable && !view.matches.length && !failed;
            if (host.hidden) return;
            const Controller = input.ownerDocument.defaultView?.AbortController ?? AbortController;
            controls = new Controller();
            const {signal} = controls;
            const linkHint = (el: HTMLElement) => stateLine(el, {kind: 'empty',
                text: 'Enter a title, or go back to search with this link.', signal});
            if (view.providerUrl && !view.unavailable && !view.matches.length) {
                linkHint(host);
                return;
            }
            const {body, trailing} = card(host, {title: 'In your library'});
            button(trailing!, {kind: 'link', label: 'Edit title', signal, disabled: opening, onClick: () => {
                if (live(view)) {input.focus(); input.select();}
            }});
            if (view.unavailable) {
                stateLine(body, {kind: 'failed', text: 'Reopen Add to check the current folder.', signal});
                return;
            }
            if (failed) stateLine(body, {kind: 'failed', text: 'Couldn’t open that note. Check the title again.', signal});
            if (!view.matches.length) return;
            const items = list(body);
            for (const match of view.matches) {
                const item = row(items, {title: match.title, meta: [match.detail, match.path].filter(Boolean).join(' · '), signal});
                button(item, {label: 'Open existing', kind: 'link', signal, disabled: opening, onClick: () => {void open(view, match);}});
            }
            if (view.providerUrl) {
                linkHint(body);
            } else if (!view.path || view.matches.some(match => match.blocksSeparate)) {
                stateLine(body, {kind: 'empty', text: 'Choose a different title to add a new note.', signal});
            } else if (separate) {
                stateLine(body, {kind: 'empty', text: 'Confirm below to add a separate note.', signal,
                    action: {label: 'Cancel', onClick: () => {
                        if (live(view) && !opening) {separate = false; form.refresh();}
                    }}});
            } else {
                button(body, {label: 'Add separately', kind: 'secondary', signal, disabled: opening, onClick: () => {
                    if (live(view) && !opening) {separate = true; form.refresh();}
                }});
            }
        }

        return {
            update(path: string) {
                const next = review(path);
                if (!shown || !unchanged(shown, next)) {
                    shown = next;
                    separate = opening = failed = false;
                }
                draw(shown);
                return allowed(shown);
            },
            reviewedFiles() {
                return shown && separate ? shown.matches.map(hit => hit.file) : [];
            },
            confirm(path: string) {
                if (!shown || !live(shown) || !allowed(shown)) return false;
                if (unchanged(shown, review(path))) return true;
                shown = undefined;
                form.refresh();
                return false;
            },
        };
    }};
}
