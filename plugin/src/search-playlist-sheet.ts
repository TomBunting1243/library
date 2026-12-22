import {Scope, type TFile} from 'obsidian';
import {actions, button} from './kit/button';
import {field} from './kit/field';
import {list, row} from './kit/row';
import {sheetFocusResolver} from './mobile-sheet';
import {playlistDestinationHint} from './native-hub-actions';
import {splitMediaFrontmatter} from './media-frontmatter';
import {playlistDirectory} from './playlist-source';
import {resolveProperty} from './props';
import {prepareSearchPlaylist, type SnapshotSource, type SearchPlaylistPlan} from './search-playlist-write';
import {undoToast} from './undo-toast';

const yearKeys = {movie: 'Year', tv: 'First Aired', book: 'Publish Year', game: 'Release Year'};
let sequence = 0;

function previewTitle(source: SnapshotSource, file: TFile) {
    const reviewed = source.expected?.get(file);
    const fm = reviewed === undefined ? source.app.metadataCache.getFileCache(file)?.frontmatter ?? {} : splitMediaFrontmatter(reviewed).fm;
    const title = resolveProperty(fm, 'Title').value;
    const text = typeof title === 'string' && title.trim() || file.basename;
    const date = resolveProperty(fm, yearKeys[source.medium]).value;
    const year = typeof date === 'string' || typeof date === 'number' ? /^\d{4}/u.exec(String(date))?.[0] : '';
    return year && !text.endsWith('(' + year + ')') ? text + ' (' + year + ')' : text;
}

