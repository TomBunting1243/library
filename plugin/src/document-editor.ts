import {wishlistEnabled} from './wishlist';
import {Platform, setIcon, type TFile} from 'obsidian';
import {DocumentIssue, DOCUMENT_KINDS, type DocumentKind, type DocumentTemplate} from './document-defaults';
import {blockLabels, indexKind, parseTemplate, stockTemplate, wrapWriting} from './document-template';
import {DERIVED_BLOCKS} from './document-derived';
import {HUB_SECTIONS} from './hub-sections';
import {hubDefinition} from './library-nav';
import {eligibleNotes, exampleNote, saveTemplate} from './document-actions';
import {button, type ButtonKind} from './kit/button';
import {segmented} from './kit/segmented';
import type LibraryPlugin from './main';
import type {Medium} from './media-lens-schemas';
import {bindOwnedRoot, MobileTaskModal} from './mobile-sheet';
import {previewBatch, type BatchProgress, type BatchPreview, type BatchResult, type BatchRow} from './document-batch';

const applyScopeHint = 'Preview the order in Arrange, including any sections you moved by hand. Notes change only when you apply it.';
const standardPreviewHint = 'The default layout includes sections based on the information available for each new note.';
const pageSize = 50;
const numberText = (value: number) => value.toLocaleString();
type Span = ReturnType<typeof parseTemplate>[number];
const count = (n: number, noun: string) => n + ' ' + noun + (n === 1 ? '' : 's');
type View = 'arrange' | 'preview';
type Screen = 'writing' | 'editor' | 'picker' | 'review' | 'done';
const views = [
    {value: 'arrange', label: 'Arrange'},
    {value: 'preview', label: 'Preview'},
] as const;

export function moveTemplateSpan(body: string, spans: Span[], from: number, to: number): string {
    if (from === to) return body;
    const order = spans.slice();
    order.splice(to, 0, ...order.splice(from, 1));
    let offset = 0;
    return spans.map((span, index) => {
        const gap = body.slice(offset, span.start);
        offset = span.end;
        return gap + order[index].text;
    }).join('') + body.slice(offset);
}

const errorText = (error: unknown, fallback: string) => error instanceof DocumentIssue ? error.message : fallback;
const locked = (span: Span) => span.id === 'quick-note' || span.id === 'summary';
const paragraphGap = (text: string) => !text || text.endsWith('\n\n') ? '' : text.endsWith('\n') ? '\n' : '\n\n';
// The index writer emits the medium's status headings and Lenses. Other
// registered headings can be moved only when the source already supplies them.
function existingSection(kind: DocumentKind, id: string): boolean {
    if (indexKind(kind)) {
        return id !== 'lenses' && HUB_SECTIONS.some(section => section.key === id && kind === section.hub + '-index'
            && !hubDefinition(section.hub).statuses.some(status => status.heading === section.heading));
    }
    const derived: readonly string[] = DERIVED_BLOCKS[kind];
    return !derived.includes(id) && !['quick-note','summary','review','notes','playthroughs','stills','screenshots'].includes(id);
}

let editorId = 0;

export class DocumentEditor extends MobileTaskModal {
    private readonly prefix = 'library-document-' + ++editorId;
    private kind: DocumentKind = 'movie';
    private expected?: DocumentTemplate;
    private draft = '';
    private confirmed = '';
    private reset = false;
    private issue = '';
    private message = '';
    private view: View = 'arrange';
    private screen: Screen = 'editor';
    private busy = false;
    private editorOpen = false;
    private closing = false;
    private confirmation?: {kind: DocumentKind} | 'close' | 'restore';
    private writing?: {index: number; span?: Span; text: string; removing?: boolean};
    private readonly selectedFiles = new Map<TFile, string>();
    private pickerPage = 0;
    private selectedOnly = false;
    private query = '';
    private plan?: BatchPreview;
    private result?: BatchResult;
    private undone = false;
    private readonly writtenRows = new Set<number>();
    private handlers?: AbortController;
    private appearance?: () => void;
    private paintedPage = '';
    private footer?: HTMLElement;
    private moveAnnouncement?: HTMLElement;
    private status?: HTMLElement;
    private validation?: HTMLElement;
    private saveButton?: HTMLButtonElement;
    private chooseButton?: HTMLButtonElement;
    private resetButton?: HTMLButtonElement;

    constructor(private readonly plugin: LibraryPlugin, private readonly invoker: () => HTMLElement | null) {
        super(plugin.app);
        this.resolveInvoker = invoker;
    }

    onOpen() {
        this.editorOpen = true;
        this.modalEl.classList.add('library-document-editor', 'library-kit');
        this.appearance = bindOwnedRoot(this.app, this.modalEl);
        this.setTitle('Note templates');
        this.moveAnnouncement = this.contentEl.createDiv({cls: 'folio-sr', attr: {'aria-live': 'polite'}});
        this.footer = this.contentEl.createDiv({cls: 'modal-button-container library-document-footer'});
        this.loadKind(this.kind);
        this.paint();
    }

    onClose() {
        this.editorOpen = false;
        this.handlers?.abort();
        this.appearance?.();
        this.contentEl.empty();
        if (!Platform.isMobile) this.invoker()?.focus({preventScroll: true});
    }

    close(): void {
        if (this.closing || !this.editorOpen || this.plugin.disposed) {
            super.close();
            return;
        }
        if (this.busy) return;
        if (this.dirty || (this.writing && this.writing.text !== (this.writing.span?.writing ?? ''))) {
            this.confirmation = 'close';
            this.paint('keep-editing');
            return;
        }
        this.finish();
    }

    get isEditingTemplate() {return this.editorOpen && !this.closing;}

    private finish() {
        this.closing = true;
        super.close();
    }

    private get alive() {return this.editorOpen && !this.closing && !this.plugin.disposed;}
    private get dirty() {return this.draft !== this.confirmed || this.reset;}

