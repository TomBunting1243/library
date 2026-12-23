import type {CompletionMonth} from './completion-month';
import {completionMonth} from './completion-month';
import {Notice, Platform, type App, type TFile} from 'obsidian';
import {LibrarySearchModal} from './library-search';
import type {LibraryEditorSuggest, LibraryEditorSuggestion} from './editor-suggest';
import type {MediaRow} from './lens-index';
import type {Medium} from './media-lens-schemas';
import type {HeaderActions} from './page-header';
import {HOME_MEDIA, type HomeRows} from './home-model';
import {byLastEngaged, clean, fmOf, hubNow, MEDIA} from './dashboard-media';
import {captureBookFolderScope, checkCurrentBookFolder, isScopedBookPath, type BookFolderScope} from './book-folder-scope';
import type {MediaFolderRevision} from './media-folders';
import type {folderLogOffers, LogOffer} from './folder-log-offer';
export {folderLogOffers} from './folder-log-offer';

const SHOWN = 20, CEILING = 500;
type Candidate = {medium: Medium; row: MediaRow; meta?: string};
type LogItem = Extract<LibraryEditorSuggestion, {kind: 'link'}> & {meta?: string; offer?: LogOffer} | {kind: 'all'; total: number};
export function logCandidates(rows: HomeRows, active: string | null): Candidate[] {
    const all = HOME_MEDIA.flatMap(medium => rows[medium].map(row => ({medium, row}))), out: Candidate[] = [];
    const current = all.find(entry => entry.row.file.path === active);
    if (current) out.push({...current, meta: 'This note'});
    const statuses = {tv: 'Watching', book: 'Reading', game: 'In Progress'};
    out.push(...all.filter(entry => entry.medium !== 'movie' && clean(fmOf(entry.row).Status) === statuses[entry.medium]).sort((a, b) => byLastEngaged(a.row, b.row)));
    out.push(...hubNow(MEDIA.movie, rows.movie).map(row => ({medium: 'movie' as const, row})));
    for (const medium of ['tv', 'book', 'game'] as const) out.push(...rows[medium].filter(row => clean(fmOf(row).Status) === 'Queue').sort((a, b) => a.title.localeCompare(b.title)).map(row => ({medium, row})));
    const seen = new Set<string>();
    return out.filter(({row}) => {if (seen.has(row.file.path)) return false; seen.add(row.file.path); return true;});
}

/** FR-001-R: a history refusal keeps the writer's own wording; anything else stays the generic notice. */
const MONTH_REFUSALS = new Set(['Rereads table needs review', 'Watch history needs review before logging here.']);
export const monthRefusal = (error: unknown): string | null => error instanceof Error && MONTH_REFUSALS.has(error.message) ? error.message : null;

/** Caller supplies a completion-only sheet opener; no writer/global Log fallback is provided. */
export interface MonthLogOptions {context: CompletionMonth; choose: (file: TFile, context: CompletionMonth) => Promise<unknown>; isCurrent?: () => boolean; closed?: () => void}

let logControlId = 0;

/** SuggestModal owns focus, keyboard handling and selection. Mirror its selected row
 * within this picker, including pointer movement and replacement after a new query. */
function bindLogResults(shell: HTMLElement, input: HTMLInputElement, listLabelId: string) {
    const list = shell.querySelector<HTMLElement>('.prompt-results'), win = shell.ownerDocument.defaultView;
    if (!win || !list || !shell.contains(input)) return;
    list.id ||= `library-log-list-${++logControlId}`;
    list.setAttribute('role', 'listbox');
    list.setAttribute('aria-labelledby', listLabelId);
    input.setAttribute('role', 'combobox');
    input.setAttribute('aria-autocomplete', 'list');
    input.setAttribute('aria-controls', list.id);
    let active: HTMLElement | null = null;
    const sync = () => {
        const open = !list.hidden && !!list.querySelector('.library-editor-suggest-row[role="option"]');
        const next = open ? list.querySelector<HTMLElement>('.library-editor-suggest-row.is-selected[role="option"]') : null;
        if (active && active !== next) active.setAttribute('aria-selected', 'false');
        active = next;
        input.setAttribute('aria-expanded', String(open));
        if (!active) {input.removeAttribute('aria-activedescendant'); return;}
        active.setAttribute('aria-selected', 'true');
        input.setAttribute('aria-activedescendant', active.id);
    };
    const observer = new win.MutationObserver(sync);
    observer.observe(list, {childList: true, subtree: true, attributeFilter: ['class', 'hidden']});
    sync();
    return () => {
        observer.disconnect();
        active?.setAttribute('aria-selected', 'false');
        input.removeAttribute('aria-activedescendant');
        input.setAttribute('aria-expanded', 'false');
    };
}