export function openSearchPlaylist(source: SnapshotSource, name: string, filter?: {query: string; total: number}, done?: (file: TFile) => void): void {
    const doc = typeof activeDocument === 'undefined' ? source.app.workspace.containerEl.ownerDocument : activeDocument;
    const singleTitle = source.expected !== undefined;
    const invoker = singleTitle ? doc.activeElement as HTMLElement | null : null;
    const resolveInvoker = sheetFocusResolver(invoker);
    const staleTitle = 'This title or its folder changed. Reopen Add to playlist.';
    const lifetime = new AbortController(), {signal} = lifetime;
    const id = 'library-search-playlist-' + ++sequence;
    const heading = 'Create playlist';
    // Share the setup dialog's scrolling body, keyboard sizing and safe-area footer.
    const dialog = doc.body.createEl('dialog', {cls: 'library-media-folder-dialog library-kit library-ui library-search-playlist', attr: {'aria-labelledby': id}});
    const content = dialog.createDiv('setup-content');
    content.createDiv('setup-head').createEl('h2', {text: heading, attr: {id}});
    const body = content.createDiv('setup-scroll');
    const form = body.createEl('form', {cls: 'setup-create'});
    form.createEl('label', {text: 'Playlist name', attr: {for: id + '-name'}});
    const input = field(form, {name: 'Playlist name', placeholder: 'Playlist name', signal, onInput: validate});
    input.type = 'text';
    input.value = name;
    input.id = id + '-name';
    input.setAttr('aria-describedby', id + '-path ' + id + '-error');
    const path = form.createDiv({cls: 'setup-path setup-hint', attr: {id: id + '-path'}});
    const errorLine = form.createDiv({cls: 'setup-warning setup-path', attr: {role: 'alert', id: id + '-error', tabindex: -1}});
    const preview = body.createDiv('setup-preview');
    if (singleTitle) {
        preview.id = id + '-preview';
        preview.setAttribute('aria-live', 'polite');
        dialog.setAttribute('aria-describedby', preview.id);
    }
    const foot = content.createDiv('setup-foot');
    const status = foot.createDiv({cls: 'setup-feedback', text: singleTitle ? 'Checking title…' : 'Checking notes…', attr: {role: 'status'}});
    const bar = actions(foot);
    const cancel = button(bar, {kind: 'secondary', label: 'Cancel', signal, onClick: close});
    const create = button(bar, {kind: 'primary', label: heading, signal, disabled: true, onClick: () => { void submit(); }});
    let busy = false;
    let plan: SearchPlaylistPlan | undefined;
    let count = '';
    let selectedTitle = '';
    const keymap = source.app.keymap;
    let keyScope: Scope | undefined;

    function close() {
        if (busy || signal.aborted) return;
        dialog.close();
        retire();
    }

    function retire() {
        if (signal.aborted) return;
        lifetime.abort();
        if (keyScope) keymap.popScope(keyScope);
        keyScope = undefined;
        dialog.remove();
        if (singleTitle && doc.activeElement === doc.body) {
            const target = invoker?.isConnected ? invoker : resolveInvoker?.();
            if (target?.isConnected) target.focus({preventScroll: true});
        }
    }

    function refuse(error: unknown, invalid = false) {
        create.disabled = true;
        status.empty();
        errorLine.setText(error instanceof Error ? error.message : 'Couldn’t confirm this playlist. Check the notes before trying again.');
        input.setAttr('aria-invalid', String(invalid));
    }

    function validate() {
        if (busy || !plan) return false;
        path.setText(singleTitle ? 'Saves to ' + playlistDirectory(source.medium, plan.memberRoot)
            : playlistDestinationHint(source.medium, plan.memberRoot));
        if (!source.active() || !source.current()) {
            refuse(Error(singleTitle ? staleTitle : 'Results changed. Close this sheet and review the search again.'));
            return false;
        }
        if (singleTitle && !input.value.trim()) {
            input.removeAttribute('aria-invalid');
            errorLine.empty();
            create.disabled = true;
            return false;
        }
        try {
            if (!input.value.trim()) throw Error('Enter a playlist name.');
            if (singleTitle && /[\\/]/u.test(input.value)) throw Error('Use a playlist name without slashes.');
            const destination = plan.destination(input.value);
            path.setText(singleTitle ? 'Saves to ' + destination : playlistDestinationHint(source.medium, plan.memberRoot, destination));
        } catch (error) {
            refuse(error, true);
            return false;
        }
        input.removeAttribute('aria-invalid');
        errorLine.empty();
        create.disabled = false;
        return true;
    }

    async function submit() {
        if (create.disabled || !plan || !validate()) return;
        busy = input.disabled = cancel.disabled = create.disabled = true;
        status.setText('Creating playlist…');
        let result: Awaited<ReturnType<SearchPlaylistPlan['create']>>;
        try {
            result = await plan.create(input.value, singleTitle ? undefined : (n, total) => status.setText('Adding ' + n + ' of ' + total + '…'));
        } catch (error) {
            busy = input.disabled = cancel.disabled = false;
            if (signal.aborted) return;
            const partial = error instanceof Error && 'hasPartialWrites' in error && error.hasPartialWrites;
            if (!partial && error instanceof Error && 'nameConflict' in error && error.nameConflict) {
                refuse(error, true);
            } else if (partial || validate()) {
                plan = undefined;
                refuse(partial && singleTitle ? Error('The playlist may have changed. Check the playlist and title note before trying again.', {cause: error}) : error);
            }
            (input.getAttribute('aria-invalid') === 'true' ? input : errorLine).focus();
            return;
        }
        busy = false;
        const interrupted = signal.aborted;
        close();
        try { if (!interrupted) done?.(result.file); }
        finally {
            const message = singleTitle ? 'Created ' + result.file.basename + ' and added ' + selectedTitle + '.' : 'Playlist created · ' + count;
            undoToast(message, result.undo, 'Undo', {doc, active: source.active});
        }
    }

    function review(files: readonly TFile[]) {
        if (singleTitle && files.length === 1) {
            selectedTitle = previewTitle(source, files[0]);
            preview.createDiv({cls: 'setup-intro', text: 'Adds ' + selectedTitle + ' to this playlist.'});
            return;
        }
        const n = files.length, unit = source.medium === 'tv' ? 'TV show' : source.medium;
        count = n + ' ' + unit + (n === 1 ? '' : 's');
        preview.createEl('strong', {text: count + ' · Current result order'});
        if (filter?.query.trim()) preview.createDiv({cls: 'setup-hint setup-path', text: n + ' of ' + filter.total + ' matches · filtered by “' + filter.query + '”'});
        preview.createDiv({cls: 'setup-intro', text: 'Creates a playlist and adds its link to ' + n + ' ' + unit + (n === 1 ? ' note.' : ' notes.') + ' Future search changes won’t update it.'});
        const items = list(preview);
        items.setAttr('role', 'list');
        items.setAttr('aria-label', 'Playlist order');
        let shown = 0;
        const more = button(preview, {kind: 'quiet', block: true, signal, label: '', onClick: () => append(50)});
        function append(size: number) {
            const first = shown;
            const end = Math.min(n, shown + size);
            while (shown < end) {
                const title = previewTitle(source, files[shown]);
                const item = row(items, {title: ++shown + '. ' + title, signal});
                item.setAttr('role', 'listitem');
                if (first && shown === first + 1) {
                    item.tabIndex = -1;
                    item.focus();
                }
            }
            if (shown === n) more.remove();
            else more.querySelector('.fd-btn__label')?.setText(n - shown > 50 ? 'Show 50 more' : 'Show all ' + n);
        }
        append(5);
    }

    function handleKeyboard(event: KeyboardEvent) {
        if (!dialog.open || event.isComposing || event.defaultPrevented) return;
        const escape = event.key === 'Escape';
        const submitKey = singleTitle && event.key === 'Enter' && (event.target === input || busy);
        if (!escape && !submitKey) return;
        event.preventDefault();
        event.stopPropagation();
        if (escape) close();
        else if (!busy && !event.repeat) void submit();
        return false;
    }

    dialog.addEventListener('cancel', event => { event.preventDefault(); close(); }, {signal});
    dialog.addEventListener('close', retire, {signal});
    dialog.addEventListener('keydown', handleKeyboard, {signal});
    form.addEventListener('submit', event => { event.preventDefault(); void submit(); }, {signal});
    dialog.showModal();
    // Obsidian routes shortcuts before the DOM dialog can stop them.
    if (singleTitle && keymap && typeof Scope === 'function') {
        keyScope = new Scope();
        keyScope.register([], 'Escape', handleKeyboard);
        keyScope.register(null, 'Enter', handleKeyboard);
        keymap.pushScope(keyScope);
        doc.defaultView?.addEventListener('pagehide', retire, {signal, once: true});
    }
    input.focus();
    if (!source.files.length || (singleTitle && source.files.length !== 1)) return refuse(Error(singleTitle ? staleTitle : 'No results to add.'));
    void prepareSearchPlaylist(source).then(ready => {
        if (signal.aborted) return;
        if (!ready.files.length || (singleTitle && ready.files.length !== 1)) return refuse(Error(singleTitle ? staleTitle : 'No results to add.'));
        review(ready.files);
        plan = ready;
        status.empty();
        validate();
    }).catch(error => { if (!signal.aborted) refuse(error); });
}
