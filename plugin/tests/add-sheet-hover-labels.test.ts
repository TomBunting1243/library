import {afterEach, expect, it, vi} from 'vitest';
import {AddSheetAppearance} from '../src/add-sheet-class';
import {bindAddSheetSuggestions} from '../src/add-sheet-suggestions';
import vendorUi from '../vendor/add-media/mediaModalUIV2.js';
const ui = vendorUi as unknown as {
    createButton(parent: HTMLElement, options: {text: string; ariaLabel: string}): HTMLButtonElement;
    openRefinementSheet(parent: HTMLElement, options: {title: string}): {layer: HTMLElement; panel: HTMLElement};
};
import {installObsidianDom} from './obsidian-mock';

afterEach(() => document.body.replaceChildren());

function sheet() {
    installObsidianDom();
    const modalEl = document.body.createDiv({cls:'modal jp-modal jp-sheet'});
    const content = modalEl.createDiv('modal-content');
    const panel = content.createDiv('jp');
    const heading = panel.createDiv('jp-head').createEl('h2', {cls:'jp-title', text:'Add movie'});
    const close = modalEl.createEl('button', {attr:{'aria-label':'Close'}});
    const body = panel.createDiv('jp-main');
    const owner = new AddSheetAppearance(() => undefined);
    const instance = {modalEl, onOpen:vi.fn(), onClose:vi.fn()};
    const currentHeading = () => modalEl.ownerDocument.getElementById(modalEl.getAttribute('aria-labelledby') ?? '');
    return {modalEl, content, panel, heading, close, body, owner, instance, currentHeading};
}

it('keeps a dialog name, but no delegated tooltip over body content as source and steps change', async () => {
    const s = sheet();
    const duplicate = document.body.createDiv({attr:{id:'library-sheet-title-1'}});
    s.owner.enroll(s.instance);
    expect(s.currentHeading()).toBe(s.heading);
    expect(s.heading.id).not.toBe(duplicate.id);
    expect(s.body.closest('[aria-label]')).toBeNull();
    expect(s.close.getAttribute('aria-label')).toBe('Close');
    s.panel.hidden = true;
    const step = s.content.createDiv('jp jp-step');
    const title = step.createDiv('jp-head').createDiv('jp-step-titles').createEl('h2', {cls:'jp-title', text:'Choose details'});
    title.id = 'existing-step-title';
    await vi.waitFor(() => expect(s.currentHeading()).toBe(title));
    expect(s.heading.id).toBe('');
    const stepBody = step.createDiv('jp-body');
    expect(stepBody.closest('[aria-label]')).toBeNull();
    title.textContent = 'Add to Queue';
    expect(s.currentHeading()?.textContent).toBe('Add to Queue');
    step.remove();
    const replacement = s.content.createDiv('jp');
    const next = replacement.createDiv('jp-head').createEl('h2', {cls:'jp-title', text:'Add book'});
    await vi.waitFor(() => expect(s.currentHeading()).toBe(next));
    expect(title.id).toBe('existing-step-title');
    s.instance.onClose();
    expect(s.modalEl.hasAttribute('aria-labelledby')).toBe(false);
    expect(next.id).toBe('');
    expect(s.close.getAttribute('aria-label')).toBe('Close');
});

it.each(['aria-label', 'aria-labelledby'])('defers to a native %s at mount and on later takeover', async attr => {
    for (const before of [true, false]) {
        const s = sheet();
        if (before) s.modalEl.setAttribute(attr, 'host-name');
        s.owner.enroll(s.instance);
        if (!before) {
            expect(s.currentHeading()).toBe(s.heading);
            s.modalEl.setAttribute(attr, 'host-name');
        }
        await vi.waitFor(() => expect(s.heading.id).toBe(''));
        expect(s.modalEl.getAttribute(attr)).toBe('host-name');
        if (attr === 'aria-label') expect(s.modalEl.hasAttribute('aria-labelledby')).toBe(false);
        s.owner.dispose();
        expect(s.modalEl.getAttribute(attr)).toBe('host-name');
    }
});

it('names the suggestion list without a tooltip on its options', () => {
    const s = sheet();
    const label = s.panel.createSpan({text:'Search and filter', attr:{id:'test-search-name'}});
    const input = s.panel.createEl('input', {attr:{'aria-labelledby':label.id}});
    const list = s.panel.createDiv({cls:'jp-suggest',attr:{role:'listbox'}});
    const option = list.createEl('button', {text:'Genre',attr:{role:'option'}});
    const release = bindAddSheetSuggestions({...s.instance, picker:{input,root:s.panel}, render:vi.fn()});
    const listName = document.getElementById(list.getAttribute('aria-labelledby')!);
    expect(listName?.textContent).toBe('Search and filter suggestions');
    expect(option.closest('[aria-label]')).toBeNull();
    release?.();
    expect(list.hasAttribute('aria-labelledby')).toBe(false);
    expect(listName?.isConnected).toBe(false);
});

it('keeps the Refine dialog and text buttons quiet but leaves Close discoverable', () => {
    installObsidianDom();
    const root = document.body.createDiv();
    const refine = ui.createButton(root, {text:'Refine',ariaLabel:'Refine results'});
    expect(refine.getAttribute('aria-label')).toBe('Refine results');
    expect(refine.hasAttribute('title')).toBe(false);
    expect(refine.style.getPropertyValue('--no-tooltip')).toBe('true');
    const opened = ui.openRefinementSheet(root, {title:'Refine results'});
    expect(document.getElementById(opened.layer.getAttribute('aria-labelledby')!)?.textContent).toBe('Refine results');
    expect(opened.panel.closest('[aria-label]')).toBeNull();
    const close = opened.panel.querySelector<HTMLButtonElement>('[aria-label="Close refinement options"]')!;
    expect(close.style.getPropertyValue('--no-tooltip')).toBe('');
    expect(close.title).toBe('Close refinement options');
    close.click();
    expect(opened.layer.isConnected).toBe(false);
});