    // Stock order is editable even when creation bypasses the layout compiler.
    private get standardWriter() {return this.reset || (!this.expected && !this.dirty);}

    private loadKind(kind: DocumentKind) {
        this.selectedFiles.clear();
        this.pickerPage = 0;
        this.selectedOnly = false;
        this.query = '';
        this.kind = kind;
        this.expected = this.plugin.settings.documentTemplates?.[kind];
        this.draft = this.confirmed = this.expected?.body ?? stockTemplate(kind,wishlistEnabled(this.app));
        this.reset = false;
        this.issue = '';
        this.message = '';
        this.view = 'arrange';
    }

    private el(tag: 'select', parent: HTMLElement, id: string): HTMLSelectElement;
    private el(tag: 'textarea', parent: HTMLElement, id: string): HTMLTextAreaElement;
    private el(tag: 'select' | 'textarea', parent: HTMLElement, id: string) {
        return parent.createEl(tag, {attr: {id: this.prefix + '-' + id}});
    }

    private label(parent: HTMLElement, text: string, id: string) {
        parent.createEl('label', {text, attr: {for: this.prefix + '-' + id}});
    }

    private button(parent: HTMLElement, kind: ButtonKind, label: string, identity: string,
        onClick: () => void, options?: {disabled?: boolean; icon?: string}) {
        return button(parent, {kind, label, identity, signal: this.handlers!.signal, onClick, ...options});
    }

    private option(select: HTMLSelectElement, value: string, text: string) {
        select.createEl('option', {text, attr: {value}});
    }

    private paint(focus?: string) {
        if (!this.alive) return;
        const page = this.confirmation ? 'confirm' : this.screen === 'editor' ? this.view : this.screen;
        const current = this.contentEl.querySelector('.library-document-body');
        const desktop = !this.contentEl.ownerDocument.body.classList.contains('is-mobile') && !Platform.isMobile;
        const scroller = desktop ? current : this.contentEl;
        const scrollTop = this.paintedPage === page ? scroller?.scrollTop ?? 0 : 0;
        this.paintedPage = page;
        this.handlers?.abort();
        this.handlers = new AbortController();
        this.validation = this.status = undefined;
        this.saveButton = this.chooseButton = this.resetButton = undefined;
        this.footer!.empty();
        const body = this.contentEl.createDiv({cls: 'library-document-body'});
        for (const child of Array.from(this.contentEl.children)) if (child !== body && child !== this.footer && child !== this.moveAnnouncement) child.remove();
        if (this.footer!.parentElement === this.contentEl) this.contentEl.append(this.footer!);
        if (this.confirmation) this.paintConfirmation(body);
        else if (this.screen === 'editor') this.paintEditor(body);
        else if (this.screen === 'writing') this.paintWriting(body);
        else if (this.screen === 'picker') this.paintPicker(body, focus === 'refresh-picker');
        else if (this.screen === 'review') this.paintReview(body);
        else this.paintDone(body);
        (desktop ? body : this.contentEl).scrollTop = scrollTop;
        if (focus) this.modalEl.querySelector<HTMLElement>(`[data-fd-control="${focus}"]`)?.focus({preventScroll: true});
    }

    private restoreDefault() {
        this.draft = stockTemplate(this.kind,wishlistEnabled(this.app));
        this.reset = !!this.expected;
        this.issue = '';
        this.message = '';
        this.paint('edit-mode');
    }

    private paintConfirmation(body: HTMLElement) {
        const request = this.confirmation!;
        body.createEl('p', {text: request === 'restore' ? 'Discard your unsaved changes and load the default layout?'
            : 'Discard unsaved changes to this template?'});
        this.button(this.footer!, 'secondary', 'Keep editing', 'keep-editing', () => {
            this.confirmation = undefined;
            const focus = {writing: this.writing?.removing ? 'cancel-remove' : 'writing', editor: 'edit-mode',
                picker: 'picker-title', review: 'review-title', done: 'results-title'};
            this.paint(request === 'close' ? focus[this.screen] : request === 'restore' ? 'restore' : 'kind');
        });
        this.button(this.footer!, 'primary', request === 'restore' ? 'Restore default' : 'Discard changes', 'discard', () => {
            this.confirmation = undefined;
            if (request === 'close') this.finish();
            else if (request === 'restore') this.restoreDefault();
            else {
                this.loadKind(request.kind);
                this.paint('kind');
            }
        });
    }

    private readDraft(): {spans?: Span[]; error?: string} {
        try {
            if (this.expected?.revision === 0 && !this.reset && this.draft === this.confirmed) {
                return {error: 'Library couldn’t read this template. Choose Restore default to start over.'};
            }
            return {spans: parseTemplate(this.kind, this.draft)};
        } catch (error) {
            return {error: errorText(error, 'Check the Markdown in this template.')};
        }
    }

