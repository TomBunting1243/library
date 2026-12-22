import {TFolder, type TAbstractFile, type Vault} from 'obsidian';
import {actions, button} from './kit/button';
import {card} from './kit/card';
import {field} from './kit/field';
import {formatNumber} from './kit/format';
import {icon} from './kit/icon';
import {list, row} from './kit/row';
import {measure} from './kit/stat';
import {skeleton, stateLine} from './kit/state';
import {createMediaFolder, createStandardMediaFolder, planStandardMediaFolder, type StandardMediaFolderPlan} from './media-folder-create';
import type {MediaFolderPreview, MediaFolderPreviewRow} from './media-folder-preview';
import {
    LEGACY_MEDIA_FOLDERS, overlappingMediaFolder, pathKey, protectedMediaFolderPath, resolveMediaFolder, resolveMediaFolders, validComponent,
    type MediaFolderSelection,
} from './media-folders';
import type {Medium} from './media-lens-schemas';

const libraryName = 'Library';
const media = [
    {id: 'movie', name: 'Movies', icon: 'film', tone: 'movie'},
    {id: 'tv', name: 'TV', icon: 'tv', tone: 'show'},
    {id: 'book', name: 'Books', icon: 'book-open', tone: 'book'},
    {id: 'game', name: 'Games', icon: 'gamepad-2', tone: 'game'},
] as const;

type DraftPaths = Partial<Record<Medium, string>>;
type DialogVault = Pick<Vault, 'configDir' | 'getRoot' | 'getFolderByPath' | 'getAllLoadedFiles' | 'createFolder'>
    & Partial<Pick<Vault, 'on' | 'offref'>>;
type FolderChoice = {readonly folder: TFolder; readonly path: string};

export type MediaFolderSaveResult =
    | {readonly kind: 'saved'}
    | {readonly kind: 'conflict'; readonly current: MediaFolderSelection | undefined}
    | {readonly kind: 'failed'};

export interface MediaFolderDialogOptions {
    readonly vault: DialogVault;
    readonly intent?: 'start' | 'existing';
    /** Read the current vault folder roster in display order, including folders created by this dialog. */
    readonly readFolders: () => readonly TFolder[] | Promise<readonly TFolder[]>;
    /** Undefined is the implicit legacy selection. An explicit empty selection starts blank. */
    readonly saved: MediaFolderSelection | undefined;
    /** The caller chooses which unassigned media block saving. Every assigned path is validated. */
    readonly requiredMedia: readonly Medium[];
    readonly ownerActive?: () => boolean;
    /** Inspect the current draft only on an explicit request. Never saves or creates folders. */
    readonly preview?: (draft: MediaFolderSelection) => MediaFolderPreview;
    /** Compare expected with the current saved selection and revalidate next inside the caller's save transaction. */
    readonly onSave: (expected: MediaFolderSelection | undefined, next: MediaFolderSelection) => Promise<MediaFolderSaveResult>;
    /** The caller renders the success message at its entry point. */
    readonly onClose: (result: {kind: 'cancelled'} | {kind: 'saved'; message: string}) => void;
}

let nextDialogId = 0;
const copySelection = (selection: MediaFolderSelection | undefined) =>
    selection && {version: selection.version, paths: {...selection.paths}};
const overlapMessage = (first: Medium, second: Medium) =>
    media.filter(({id}) => id === first || id === second).map(({name}) => name).join(' and ') + ' need separate folders.';

/** Only invalidate. Recounting a changing collection always takes another explicit request. */
function watchPreview(vault: DialogVault, paths: string[], signal: AbortSignal, invalidate: () => void) {
    if (!paths.length || !vault.on || !vault.offref) return;
    const roots = paths.map(pathKey);
    const relevant = (path: string) => {
        const key = pathKey(path);
        return roots.some(root => key === root || key.startsWith(root + '/') || root.startsWith(key + '/'));
    };
    const changed = (file: TAbstractFile, oldPath?: string) => {
        if (relevant(file.path) || oldPath && relevant(oldPath)) invalidate();
    };
    const refs = [vault.on('create', changed), vault.on('modify', changed), vault.on('rename', changed), vault.on('delete', changed)];
    signal.addEventListener('abort', () => refs.forEach(ref => vault.offref?.(ref)), {once: true});
}

