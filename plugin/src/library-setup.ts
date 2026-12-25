import {Notice, type App} from 'obsidian';
import {visibleSettings} from './first-enable';
import {posterDescription} from './poster-storage-help';
import {mountCollections, posterChoice} from './setup-collections';
import {setupPreference, type SetupPreferenceHost, type SetupChoices} from './setup-preference';
import {createStandardFolders, previewStandardFolders, type StandardFolderPreview} from './setup-standard-folders';
import {resolveMediaFolders} from './media-folders';
import {button} from './kit/button';
import {card} from './kit/card';
import {list, row} from './kit/row';
import {MEDIA_LIBRARIES} from './library-nav';
import {mountSetupPages} from './library-setup-pages';
import type LibraryPlugin from './main';
import {openMediaFolderEntry} from './media-folder-entry';
import {openSetupMetadata} from './setup-metadata';
import type {SetupPage} from './setup-pages';
import type {Medium} from './media-lens-schemas';

let sequence = 0;
type Paths = Partial<Record<Medium, string>>;
type Host = Pick<LibraryPlugin, 'app' | 'readMediaFolders' | 'saveMediaFolders'>
    & Partial<Pick<LibraryPlugin, 'folioAppearance' | 'readMediaFolderRevision' | 'mediaCommands'> & SetupPreferenceHost>;

function settingsExit(app: App, doc: Document) {
    const origin = visibleSettings(app);
    if (origin?.element.ownerDocument !== doc) return () => {};
    return () => {
        if (origin.element.ownerDocument !== doc) return;
        const current = visibleSettings(app);
        if (current?.setting === origin.setting && current.element === origin.element) current.setting.close?.();
    };
}

