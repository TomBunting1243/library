import {Notice, normalizePath, stringifyYaml, type App, type TFile} from 'obsidian';
import {DraftModal, guardDraft} from './draft-guard';
import {actions, button} from './kit/button';
import {field} from './kit/field';
import {firstProperty, playlistBaseFilters, yamlFilter} from './media-base-filters';
import {LEGACY_MEDIA_FOLDERS, pathKey, privateMediaPath, validComponent} from './media-folders';
import {createPerson, PEOPLE, personFileName} from './person-links';
import {exactHubTarget, undoHubCreation} from './native-hub-write';
import {reviewHubLifecycle, syncHubLifecycle, type LifecycleScope} from './native-hub-lifecycle';
import {undoToast} from './undo-toast';
import {playlistDirectory} from './playlist-source';
import type {capturePlaylistDestination} from './playlist-model';
import type {Medium} from './media-lens-schemas';

export type HubAction = 'person' | 'playlist' | 'lifecycle';
const mediaLabels = {movie: 'Movie', tv: 'TV', book: 'Book', game: 'Game'};

let hintSequence = 0;
export function describePlaylistDestination(parent: HTMLElement, control: HTMLElement, text: string) {
    const id = 'library-playlist-destination-' + ++hintSequence;
    const hint = parent.createDiv({cls: 'setting-item-description library-playlist-destination', text, attr: {id}});
    control.setAttribute('aria-describedby', id);
    return hint;
}

export function playlistDestinationHint(medium: Medium, root: string, path = playlistDirectory(medium, root)) {
    const label = medium === 'tv' ? 'TV shows' : mediaLabels[medium] + 's';
    return `Saves to ${path} · ${label} from ${root}`;
}