function showPreview(parent: HTMLElement, medium: Medium, result: Exclude<MediaFolderPreviewRow, {kind: 'unavailable'}>, signal: AbortSignal) {
    const preview = parent.createDiv('setup-preview');
    const totals = preview.createDiv('setup-preview-totals');
    const partial = result.kind === 'partial';
    function count(n: number, unit: string) {
        const line = totals.createSpan();
        const plural = unit + 's';
        if (partial && !n) return line.setText('No ' + plural + ' confirmed yet');
        if (partial) line.createSpan({text: 'At least '});
        measure(line, [{value: formatNumber(n), unit: ' ' + (n === 1 ? unit : plural)}]);
    }
    count(result.count, medium === 'tv' ? 'show' : medium);
    if (medium === 'tv') count(result.episodes, 'episode note');
    const summary = Array.from(totals.children, child => child.textContent).join(', ');
    const pending = result.pending ? formatNumber(result.pending) + (result.pending === 1 ? ' note couldn’t be checked.' : ' notes couldn’t be checked.') : '';
    if (pending) preview.createDiv({cls: 'setup-hint', text: pending});
    if (result.skipped) {
        const {season, unrecognized} = result.reasons;
        const reason = season && unrecognized
            ? ' notes skipped (' + formatNumber(unrecognized) + ' unrecognized, ' + formatNumber(season) + (season === 1 ? ' season).' : ' seasons).')
            : (season ? ' season' : ' unrecognized') + (result.skipped === 1 ? ' note skipped.' : ' notes skipped.');
        preview.createDiv({cls: 'setup-hint', text: formatNumber(result.skipped) + reason});
    }
    if (result.samples.length) {
        const examples = list(preview);
        examples.setAttr('role', 'list');
        examples.setAttr('aria-label', 'Examples');
        for (const sample of result.samples.slice(0, 3)) {
            row(examples, {title: sample.title, meta: sample.path, signal}).setAttr('role', 'listitem');
        }
    }
    return summary + '.' + (pending ? ' ' + pending : '');
}

