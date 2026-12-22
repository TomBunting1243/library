import {ButtonComponent, DropdownComponent, Notice, Setting, SettingGroup, SuggestModal, TextAreaComponent, type App, type TFile, type TextComponent} from 'obsidian';
import {button} from './kit/button';
import {DraftModal, guardDraft} from './draft-guard';
import {bindOwnedRoot} from './mobile-sheet';
import {bookUnavailable, folderUnavailable, HighlightError, highlightFolder, sameHighlightFolder, type HighlightBook, type HighlightFolder} from './highlight-folder';
import {highlightDestination, HighlightPublicationError, saveSlotboxNote} from './slotbox-save';
import {keyOf, plainQuote, suggestedTitle, type Highlight, type SlotboxIndex} from './slotbox-note';

export {saveSlotboxNote} from './slotbox-save';

const folderLabel = 'Highlight notes folder';
const changedFolder = 'The folder changed · reopen this sheet';

export class SlotboxSheet extends DraftModal {
    private frame = 0;
    private cleanup?: () => void;
    private readonly book?: HighlightBook;
    private readonly initialFolder?: HighlightFolder;
    constructor(app: App, private file: TFile, private highlight: Highlight, private index: SlotboxIndex, private colour?: string, private canSave?: () => boolean) {
        super(app);
        this.book = index.book(file);
        this.initialFolder = index.folder();
    }
    onOpen(): void {
        this.setTitle('Make a note');
        this.modalEl.addClass('library-slotbox-sheet', 'library-ui');
        const {app, index, file, highlight, book} = this;
        const owner = new AbortController(), {signal} = owner;
        const current = () => !signal.aborted && !this.modalEl.inert && book?.current() === true && this.canSave?.() !== false;
        if (!current()) {this.contentEl.createDiv({cls: 'library-slotbox-error', text: bookUnavailable}); return;}
        const quote = this.contentEl.createEl('blockquote', {cls: 'library-slotbox-quote', text: plainQuote(highlight.quote)});
        if (this.colour) quote.style.setProperty('--slotbox-quote-colour', this.colour);

        const initialTitle = suggestedTitle(highlight.quote);
        let title = initialTitle, thought = '', busy = false, review = false;
        let applied = this.initialFolder, draft = applied;
        let lookup = 0, checking = false, applying = false, existing: string | undefined;
        const group = new SettingGroup(this.contentEl.createDiv({cls: 'library-finish-group library-sheet-group'})).listEl;
        let input!: TextComponent;
        new Setting(group).setName('Title').addText(text => {
            text.inputEl.setAttribute('aria-label', 'Title');
            input = text.setValue(title).onChange(value => {title = value; error.empty(); update();});
        });
        const row = group.createDiv({cls: 'setting-item library-slotbox-thought'});
        const area = new TextAreaComponent(row).setPlaceholder('Your thought').onChange(value => {thought = value;});
        area.inputEl.setAttribute('aria-label', 'Your thought');

        // List folder handles only on an explicit sheet open. A dropdown change is still a draft.
        const choices = new Map<string, HighlightFolder>();
        for (const folder of app.vault.getAllFolders()) {
            const choice = highlightFolder(app, folder.path);
            if (choice?.folder === folder) choices.set(choice.path, choice);
        }
        const field = new Setting(group).setName(folderLabel).setClass('library-slotbox-folder');
        const pick = new DropdownComponent(field.controlEl).addOption('', 'No folder');
        pick.selectEl.setAttribute('aria-label', folderLabel);
        for (const path of [...choices.keys()].sort((a, b) => a.localeCompare(b))) pick.addOption(path, path);
        pick.setValue(applied?.path ?? '').onChange(path => {
            draft = choices.get(path);
            error.empty();
            update();
        });
        const confirm = field.controlEl.createSpan();
        const apply = button(confirm, {kind: 'secondary', label: 'Save choice', signal, onClick: () => {
            if (!current() || busy || review || !pending()) return;
            applying = true;
            try {
                index.chooseFolder(applied, draft);
                applied = draft = index.folder();
                error.empty();
                refresh();
            } catch (err) {
                error.setText(err instanceof HighlightError ? err.message : folderUnavailable);
                update();
            } finally {applying = false;}
        }});
        const destination = field.settingEl.createDiv({cls: 'library-slotbox-destination', attr: {role: 'status'}});
        const error = this.contentEl.createDiv({cls: 'library-slotbox-error', attr: {role: 'alert'}});
        const buttons = this.contentEl.createDiv({cls: 'modal-button-container library-finish-actions'});
        const save = new ButtonComponent(buttons).setButtonText('Save').setCta().onClick(() => {
            update();
            if (busy || save.buttonEl.disabled) return;
            busy = true;
            error.empty();
            update();
            const folder = applied;
            void saveSlotboxNote(app, file, highlight, title, thought, index, undefined,
                () => !this.draftGuard?.confirming && current() && index.folder() === folder).then(() => {
                if (!signal.aborted) this.finishDraft();
            }).catch((err: unknown) => {
                if (signal.aborted) return;
                busy = false;
                review = err instanceof HighlightPublicationError;
                error.setText(err instanceof HighlightError ? err.message : 'Couldn’t confirm the save. Check the destination before saving again.');
                update();
            });
        });

        const pending = () => draft?.folder !== applied?.folder || draft?.path !== applied?.path;
        const update = () => {
            const stale = index.folder() !== applied || !!draft && (choices.get(draft.path)?.folder !== draft.folder || !sameHighlightFolder(app, draft));
            const ready = current(), blocked = busy || review || !ready || stale;
            const path = draft && highlightDestination(draft, title);
            input.setDisabled(busy || review);
            area.setDisabled(busy || review);
            pick.setDisabled(blocked || !choices.size);
            confirm.hidden = !pending();
            apply.disabled = blocked || !pending();
            save.setDisabled(blocked || pending() || !path || checking || !!existing);
            let text = path ?? (draft ? 'Choose a valid title' : 'Choose an existing folder on this device');
            if (!choices.size) text = 'Create a folder in your vault, then reopen this sheet';
            else if (pending() && !draft) text = 'Stop using this folder on this device';
            else if (!pending() && existing) text = 'Already saved in ' + existing;
            if (!ready) text = bookUnavailable;
            else if (stale) text = changedFolder;
            destination.setText(text);
        };
        const refresh = () => {
            const generation = ++lookup;
            existing = undefined;
            checking = !!applied && index.folder() === applied && current();
            update();
            if (!checking) return;
            void index.forSource(file).then(matches => {
                if (signal.aborted || generation !== lookup) return;
                checking = false;
                existing = matches.get(keyOf(highlight))?.path;
                update();
            }).catch(() => {
                if (signal.aborted || generation !== lookup) return;
                error.setText('Couldn’t check saved highlights. Reopen this sheet.');
            });
        };
        const off = index.subscribe(() => {if (!applying && !busy) refresh();}, file);
        // Folder choice is committed separately. Only the authored fields need a prompt.
        this.draftGuard = guardDraft(this, 'activity', () => input.inputEl.value !== initialTitle || !!area.inputEl.value);
        this.cleanup = () => {owner.abort(); off(); this.draftGuard?.dispose();};
        refresh();
        this.frame = this.modalEl.ownerDocument.defaultView?.requestAnimationFrame(() => {
            this.frame = 0;
            if (applied) area.inputEl.focus({preventScroll: true});
            else pick.selectEl.focus({preventScroll: true});
        }) ?? 0;
    }
    onClose(): void {
        this.cleanup?.();
        if (this.frame) this.modalEl.ownerDocument.defaultView?.cancelAnimationFrame(this.frame);
        this.contentEl.empty();
    }
}

