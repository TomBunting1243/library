import {watchFeedback} from './watch-feedback';
import {Setting, type App, type DropdownComponent} from 'obsidian';
import {describeTheaterAction, bindWatchServices} from './watch-services';
import {stringValue} from './lens';
import {ADD_THEATER, CHOOSE_THEATER, THEATER_CHANGED, WATCH_MODES, hasSavedWatchSource, savedTheaters, serviceName, sourceDetailError, theaterChoice, theaterIsCurrent, type OpenTheaterChild, type TheaterChoice, type WatchSource} from './watch-source';

function savedLabels(value: unknown): string[] {
    if (Array.isArray(value)) return value.flatMap(savedLabels);
    if (!hasSavedWatchSource(value)) return [];
    const label = stringValue(value);
    const link = /^\[\[([^|\]]+)(?:\|([^\]]+))?\]\]$/u.exec(label.trim());
    return [link ? link[2] ?? link[1] : label];
}

export function mountSeenWatchSource(group: HTMLElement, options: {
    app: App; existing: unknown; readOnly: boolean; active: () => boolean; submitting: () => boolean; setError: (message: string) => void;
    openChild?: OpenTheaterChild;
}) {
    const {app, active, submitting, setError, openChild} = options;
    const existing = savedLabels(options.existing);
    if (options.readOnly && !existing.length) return;
    const setting = new Setting(group).setName('Watched on');
    setting.settingEl.addClass('library-seen-source');
    if (existing.length) {
        setting.controlEl.createSpan({cls: 'library-seen-source-value', text: existing.join(', ')});
        return;
    }

    let mode = '', selected: TheaterChoice | undefined, choices: TheaterChoice[] = [];
    let child: AbortController | undefined;
    let picker: DropdownComponent;
    let input: HTMLInputElement;
    const closeChild = () => {
        const previous = child;
        child = undefined;
        previous?.abort();
    };
    const canChange = () => active() && !submitting();
    const showChoices = () => {
        choices = savedTheaters(app);
        if (selected && !choices.some(choice => choice.link === selected?.link)) choices.push(selected);
        picker.selectEl.empty();
        picker.addOption('', CHOOSE_THEATER);
        for (const choice of choices) picker.addOption(choice.link, choices.some(other => other !== choice && other.file.basename === choice.file.basename) ? choice.path.slice(0, -3) : choice.file.basename);
        picker.selectEl.hidden = !choices.length;
        picker.setValue(selected?.link ?? '');
        empty.hidden = choices.length > 0;
    };
    const pick = async (value: string) => {
        if (!canChange() || child) {picker.setValue(selected?.link ?? ''); return;}
        setError('');
        if (value !== ADD_THEATER) {
            selected = choices.find(choice => choice.link === value);
            return;
        }
        picker.setValue(selected?.link ?? '');
        if (!openChild) {setError('Theater creation is unavailable. Try again after Library loads.'); return;}
        const request = new AbortController();
        child = request;
        const accept = () => canChange() && !request.signal.aborted && child === request && mode === 'Theater';
        try {
            const receipt = await openChild(request.signal, accept);
            if (!accept() || !receipt) return;
            selected = theaterChoice(app, receipt);
            showChoices();
        } catch (error) {
            if (accept()) setError(watchFeedback(error, 'theater'));
        } finally {
            if (child === request) {
                child = undefined;
                if (canChange() && mode === 'Theater') (picker.selectEl.hidden ? add : picker.selectEl).focus({preventScroll: true});
            }
        }
    };

    setting.addDropdown(control => {
        control.selectEl.setAttribute('aria-label', 'Watched on');
        control.addOption('', 'Not recorded');
        for (const value of WATCH_MODES) control.addOption(value, value);
        control.onChange(value => {
            if (!canChange()) {control.setValue(mode); return;}
            closeChild();
            mode = value;
            input.value = '';
            if (mode === 'Service or format') input.dispatchEvent(new input.ownerDocument.defaultView!.Event('input'));
            selected = undefined;
            service.settingEl.hidden = mode !== 'Service or format';
            theater.settingEl.hidden = mode !== 'Theater';
            if (mode === 'Theater') showChoices();
            setError('');
        });
    });
    const service = new Setting(group).setName('Name').addText(control => {
        control.setPlaceholder('Enter a name');
        input = control.inputEl;
        input.setAttribute('aria-label', 'Name');
        input.addEventListener('input', () => {if (canChange()) setError('');});
    });
    const disposeNames = bindWatchServices(app, input!);
    const theater = new Setting(group).setName('Theater').addDropdown(control => {
        picker = control;
        picker.selectEl.setAttribute('aria-label', 'Theater');
        picker.onChange(value => {void pick(value);});
    });
    theater.controlEl.classList.add('library-watch-theater-controls');
    const add = theater.controlEl.createEl('button', {text: 'Add theater…', attr: {type: 'button'}});
    describeTheaterAction(add);
    add.addEventListener('click', () => {if (mode === 'Theater') void pick(ADD_THEATER);});
    const empty = theater.controlEl.createDiv({cls: 'setting-item-description', text: 'No saved theaters yet.'});
    add.before(empty);
    for (const row of [service, theater]) {
        row.settingEl.addClass('library-seen-source-detail');
        row.settingEl.hidden = true;
    }

    return {
        pending: () => Boolean(child),
        dispose() {closeChild(); disposeNames();},
        revealControl(): void {
            const control = mode === 'Service or format' ? input : mode === 'Theater' ? (picker.selectEl.hidden ? add : picker.selectEl) : undefined;
            const scroller = control?.closest<HTMLElement>('.library-one-page');
            if (!control || !scroller?.clientHeight) return;
            // Measure after the pinned error changes the scrollport. Keep focus on the invoking control.
            const field = control.getBoundingClientRect();
            const top = scroller.getBoundingClientRect().top + scroller.clientTop;
            const bottom = top + scroller.clientHeight;
            if (field.bottom > bottom) scroller.scrollTop += field.bottom - bottom;
            else if (field.top < top) scroller.scrollTop -= top - field.top;
        },
        capture(): WatchSource | undefined {
            if (mode === 'Service or format') {
                const value = serviceName(input.value);
                if (sourceDetailError(mode, value ? [value] : [])) throw new Error('Enter a service or format name.');
                return {value};
            }
            if (mode === 'Theater') {
                if (!selected) throw new Error('Choose a theater.');
                if (!theaterIsCurrent(app, selected)) {
                    selected = undefined;
                    showChoices();
                    throw new Error(THEATER_CHANGED);
                }
                return {value: selected.link, theater: selected};
            }
        },
    };
}