/** Mount in a connected host with the Library kit and media-folder-dialog.css loaded. Returns a teardown function. */
export function mountMediaFolderDialog(host: HTMLElement, options: MediaFolderDialogOptions): () => void {
    const {vault} = options;
    const ownerActive = options.ownerActive ?? (() => true);
    const document = host.ownerDocument;
    const returnFocus = document.activeElement;
    const id = 'library-media-folders-' + ++nextDialogId;
    const dialog = host.createEl('dialog', {
        cls: 'library-media-folder-dialog library-kit library-ui',
        attr: {'aria-labelledby': id + '-heading'},
    });
    const content = dialog.createDiv('setup-content');
    const announcement = dialog.createDiv({cls: 'library-visually-hidden', attr: {role: 'status'}});
    const Controller = document.defaultView?.AbortController ?? AbortController;
    const lifetime = new Controller();
    let frameEvents = new Controller();
    let leave = () => {};
    let snapshot = copySelection(options.saved);
    let initialPaths = draftPaths(snapshot);
    let draft: DraftPaths = {...initialPaths};
    let conflict: Extract<MediaFolderSaveResult, {kind: 'conflict'}> | undefined;
    let busy = false;
    const confirmedDefaults = new Set<Medium>();
    const chosenFolders = new Map<Medium, TFolder>();

    function draftPaths(selection: MediaFolderSelection | undefined): DraftPaths {
        if (selection) return {...selection.paths};
        const defaults = resolveMediaFolders(vault);
        const paths: DraftPaths = {};
        for (const {id} of media) {
            const folder = defaults[id];
            if ('folder' in folder) paths[id] = folder.path;
        }
        return paths;
    }

    function dispose() {
        if (lifetime.signal.aborted) return;
        lifetime.abort();
        frameEvents.abort();
        dialog.close();
        dialog.remove();
        if (ownerActive() && returnFocus?.instanceOf(HTMLElement) && returnFocus.isConnected) returnFocus.focus();
    }

    function close(result: Parameters<MediaFolderDialogOptions['onClose']>[0]) {
        dispose();
        options.onClose(result);
    }

    dialog.addEventListener('cancel', event => {
        event.preventDefault();
        if (!busy) leave();
    }, {signal: lifetime.signal});
    // Search fields can otherwise consume the first Escape to clear their query.
    dialog.addEventListener('keydown', event => {
        if (event.key !== 'Escape' || event.isComposing || event.defaultPrevented) return;
        event.preventDefault();
        event.stopPropagation();
        if (!busy) leave();
    }, {signal: lifetime.signal});

    function frame(title: string, back: () => void) {
        leave = back;
        frameEvents.abort();
        frameEvents = new Controller();
        const {signal} = frameEvents;
        content.empty();
        announcement.empty();
        const header = content.createDiv('setup-head');
        const heading = header.createEl('h2', {text: title, attr: {id: id + '-heading', tabindex: -1}});
        const dismiss = button(header, {kind: 'quiet', label: '', icon: 'x', signal, onClick: back});
        dismiss.setAttr('aria-label', 'Close');
        const body = content.createDiv('setup-scroll');
        heading.focus();
        return {body, heading, dismiss, signal};
    }

    function footer() { return content.createDiv('setup-foot'); }

    function dirty() {
        return confirmedDefaults.size > 0 || media.some(({id}) => draft[id] !== initialPaths[id]);
    }

    function cancelDraft() {
        if (busy) return;
        if (!dirty()) return close({kind: 'cancelled'});
        const {signal} = frame('Discard unsaved folder choices?', () => review());
        const bar = actions(footer());
        button(bar, {kind: 'secondary', label: 'Keep editing', signal, onClick: () => review()}).focus();
        button(bar, {kind: 'primary', label: 'Discard choices', signal, onClick: () => close({kind: 'cancelled'})});
    }

    function validation() {
        return media.map(({id}) => {
            let folder;
            try { folder = resolveMediaFolder(vault, id, {version: 1, paths: draft}); }
            catch { return 'Folder unavailable'; }
            if ('folder' in folder) {
                const chosen = chosenFolders.get(id);
                return chosen && chosen !== folder.folder ? 'Folder unavailable' : '';
            }
            switch (folder.problem) {
                case 'unassigned': return options.requiredMedia.includes(id) ? 'Choose a folder.' : '';
                case 'overlap': {
                    const other = overlappingMediaFolder(draft, id, folder.path ?? '');
                    return other ? overlapMessage(id, other) : 'Choose a folder.';
                }
                default: return 'Folder unavailable';
            }
        });
    }

    function assign(medium: Medium, choice: FolderChoice) {
        if (!snapshot) confirmedDefaults.add(medium);
        draft[medium] = choice.path;
        chosenFolders.set(medium, choice.folder);
    }

    function review(focusIndex?: number, notice = '') {
        const {body, signal} = frame('Media folders', cancelDraft);
        const issues = validation();
        const unsupported = snapshot !== undefined && snapshot.version !== 1;
        const noFolders = media.every(({id}) => draft[id] === undefined);
        const preview = unsupported || noFolders || conflict ? undefined : options.preview;
        const overview = preview ? body.createDiv('setup-overview') : body;
        const introduction = options.intent === 'start'
            ? 'Choose or create a folder for each collection you want to use.'
            : options.intent === 'existing'
                ? 'Choose a folder, then select Preview collection to see which titles Library recognizes. This leaves your notes unchanged.'
                : `Choose where ${libraryName} looks for notes and adds new ones. Changing folders leaves existing notes in place.`;
        const intro = overview.createEl('p', {cls: 'setup-intro', text: introduction});
        const group = body.createDiv('setup-group');
        const controls = media.map((medium, i) => {
            const item = card(group).body.createDiv('setup-item');
            const label = row(item, {title: medium.name, leading: {kind: 'icon', icon: medium.icon}, signal});
            label.addClass('setup-name');
            label.querySelector('.fd-tile')?.addClass('fv-kind-' + medium.tone);
            const path = draft[medium.id];
            const area = item.createDiv('setup-path');
            const details = area.createDiv({attr: {id: id + '-path-' + i}});
            const action = (issue: string) => path === undefined ? 'Choose' : issue === 'Folder unavailable' ? 'Reconnect' : 'Change';
            const controls = item.createDiv('setup-item-actions');
            const control = button(controls, {kind: 'secondary', label: action(issues[i]), signal, disabled: unsupported, onClick: () => { void picker(i); }});
            control.createSpan({cls: 'library-visually-hidden', text: ' ' + medium.name + ' folder'});
            control.setAttr('aria-describedby', details.id);
            function describe(issue: string, result?: MediaFolderPreviewRow) {
                area.querySelector('.setup-preview')?.remove();
                details.empty();
                control.setAttr('aria-invalid', String(Boolean(issue)));
                control.querySelector('.fd-btn__label')?.setText(action(issue));
                const problem = issue || (result?.kind === 'unavailable' ? 'Preview unavailable. Check the folder or refresh the preview.' : '');
                if (!path || !options.preview || !problem) details.createSpan({text: path || 'Choose a folder'});
                if (problem && path) {
                    const warning = details.createDiv('setup-warning');
                    icon(warning, 'circle-alert');
                    warning.createSpan({text: problem});
                } else if (!snapshot && !confirmedDefaults.has(medium.id) && path === LEGACY_MEDIA_FOLDERS[medium.id]) {
                    details.createDiv({cls: 'setup-hint', text: 'Existing folder'});
                }
                if (path && !issue && result && result.kind !== 'unavailable') return showPreview(area, medium.id, result, signal);
            }
            describe(issues[i]);
            if (path !== undefined && !unsupported) {
                const clear = button(controls, {kind: 'quiet', label: 'Clear', signal, onClick: () => {
                    delete draft[medium.id];
                    confirmedDefaults.delete(medium.id);
                    chosenFolders.delete(medium.id);
                    review(i);
                }});
                clear.createSpan({cls: 'library-visually-hidden', text: ' folder choice for ' + medium.name});
            }
            return {control, describe};
        });
        let clearPreview: ((issues: string[]) => void) | undefined;
        if (preview) {
            group.id = id + '-folders';
            let current: AbortController | undefined;
            signal.addEventListener('abort', () => current?.abort(), {once: true});
            const invalidate = () => {
                if (!current || signal.aborted || !ownerActive()) return;
                clearPreview?.(validation());
                const message = 'Folder contents changed. Select Preview collection for updated counts.';
                intro.setText(message);
                announcement.setText(message);
            };
            const inspect = button(overview, {kind: 'secondary', label: 'Preview collection', signal, onClick: () => {
                if (busy || signal.aborted || !ownerActive()) return;
                const latest = validation();
                let result: MediaFolderPreview | undefined;
                try {
                    // A path may now identify a replacement for the folder chosen in the picker.
                    const paths = {...draft};
                    media.forEach(({id}, i) => { if (latest[i]) delete paths[id]; });
                    result = preview({version: 1, paths});
                } catch { /* Never surface a vault error or reuse an earlier preview. */ }
                if (signal.aborted || !ownerActive()) return;
                current?.abort();
                current = new Controller();
                const visible: string[] = [], summaries: string[] = [];
                let pending = false;
                media.forEach(({id, name}, i) => {
                    const item = result?.[id] ?? {kind: 'unavailable', problem: 'unavailable'};
                    const summary = controls[i].describe(latest[i], item);
                    const path = draft[id];
                    if (!path) return;
                    if (!summary) summaries.push(name + ' unavailable.');
                    else {
                        visible.push(path);
                        summaries.push(summary);
                        if (item.kind === 'partial') pending = true;
                    }
                });
                watchPreview(vault, visible, current.signal, invalidate);
                showFeedback(latest);
                const message = !result ? 'Couldn’t check the selected folders. Refresh the preview to try again.'
                    : 'This preview leaves your notes unchanged.' + (pending ? ' Refresh the preview to check again.' : '');
                intro.setText(message);
                announcement.setText(result ? 'Preview updated. ' + summaries.join(' ') : message);
                inspect.querySelector('.fd-btn__label')?.setText('Refresh preview');
                inspect.focus({preventScroll: true});
            }});
            inspect.setAttr('aria-controls', group.id);
            clearPreview = latest => {
                if (!current) return;
                current.abort();
                current = undefined;
                controls.forEach(({describe}, i) => describe(latest[i]));
                showFeedback(latest);
                announcement.empty();
                intro.setText(introduction);
                inspect.querySelector('.fd-btn__label')?.setText('Preview collection');
            };
        }
        let reviewCurrent: HTMLButtonElement | null = null;
        if (conflict) {
            const current = conflict.current;
            reviewCurrent = stateLine(body, {
                kind: 'failed', text: 'Your folder choices changed. Review them before saving.', signal,
                action: {label: 'Review current folders', onClick: () => {
                    snapshot = copySelection(current);
                    initialPaths = draftPaths(snapshot);
                    draft = {...initialPaths};
                    confirmedDefaults.clear();
                    chosenFolders.clear();
                    conflict = undefined;
                    review(0);
                }},
            }).querySelector('button');
        }
        if (unsupported) stateLine(body, {kind: 'failed', text: 'This version of Library can’t edit these folder choices. Check for an update.', signal});
        const foot = footer();
        const feedback = foot.createDiv('setup-feedback');
        function showFeedback(current: string[], message = '') {
            const remaining = media.filter(({id}, i) => current[i] === 'Folder unavailable' ||
                (draft[id] === undefined && options.requiredMedia.includes(id))).map(m => m.name);
            feedback.setText(message || (remaining.length ? 'Choose a folder for ' + new Intl.ListFormat('en').format(remaining) + '.' : ''));
        }
        showFeedback(issues, notice);
        const changedAssignment = media.some(({id}) => initialPaths[id] !== undefined && draft[id] !== initialPaths[id]);
        if (changedAssignment) {
            foot.createDiv({
                cls: 'setup-hint setup-feedback',
                text: 'Existing playlists stay linked to their original folders. To edit a playlist, choose its original folder again.',
                attr: {id: id + '-playlists'},
            });
        }
        const bar = actions(foot);
        button(bar, {kind: 'secondary', label: 'Cancel', signal, onClick: cancelDraft});
        const save = button(bar, {kind: 'primary', label: 'Save folders', signal,
            disabled: unsupported || noFolders || Boolean(conflict) || (Boolean(snapshot) && !dirty() && !issues.some(Boolean)), onClick: () => { void saveDraft(); }});
        if (changedAssignment) save.setAttr('aria-describedby', id + '-playlists');
        if (notice) announcement.setText(notice);
        if (focusIndex !== undefined) controls[focusIndex].control.focus();
        else reviewCurrent?.focus();

        async function saveDraft() {
            if (busy || conflict || unsupported || noFolders || !ownerActive()) return;
            const latestIssues = validation();
            clearPreview?.(latestIssues);
            const invalid = latestIssues.findIndex(Boolean);
            if (invalid >= 0) {
                const message = latestIssues[invalid] === 'Folder unavailable' ? 'This folder is unavailable. Choose it again.' : latestIssues[invalid];
                feedback.setText(message);
                announcement.setText(message);
                controls[invalid].control.setAttr('aria-invalid', 'true');
                controls[invalid].control.focus();
                return;
            }

            busy = true;
            save.disabled = true;
            dialog.inert = true;
            dialog.setAttr('aria-busy', 'true');
            let result: MediaFolderSaveResult;
            try {
                result = await options.onSave(copySelection(snapshot), {version: 1, paths: {...draft}});
            } catch {
                result = {kind: 'failed'};
            }
            if (signal.aborted) return;
            busy = false;
            dialog.inert = false;
            dialog.removeAttribute('aria-busy');
            if (result.kind === 'saved') close({kind: 'saved', message: 'Media folders saved.'});
            else if (result.kind === 'conflict') {
                conflict = {kind: 'conflict', current: copySelection(result.current)};
                review();
            } else review(0, 'Couldn’t confirm the save. Reopen Media folders to check your choices.');
        }
    }

    async function picker(i: number, query = '', focus: 'search' | 'custom' | 'standard' = 'search', notice = '') {
        if (!ownerActive()) return;
        const medium = media[i];
        const back = () => review(i);
        const {body, heading, signal} = frame('Choose a folder for ' + medium.name, back);
        const listId = id + '-options';
        const roster: FolderChoice[] = [];
        let paths: FolderChoice[] = [];
        let active = 0;
        let optionEvents: AbortController | undefined;
        signal.addEventListener('abort', () => optionEvents?.abort(), {once: true});
        const input = field(body, {name: 'Search vault folders', placeholder: 'Search vault folders', value: query, icon: 'search', signal,
            onInput: filter});
        input.setAttr('role', 'combobox');
        input.setAttr('aria-expanded', 'true');
        input.setAttr('aria-controls', listId);
        input.setAttr('aria-autocomplete', 'list');
        const standardPath = LEGACY_MEDIA_FOLDERS[medium.id];
        const recommendation = body.createDiv();
        const error = body.createDiv({attr: {role: 'alert'}});
        if (notice) error.createDiv({cls: 'setup-warning', text: notice});
        let standard: ReturnType<typeof planStandardMediaFolder>;
        let trigger: HTMLButtonElement | undefined;
        const choices = body.createDiv({cls: 'setup-options', attr: {id: listId, role: 'listbox', 'aria-label': 'Vault folders'}});
        const state = body.createDiv({attr: {'aria-live': 'polite'}});
        const bar = actions(footer());
        button(bar, {kind: 'secondary', label: 'Cancel', signal, onClick: back});
        const create = button(bar, {kind: 'secondary', label: 'Create custom folder…', signal, disabled: true,
            onClick: () => createForm(i, roster, () => { void picker(i, input.value, 'custom'); })});
        const choose = (choice: FolderChoice) => {
            if (signal.aborted || busy || !ownerActive()) return;
            if (choice.path === standardPath) {
                const latest = planStandardMediaFolder(vault, medium.id, draft);
                if ('problem' in standard || 'problem' in latest || latest.folder !== choice.folder || standard.folder !== choice.folder) {
                    void picker(i, input.value, 'search', 'Folders changed. Choose the folder again.');
                    return;
                }
            }
            if (vault.getFolderByPath(choice.path) !== choice.folder || choice.folder.path !== choice.path) {
                review(i, 'This folder is unavailable. Choose it again.');
                return;
            }
            assign(medium.id, choice);
            back();
        };

        function filter() {
            state.empty();
            choices.empty();
            optionEvents?.abort();
            const events = new Controller();
            optionEvents = events;
            input.removeAttribute('aria-activedescendant');
            recommendation.empty();
            trigger = undefined;
            const empty = !input.value.trim();
            const words = pathKey(input.value).trim().split(/\s+/u);
            paths = roster.filter(({path}) => words.every(word => pathKey(path).includes(word)));
            if (empty) {
                const index = paths.findIndex(choice => choice.path === standardPath);
                if (index > 0) paths.unshift(...paths.splice(index, 1));
                if (index < 0 && !('problem' in standard) && !standard.folder) {
                    const plan = standard;
                    const section = recommendation.createDiv('setup-destination setup-overview');
                    const description = section.createDiv({cls: 'setup-path', text: standardPath, attr: {id: id + '-standard-path'}});
                    trigger = button(section, {kind: 'primary', label: 'Create standard folder…', signal: events.signal,
                        onClick: () => confirmStandard(i, input.value, plan)});
                    trigger.setAttr('data-standard-create', medium.id);
                    trigger.setAttr('aria-describedby', description.id);
                } else if (index < 0 && 'problem' in standard && !notice) {
                    const other = overlappingMediaFolder(draft, medium.id, standardPath);
                    const message = other ? overlapMessage(medium.id, other) : standard.problem === 'pending'
                        ? 'Library is already creating this folder. Check the folder list when it finishes.' : 'Standard folder unavailable. Check ' + standardPath + '.';
                    recommendation.createDiv({cls: 'setup-warning', text: message});
                }
            }
            if (!paths.length && !empty) {
                stateLine(state, {kind: 'empty', signal, text: roster.length ? 'No matching folders. Try another search.' : 'No folders to choose from. Create a folder to continue.'});
            }
            // Keep manual reassignment possible, but never default Enter to a conflicting folder.
            active = -1;
            paths.forEach((choice, index) => {
                const {path} = choice;
                const other = overlappingMediaFolder(draft, medium.id, path);
                if (!other && active < 0) active = index;
                const option = row(choices, {
                    title: path, meta: other ? overlapMessage(medium.id, other) : empty && path === standardPath ? 'Standard folder' : undefined,
                    leading: {kind: 'icon', icon: 'folder'}, signal: events.signal, onClick: () => choose(choice),
                });
                option.setAttr('role', 'option');
                option.id = listId + '-' + index;
                option.tabIndex = -1;
                option.setAttr('aria-selected', String(path === draft[medium.id]));
                if (path === draft[medium.id]) icon(option, 'check');
            });
            highlight();
        }

        function highlight() {
            const current = active < 0 ? null : choices.children.item(active);
            choices.querySelector('.is-active')?.classList.remove('is-active');
            if (!current) return;
            current.classList.add('is-active');
            input.setAttr('aria-activedescendant', current.id);
            return current;
        }

        input.addEventListener('keydown', event => {
            if (event.isComposing || !paths.length) return;
            if (event.key === 'Enter') { event.preventDefault(); if (active >= 0) choose(paths[active]); }
            if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
                event.preventDefault();
                const down = event.key === 'ArrowDown';
                active = active < 0 ? (down ? 0 : paths.length - 1) : (active + (down ? 1 : -1) + paths.length) % paths.length;
                highlight()?.scrollIntoView({block: 'nearest'});
            }
        }, {signal});

        input.disabled = true;
        choices.setAttr('aria-busy', 'true');
        for (let n = 0; n < 4; n++) skeleton(choices.createDiv('setup-loading'), 'line');
        try {
            const folders = await options.readFolders();
            if (signal.aborted || !ownerActive()) return;
            standard = planStandardMediaFolder(vault, medium.id, draft);
            const seen = new Set<string>();
            for (const folder of folders) {
                const path = folder.path;
                if (seen.has(path) || !path.split('/').every(validComponent) || protectedMediaFolderPath(path, vault.configDir)) continue;
                if (path === standardPath && ('problem' in standard || standard.folder !== folder)) continue;
                if (vault.getFolderByPath(path) !== folder) continue;
                seen.add(path);
                roster.push({folder, path});
            }
            if (!('problem' in standard) && standard.folder && !seen.has(standardPath)) {
                roster.push({folder: standard.folder, path: standardPath});
            }
        } catch {
            if (signal.aborted) return;
            choices.empty();
            choices.removeAttribute('aria-busy');
            stateLine(state, {kind: 'failed', text: 'Couldn’t load the folder list.', signal,
                action: {label: 'Reload folders', onClick: () => { void picker(i, input.value, focus, notice); }}});
            return;
        }
        choices.removeAttribute('aria-busy');
        input.disabled = false;
        create.disabled = false;
        filter();
        if (document.activeElement === heading) (focus === 'custom' ? create : focus === 'standard' && trigger ? trigger : input).focus();
    }

    function confirmStandard(i: number, query: string, plan: StandardMediaFolderPlan) {
        if (!ownerActive() || busy) return;
        const medium = media[i].id;
        const expected = {...draft};
        const selected = new Map(chosenFolders);
        const back = () => { if (!busy) void picker(i, query, 'standard'); };
        const {body, dismiss, signal} = frame('Create standard folder?', back);
        const current = () => !signal.aborted && ownerActive() && media.every(({id}) =>
            draft[id] === expected[id] && chosenFolders.get(id) === selected.get(id));
        body.createEl('p', {cls: 'setup-intro', text: 'Create ' + new Intl.ListFormat('en').format(plan.missing) + ' now?'});
        body.createEl('p', {cls: 'setup-intro', text: 'Library creates the folder immediately. It stays in your vault if you cancel. Save folders links it to this collection.'});
        const bar = actions(footer());
        const cancel = button(bar, {label: 'Back', kind: 'secondary', signal, onClick: back});
        const submit = button(bar, {label: 'Create folder', kind: 'primary', signal, onClick: () => { void create(); }});
        submit.setAttr('data-standard-confirm', medium);
        cancel.focus();

        async function create() {
            if (busy || !current()) return;
            busy = true;
            for (const control of [dismiss, cancel, submit]) control.disabled = true;
            content.setAttr('aria-busy', 'true');
            announcement.setText('Creating ' + plan.path + '…');
            let result: Awaited<ReturnType<typeof createStandardMediaFolder>>;
            try {
                result = await createStandardMediaFolder(vault, plan, current);
                if ('folder' in result && current()) {
                    const latest = planStandardMediaFolder(vault, medium, draft);
                    if ('problem' in latest || latest.folder !== result.folder || result.folder.path !== plan.path) result = {problem: 'changed'};
                }
            } catch {
                result = {problem: 'unconfirmed'};
            }
            busy = false;
            content.removeAttribute('aria-busy');
            if (!current()) return;
            if ('folder' in result) {
                assign(medium, {path: plan.path, folder: result.folder});
                review(i, 'Folder created. It will stay in your vault even if you cancel.');
                return;
            }
            const messages = {
                changed: 'Folders changed. Choose the folder again.',
                pending: 'Library is already creating this folder. Check the folder list when it finishes.',
                'parent-created': 'Created Library. Couldn’t verify ' + plan.path + '. Check the folder list.',
                unconfirmed: 'Couldn’t confirm which folders were created. Check the folder list.',
            };
            void picker(i, query, 'search', messages[result.problem]);
        }
    }

    // Library is reserved as a collection, but can contain custom collections.
    // Never expose a case alias, ambiguous entry or configuration root as a parent.
    function libraryParent(): TFolder | undefined {
        try {
            const folder = vault.getFolderByPath(libraryName);
            const root = vault.getRoot();
            if (!(folder instanceof TFolder) || folder.path !== libraryName || folder.parent !== root || root.path !== '/'
                || pathKey(vault.configDir) === 'library') return;
            const matches = vault.getAllLoadedFiles().filter(entry => pathKey(entry.path) === 'library');
            if (matches.length === 1 && matches[0] === folder) return folder;
        } catch { /* Leave custom creation elsewhere available if the parent cannot be verified. */ }
    }

    function createForm(i: number, roster: readonly FolderChoice[], back: () => void) {
        const {body, dismiss, signal} = frame('Create folder', back);
        body.createEl('p', {cls: 'setup-intro', text: 'Library creates the folder immediately. It stays in your vault if you cancel. Save folders links it to this collection.'});
        const form = body.createEl('form', {cls: 'setup-create', attr: {id: id + '-create-form'}});
        const parentId = id + '-parent';
        const nameId = id + '-name';
        form.createEl('label', {text: 'Parent folder', attr: {for: parentId}});
        const parent = form.createEl('select', {cls: 'dropdown', attr: {id: parentId}});
        const root: FolderChoice = {folder: vault.getRoot(), path: '/'};
        const parents = new Map([['', root], ...roster.map(choice => [choice.path, choice] as const)]);
        const library = libraryParent();
        if (library) parents.set(libraryName, {folder: library, path: libraryName});
        for (const [path] of parents) parent.createEl('option', {attr: {value: path}, text: path || 'Vault root'});
        form.createEl('label', {text: 'Folder name', attr: {for: nameId}});
        const name = form.createEl('input', {type: 'text', attr: {id: nameId, autocomplete: 'off', spellcheck: 'false'}});
        const preview = form.createDiv('setup-destination');
        preview.createSpan({cls: 'setup-hint', text: 'Folder path'});
        const destination = preview.createEl('output', {attr: {for: parentId + ' ' + nameId}});
        const error = form.createDiv({cls: 'setup-warning', attr: {id: id + '-create-error', role: 'alert'}});
        const bar = actions(footer());
        const cancel = button(bar, {label: 'Cancel', kind: 'secondary', signal, onClick: back});
        const submit = button(bar, {label: 'Create folder', kind: 'primary', signal, onClick: () => {}});
        submit.type = 'submit';
        submit.setAttr('form', form.id);
        for (const control of [parent, name]) control.setAttr('aria-describedby', error.id);

        const candidate = () => parent.value ? parent.value + '/' + name.value : name.value;

        function update() {
            destination.textContent = candidate();
            preview.hidden = !name.value;
            error.empty();
            name.removeAttribute('aria-invalid');
            parent.removeAttribute('aria-invalid');
        }

        async function create() {
            if (busy || !ownerActive()) return;
            const selected = parents.get(parent.value);
            const medium = media[i].id;
            const folderName = name.value;
            const path = candidate();
            busy = true;
            for (const control of [parent, name, dismiss, cancel, submit]) control.disabled = true;
            form.setAttr('aria-busy', 'true');
            let result: Awaited<ReturnType<typeof createMediaFolder>>;
            try {
                result = selected && (selected.path !== libraryName || libraryParent() === selected.folder)
                    ? await createMediaFolder(vault, {parent: selected, name: folderName, medium, paths: {...draft}})
                    : {problem: 'parent-unavailable'};
            } catch {
                result = {problem: 'unconfirmed'};
            }
            if (signal.aborted) return;
            busy = false;
            form.removeAttribute('aria-busy');
            for (const control of [parent, name, dismiss, cancel, submit]) control.disabled = false;
            if ('folder' in result && (result.folder.path !== path || (selected?.path === libraryName &&
                (libraryParent() !== selected.folder || protectedMediaFolderPath(path, vault.configDir))))) result = {problem: 'unconfirmed'};
            if ('folder' in result) {
                assign(medium, {path, folder: result.folder});
                review(i, 'Folder created. It will stay in your vault even if you cancel.');
                return;
            }
            const key = pathKey(path);
            const config = pathKey(vault.configDir);
            const inConfig = config && (key === config || key.startsWith(config + '/'));
            const messages = {
                invalid: 'Try a short folder name without slashes, periods or special characters.',
                protected: inConfig ? 'Choose a location outside the vault’s configuration folder.'
                    : key === 'library' ? 'Choose a folder inside Library, such as ' + LEGACY_MEDIA_FOLDERS[medium] + '.'
                    : 'This location is reserved. Choose another folder.',
                'parent-unavailable': 'The parent folder is unavailable. Choose another one.',
                'folder-exists': 'This folder already exists. Select it from the folder list or use another name.',
                'file-exists': 'A file already uses this name. Choose another name.',
                pending: 'Library is already creating this folder. Check the folder list when it finishes.',
                unconfirmed: 'Couldn’t confirm the folder was created. Check the folder list.',
            };
            const parentIssue = result.problem === 'parent-unavailable' || result.problem === 'overlap';
            const control = parentIssue ? parent : name;
            error.setText(result.problem === 'overlap' ? overlapMessage(medium, result.medium) : messages[result.problem]);
            control.setAttr('aria-invalid', 'true');
            control.focus();
        }
        form.addEventListener('input', update, {signal});
        form.addEventListener('change', update, {signal});
        form.addEventListener('submit', event => { event.preventDefault(); void create(); }, {signal});
        update();
        name.focus();
    }

    // Render first so the native dialog opens onto its title and never focuses background controls.
    review();
    dialog.showModal();
    dialog.querySelector('h2')?.focus();
    return dispose;
}