class HighlightPicker extends SuggestModal<Highlight> {
    private readonly folder?: HighlightFolder;
    private releaseLook?: () => void;
    constructor(app: App, private file: TFile, private highlights: readonly Highlight[], private index: SlotboxIndex,
        private current: () => boolean, allSaved: boolean) {
        super(app);
        this.folder = index.folder();
        this.setPlaceholder(allSaved ? 'Choose a saved highlight' : `${highlights.length} unsaved highlights`);
    }
    onOpen(): void {
        void super.onOpen();
        this.modalEl.addClass('library-highlight-picker');
        this.releaseLook ??= bindOwnedRoot(this.app, this.modalEl);
    }
    onClose(): void {
        this.releaseLook?.(); this.releaseLook = undefined;
        super.onClose();
    }
    getSuggestions(query: string): Highlight[] {return this.highlights.filter(h => plainQuote(h.quote).toLocaleLowerCase().includes(query.toLocaleLowerCase()));}
    renderSuggestion(highlight: Highlight, el: HTMLElement): void {el.setText(plainQuote(highlight.quote).slice(0, 90));}
    onChooseSuggestion(highlight: Highlight): void {
        if (this.current() && this.index.folder() === this.folder) {
            new SlotboxSheet(this.app, this.file, highlight, this.index, undefined, this.current).open();
        }
    }
}
export async function openHighlightPicker(app: App, file: TFile, index: SlotboxIndex, current: () => boolean): Promise<void> {
    const folder = index.folder();
    const remaining = await index.remaining(file);
    if (!current() || index.folder() !== folder) return;
    const highlights = remaining.length ? remaining : index.highlights(file);
    if (highlights.length) new HighlightPicker(app, file, highlights, index, current, !remaining.length).open();
    else new Notice('No highlights found in this book');
}

export function openSlotboxSheet(app: App, file: TFile, highlight: Highlight, index: SlotboxIndex, colour?: string, canSave?: () => boolean): void {
    new SlotboxSheet(app, file, highlight, index, colour, canSave).open();
}