    private paintEditor(body: HTMLElement) {
        const heading = body.createDiv({cls: 'library-document-toolbar'});
        this.label(heading, 'Note type', 'kind');
        const kinds = this.el('select', heading, 'kind');
        kinds.addClass('dropdown');
        kinds.dataset.fdControl = 'kind';
        for (const [kind, label] of Object.entries(DOCUMENT_KINDS)) this.option(kinds, kind, label);
        kinds.value = this.kind;
        kinds.disabled = this.busy;
        kinds.addEventListener('change', () => {
            const kind = kinds.value as DocumentKind;
            if (this.dirty) {
                this.confirmation = {kind};
                this.paint('keep-editing');
            } else {
                this.loadKind(kind);
                this.paint('kind');
            }
        }, {signal: this.handlers!.signal});

        const state = body.createDiv({cls: 'library-document-state'});
        this.status = state.createSpan({attr: {role: 'status'}});
        this.resetButton = this.button(state, 'quiet', 'Restore default', 'restore', () => {
            if (this.dirty && this.readDraft().spans?.some(span => !span.id)) {
                this.confirmation = 'restore';
                this.paint('keep-editing');
            } else this.restoreDefault();
        });
        const switcher = segmented(body, {options: views, value: this.view, name: 'Edit template',
            fill: true, signal: this.handlers!.signal, identity: 'edit-mode',
            onChange: view => {
                this.view = view;
                this.paint('edit-mode');
                this.contentEl.querySelector<HTMLElement>('.fd-seg__option.is-on')?.focus({preventScroll: true});
            }});
        switcher.element.tabIndex = -1;
        if (this.busy) switcher.element.inert = true;
        const episode = this.kind === 'tv-episode';
        if (episode) {
            body.createEl('p', {cls: 'library-document-hint', text: 'TV imports create show and season notes. You can apply this layout to existing episode notes.'});
        } else if (this.plugin.settings.markdownOnlyNewNotes && !indexKind(this.kind)) {
            const plain = 'New notes use plain Markdown without interactive blocks.';
            body.createEl('p', {cls: 'library-document-hint', text: this.standardWriter ? plain : plain + ' Empty sections won’t keep their place.'});
        }
        const draft = this.readDraft();
        this.validation = body.createDiv({cls: 'library-document-error', attr: {'aria-live': 'polite'}});
        this.validation.id = this.prefix + '-validation';
        if (draft.spans && this.view === 'arrange') this.paintArrangement(body, draft.spans);
        else if (draft.spans) this.paintExample(body, draft.spans);

        if (this.issue) body.createEl('p', {text: this.issue, cls: 'library-document-error', attr: {role: 'alert'}});
        if (this.message) body.createEl('p', {text: this.message, cls: 'library-document-save-status', attr: {role: 'status'}});
        this.chooseButton = this.button(body, 'quiet', 'Choose existing notes…', 'choose-note', () => {
            this.message = '';
            this.issue = '';
            this.screen = 'picker';
            this.paint('picker-title');
        });
        const scope = body.createEl('p', {cls: 'library-document-hint', text: applyScopeHint});
        scope.id = this.prefix + '-apply-scope';
        this.chooseButton.setAttribute('aria-describedby', scope.id);
        this.footer!.createSpan({cls: 'library-document-footer-note', text: 'Existing notes stay as they are.'});
        const saveLabel = episode ? 'Save arrangement' : this.reset ? 'Restore for new notes' : 'Use for new notes';
        this.saveButton = this.button(this.footer!, 'primary', saveLabel, 'save', () => void this.save());
        this.updateDraftControls(draft.error);
    }

    private updateDraftControls(error?: string) {
        this.validation!.textContent = error ?? '';
        this.validation!.hidden = !error;
        this.status!.textContent = this.reset ? 'Default selected' : this.dirty ? 'Unsaved changes' : this.expected ? 'Custom' : 'Library default';
        this.saveButton!.disabled = this.busy || !this.dirty || !!error;
        this.chooseButton!.disabled = this.busy || !!error;
        this.resetButton!.disabled = this.busy || (!this.expected && !this.dirty) || this.reset;
    }

