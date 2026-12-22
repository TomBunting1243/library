import {afterEach, expect, it, vi} from 'vitest';
import {bindWatchServices, rememberWatchService} from '../src/watch-services';

function store() {
    const data = new Map<string, unknown>();
    return {
        data,
        loadLocalStorage: vi.fn((key: string) => structuredClone(data.get(key) ?? null)),
        saveLocalStorage: vi.fn((key: string, value: unknown) => {data.set(key, structuredClone(value));}),
    };
}
function sheet(app = store()) {
    const form = document.createElement('form'), input = document.createElement('input');
    form.append(input);
    document.body.append(form);
    const life = new AbortController();
    const dispose = bindWatchServices(app, input, life.signal);
    const buttons = () => [...form.querySelectorAll('button')];
    const names = () => buttons().filter((_, i) => !(i % 2)).map(button => button.textContent);
    const type = (text: string) => {
        input.value = text;
        input.dispatchEvent(new Event('input', {bubbles: true}));
    };
    return {form, input, life, dispose, buttons, names, type};
}
afterEach(() => {document.body.replaceChildren();});

it('leaves a new vault empty on typing, cancellation or an unsafe value', () => {
    const app = store(), s = sheet(app);
    s.type('Disc');
    expect(s.buttons()).toHaveLength(0);
    expect(s.form.querySelector<HTMLElement>('[role=group]')!.hidden).toBe(true);
    s.life.abort();
    expect(s.form.querySelector('[role=group]')).toBeNull();
    for (const name of [' ', '-', '[[Place]]', 'a|b', 'one\ntwo']) rememberWatchService(app, name);
    expect(app.saveLocalStorage).not.toHaveBeenCalled();
});
it('keeps latest spelling and three newest matches across a fresh binding in this vault only', () => {
    const app = store();
    for (const name of ['Disc', 'Film', 'Tape', 'VOD', '  DISC ']) rememberWatchService(app, name);
    const s = sheet(app);
    expect(s.names()).toEqual(['DISC', 'VOD', 'Tape']);
    s.type('ilM');
    expect(s.names()).toEqual(['Film']);
    expect(sheet().names()).toEqual([]);
    expect(sheet(app).names()).toEqual(['DISC', 'VOD', 'Tape']);
});
it('keeps native buttons focusable and fills exactly once without submitting or remembering', () => {
    const app = store(), name = '<em>' + 'A'.repeat(500) + '</em>';
    rememberWatchService(app, name);
    const s = sheet(app), change = vi.fn(), submit = vi.fn(), shortcut = vi.fn();
    s.form.oninput = change;
    s.form.onsubmit = submit;
    s.form.onkeydown = shortcut;
    const [fill, forget] = s.buttons();
    expect(s.input.title).toContain('Names are remembered in this vault on this device after you save.');
    expect(s.input.getAttribute('aria-description')).toBe(s.input.title);
    expect(fill.title).toBe('Use this name. You can edit it before saving.');
    expect(fill.getAttribute('aria-description')).toBe(fill.title);
    expect(forget.getAttribute('aria-description')).toBe('Remove this suggestion on this device. Saved viewings stay the same.');
    expect(fill.textContent).toBe(name);
    expect(fill.children).toHaveLength(0);
    expect(forget.title).toBe('Forget ' + name);
    expect(forget.getAttribute('aria-label')).toBe(forget.title);
    for (const button of [fill, forget]) {
        expect(button.type).toBe('button');
        expect(button.tabIndex).toBe(0);
        button.focus();
        expect(document.activeElement).toBe(button);
        for (const key of ['Enter', ' ']) {
            expect(button.dispatchEvent(new KeyboardEvent('keydown', {key, bubbles: true, cancelable: true}))).toBe(true);
        }
    }
    expect(shortcut).not.toHaveBeenCalled();
    fill.click();
    expect(s.input.value).toBe(name);
    expect(document.activeElement).toBe(s.input);
    expect(change).toHaveBeenCalledOnce();
    expect(submit).not.toHaveBeenCalled();
    s.type('Edited');
    expect(s.input.value).toBe('Edited');
    expect(app.saveLocalStorage).toHaveBeenCalledOnce();
});
it('forgets only that name, retaining the draft and newer saves, with predictable focus', () => {
    const app = store();
    for (const name of ['Beta', 'Alpha']) rememberWatchService(app, name);
    const s = sheet(app);
    s.type('a');
    rememberWatchService(app, 'New');
    s.buttons()[1].click();
    expect(document.activeElement).toBe(s.buttons()[0]);
    expect(s.names()).toEqual(['Beta']);
    s.buttons()[1].click();
    expect(document.activeElement).toBe(s.input);
    expect(s.input.value).toBe('a');
    expect(sheet(app).names()).toEqual(['New']);
});
it('ignores retired buttons and disabled fields', () => {
    const app = store();
    rememberWatchService(app, 'Stream');
    const s = sheet(app);
    const [fill, forget] = s.buttons();
    s.input.disabled = true;
    fill.click();
    forget.click();
    s.input.disabled = false;
    bindWatchServices(app, s.input);
    s.dispose();
    fill.click();
    forget.click();
    expect(s.input.value).toBe('');
    expect(s.names()).toEqual(['Stream']);
});
it('does not overwrite unknown data or propagate storage failures into the watch save', () => {
    const app = store();
    app.loadLocalStorage.mockReturnValueOnce({unexpected: true}).mockImplementationOnce(() => {throw Error('read');});
    rememberWatchService(app, 'Film');
    rememberWatchService(app, 'Film');
    expect(app.saveLocalStorage).not.toHaveBeenCalled();
    rememberWatchService(app, 'Disc');
    app.saveLocalStorage.mockImplementation(() => {throw Error('write');});
    expect(() => rememberWatchService(app, 'Stream')).not.toThrow();
    const s = sheet(app);
    s.buttons()[1].click();
    expect(s.names()).toEqual(['Disc']);
});
