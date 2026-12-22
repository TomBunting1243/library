



import {setIcon, type Setting, type TextComponent} from 'obsidian';
import {validReleaseDay} from './finish-date-default';
import {displayDate} from './display-format';
import {icon} from './kit/icon';
import {chip} from './kit/chip';

export interface QuickDate {label: string; value: string;}

const iso = (d: Date): string => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

/** The choices for `today`: a release date only when it's a real day that has passed, and never twice the same day. */
export function quickDateChoices(today: Date, release?: unknown): QuickDate[] {
    const day = (offset: number): string => {const d = new Date(today.getFullYear(), today.getMonth(), today.getDate() - offset); return iso(d);};
    const out: QuickDate[] = [{label: 'Today', value: day(0)}, {label: 'Yesterday', value: day(1)}, {label: 'Last week', value: day(7)}];
    if (validReleaseDay(release, day(0)) && !out.some(choice => choice.value === release)) out.push({label: 'On release', value: release});
    return out;
}

/** `value` moved by `days`, kept on or before `today`; '' when `value` isn't a day. */
export function stepDate(value: string, days: number, today = new Date()): string {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/u.exec(value);
    if (!m) return '';
    const next = iso(new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]) + days)), max = iso(today);
    return next > max ? max : next;
}

/** Adds the choices under a date Setting whose text component is `text`; a tap sets the date and runs its onChange. */
export function attachQuickDates(setting: Setting, text: TextComponent, release?: unknown, today = new Date(), options?: {pick?: (value: string) => void}): {setDisabled(on: boolean): void; refresh(): void; setRelease(day: unknown): void} {
    const choices = quickDateChoices(today, release);
    let disabled = false;
    setting.settingEl.addClass('has-quick-dates');
    const input = text.inputEl;
    const host = input.parentElement ?? setting.controlEl;
    const row = host.createDiv({cls: 'library-quick-dates library-kit'});
    const navigator = row.createDiv({cls: 'library-quick-date-navigator'});
    const presets = row.createDiv({cls: 'library-quick-date-presets'});
    const set = (value: string): void => {if (!value || disabled) return; text.setValue(value); if (options?.pick) options.pick(value); else text.onChanged(); mark();};
    const step = (days: number, icon: string, label: string, cls: string): HTMLButtonElement => {
        const button = navigator.createEl('button', {cls: `fd-btn fd-btn--quiet library-quick-date library-quick-step ${cls}`, attr: {type: 'button'}});
        setIcon(button, icon); button.createSpan({cls: 'library-visually-hidden', text: label});
        button.addEventListener('click', () => set(stepDate(text.inputEl.value || quickDateChoices(today)[0].value, days, today)));
        return button;
    };
    const weekEarlier = step(-7, 'chevrons-left', 'A week earlier', 'is-week-earlier');
    const earlier = step(-1, 'chevron-left', 'A day earlier', 'is-day-earlier');
    const field = navigator.createSpan({cls: 'library-quick-date-field'});
    field.append(input);
    const face = field.createSpan({cls: 'library-quick-date-face', attr: {'aria-hidden': 'true'}});
    const dateLabel = face.createEl('time');
    icon(face, 'calendar-days');
    const later = step(1, 'chevron-right', 'A day later', 'is-day-later');
    const weekLater = step(7, 'chevrons-right', 'A week later', 'is-week-later');
    const preset = (choice: QuickDate) => {
        const button = chip(presets, {label: choice.label, onClick: () => set(choice.value)}) as HTMLButtonElement;
        button.addClass('library-quick-date');
        return {button, value: choice.value};
    };
    const buttons = choices.map(preset);
    const mark = (): void => {
        const label = displayDate(input.value);
        dateLabel.setText(label);
        dateLabel.setAttr('datetime', input.value);
        field.toggleClass('has-date', Boolean(label));
        for (const {button, value} of buttons) {const on = text.inputEl.value === value; button.toggleClass('is-on', on); button.setAttribute('aria-pressed', String(on)); button.disabled = disabled;}
        const valid = /^\d{4}-\d{2}-\d{2}$/u.test(text.inputEl.value);
        earlier.disabled = weekEarlier.disabled = disabled || !valid;
        later.disabled = weekLater.disabled = disabled || !valid || text.inputEl.value >= choices[0].value;
    };
    text.inputEl.addEventListener('input', mark);
    text.inputEl.addEventListener('change', mark);
    mark();
    return {
        setDisabled(on) {disabled = on; mark();},
        refresh: mark,
        // Preview metadata and session choices can change while a native date
        // is partly entered. Only replace the optional fourth preset.
        setRelease(day) {
            const next = quickDateChoices(today, day)[3], prior = buttons[3];
            if (prior?.value === next?.value) return;
            if (prior) {
                prior.button.disabled = true;
                prior.button.remove();
                buttons.pop();
            }
            if (next) buttons.push(preset(next));
            mark();
        },
    };
}
