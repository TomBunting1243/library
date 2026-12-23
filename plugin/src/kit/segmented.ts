/** The segmented control: a filled track with one raised segment. One shape for every choice between a few views. */
export interface SegmentOption<T extends string> { value: T; label: string }

export interface SegmentedOptions<T extends string> {
    options: readonly SegmentOption<T>[];
    value: T;
    /** Read by screen readers only; the options carry the visible words. */
    name: string;
    /** Stretch the track across its parent, as on a phone sheet. */
    fill?: boolean;
    identity?: string;
    signal: AbortSignal;
    onChange: (value: T) => void;
}

export interface Segmented<T extends string> {
    element: HTMLElement;
    value(): T;
    set(value: T): void;
}

export function segmented<T extends string>(parent: HTMLElement, options: SegmentedOptions<T>): Segmented<T> {
    const track = parent.createDiv({ cls: 'fd-seg' });
    track.setAttr('role', 'radiogroup');
    track.setAttr('aria-label', options.name);
    // The group name is for assistive technology, not a hover label over every segment.
    track.style.setProperty('--no-tooltip', 'true');
    if (options.fill) track.addClass('is-fill');
    if (options.identity) track.dataset.fdControl = options.identity;
    track.setCssProps({ '--fd-seg-n': String(options.options.length) });
    track.createDiv({ cls: 'fd-seg__thumb' }).setAttr('aria-hidden', 'true');
    let current = options.value;
    const buttons = options.options.map((option, index) => {
        const el = track.createEl('button', { text: option.label, cls: 'fd-seg__option' });
        el.type = 'button';
        el.setAttr('role', 'radio');
        el.dataset.fdValue = option.value;
        el.addEventListener('click', () => choose(index, true), { signal: options.signal });
        el.addEventListener('keydown', event => {
            const step = event.key === 'ArrowRight' || event.key === 'ArrowDown' ? 1 : event.key === 'ArrowLeft' || event.key === 'ArrowUp' ? -1 : 0;
            if (!step) return;
            event.preventDefault();
            const next = (index + step + options.options.length) % options.options.length;
            choose(next, true);
            buttons[next].focus();
        }, { signal: options.signal });
        return el;
    });
    const paint = () => {
        const index = Math.max(0, options.options.findIndex(o => o.value === current));
        track.setCssProps({ '--fd-seg-i': String(index) });
        buttons.forEach((el, i) => {
            el.setAttr('aria-checked', i === index ? 'true' : 'false');
            el.tabIndex = i === index ? 0 : -1;
            el.toggleClass('is-on', i === index);
        });
    };
    const choose = (index: number, notify: boolean) => {
        const value = options.options[index].value;
        if (value === current) return;
        current = value;
        paint();
        if (notify) options.onChange(value);
    };
    paint();
    return {
        element: track,
        value: () => current,
        set(value) { const index = options.options.findIndex(o => o.value === value); if (index >= 0) choose(index, false); },
    };
}