export class LogAnythingModal extends LibrarySearchModal {
    closed?: () => void;
    private releaseResults?: () => void;
    private readonly listLabelId: string;
    private pickerActive = false;
    private monthChoosing = false;
    private monthGeneration = 0;
    private monthChoice?: {generation: number; handoff: boolean};
    private bookScope?: BookFolderScope;
    onOpen(): void {
        this.monthChoice = undefined; this.monthGeneration++; this.monthChoosing = false; this.pickerActive = true;
        this.bookScope = undefined;
        const readBookFolders = this.readBookFolders;
        if (readBookFolders) {
            try {this.bookScope = captureBookFolderScope(this.app.vault, readBookFolders);}
            catch { /* Unassigned or pending Books settings cannot own a logging action. */ }
        }
        super.onOpen();
        this.releaseResults?.();
        this.releaseResults = bindLogResults(this.modalEl, this.inputEl, this.listLabelId);
    }
    private endPickerLifetime(): void {
        this.releaseResults?.();
        this.releaseResults = undefined;
        this.pickerActive = false; this.monthChoosing = false; this.monthGeneration++;
        if (!this.monthChoice?.handoff) this.monthChoice = undefined;
    }
    // Mobile close animates before onClose: cancellation takes ownership away immediately.
    close(): void {this.endPickerLifetime(); super.close();}
    onClose(): void {this.endPickerLifetime(); this.month?.closed?.(); this.closed?.(); super.onClose();}
    /** Only an accepted completion dispatch keeps its error owner after the picker closes. */
    closeForCompletion(): boolean {
        if (!this.pickerActive || !this.monthChoice || this.monthChoice.generation !== this.monthGeneration || this.month?.isCurrent?.() === false) return false;
        this.monthChoice.handoff = true; this.close(); return true;
    }
    /** Keep native query/selection while an unsupported candidate returns to this picker. */
    selectSuggestion(value: LibraryEditorSuggestion | {kind: 'all'; total: number}, event: MouseEvent | KeyboardEvent): void {
        // SuggestModal may close before onChooseSuggestion. Reject detached rows at the input boundary.
        if (!this.pickerActive) return;
        if (!this.month || value.kind === 'all') {super.selectSuggestion(value, event); return;}
        if (value.kind === 'link' && this.pickerActive && !this.monthChoosing) this.onChooseSuggestion(value);
    }
    constructor(app: App, search: LibraryEditorSuggest, private readonly rows: () => HomeRows, private readonly logTitle: (file: TFile) => Promise<unknown>, private readonly showProgress: (file: TFile) => Promise<unknown>, private readonly actions: (file: TFile) => HeaderActions | null, private readonly month?: MonthLogOptions, private readonly readBookFolders?: () => MediaFolderRevision, private readonly capture?: ReturnType<typeof folderLogOffers>) {
        super(app, search);
        // SuggestModal uses .prompt; the shared mobile shell styles target .modal.
        if (Platform.isMobile || this.modalEl.ownerDocument.body.classList.contains('is-mobile')) this.modalEl.addClass('modal');
        if (month) {
            const context = completionMonth(month.context.medium, month.context.month, month.context.label);
            if (!context) throw new Error('Invalid completion month context');
            this.month = {context, choose: month.choose, isCurrent: month.isCurrent, closed: month.closed};
        }
        const prompt = this.month ? `Log a ${this.month.context.medium}` : 'Find a title to log';
        this.setPlaceholder(prompt);
        this.modalEl.setAttribute('role', 'dialog');
        this.modalEl.setAttribute('aria-modal', 'true');
        // Referenced names preserve the accessible dialog/list labels without turning
        // the whole picker surface into an Obsidian hover tooltip.
        const dialogLabelId = `library-log-dialog-${++logControlId}`;
        this.listLabelId = `library-log-label-${++logControlId}`;
        this.modalEl.createSpan({text: this.month ? `${prompt} · ${this.month.context.label}` : 'Log a title', attr: {id: dialogLabelId, hidden: ''}});
        this.modalEl.createSpan({text: 'Titles to log', attr: {id: this.listLabelId, hidden: ''}});
        this.modalEl.setAttribute('aria-labelledby', dialogLabelId);
        this.inputEl.setAttribute('aria-label', prompt);
        this.inputEl.style.setProperty('--no-tooltip', 'true');
        this.setInstructions([{command: '↑↓', purpose: 'move'}, {command: '↵', purpose: 'log'}, {command: 'esc', purpose: 'close'}, ...(this.month ? [{command: '', purpose: this.month.context.label}] : [])]);
    }
    getSuggestions(query: string): LogItem[] {
        this.emptyStateText = query.trim() ? 'No matching titles.' : 'Type a title to search your collections';
        const typed = !!query.trim();
        const matches = typed
            ? this.month ? this.search.searchAll(query, CEILING, this.month.context.medium) : this.search.searchAll(query, CEILING)
            : logCandidates(this.rows(), this.app.workspace.getActiveFile()?.path ?? null);
        const all: LogItem[] = [];
        for (const entry of matches) {
            if (this.month && entry.medium !== this.month.context.medium) continue;
            const {medium, row} = entry;
            if (this.capture && !this.month) {
                const offer = this.capture(medium, row);
                if (offer) all.push({...entry, kind: 'link', offer});
            } else if (!typed || row.file.path.startsWith('Library/') || (medium === 'book' && this.actions(row.file)?.scopedBook)) {
                all.push({...entry, kind: 'link'});
            }
        }
        return !typed || all.length <= SHOWN || this.expanded === query ? all : [...all.slice(0, SHOWN), {kind: 'all', total: all.length}];
    }
    renderSuggestion(value: LogItem, el: HTMLElement): void {
        super.renderSuggestion(value, el);
        const meta = el.querySelector('.library-editor-suggest-meta');
        if (value.kind === 'link' && value.meta && meta) meta.textContent = value.meta;
        // Use the final displayed context (including “This note”), never a hidden file path.
        const title = value.kind === 'all' ? el.textContent : el.querySelector('.library-editor-suggest-title')?.textContent;
        if (!title?.trim()) return;
        el.id ||= `library-log-option-${++logControlId}`;
        el.setAttribute('role', 'option');
        el.setAttribute('aria-label', [title.trim(), meta?.textContent?.trim()].filter(Boolean).join(', '));
        el.setAttribute('aria-selected', 'false');
        el.style.setProperty('--no-tooltip', 'true');
    }
    onChooseSuggestion(value: LogItem): void {
        if (value.kind === 'all') return;
        if (value.medium === 'book' && this.readBookFolders) {
            try {
                const {vault} = this.app, {file} = value.row;
                if (!this.bookScope || !isScopedBookPath(file.path, this.bookScope) || !this.search.canChooseSearchResult(value)) {
                    throw new Error('Book selection unavailable');
                }
                checkCurrentBookFolder(vault, this.bookScope);
            } catch {new Notice('That book is no longer in the selected folder'); return;}
        }
        if (this.month) {
            if (!this.pickerActive || this.monthChoosing || value.medium !== this.month.context.medium || this.month.isCurrent?.() === false) return;
            this.monthChoosing = true;
            const choice = this.monthChoice = {generation: this.monthGeneration, handoff: false};
            const current = (): boolean => this.monthChoice === choice && this.month?.isCurrent?.() !== false;
            let pending: Promise<unknown>;
            try {pending = this.month.choose(value.row.file, this.month.context);} catch (error) {pending = Promise.reject(error instanceof Error ? error : new Error(String(error)));}
            void pending.then(result => {
                if (!current() || !this.pickerActive || choice.generation !== this.monthGeneration) return;
                if (result && typeof result === 'object' && 'kind' in result && result.kind === 'retain-picker' && 'notice' in result && result.notice === 'This game can’t be logged from a month') new Notice(result.notice);
            }).catch((error: unknown) => {if (current() && (choice.handoff || this.pickerActive && choice.generation === this.monthGeneration)) new Notice(monthRefusal(error) ?? 'Couldn’t open that · reopen it and try again');})
                .finally(() => {if (this.monthChoice === choice) {this.monthChoice = undefined; this.monthChoosing = false;}});
            return;
        }
        const {offer} = value;
        this.close();
        void (async () => {
            if (this.capture && !offer?.active()) throw new Error('Title changed');
            if (offer?.choose) {await offer.choose(); return;}
            if (value.medium === 'tv' && (await this.showProgress(value.row.file) as {next?: unknown}).next) {
                if (offer && !offer.active()) throw new Error('Title changed');
                const actions = this.actions(value.row.file); if (!actions) throw new Error('Title unavailable');
                await actions.tv('review-next', value.row.file);
            } else await this.logTitle(value.row.file);
        })().catch((error: unknown) => {
            // The edit may already be on disk. Keep the writer's inspection instructions.
            const uncertain = error instanceof Error && 'hasPartialWrites' in error && error.hasPartialWrites === true;
            new Notice(uncertain ? error.message : 'Couldn’t open that · reopen it and try again');
        });
    }
}