    private paintArrangement(body: HTMLElement, spans: Span[]) {
        const labels = blockLabels(this.kind);
        const list = body.createDiv({cls: 'folio-layout-list', attr: {role: 'list'}});
        const movable = (from: number, to: number) => {
            if (from === to || to < 0 || to >= spans.length || this.busy) return false;
            return !spans.slice(Math.min(from, to), Math.max(from, to) + 1).some(locked);
        };
        const move = (from: number, to: number, name: string, direction: string) => {
            if (!movable(from, to)) return;
            const next = moveTemplateSpan(this.draft, spans, from, to);
            try {
                parseTemplate(this.kind, next);
            } catch (error) {
                this.validation!.hidden = false;
                this.validation!.textContent = errorText(error, 'This move would change the Markdown structure. Choose a different position.');
                return;
            }
            this.changeDraft(next);
            const step = direction === 'up' ? -1 : 1;
            const hasNeighbor = to + step >= 0 && to + step < spans.length && !locked(spans[to + step]);
            const nextDirection = hasNeighbor ? direction : direction === 'up' ? 'down' : 'up';
            this.paint(nextDirection + '-' + to);
            this.moveAnnouncement!.textContent = name + ' moved to position ' + (to + 1) + '.';
        };
        let dragging: number | undefined;
        let existingHint: string | undefined;
        spans.forEach((span, index) => {
            const title = span.id ? labels[span.id] ?? span.id : (span.writing ?? '').trimStart().split(/\r?\n/u, 1)[0].trim() || 'Writing';
            const row = list.createDiv({cls: 'folio-layout-row', attr: {role: 'listitem'}});
            const grip = row.createSpan({cls: 'folio-layout-grip', attr: {'aria-hidden': 'true'}});
            const name = row.createDiv({cls: 'folio-layout-name'});
            if (span.id) name.createSpan({text: title});
            else this.button(name, 'quiet', title, 'writing-' + index, () => this.openWriting(index, span),
                {disabled: this.busy, icon: 'pencil'}).setAttribute('aria-label', 'Edit writing “' + title + '”');
            const controls = row.createDiv({cls: 'folio-layout-controls'});
            if (locked(span)) {
                if (span.id === 'summary') row.createEl('p', {
                    cls: 'library-document-hint', text: 'Hiding a section keeps its text in the note.',
                });
                grip.addClass('library-document-pin');
                setIcon(grip, 'pin');
                const label = controls.createEl('label', {cls: 'library-document-switch'});
                if (span.hidden) label.createSpan({text: 'Hidden'});
                const toggle = label.createEl('input', {attr: {type: 'checkbox', role: 'switch', 'aria-label': 'Show ' + title}});
                toggle.dataset.fdControl = 'show-' + span.id;
                toggle.checked = !span.hidden;
                toggle.disabled = this.busy;
                label.createSpan({cls: toggle.checked ? 'checkbox-container is-enabled' : 'checkbox-container', attr: {'aria-hidden': 'true'}});
                toggle.addEventListener('change', () => {
                    const marker = '{{ block:' + span.id + (toggle.checked ? '' : ' hidden') + ' }}';
                    const next = this.draft.slice(0, span.start) + marker + this.draft.slice(span.end);
                    try {
                        parseTemplate(this.kind, next);
                    } catch (error) {
                        toggle.checked = !span.hidden;
                        this.validation!.hidden = false;
                        this.validation!.textContent = errorText(error, 'Check the Markdown in this template.');
                        return;
                    }
                    this.changeDraft(next);
                    this.paint(toggle.dataset.fdControl);
                }, {signal: this.handlers!.signal});
                return;
            }
            let description: string | undefined;
            const existing = !!span.id && existingSection(this.kind, span.id);
            if (!existing) existingHint = undefined;
            if (span.id) {
                const media = span.id === 'stills' || span.id === 'screenshots';
                const hint = existing ? 'Moves an existing section'
                    : media && !this.standardWriter && !this.plugin.settings.markdownOnlyNewNotes ? 'Appears here when you add ' + span.id : '';
                if (hint) {
                    // Adjacent heading-only rows share the same explanation. Keep it
                    // attached to every move button without repeating a paragraph.
                    const detail = name.createEl('small', {cls: 'library-document-hint', text: existingHint ? 'Existing section' : hint});
                    detail.id = this.prefix + '-description-' + index;
                    description = existingHint ?? detail.id;
                    if (existing) existingHint = description;
                    row.setAttribute('aria-describedby', description);
                }
            }
            const arrow = (direction: 'up' | 'down', step: number) => {
                const label = 'Move ' + title + ' ' + direction;
                const control = this.button(controls, 'quiet', label, direction + '-' + index,
                    () => move(index, index + step, title, direction),
                    {disabled: !movable(index, index + step), icon: 'chevron-' + direction});
                control.addClass('library-document-arrow');
                control.setAttribute('title', label);
                control.setAttribute('aria-label', label);
                if (description) control.setAttribute('aria-describedby', description);
            };
            arrow('up', -1);
            arrow('down', 1);
            if (Platform.isMobile || this.busy || ![index - 1, index + 1].some(to => movable(index, to))) return;
            setIcon(grip, 'grip-vertical');
            grip.draggable = true;
            const signal = this.handlers!.signal;
            grip.addEventListener('dragstart', event => {
                dragging = index;
                row.addClass('is-dragging');
                event.dataTransfer?.setData('text/plain', '');
                if (event.dataTransfer) event.dataTransfer.effectAllowed = 'move';
            }, {signal});
            grip.addEventListener('dragend', () => {
                dragging = undefined;
                row.removeClass('is-dragging');
                list.querySelectorAll('.is-drop, .is-drop-after').forEach(el => el.classList.remove('is-drop', 'is-drop-after'));
            }, {signal});
        });
        Array.from(list.children).forEach((row, to) => {
            const signal = this.handlers!.signal;
            row.addEventListener('dragover', event => {
                if (dragging === undefined || !movable(dragging, to)) return;
                event.preventDefault();
                row.classList.add(to > dragging ? 'is-drop-after' : 'is-drop');
            }, {signal});
            row.addEventListener('dragleave', () => row.classList.remove('is-drop', 'is-drop-after'), {signal});
            row.addEventListener('drop', event => {
                if (dragging === undefined || !movable(dragging, to)) return;
                event.preventDefault();
                move(dragging, to, list.children[dragging]?.querySelector('.folio-layout-name > :first-child')?.textContent ?? 'Section',
                    dragging > to ? 'up' : 'down');
            }, {signal});
        });
        this.button(body, 'quiet', 'Add writing', 'add-writing', () => this.openWriting(spans.length), {disabled: this.busy});
    }

    private openWriting(index: number, span?: Span) {
        this.writing = {index, span, text: span?.writing ?? ''};
        this.screen = 'writing';
        this.issue = '';
        this.paint('writing');
    }

