import type {ButtonComponent as NativeButton, DropdownComponent as NativeDropdown, TextComponent as NativeText, TextAreaComponent as NativeTextArea, ToggleComponent as NativeToggle} from 'obsidian';
// Compare public arguments and element types without asserting unsupported native methods exist.
type Contract<T, Self> = {[K in keyof T]: T[K] extends (...args: infer A) => infer R ? (...args: A) => R extends Self ? unknown : R : T[K]};

class BaseControl {
    disabled = false;
    then(callback: (control: this) => unknown): this {callback(this); return this;}
}

export class ButtonComponent extends BaseControl implements Contract<Pick<NativeButton, 'buttonEl' | 'setDisabled' | 'setCta' | 'removeCta' | 'setButtonText' | 'onClick'>, NativeButton> {
    buttonEl: HTMLButtonElement;
    constructor(container: HTMLElement) {super(); this.buttonEl = container.ownerDocument.createElement('button'); container.append(this.buttonEl);}
    setDisabled(value: boolean): this {this.disabled = value; this.buttonEl.disabled = value; return this;}
    setCta(): this {this.buttonEl.classList.add('mod-cta'); return this;}
    removeCta(): this {this.buttonEl.classList.remove('mod-cta'); return this;}
    setButtonText(text: string): this {this.buttonEl.textContent = text; return this;}
    onClick(callback: (event: MouseEvent) => unknown): this {this.buttonEl.addEventListener('click', callback); return this;}
}

export class DropdownComponent extends BaseControl implements Contract<Pick<NativeDropdown, 'selectEl' | 'setDisabled' | 'addOption' | 'addOptions' | 'getValue' | 'setValue' | 'onChange'>, NativeDropdown> {
    selectEl: HTMLSelectElement;
    constructor(container: HTMLElement) {super(); this.selectEl = container.ownerDocument.createElement('select'); container.append(this.selectEl);}
    setDisabled(value: boolean): this {this.disabled = value; this.selectEl.disabled = value; return this;}
    addOption(value: string, display: string): this {const option = this.selectEl.ownerDocument.createElement('option'); option.value = value; option.textContent = display; this.selectEl.append(option); return this;}
    addOptions(options: Record<string, string>): this {for (const [value, display] of Object.entries(options)) this.addOption(value, display); return this;}
    getValue(): string {return this.selectEl.value;}
    setValue(value: string): this {this.selectEl.value = value; return this;}
    onChange(callback: (value: string) => unknown): this {this.selectEl.addEventListener('change', () => callback(this.getValue())); return this;}
}

class TextControl<T extends HTMLInputElement | HTMLTextAreaElement> extends BaseControl {
    constructor(public inputEl: T) {super();}
    setDisabled(value: boolean): this {this.disabled = value; this.inputEl.disabled = value; return this;}
    getValue(): string {return this.inputEl.value;}
    setValue(value: string): this {this.inputEl.value = value; return this;}
    setPlaceholder(value: string): this {this.inputEl.placeholder = value; return this;}
    onChange(callback: (value: string) => unknown): this {this.inputEl.addEventListener('input', () => callback(this.getValue())); return this;}
}
export class TextComponent extends TextControl<HTMLInputElement> implements Contract<Pick<NativeText, 'inputEl' | 'setDisabled' | 'getValue' | 'setValue' | 'setPlaceholder' | 'onChange'>, NativeText> {
    constructor(container: HTMLElement) {const input = container.ownerDocument.createElement('input'); container.append(input); super(input);}
}
export class TextAreaComponent extends TextControl<HTMLTextAreaElement> implements Contract<Pick<NativeTextArea, 'inputEl' | 'setDisabled' | 'getValue' | 'setValue' | 'setPlaceholder' | 'onChange'>, NativeTextArea> {
    constructor(container: HTMLElement) {const input = container.ownerDocument.createElement('textarea'); container.append(input); super(input);}
}
export class ToggleComponent extends BaseControl implements Contract<Pick<NativeToggle, 'toggleEl' | 'setDisabled' | 'getValue' | 'setValue' | 'onClick' | 'onChange'>, NativeToggle> {
    toggleEl: HTMLElement; private value = false; private callback?: (value: boolean) => unknown;
    constructor(container: HTMLElement) {super(); this.toggleEl = container.ownerDocument.createElement('div'); container.append(this.toggleEl); this.toggleEl.addEventListener('click', () => this.onClick());}
    setDisabled(value: boolean): this {this.disabled = value; return this;}
    getValue(): boolean {return this.value;}
    setValue(value: boolean): this {this.value = value; this.toggleEl.classList.toggle('is-enabled', value); return this;}
    onClick(): void {if (!this.disabled) {this.setValue(!this.value); this.callback?.(this.value);}}
    onChange(callback: (value: boolean) => unknown): this {this.callback = callback; return this;}
}