/** One owner survives the handoff to the native Obsidian secret picker. */
export function mountLibrarySetup(host: HTMLElement, plugin: Host,
    alive: () => boolean, released: () => void, missing?: Medium, firstEnable = false): () => void {
    const doc = host.ownerDocument, focus = doc.activeElement;
    const exitSettings = settingsExit(plugin.app, doc);
    const id = 'library-setup-' + ++sequence;
    const Controller = doc.defaultView?.AbortController ?? AbortController;
    const lifetime = new Controller(), {signal} = lifetime;
    const dialog = host.createEl('dialog', {cls: 'library-setup library-kit library-ui fd', attr: {'aria-labelledby': id, 'aria-describedby': id + '-intro'}});
    const unbind = plugin.folioAppearance?.bind(dialog);
    const head = dialog.createDiv('library-setup-head');
    const title = head.createEl('h2', {text: 'Set up your library', attr: {id, tabindex: -1}});
    const close = button(head, {kind: 'quiet', icon: 'x', label: '', signal, onClick: dispose});
    close.setAttr('aria-label', 'Close');
    const surface = dialog.createDiv('library-setup-surface');
    const management = surface.createDiv('library-setup-management');
    const choices = management.createDiv('library-setup-choices');
    const target = missing && MEDIA_LIBRARIES.find(hub => hub.medium === missing);
    const lead = choices.createEl('p', {attr: {id: id + '-intro'}, text: target
        ? 'Choose or reconnect your ' + target.label + ' folder, then run Add again.'
        : 'Choose where to keep your notes. You can start with one collection.'});

    const notice = choices.createDiv({attr: {role: 'status', tabindex: -1}});
    const preference = setupPreference(plugin);
    let collections: HTMLElement | undefined;
    let draft: (() => Partial<SetupChoices>) | undefined;
    let saving = false;
    const changed = new Map<string, SetupPage>();
    let folders: (() => void) | undefined, pages: AbortController | undefined;
    let metadata: {dispose?: () => void} | undefined;
    const owned = () => !signal.aborted && alive() && dialog.isConnected;
    const current = () => owned() && dialog.open && !metadata;
    const available = () => current() && !folders && !pages && !saving;
    const pick = (intent: 'start' | 'existing', trigger: HTMLElement) => {
        if (!available()) return;
        trigger.focus();
        choices.setAttr('aria-busy', 'true');
        folders = openMediaFolderEntry(plugin.app, plugin, dialog, current, saved => {
            folders = undefined;
            choices.removeAttribute('aria-busy');
            if (!current()) return;
            if (saved && target) dispose();
            else if (saved) void afterSave(saved.paths, trigger);
            else trigger.focus();
        }, intent);
    };
    const paths = list(card(choices).body);
    const start = row(paths, {title: 'Start a library', meta: 'Choose or create folders', leading: {kind: 'icon', icon: 'folder-plus'},
        signal, onClick: () => pick('start', start)});
    const existing = row(paths, {title: 'Use existing notes', meta: 'Preview titles before saving', leading: {kind: 'icon', icon: 'files'},
        signal, onClick: () => pick('existing', existing)});
    const services = row(paths, {title: 'Metadata services', meta: 'Link API keys for Movies, TV and Games', leading: {kind: 'icon', icon: 'key-round'},
        signal, onClick: () => showMetadata(services)});
    const pageTitle = 'Home and collection pages';
    const direct = row(paths, {title: pageTitle, meta: 'Create or open optional pages', leading: {kind: 'icon', icon: 'library'},
        signal, onClick: () => showPages(direct)});
    const poster = target ? undefined : choices.createDiv();
    const managementDraft = () => {
        if (!poster) return;
        poster.empty();
        return posterChoice(poster, preference?.values.downloadNewPosters, posterDescription + ' Save your folder choices to apply this setting.');
    };
    draft = managementDraft();
    const welcome = firstEnable ? management.createDiv('library-setup-foot') : undefined;
    if (welcome) {
        const command = 'Library: Set up collections';
        welcome.createSpan({text: 'To return, run ' + command + ' from the command palette.'});
        button(welcome, {label: 'Not now', kind: 'quiet', signal, onClick: dispose});
    }

    function lock(busy: boolean) {
        saving = close.disabled = surface.inert = busy;
        surface.setAttr('aria-busy', String(busy));
    }

    function manage(message = '') {
        collections?.remove();
        collections = undefined;
        draft = managementDraft();
        if (!management.isConnected) surface.append(management);
        lead.hidden = Boolean(message);
        notice.setText(message);
        dialog.setAttr('aria-describedby', id + '-intro');
        if (message) notice.focus();
    }

    async function standard(preview: StandardFolderPreview, selected: Medium[]) {
        if (!available() || !selected.length || !collections) return;
        lock(true);
        const result = await createStandardFolders(plugin, preview, selected, current)
            .catch(() => ({saved: false, message: 'Couldn’t verify setup. Check your folders and folder choices before continuing.'}));
        if (!current()) return;
        if (!result.saved) {
            lock(false);
            manage(result.message);
            return;
        }
        const assigned = Object.fromEntries(preview.choices.filter(choice => selected.includes(choice.medium))
            .map(choice => [choice.medium, choice.path]));
        await afterSave(assigned, start);
    }

    async function afterSave(assigned: Paths, trigger: HTMLElement) {
        lock(true);
        const next = draft?.();
        const returnTo = collections ? start : trigger;
        if (preference && next && Object.keys(next).length) {
            try {await preference.save(next);}
            catch {
                if (!current()) return;
                lock(false);
                manage('Folders saved. Couldn’t confirm your choices for new titles. Check Settings → Library before adding a title.');
                return;
            }
        }
        if (!current()) return;
        lock(false);
        manage();
        if (Object.keys(assigned).some(key => key !== 'book')) showMetadata(returnTo, assigned);
        else showPages(returnTo, assigned);
    }

    function showMetadata(trigger: HTMLElement, assigned?: Paths) {
        if (!available()) return;
        const owner: NonNullable<typeof metadata> = {};
        metadata = owner;
        dialog.close();
        try {
            owner.dispose = openSetupMetadata(host, plugin, () => owned() && metadata === owner, !!assigned, action => {
                if (metadata !== owner || signal.aborted) return;
                metadata = undefined;
                if (action === 'close' || !owned()) {dispose(); return;}
                dialog.showModal();
                if (action === 'pages') showPages(trigger, assigned);
                else trigger.focus();
            }, assigned ? Object.keys(assigned) as Medium[] : undefined);
        } catch (error) {
            dispose();
            throw error;
        }
    }

    function currentPaths(): Paths {
        const paths: Paths = {};
        if (!plugin.readMediaFolderRevision) return paths;
        const folders = resolveMediaFolders(plugin.app.vault, plugin.readMediaFolderRevision().selection);
        for (const {medium} of MEDIA_LIBRARIES) {
            if (!medium) continue;
            const folder = folders[medium];
            if ('folder' in folder) paths[medium] = folder.path;
        }
        return paths;
    }

    function add(medium: Medium) {
        if (!current()) return;
        const command = 'add-' + medium;
        const commands = plugin.mediaCommands;
        if (!commands?.canRun(command)) {
            new Notice('Add is unavailable. Try again in a moment.');
            return;
        }
        dispose();
        exitSettings();
        if (alive()) void commands.run(command).catch(() => {
            if (alive()) new Notice('Couldn’t open the add form. Try again.');
        });
    }

    function showPages(trigger: HTMLElement, assigned?: Paths) {
        if (!available()) return;
        choices.hidden = true;
        if (welcome) welcome.hidden = true;
        title.setText(pageTitle);
        dialog.removeAttribute('aria-describedby');
        pages = new Controller();
        const panel = surface.createDiv('library-setup-panel');
        const back = () => {
            pages?.abort();
            pages = undefined;
            panel.remove();
            title.setText('Set up your library');
            choices.hidden = false;
            if (welcome) welcome.hidden = false;
            dialog.setAttr('aria-describedby', id + '-intro');
            trigger.focus();
        };
        title.focus();
        mountSetupPages(panel, plugin.app, pages.signal, current, alive, !!assigned, close, back, dispose, changed,
            assigned || plugin.readMediaFolderRevision ? {
                paths: assigned ?? currentPaths(), guided: !!assigned, title, add, beforeOpen: exitSettings,
                skipPages: plugin.settings?.markdownOnlyNewNotes ?? preference?.values.markdownOnlyNewNotes,
                setupMore: () => {back(); pick('start', start);},
            } : undefined);
    }
    function dispose() {
        if (signal.aborted) return;
        lifetime.abort();
        unbind?.();
        folders?.();
        metadata?.dispose?.();
        pages?.abort();
        if (dialog.open) dialog.close();
        dialog.remove();
        released();
        if (alive() && focus?.instanceOf(HTMLElement) && focus.isConnected) focus.focus();
    }
    dialog.addEventListener('cancel', event => {
        event.preventDefault();
        if (!close.disabled) dispose();
    }, {signal});
    // A queued close event from the handoff can arrive after setup has reopened.
    dialog.addEventListener('close', () => {if (!metadata && !dialog.open) dispose();}, {signal});
    doc.defaultView?.addEventListener('pagehide', dispose, {signal});
    try {
        dialog.showModal();
        title.focus();
    } catch (error) {dispose(); throw error;}
    const {vault} = plugin.app;
    if (!target && typeof vault.adapter?.exists === 'function') {
        try {if (vault.getRoot().path !== '/') return dispose;}
        catch {return dispose;}
        management.remove();
        dialog.removeAttribute('aria-describedby');
        const loading = surface.createDiv({text: 'Checking folders…', attr: {role: 'status'}});
        void previewStandardFolders(plugin, current).then(preview => {
            if (!current()) return;
            loading.remove();
            if (!preview) {manage(); return;}
            welcome?.remove();
            collections = surface.createDiv('library-setup-panel');
            draft = mountCollections(collections, preview, signal, preference?.values, trigger => pick('existing', trigger),
                selected => void standard(preview, selected), dispose);
        });
    }
    return dispose;
}