    private paintWriting(body: HTMLElement) {
        const entry = this.writing!;
        const {span} = entry;
        const rows = parseTemplate(this.kind, this.draft);
        const finish = (focus: string) => {
            this.screen = 'editor';
            this.writing = undefined;
            this.issue = '';
            this.paint(focus);
            this.modalEl.querySelector<HTMLElement>(`[data-fd-control="${focus}"]`)?.scrollIntoView?.({block: 'nearest'});
        };
        if (entry.removing && span) {
            this.heading(body, 'Remove this writing from the template?', 'remove-title');
            this.button(this.footer!, 'secondary', 'Cancel', 'cancel-remove', () => {
                entry.removing = false;
                this.paint('writing');
            });
            this.button(this.footer!, 'primary', 'Remove writing', 'confirm-remove', () => {
                this.changeDraft(this.draft.slice(0, span.start) + this.draft.slice(span.end));
                finish('add-writing');
            });
            return;
        }
        this.heading(body, span ? 'Edit writing' : 'Add writing', 'writing-title');
        if (!span) {
            const position = body.createDiv({cls: 'library-document-toolbar'});
            this.label(position, 'Place after', 'place-after');
            const select = this.el('select', position, 'place-after');
            select.addClass('dropdown');
            select.dataset.fdControl = 'place-after';
            this.option(select, 'end', 'At end');
            if (indexKind(this.kind)) this.option(select, '0', 'Beginning');
            const labels = blockLabels(this.kind);
            rows.forEach((row, index) => {
                if (row.id === 'quick-note') return;
                const title = row.id ? labels[row.id] : row.writing?.trimStart().split(/\r?\n/u, 1)[0].replace(/^#+\s*/u, '') || 'Writing';
                this.option(select, String(index + 1), title);
            });
            select.value = entry.index === rows.length ? 'end' : String(entry.index);
            select.addEventListener('change', () => {
                entry.index = select.value === 'end' ? rows.length : Number(select.value);
            }, {signal: this.handlers!.signal});
        }
        this.label(body, 'Writing', 'writing');
        const area = this.el('textarea', body, 'writing');
        area.dataset.fdControl = 'writing';
        area.wrap = 'soft';
        area.value = entry.text;
        const hint = body.createEl('p', {cls: 'library-document-hint', text: 'You can use Markdown headings, lists and links.'});
        hint.id = this.prefix + '-writing-hint';
        const issue = body.createEl('p', {cls: 'library-document-error', attr: {role: 'alert'}});
        issue.id = this.prefix + '-writing-error';
        area.setAttribute('aria-describedby', hint.id + ' ' + issue.id);
        if (span) this.button(body, 'quiet', 'Remove writing', 'remove-writing', () => {
            entry.removing = true;
            this.paint('cancel-remove');
        });
        this.button(this.footer!, 'secondary', 'Cancel', 'writing-cancel', () => finish(span ? 'writing-' + entry.index : 'add-writing'));
        const done = this.button(this.footer!, 'primary', 'Done', 'writing-done', () => {
            if (entry.text !== span?.writing) {
                try {
                    const wrapped = wrapWriting(entry.text, span?.key);
                    const boundary = rows[entry.index]?.start;
                    const next = span ? this.draft.slice(0, span.start) + wrapped + this.draft.slice(span.end)
                        : boundary === undefined ? this.draft + paragraphGap(this.draft) + wrapped
                        : this.draft.slice(0, boundary) + wrapped + '\n\n' + this.draft.slice(boundary);
                    const parsed = parseTemplate(this.kind, next);
                    if (parsed[entry.index]?.id || parsed[entry.index]?.text !== wrapped) throw new DocumentIssue('Use plain Markdown for your writing.');
                    this.changeDraft(next);
                } catch (error) {
                    issue.textContent = errorText(error, 'Check the Markdown in your writing.');
                    area.setAttribute('aria-invalid', 'true');
                    area.focus();
                    return;
                }
            }
            finish('writing-' + entry.index);
        }, {disabled: !entry.text.trim()});
        area.addEventListener('input', () => {
            entry.text = area.value;
            done.disabled = !entry.text.trim();
            issue.textContent = '';
            area.removeAttribute('aria-invalid');
        }, {signal: this.handlers!.signal});
    }

    private changeDraft(body: string) {
        this.draft = body;
        this.reset = false;
        this.message = '';
        this.contentEl.querySelector('.library-document-save-status')?.remove();
    }

    private paintExample(body: HTMLElement, spans: Span[]) {
        if (this.standardWriter) {
            if (this.kind !== 'tv-episode') {
                body.createEl('p', {text: standardPreviewHint});
            }
            return;
        }
        try {
            const plain = this.plugin.settings.markdownOnlyNewNotes;
            const graded = plain && !indexKind(this.kind) && this.plugin.settings.writeMarkdownGrade === true;
            const example = graded ? exampleNote(this.kind, this.draft, plain, this.plugin.app) : exampleNote(this.kind, this.draft, plain);
            const labels = blockLabels(this.kind);
            body.createEl('h3', {text: 'Example layout · ' + DOCUMENT_KINDS[this.kind]});
            const hidden = spans.flatMap(span => span.hidden && span.id ? [labels[span.id]] : []);
            const empty = example.empty.filter(name => !hidden.includes(name));
            const list = body.createDiv({cls: 'library-document-example', attr: {role: 'list'}});
            for (const span of spans) {
                if (span.hidden || (span.id && empty.includes(labels[span.id]))) continue;
                const row = list.createDiv({attr: {role: 'listitem'}});
                if (span.id) {
                    row.createSpan({text: labels[span.id]});
                    if (indexKind(this.kind) || example.content.includes('view document-block ' + JSON.stringify({block: span.id}))) {
                        row.createSpan({cls: 'library-document-hint', text: 'Interactive'});
                    }
                } else row.createEl('p', {cls: 'library-document-writing', text: example.writing.get(span.key!)});
            }
            if (hidden.length) body.createEl('p', {cls: 'library-document-hint', text: 'Hidden in this example · ' + hidden.join(', ')});
            if (graded && example.content.includes('<!-- library-grade:v1 -->')) body.createEl('p', {cls: 'library-document-hint', text: 'Graded notes show the letter grade below the opening callouts.'});
            const headingLabels = new Set(Object.entries(labels).filter(([id]) => existingSection(this.kind, id)).map(([,label]) => label));
            const existing = empty.filter(label => headingLabels.has(label));
            const reserved = plain && !indexKind(this.kind) ? [] : empty.filter(label => !existing.includes(label));
            const total = existing.length + reserved.length;
            if (total) {
                const omitted = body.createEl('details');
                omitted.createEl('summary', {text: count(total, 'empty section') + ' in this example'});
                const group = (title: string, items: string[]) => {
                    if (!items.length) return;
                    omitted.createEl('p', {text: title});
                    omitted.createEl('p', {cls: 'library-document-hint', text: items.join(', ') + '.'});
                };
                group('When you add content', reserved);
                group('Only if the note already has this section', existing);
            }
            const source = body.createEl('details');
            source.createEl('summary', {text: 'Example Markdown'});
            source.createEl('pre', {cls: 'library-document-copy', text: example.content});
        } catch (error) {
            body.createEl('p', {text: errorText(error, 'Library couldn’t show this example. Check the template in Arrange.'), cls: 'library-document-error'});
        }
    }

    private markdownCopy(body: HTMLElement, title: string, markdown: string) {
        body.createEl('h3', {text: title});
        body.createEl('pre', {cls: 'library-document-copy', text: markdown});
    }

    private async save() {
        if (!this.alive || this.busy || !this.dirty || this.readDraft().error) return;
        this.busy = true;
        this.issue = '';
        this.message = '';
        this.paint();
        try {
            await saveTemplate(this.plugin, this.kind, this.reset ? null : this.draft, this.expected);
            this.expected = this.plugin.settings.documentTemplates?.[this.kind];
            this.confirmed = this.draft;
            this.message = this.reset ? 'Default restored. Existing notes are unchanged.'
                : this.kind === 'tv-episode' ? 'Arrangement saved' : 'Saved for new notes.';
            this.reset = false;
        } catch (error) {
            this.issue = errorText(error, 'Library couldn’t confirm the save. Keep a copy of your changes and reopen Note templates to check.');
        } finally {
            this.busy = false;
            this.paint(this.message ? 'choose-note' : 'edit-mode');
        }
    }

    private heading(body: HTMLElement, text: string, key: string) {
        body.createEl('h3', {text, attr: {tabindex: '-1', 'data-fd-control': key}});
        if (this.issue) body.createEl('p', {text: this.issue, cls: 'library-document-error', attr: {role: 'alert'}});
    }

    private pager(body: HTMLElement, key: string, navigate: (page: number) => void) {
        const bar = body.createDiv({cls: 'library-document-pager'});
        let page = 0;
        const previous = this.button(bar, 'quiet', 'Previous', key + '-prev', () => navigate(page - 1));
        const range = bar.createSpan({attr: {role: 'status'}});
        const next = this.button(bar, 'quiet', 'Next', key + '-next', () => navigate(page + 1));
        return (requested: number, total: number) => {
            page = Math.max(0, Math.min(requested, Math.ceil(total / pageSize) - 1));
            bar.hidden = total <= pageSize;
            const start = page * pageSize;
            previous.disabled = !start;
            next.disabled = start + pageSize >= total;
            range.textContent = bar.hidden ? '' : numberText(start + 1) + '–' + numberText(Math.min(start + pageSize, total))
                + ' of ' + numberText(total);
            return page;
        };
    }

    private paintPicker(body: HTMLElement, refreshed: boolean) {
        const index = this.plugin.index;
        const pending = !indexKind(this.kind) && (!index?.isReady || index.isMediaPending(this.kind.split('-')[0] as Medium));
        let files: TFile[] = [];
        try {
            files = eligibleNotes(this.plugin, this.kind);
        } catch (error) {
            this.issue = errorText(error, 'Library couldn’t list notes. Go back and choose the note type again.');
        }
        const kind = DOCUMENT_KINDS[this.kind].replace(/^[A-Z](?![A-Z])/u, letter => letter.toLowerCase());
        this.heading(body, 'Choose ' + kind + ' notes', 'picker-title');
        if (pending) {
            const status = body.createDiv({cls: 'library-document-state', attr: {role: 'status'}});
            status.createSpan({text: 'Library is still finding notes. Some may be missing.'});
            this.button(status, 'quiet', 'Refresh', 'refresh-picker', () => {
                this.issue = '';
                this.paint('refresh-picker');
            });
        }
        this.button(this.footer!, 'secondary', 'Back', 'picker-back', () => {
            this.issue = '';
            this.screen = 'editor';
            this.paint('choose-note');
        });
        const preview = this.button(this.footer!, 'primary', 'Preview changes', 'check-note', () => void this.previewNotes());
        // eligibleNotes already sorts. Retain the displayed path, even if the vault mutates a TFile in place.
        const paths = new Map(files.map(file => [file, this.selectedFiles.get(file) ?? file.path]));
        for (const [file, path] of this.selectedFiles) paths.set(file, path);
        const entries = Array.from(paths, ([file, path]) => ({file, path, lower: path.toLowerCase()}));
        let matches = entries;
        const filter = entries.length > 1 || this.query ? body.createEl('input', {cls: 'library-document-filter', attr: {
            type: 'search', 'data-fd-control': 'filter-notes', 'aria-label': 'Search by file name or path', placeholder: 'Search by file name or path',
        }}) : undefined;
        const toolbar = body.createDiv({cls: 'library-document-state library-document-selection'});
        const selected = this.button(toolbar, 'quiet', '0 selected', 'selected-only', () => {
            this.selectedOnly = !this.selectedOnly;
            render(0);
        });
        selected.setAttribute('aria-live', 'polite');
        const clear = this.button(toolbar, 'quiet', 'Clear selection', 'clear-selection', () => {
            this.selectedFiles.clear();
            this.selectedOnly = false;
            render(0);
            (filter ?? list.querySelector('input'))?.focus();
        });
        const all = this.button(body, 'quiet', 'Select matches', 'select-matches', () => {
            for (const {file, path} of matches) this.selectedFiles.set(file, path);
            render(this.pickerPage);
        });
        const update = () => {
            const size = this.selectedFiles.size;
            const found = matches.reduce((n, row) => n + Number(this.selectedFiles.has(row.file)), 0);
            selected.querySelector('.fd-btn__label')!.textContent = numberText(size) + ' selected'
                + (size > found ? ' · ' + numberText(size - found) + ' outside this search' : '');
            selected.setAttribute('aria-pressed', String(this.selectedOnly));
            preview.disabled = clear.disabled = selected.disabled = size === 0;
            all.hidden = pending || !!this.issue || !this.query.trim() || !matches.length || this.selectedOnly;
            all.disabled = all.hidden || found === matches.length;
            all.querySelector('.fd-btn__label')!.textContent = matches.length === 1 ? 'Select 1 match' : 'Select all ' + numberText(matches.length) + ' matches';
        };
        const page = this.pager(body, 'picker', n => render(n));
        const list = body.createDiv();
        const empty = body.createEl('p', {text: entries.length ? 'No matches. Clear the search.' : 'No notes of this type can be updated. Choose another type.'});
        const render = (requested: number) => {
            const visible = this.selectedOnly ? entries.filter(({file}) => this.selectedFiles.has(file)) : matches;
            this.pickerPage = page(requested, visible.length);
            const start = this.pickerPage * pageSize;
            list.empty();
            for (const {file, path} of visible.slice(start, start + pageSize)) {
                const row = list.createEl('label', {cls: 'library-document-choice'});
                const box = row.createEl('input', {attr: {type: 'checkbox'}});
                box.checked = this.selectedFiles.has(file);
                box.addEventListener('change', () => {
                    if (!this.alive || this.busy || !this.contentEl.contains(box)) return;
                    if (box.checked) this.selectedFiles.set(file, path);
                    else this.selectedFiles.delete(file);
                    if (this.selectedOnly) {
                        if (!this.selectedFiles.size) this.selectedOnly = false;
                        render(this.pickerPage);
                        (list.querySelector('input') ?? filter)?.focus({preventScroll: true});
                    } else update();
                });
                const name = row.createSpan({cls: 'library-document-path'});
                name.createSpan({text: path.split('/').pop()?.replace(/\.md$/iu, '')});
                name.createSpan({cls: 'library-document-hint', text: path});
            }
            empty.hidden = pending || !!this.issue || !!visible.length;
            update();
        };
        const search = (page: number) => {
            this.query = filter?.value ?? '';
            const query = this.query.trim().toLowerCase();
            matches = query ? entries.filter(row => row.lower.includes(query)) : entries;
            render(page);
        };
        if (filter) {
            filter.value = this.query;
            filter.addEventListener('input', () => {
                this.selectedOnly = false;
                search(0);
            }, {signal: this.handlers!.signal});
        }
        search(this.pickerPage);
        if (refreshed) {
            if (!pending) (filter ?? body.querySelector<HTMLElement>('[data-fd-control="picker-title"]'))?.focus({preventScroll: true});
            this.moveAnnouncement!.textContent = numberText(files.length) + ' found · ' + numberText(this.selectedFiles.size) + ' selected';
        }
    }

    private lock(message: string, total: number, stopLabel?: string): BatchProgress {
        this.busy = true;
        this.contentEl.querySelector<HTMLElement>('.library-document-body')!.inert = true;
        for (const button of this.footer!.querySelectorAll('button')) button.disabled = true;
        this.footer!.empty();
        const panel = this.footer!.createDiv({cls: 'library-document-progress'});
        const status = panel.createSpan();
        const bar = panel.createEl('progress', {attr: {'aria-label': message}});
        let stopped = false;
        let last = -Infinity;
        const onProgress = (done: number, size: number) => {
            if (!this.alive || !this.busy || !this.footer!.contains(panel)) return;
            const now = Date.now();
            bar.max = Math.max(1, size);
            bar.value = done;
            status.textContent = message + ' ' + numberText(done) + ' of ' + numberText(size);
            if (now - last >= 1000 || done === size) {
                this.moveAnnouncement!.textContent = status.textContent;
                last = now;
            }
        };
        if (stopLabel) {
            const stop = this.button(this.footer!, 'secondary', stopLabel, 'stop-batch', () => {
                stopped = true;
                stop.disabled = true;
                stop.querySelector('.fd-btn__label')!.textContent = 'Stopping…';
            });
        }
        onProgress(0, total);
        return {onProgress, stopped: () => stopped || !this.alive, originalPaths: this.selectedFiles};
    }

    private async previewNotes() {
        if (!this.alive || this.busy || !this.selectedFiles.size || this.readDraft().error) return;
        const progress = this.lock('Previewing', this.selectedFiles.size, 'Cancel');
        this.issue = '';
        this.plan = undefined;
        try {
            this.plan = await previewBatch(this.plugin, this.kind, [...this.selectedFiles.keys()], this.draft, () => this.alive, progress);
            if (progress.stopped?.()) {this.plan = undefined; this.screen = 'picker'; return;}
            this.screen = 'review';
        } catch (error) {
            this.issue = progress.stopped?.() ? '' : errorText(error, 'Library couldn’t preview these changes. Check your selection. No notes changed.');
            this.screen = 'picker';
        } finally {
            this.busy = false;
            this.moveAnnouncement!.textContent = '';
            this.paint(this.plan ? 'review-title' : 'picker-title');
        }
    }

    private outcome(body: HTMLElement, row: BatchRow, text: string) {
        const item = body.createDiv({cls: 'library-document-path'});
        item.createSpan({text: row.path});
        item.createSpan({cls: 'library-document-hint', text});
    }

    private paintReview(body: HTMLElement) {
        const plan = this.plan!;
        const ready = plan.rows.filter(row => row.status === 'ready');
        const unchanged = plan.rows.filter(row => row.status === 'unchanged');
        const conflicts = plan.rows.filter(row => row.status !== 'ready' && row.status !== 'unchanged');
        this.heading(body, ready.length + ' ready · ' + unchanged.length + ' unchanged · ' + count(conflicts.length, 'conflict'), 'review-title');
        body.createEl('p', {text: 'Library keeps your writing and properties. It won’t add text from the template.'});
        if (this.plugin.settings.markdownOnlyNewNotes && !indexKind(this.kind)) {
            body.createEl('p', {text: 'Markdown only applies to new notes. Library can add interactive blocks to existing notes when you apply this layout.'});
        }
        this.button(this.footer!, 'secondary', 'Back', 'review-back', () => {
            this.plan = undefined;
            this.screen = 'picker';
            this.paint('picker-title');
        });
        if (!ready.length) {
            this.button(this.footer!, 'primary', 'Preview again', 'preview-again', () => void this.previewNotes());
        } else {
            let skip: HTMLInputElement | undefined;
            const apply = this.button(this.footer!, 'primary', 'Apply to ' + count(ready.length, 'note'), 'apply-note', () => {
                if (!skip || skip.checked) void this.runBatch(progress => plan.apply(progress), false, ready.length);
            }, {disabled: !!conflicts.length});
            if (conflicts.length) {
                const label = body.createEl('label', {cls: 'library-document-choice'});
                skip = label.createEl('input', {attr: {type: 'checkbox', 'data-fd-control': 'skip-conflicts'}});
                label.createSpan({text: 'Skip ' + count(conflicts.length, 'conflict')});
                skip.addEventListener('change', () => {apply.disabled = !skip!.checked;}, {signal: this.handlers!.signal});
            }
        }
        const ordered = plan.rows.length > pageSize ? [...conflicts, ...ready, ...unchanged] : [...ready, ...conflicts, ...unchanged];
        this.batchPages(body, 'review', ordered, (list, row, previous) => {
            const group = (r: BatchRow) => r.status === 'ready' ? 'Ready' : r.status === 'unchanged'
                ? 'Unchanged · Library will skip these notes' : 'Conflicts · Library will skip these notes';
            if (!previous || group(previous) !== group(row)) list.createEl('h3', {text: group(row)});
            if (row.status !== 'ready') {
                this.outcome(list, row, row.status === 'unchanged' ? 'Already matches' : row.reason || 'Library couldn’t check this note. Review its Markdown.');
                return;
            }
            const item = list.createDiv({cls: 'library-document-path'});
            item.createEl('p', {text: row.path});
            item.createEl('p', {text: row.changes?.join(' · ') || 'Update section layout'});
            for (const name of row.preserved ?? []) item.createEl('p', {cls: 'library-document-hint', text: 'Keep “' + name + '” unchanged'});
            const detail = item.createEl('details');
            detail.createEl('summary', {text: 'Compare before and after'});
            const compare = () => {
                if (!detail.open) {
                    detail.querySelector('div')?.remove();
                    return;
                }
                if (detail.querySelector('div')) return;
                for (const other of list.querySelectorAll<HTMLDetailsElement>('details[open]')) {
                    if (other === detail) continue;
                    other.open = false;
                    other.querySelector('div')?.remove();
                }
                const copies = detail.createDiv();
                this.markdownCopy(copies, 'Before', row.before!);
                this.markdownCopy(copies, 'After', row.after!);
            };
            detail.addEventListener('toggle', compare);
            if (plan.rows.length === 1) {detail.open = true; compare();}
        });
    }

    private batchPages(body: HTMLElement, key: string, rows: readonly BatchRow[],
        draw: (list: HTMLElement, row: BatchRow, previous?: BatchRow) => void) {
        const page = this.pager(body, key, n => render(n));
        const list = body.createDiv({cls: 'library-document-batch'});
        const render = (n: number) => {
            const start = page(n, rows.length) * pageSize;
            list.empty();
            rows.slice(start, start + pageSize).forEach((row, i, visible) => draw(list, row, visible[i - 1]));
        };
        render(0);
    }

    private async runBatch(run: (progress: BatchProgress) => Promise<BatchResult>, undo: boolean, total: number) {
        if (!this.alive || this.busy) return;
        const progress = this.lock(undo ? 'Undoing' : 'Updating', total, undo ? undefined : 'Stop after this note');
        this.undone = undo;
        this.writtenRows.clear();
        // Undo reports the same rows in the original order. A renamed file can share its old path with another entry.
        if (undo) this.result!.rows.forEach((row, index) => {
            if (row.status === 'written') this.writtenRows.add(index);
        });
        try {
            this.result = await run(progress);
        } catch {
            const previous = undo ? this.result! : this.plan!;
            this.result = {rows: previous.rows.map(row => row.status === (undo ? 'written' : 'ready')
                ? {...row, status: 'uncertain', reason: 'Library couldn’t confirm the change. Check this note before making more edits.'} : row)};
        } finally {
            this.plan = undefined;
            this.screen = 'done';
            this.busy = false;
            this.moveAnnouncement!.textContent = '';
            this.paint('results-title');
        }
    }

    private paintDone(body: HTMLElement) {
        const {rows, undo} = this.result!;
        const changed = rows.filter(row => row.status === (this.undone ? 'undone' : 'written')).length;
        const uncertain: BatchRow[] = [], failed: BatchRow[] = [], other: BatchRow[] = [];
        rows.forEach((row, index) => {
            if (row.status === 'uncertain') uncertain.push(row);
            else if (this.writtenRows.has(index) && row.status !== 'undone') failed.push(row);
            else other.push(row);
        });
        const title = changed + (this.undone ? ' undone' : ' updated')
            + (failed.length ? ' · ' + failed.length + ' not restored' : '')
            + ' · ' + (other.length - changed) + ' skipped'
            + (uncertain.length ? ' · ' + uncertain.length + ' uncertain' : '');
        this.heading(body, title, 'results-title');
        const outcomes = {written: 'Updated', undone: 'Undone', unchanged: 'Skipped · Already matches', skipped: 'Skipped',
            uncertain: 'Uncertain', ready: 'Skipped'};
        const notRestored = new Set(failed);
        this.batchPages(body, 'results', [...uncertain, ...failed, ...other], (list, row) => {
            const outcome = notRestored.has(row) ? 'Not restored' : outcomes[row.status];
            this.outcome(list, row, outcome + (row.reason ? ' · ' + row.reason : ''));
        });
        if (undo && changed && !this.undone) {
            this.button(this.footer!, 'secondary', 'Undo ' + count(changed, 'change'), 'undo-note', () => void this.runBatch(undo, true, changed));
        }
        this.button(this.footer!, 'primary', 'Done', 'done', () => {
            this.result = undefined;
            this.writtenRows.clear();
            this.selectedFiles.clear();
            this.pickerPage = 0;
            this.selectedOnly = false;
            this.query = '';
            this.screen = 'editor';
            this.paint('choose-note');
        });
    }
}
