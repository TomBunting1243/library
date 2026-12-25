import type {SetupChoices} from './setup-preference';
import {posterSetting, posterDescription, posterStorageHelp} from './poster-storage-help';
import {button} from './kit/button';
import {card} from './kit/card';
import {MEDIA_LIBRARIES} from './library-nav';
import type {Medium} from './media-lens-schemas';
import type {StandardFolderPreview} from './setup-standard-folders';

function checkbox(container: HTMLElement, title: string, detail: string, checked: boolean) {
    const line = container.createEl('label', {cls: 'library-page-row'});
    const input = line.createEl('input', {attr: {type: 'checkbox'}});
    input.checked = checked;
    const copy = line.createSpan();
    copy.createEl('strong', {text: title});
    copy.createSpan({text: detail});
    return input;
}

/** The returned reader reports only an explicit change to the displayed choice. */
export function posterChoice(container: HTMLElement, value: boolean | undefined, hint = posterDescription): () => Partial<SetupChoices> {
    if (value === undefined) {
        container.createEl('p', {text: posterStorageHelp});
        return () => ({});
    }
    const box = checkbox(container, posterSetting, hint, value);
    return () => box.checked === value ? {} : {downloadNewPosters: box.checked};
}

export function mountCollections(parent: HTMLElement, preview: StandardFolderPreview, signal: AbortSignal,
    values: Readonly<SetupChoices> | undefined, custom: (trigger: HTMLElement) => void, submit: (selection: Medium[]) => void, cancel: () => void) {
    const body = parent.createDiv('library-setup-choices library-collections');
    const library = 'Library';
    body.createEl('p', {text: preview.createParent
        ? 'Choose your collections. Library will create the ' + library + ' folder and the folders you select.'
        : 'Choose which folders to create inside ' + library + '.'});
    const toolbar = body.createDiv('library-page-toolbar');
    const count = toolbar.createDiv({cls: 'library-page-status', attr: {role: 'status'}});
    const boxes = new Map<Medium, HTMLInputElement>();
    const selected = () => [...boxes].filter(([, box]) => box.checked).map(([medium]) => medium);
    const toggle = button(toolbar, {kind: 'quiet', label: 'Deselect all', signal, onClick: () => {
        const check = selected().length !== boxes.size;
        boxes.forEach(box => {box.checked = check;});
        update();
    }});
    const rows = card(body).body;
    for (const {medium, path} of preview.choices) {
        const name = MEDIA_LIBRARIES.find(item => item.medium === medium)!.label;
        const box = checkbox(rows, name, path, true);
        box.addEventListener('change', update, {signal});
        boxes.set(medium, box);
    }
    const existing = button(body, {label: 'Use existing or custom folders…', kind: 'link', icon: 'folder-open', signal, onClick: () => custom(existing)});
    const markdownOnly = values?.markdownOnlyNewNotes;
    const markdown = markdownOnly === undefined ? undefined : checkbox(body, 'Markdown only for new media notes',
        'Save new notes with properties and plain Markdown. Leave out ' + library + ' and Bases blocks.', markdownOnly);
    const readPoster = posterChoice(body, values?.downloadNewPosters);
    const command = 'Library: Set up collections';
    body.createDiv({cls: 'library-collection-hint', text: 'To return, run ' + command + ' from the command palette.'});
    const foot = parent.createDiv('library-setup-foot');
    button(foot, {kind: 'quiet', label: 'Not now', signal, onClick: cancel}).addClass('library-setup-back');
    const confirm = button(foot, {kind: 'primary', label: '', signal, onClick: () => submit(selected())});
    function update() {
        const n = selected().length;
        count.setText(n + ' of ' + boxes.size + ' selected');
        toggle.querySelector('.fd-btn__label')?.setText(n === boxes.size ? 'Deselect all' : 'Select all');
        confirm.disabled = !n;
        confirm.querySelector('.fd-btn__label')?.setText(!n ? 'Set up collections' : 'Set up ' + n + (n === 1 ? ' collection' : ' collections'));
    }
    update();
    return (): Partial<SetupChoices> => ({
        ...(markdown && markdown.checked !== markdownOnly ? {markdownOnlyNewNotes: markdown.checked} : {}),
        ...readPoster(),
    });
}