export function hubPlaylistPlan(medium: Medium, rawName: string, directory = playlistDirectory(medium, LEGACY_MEDIA_FOLDERS[medium]), memberRoot = directory.slice(0, directory.lastIndexOf('/'))): {path: string; text: string; name: string} {
    if (!memberRoot || directory !== playlistDirectory(medium, memberRoot)) throw Error('Playlist folder changed');
    const name = rawName.replace(/\s+/gu, ' ').trim(), filename = name + '.md', path = directory + '/' + filename;
    if (!validComponent(name) || !validComponent(filename) || /[#^[\]]|%[\da-f]{2}|\.md$/iu.test(name)
        || normalizePath(path) !== path || privateMediaPath(path)) throw Error('Enter a name that can be linked from a note');
    const fm = {
        Type: 'Playlist',
        'Playlist Kind': medium === 'book' ? 'Curated' : 'Explicit',
        'Media Type': mediaLabels[medium],
        'Playlist Source Folder': memberRoot,
        'Playlist Completed': false,
        ...(medium === 'tv' ? {Status: 'Active', Description: ''} : {}),
    };
    // A link in prose is not membership. Bases converts frontmatter wikilinks
    // to Link values, and compares their destination with the embedding note.
    const filters = playlistBaseFilters(medium, memberRoot);
    const status = firstProperty(['Status', 'status']);
    const statusFilter = (operator: '==' | '!=', value: string) => `        - ${status} ${operator} ${JSON.stringify(value)}`;
    const completed = medium === 'book' ? ['      or:', statusFilter('==', 'Completed'), statusFilter('==', 'Read')]
        : ['      and:', statusFilter('==', 'Completed')];
    const unfinished = ['      and:', statusFilter('!=', 'Completed')];
    if (medium === 'book') unfinished.push(statusFilter('!=', 'Read'));
    if (medium === 'game') unfinished.push(statusFilter('!=', 'In Progress'));
    const view = (name: string, filter: string[]) => ['  - type: table', `    name: ${name}`, '    filters:', ...filter].join('\n');
    const views = [medium === 'tv' ? view('Watching', ['      and:', statusFilter('==', 'Watching')])
        : view(medium === 'book' ? 'To Read' : 'Unfinished', unfinished)];
    if (medium === 'game') views.push(view('In progress', ['      and:', statusFilter('==', 'In Progress')]));
    views.push(view(medium === 'book' ? 'Read' : medium === 'movie' ? 'Watched' : 'Finished', completed));
    if (medium === 'tv') views.unshift('  - type: table\n    name: All shows');
    const base = ['```base', 'filters:', '  and:', ...filters.map(filter => yamlFilter(filter, 4)), 'views:', ...views, '```'].join('\n');
    const text = `---\n${stringifyYaml(fm).trimEnd()}\n---\n\n## Items\n\n${base}\n`;
    return {path, text, name};
}

class HubActionModal extends DraftModal {
    private pending = false;
    protectName(input: HTMLInputElement) {
        this.draftGuard = guardDraft(this, 'name', () => Boolean(input.value.trim()));
    }
    begin(): boolean {
        if (this.pending || this.controls.signal.aborted || this.draftGuard?.confirming || this.modalEl.inert) return false;
        this.pending = true;
        this.contentEl.setAttribute('aria-busy', 'true');
        return true;
    }
    retry() {
        this.pending = false;
        this.contentEl.removeAttribute('aria-busy');
    }
    close() {if (!this.pending) super.close();}
    finish() {this.finishDraft();}
    private controls = new AbortController();
    constructor(app: App, private heading: string, private paint: (modal: HubActionModal, signal: AbortSignal) => void) {super(app);}
    onOpen() {
        this.setTitle(this.heading);
        this.modalEl.addClass('library-hub-action', 'library-ui');
        this.contentEl.addClass('library-ui', 'library-kit');
        this.paint(this, this.controls.signal);
    }
    onClose() {
        this.draftGuard?.dispose();
        this.controls.abort();
        this.contentEl.empty();
    }
}

function askName(app: App, title: string, label: string, confirm: string, submit: (value: string, live: () => boolean) => Promise<void | false | (() => void)>, hint?: string): void {
    new HubActionModal(app, title, (modal, signal) => {
        const form = modal.contentEl.createEl('form', {cls: 'library-hub-name'});
        const feedback = form.createDiv({attr: {role: 'status'}});
        const input = field(form, {placeholder: label, name: label, signal, onInput: () => {feedback.empty(); save.disabled = !input.value.trim() || input.readOnly;}});
        if (hint) describePlaylistDestination(form, input, hint);
        modal.protectName(input);
        const footer = actions(form);
        const cancel = button(footer, {label: 'Cancel', kind: 'secondary', signal, onClick: () => modal.close()});
        const save = button(footer, {label: confirm, kind: 'primary', disabled: true, signal, onClick: () => undefined});
        save.type = 'submit';
        form.addEventListener('submit', event => {
            event.preventDefault();
            if (!input.value.trim() || !modal.begin()) return;
            input.readOnly = save.disabled = cancel.disabled = true;
            feedback.empty();
            const retry = () => {
                if (signal.aborted) return;
                modal.retry();
                input.readOnly = cancel.disabled = false;
                save.disabled = !input.value.trim();
                input.focus();
            };
            void submit(input.value, () => !signal.aborted).then(async next => {
                if (signal.aborted) return;
                if (next === false) {retry(); return;}
                modal.finish();
                if (next) {
                    await modal.whenClosed();
                    next();
                }
            }, error => {
                if (!signal.aborted) feedback.setText(error instanceof Error ? error.message : 'Couldn’t save that note');
                retry();
            });
        }, {signal});
        input.focus();
    }).open();
}

export interface HubActionContext {
    app: App;
    file: TFile;
    path: string;
    medium: Medium;
    destination?: ReturnType<typeof capturePlaylistDestination>;
    lifecycle?: LifecycleScope;
    active(this: void): boolean;
    session(this: void): boolean;
    openCreatedPlaylist?(this: void, file: TFile, path: string, current: () => boolean, expected: string): void;
}

export function openNativeHubAction(action: HubAction, context: HubActionContext): void {
    const {app, file, path, medium, active, session} = context;
    if (action === 'person') {
        askName(app, 'New person', 'Person’s name', 'Search TMDB', async (name, live) => {
            const title = personFileName(name);
            if (!title) throw Error('Enter a person’s name');
            const opened = await createPerson({app, sourcePath: path, notice: undoToast, active: () => active() && live()}, {name: title, path: `${PEOPLE}/${title}`});
            if (!opened) return false;
        });
        return;
    }
    if (action === 'playlist') {
        const {destination} = context;
        if (destination?.medium !== medium || !destination.current()) {
            new Notice('Check the collection folder in settings, then reopen the collection.');
            return;
        }
        const add = context.openCreatedPlaylist;
        const confirm = add ? medium === 'tv' ? 'Create & add shows' : `Create & add ${mediaLabels[medium].toLowerCase()}s` : 'Create';
        askName(app, 'New playlist', `${mediaLabels[medium]} playlist name`, confirm, async (name, live) => {
            const folder = destination.directory, plan = hubPlaylistPlan(medium, name, folder, destination.memberRoot);
            const allowed = () => active() && live() && destination.current();
            exactHubTarget(app, file, path, allowed);
            if (app.vault.getAbstractFileByPath(plan.path)) throw Error(`A playlist named “${plan.name}” already exists`);
            const expected = app.vault.getFolderByPath(folder) ?? await app.vault.createFolder(folder);
            exactHubTarget(app, file, path, allowed);
            const parent = app.vault.getFolderByPath(folder);
            if (!parent || parent !== expected || parent.path !== folder || (destination.parent && parent.parent !== destination.parent)) throw Error('Playlist folder changed');
            const current = () => session() && destination.current() && parent.path === folder && parent.parent === destination.parent && app.vault.getFolderByPath(folder) === parent;
            const leaf = app.workspace.getLeaf(false), back = (leaf.view as {file?: TFile | null}).file ?? null;
            if (app.vault.getAbstractFileByPath(plan.path) || parent.children.some(child => pathKey(child.path) === pathKey(plan.path)))
                throw Error(`A playlist named “${plan.name}” already exists`);
            exactHubTarget(app, file, path, () => allowed() && current());
            const created = await app.vault.create(plan.path, plan.text);
            exactHubTarget(app, created, plan.path, session);
            undoToast(`Created ${plan.name}`, undoHubCreation(app, created, plan.path, plan.text, leaf, back, current));
            if (!allowed() || !current() || created.parent !== parent) return;
            await leaf.openFile(created);
            if (add) return () => add(created, plan.path, current, plan.text);
        }, playlistDestinationHint(medium, destination.memberRoot));
        return;
    }
    const scope = context.lifecycle;
    if (!scope || scope.kind !== medium) {new Notice('Check the collection folder in settings, then reopen the collection.'); return;}
    void reviewHubLifecycle(app, active, file, path, scope).then(({changes, skipped}) => {
        if (!active()) return;
        if (!changes.length) {
            new Notice(skipped ? `No release changes ready · ${skipped} need review` : 'Release dates already in sync');
            return;
        }
        new HubActionModal(app, 'Sync release dates', (modal, signal) => {
            modal.contentEl.createEl('p', {text: `${scope.root} · ${changes.length} ${changes.length === 1 ? 'note' : 'notes'} to update${skipped ? ` · ${skipped} need review` : ''}`});
            const list = modal.contentEl.createEl('ul');
            for (const change of changes) list.createEl('li', {text: `${change.path} · ${change.summary}`});
            const footer = actions(modal.contentEl);
            const cancel = button(footer, {label: 'Cancel', kind: 'secondary', signal, onClick: () => modal.close()});
            const confirm = button(footer, {label: 'Apply changes', kind: 'primary', signal, onClick: () => {
                if (!modal.begin()) return;
                cancel.disabled = confirm.disabled = true;
                void syncHubLifecycle(app, changes, () => active() && !signal.aborted, session).then(result => {
                    const refused = result.skipped + skipped;
                    const message = `Updated ${result.changed} notes${refused ? ` · ${refused} need review` : ''}`;
                    undoToast(message, result.changed ? result.undo : undefined);
                    modal.finish();
                }, () => {
                    if (signal.aborted) return;
                    modal.retry();
                    cancel.disabled = confirm.disabled = false;
                    new Notice('Couldn’t sync release dates. Check the notes before trying again.');
                });
            }});
        }).open();
    }).catch(() => {if (session()) new Notice('Couldn’t check release dates · reopen the hub and try again');});
}
