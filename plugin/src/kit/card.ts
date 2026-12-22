/** Cards own their padding. Children sit on it; sections and lists that run edge to edge say so with a class. */
export type Tone = 'stairs' | 'walk' | 'lift' | 'steps' | 'good' | 'warn' | 'other';

export interface CardOptions {
    title?: string;
    /** A count or short context beside the title: "8 · target 3". */
    context?: string;
    /** A lead card carries a light tint of its tone. One per surface. */
    lead?: boolean;
    tone?: Tone;
}

export interface CardParts {
    root: HTMLElement;
    /** Present when the card has a title. The right-hand slot holds a link or a segmented control. */
    trailing?: HTMLElement;
    body: HTMLElement;
}

export function card(parent: HTMLElement, options: CardOptions = {}): CardParts {
    const root = parent.createDiv({ cls: 'fd fd-card' });
    if (options.tone) root.addClass(`fd-tone-${options.tone}`);
    if (options.lead) root.addClass('is-lead');
    let trailing: HTMLElement | undefined;
    if (options.title) {
        const head = root.createDiv({ cls: 'fd-card__head' });
        const title = head.createDiv({ cls: 'fd-card__title' });
        title.createEl('h3', { text: options.title });
        if (options.context) title.createSpan({ text: options.context, cls: 'fd-card__context' });
        trailing = head.createDiv({ cls: 'fd-card__trailing' });
    } else root.addClass('is-untitled');
    const body = root.createDiv({ cls: 'fd-card__body' });
    return { root, trailing, body };
}

/** A part of a card under a full-width hairline. Its content keeps the card's padding. */
export function section(parent: HTMLElement, title?: string, context?: string): HTMLElement {
    const el = parent.createDiv({ cls: 'fd-section' });
    if (title) {
        const head = el.createDiv({ cls: 'fd-section__head' });
        head.createEl('h4', { text: title });
        if (context) head.createSpan({ text: context, cls: 'fd-card__context' });
    }
    return el;
}

/** Vertical rhythm for a surface: cards in one column on a phone, two on a wide pane when asked. */
export function stack(parent: HTMLElement, columns: 1 | 2 = 1): HTMLElement {
    const el = parent.createDiv({ cls: 'fd fd-stack' });
    if (columns === 2) el.addClass('is-two');
    return el;
}
