import {parse as parseYaml,stringify} from 'yaml';
export {parseYaml};
// Real Obsidian never folds long YAML scalars, so the mock writes with no line width.
export function stringifyYaml(value: unknown): string {
	return stringify(value, {lineWidth: 0});
}
import type { App, MarkdownFileInfo, RequestUrlParam, RequestUrlResponsePromise } from 'obsidian';
import {StateField} from '@codemirror/state';
export {ButtonComponent, DropdownComponent, TextComponent, TextAreaComponent, ToggleComponent} from './obsidian-controls';
export const editorLivePreviewField = StateField.define<boolean>({create: () => false, update: value => value});
export const editorInfoField = StateField.define<MarkdownFileInfo>({create: () => {throw new Error('Provide editor info in the test');}, update: value => value});
export { default as moment } from 'moment';
export class TFolder { children: Array<TFile | TFolder> = []; constructor(public path: string) {} get name(): string { return this.path.split('/').pop() ?? ''; } }
export class TFile {
    stat = { mtime: 1, ctime: 1, size: 0 }; parent: TFolder | null = null;
    constructor(public path: string) {}
    get name(): string { return this.path.split('/').pop() ?? ''; }
    get basename(): string { return this.name.replace(/\.[^.]+$/u, ''); }
    get extension(): string { return this.name.split('.').pop() ?? ''; }
}
export class Component {
    private cleanups: Array<() => void> = []; private loaded = false;
    onload(): void {} onunload(): void {}
    load(): void { if (!this.loaded) { this.loaded = true; this.onload(); } }
    register(fn: () => void): void { this.cleanups.push(fn); }
    registerEvent(ref: { dispose?: () => void }): void { this.register(() => ref.dispose?.()); }
    registerDomEvent(el: EventTarget, name: string, fn: EventListener): void { el.addEventListener(name, fn); this.register(() => el.removeEventListener(name, fn)); }
    registerInterval(id: number): number { this.register(() => clearInterval(id)); return id; }
    addChild<T extends Component>(child: T): T { if (this.loaded) child.load(); this.register(() => child.unload()); return child; }
    unload(): void { this.cleanups.splice(0).reverse().forEach(fn => fn()); if (this.loaded) { this.loaded = false; this.onunload(); } }
}
export class MarkdownRenderChild extends Component { constructor(public containerEl: HTMLElement) { super(); } }
export class Plugin extends Component {registerMarkdownPostProcessor(_processor:unknown):void {}
 constructor(public app: App, public manifest?: unknown) { super(); }
 addChild<T extends Component>(child:T):T {child.load();this.register(()=>child.unload());return child;}
 registerView(_type:string,_factory:unknown):void {}
 registerHoverLinkSource(_id:string,_info:unknown):void {}
 addRibbonIcon(_icon:string,_title:string,_callback:()=>void):HTMLElement {return document.createElement("div");}
 addStatusBarItem():HTMLElement {return document.createElement("div");}
 registerEditorSuggest(_value:unknown):void {}
 registerEditorExtension(_value:unknown):void {}
 registerObsidianProtocolHandler(_name:string,_handler:unknown):void {}
}
export class EditorSuggest<T> {limit=8;context:unknown=null;constructor(public app:App){}setInstructions(_value:unknown):void{}close():void{}}
export class Scope {
 handlers:Array<{modifiers:unknown;key:unknown;func:(event:KeyboardEvent)=>unknown}>=[];
 register(modifiers:unknown,key:unknown,func:(event:KeyboardEvent)=>unknown){const handler={modifiers,key,func};this.handlers.push(handler);return handler;}
 unregister(handler:typeof this.handlers[number]){this.handlers=this.handlers.filter(item=>item!==handler);}
}
export class Modal extends Component {}
export class FuzzySuggestModal<T> extends Modal {constructor(public app?:unknown){super();this.modalEl=document.createElement('div');}modalEl:HTMLElement;emptyStateText="";setPlaceholder(_text:string):void {}open():void {}close():void {}getItems():T[] {return [];}}
export class HoverPopover extends Component {}
export class MarkdownView extends Component {}

export class Notice {
 static shown: Array<{message: string; duration?: number}> = [];
 constructor(public message: string, public duration?: number) { Notice.shown.push({message, duration}); }
 hide(): void {}
}
/** Renders the Markdown as its own text, so a test can see what was drawn. */
export const MarkdownRenderer = { render: async (_app: unknown, markdown: string, el: HTMLElement): Promise<void> => { const div = el.ownerDocument.createElement('div'); div.className = 'mock-markdown'; div.textContent = markdown; el.appendChild(div); } };
export const MarkdownPreviewRenderer = {}; // no quiet statics here, so host-seams falls back to the Plugin methods
export const Platform = { isMobile: false, isMobileApp: false, isPhone: false };
export const getIcon = (_name: string): SVGSVGElement | null => null;
export const normalizePath = (path: string): string => path.replace(/\\/gu, '/').replace(/\/{2,}/gu, '/').replace(/^\/|\/$/gu, '');
type Listener = (...args: unknown[]) => void;
export function createMockApp() {
    const files = new Map<string, TFile | TFolder>(), texts = new Map<string, string>(), listeners = new Map<string, Set<Listener>>();
    const writes: Array<{ operation: string; path: string; content?: string }> = [], events: Array<{ name: string; value: unknown }> = [], opened: Array<{ file: TFile; options: unknown }> = [];
    const root = new TFolder(''); files.set('', root);
    let active: TFile | null = null;
    const config = { newFileLocation: 'root' };
    const vault = {
        getAbstractFileByPath: (path: string) => files.get(path) ?? null,
        getFileByPath: (path: string) => { const file = files.get(path); return file instanceof TFile ? file : null; },
        getAbstractFileByPathInsensitive: (path: string) => [...files.values()].find(file => file.path.toLowerCase() === path.toLowerCase()) ?? null,
        getFiles: () => [...files.values()].filter((file): file is TFile => file instanceof TFile),
        getMarkdownFiles: () => [...files.values()].filter((file): file is TFile => file instanceof TFile && file.extension === 'md'),
        // Like Obsidian: read and cachedRead drop a leading byte-order mark; process keeps it.
        read: async (file: TFile) => { if (!texts.has(file.path)) throw new Error('Missing file'); return texts.get(file.path)!.replace(/^\uFEFF/u, ''); },
        cachedRead: async (file: TFile) => (texts.get(file.path) ?? '').replace(/^\uFEFF/u, ''),
        getRoot: () => root, getConfig: (key: keyof typeof config) => config[key],
        getAvailablePath: (base: string, extension: string) => { let candidate = base + '.' + extension, index = 0; while (files.has(candidate)) candidate = base + ' ' + (++index) + '.' + extension; return candidate; },
        createFolder: async (path: string) => { if (files.has(path)) throw new Error('Occupied'); const folder = new TFolder(path); files.set(path, folder); writes.push({ operation: 'folder', path }); return folder; },
        create: async (path: string, content: string) => { if (files.has(path)) throw new Error('Occupied'); const file = addFile(path, content); writes.push({ operation: 'create', path, content }); return file; },
        process: async (file:TFile,fn:(text:string)=>string) => {if(!texts.has(file.path))throw new Error('Missing file');const value=fn(texts.get(file.path)!);texts.set(file.path,value);writes.push({operation:'process',path:file.path,content:value});return value;},
        modify: async (file: TFile, content: string) => { texts.set(file.path, content); writes.push({ operation: 'modify', path: file.path, content }); },
        on: (name: string, fn: Listener) => { if (!listeners.has(name)) listeners.set(name, new Set()); listeners.get(name)!.add(fn); return { name, fn }; },
        offref: (ref: { name: string; fn: Listener }) => { listeners.get(ref.name)?.delete(ref.fn); },
        adapter: { getBasePath: () => '/fake-vault', exists: async (path: string) => files.has(path), read: async (path: string) => {
            const text = texts.get(path);
            if (text === undefined) throw new Error('Missing file');
            return text;
        } }
    };
    const app = { vault, workspace: { containerEl:document.body,on:vault.on,offref:vault.offref,onLayoutReady: (callback: () => void) => callback(), getLeavesOfType: (_type: string) => [], iterateAllLeaves: () => {}, getActiveFile: () => active, getLeaf: () => ({ openFile: async (file: TFile, options?: unknown) => { opened.push({ file, options }); } }), trigger: (name: string, value: unknown) => events.push({ name, value }) }, metadataCache: { getFileCache: (_file: TFile) => ({ frontmatter: {} }), getFirstLinkpathDest: (name: string, _from: string) => [...files.values()].find(file => file instanceof TFile && (file.path === name || file.path === name + '.md' || file.basename === name)) ?? null }, fileManager: { getNewFileParent: () => files.get('Configured') ?? root } };
    function addFile(path: string, content: string): TFile { const file = new TFile(path); file.stat.size = content.length; file.parent = (files.get(path.slice(0, path.lastIndexOf('/'))) as TFolder | undefined) ?? root; files.set(path, file); texts.set(path, content); return file; }
    return { app: app as unknown as App, raw: app, files, texts, writes, events, opened, listeners, config, root, addFile, setActive(file: TFile | null) { active = file; }, emit(name: string, ...args: unknown[]) { [...listeners.get(name) ?? []].forEach(fn => fn(...args)); } };
}

/** Install only DOM conveniences used by source views, in the requested DOM realm. */
export function installObsidianDom(realm: Window & typeof globalThis = window): void {
    Object.defineProperty(realm.document,'win',{value:realm,configurable:true});
    // Obsidian's globals take the same options as the element methods; they return a detached element.
    const detached=(tag:string,options?:unknown)=>{const holder=realm.document.createElement('div');const el=(holder as unknown as {createEl:(t:string,o?:unknown)=>HTMLElement}).createEl(tag,options);el.remove();return el;};
    Object.assign(realm,{createDiv:(o?:unknown)=>detached('div',o),createSpan:(o?:unknown)=>detached('span',o),createEl:(tag:string,o?:unknown)=>detached(tag,o),createFragment:()=>realm.document.createDocumentFragment()});
    const prototype = realm.HTMLElement.prototype;
    type Options = string | { cls?: string | string[]; text?: string | DocumentFragment; attr?: Record<string, unknown>; prepend?: boolean };
    const create = function(this: HTMLElement, tag: string, options: Options = {}, callback?: (el: HTMLElement) => void): HTMLElement {
        const opts = typeof options === 'string' ? { cls: options } : options;
        const el = this.ownerDocument.createElement(tag);
        if (opts.cls) el.classList.add(...(Array.isArray(opts.cls) ? opts.cls : opts.cls.split(/\s+/u)).filter(Boolean));
        if (opts.text !== undefined) { if (typeof opts.text === 'string') el.textContent = opts.text; else el.append(opts.text); }
        for (const [name, value] of Object.entries(opts.attr ?? {})) el.setAttribute(name, String(value));
        if (opts.prepend) this.prepend(el); else this.append(el);
        callback?.(el); return el;
    };
    const methods: Record<string, Function> = {
        createEl: create,
        createDiv: function(this: HTMLElement, opts?: Options, cb?: (el: HTMLElement) => void) { return create.call(this, 'div', opts, cb); },
        createSpan: function(this: HTMLElement, opts?: Options, cb?: (el: HTMLElement) => void) { return create.call(this, 'span', opts, cb); },
        empty: function(this: HTMLElement) { this.replaceChildren(); },
        setText: function(this: HTMLElement, text: string) { this.textContent = text; },
        setAttr: function(this: HTMLElement, name: string, value: unknown) { this.setAttribute(name, String(value)); },
        setCssProps: function(this: HTMLElement, props: Record<string, string>) { for (const [name, value] of Object.entries(props)) this.style.setProperty(name, value); },
        getAttr: function(this: HTMLElement, name: string) { return this.getAttribute(name); },
        addClass: function(this: HTMLElement, ...names: string[]) { this.classList.add(...names); },
        removeClass: function(this: HTMLElement, ...names: string[]) { this.classList.remove(...names); },
        toggleClass: function(this: HTMLElement, name: string, enabled: boolean) { this.classList.toggle(name, enabled); },
        hasClass: function(this: HTMLElement, name: string) { return this.classList.contains(name); },
        find: function(this: HTMLElement, selector: string) { return this.querySelector(selector); },
        findAll: function(this: HTMLElement, selector: string) { return [...this.querySelectorAll(selector)]; },
        detach: function(this: HTMLElement) { this.remove(); }
    };
    for (const [name, value] of Object.entries(methods)) Object.defineProperty(prototype, name, { value, configurable: true, writable: true });
    // Obsidian's cross-window checks: node.instanceOf(Type) and event.targetNode.
    Object.defineProperty(realm.Node.prototype, 'instanceOf', { value: function(this: Node, type: { new (...args: never[]): unknown; name: string }) { const own = (this.ownerDocument?.defaultView as unknown as Record<string, unknown> | null)?.[type.name]; return this instanceof type || (typeof own === 'function' && this instanceof (own as typeof Node)); }, configurable: true, writable: true });
    Object.defineProperty(realm.Event.prototype, 'targetNode', { get(this: Event) { const target = this.target as { nodeType?: unknown } | null; return target && typeof target.nodeType === 'number' ? target : null; }, configurable: true });
}
export class PluginSettingTab { containerEl = document.createElement('div'); constructor(public app: App, public plugin: unknown) {} display(): void {} hide(): void {} }
export function setIcon(el: HTMLElement, icon: string): void { el.setAttribute('data-icon', icon); }
export const requestUrl: typeof import('obsidian').requestUrl = (_request: RequestUrlParam | string): RequestUrlResponsePromise => {
    const denied = () => Promise.reject(new Error('Mock transport: no remote calls permitted'));
    const response = denied() as unknown as RequestUrlResponsePromise;
    void response.catch(() => {});
    for (const name of ['arrayBuffer', 'json', 'text']) Object.defineProperty(response, name, {get: denied});
    return response;
};
class MockControl {
    value: string | boolean | number = ''; disabled = false;
    change?: (value: string) => unknown; click?: () => unknown;
    setValue(value: string | boolean | number): this { this.value = value; return this; }
    setPlaceholder(_value: string): this { return this; }
    setButtonText(value: string): this { this.value = value; return this; }
    setDisabled(value: boolean): this { this.disabled = value; return this; }
    setLimits(_min: number, _max: number, _step: number): this { return this; }
    setDynamicTooltip(): this { return this; }
    addOption(_key: string, _value: string): this { return this; }
    onChange(fn: (value: string) => unknown): this { this.change = fn; return this; }
    onClick(fn: () => unknown): this { this.click = fn; return this; }
}
/** Value is a key identifier, never a secret value. Mirrors SecretComponent's selection contract. */
export class SecretComponent {
    value = ''; change?: (selectedId: string | null) => unknown;
    constructor(public app: App, public containerEl: HTMLElement) {}
    setValue(keyId: string): this { this.value = keyId; return this; }
    onChange(fn: (selectedId: string | null) => unknown): this { this.change = fn; return this; }
}
export class Setting {
    settingEl: HTMLElement; controlEl: HTMLElement; name = ''; desc = ''; controls: MockControl[] = [];
    constructor(parent: HTMLElement) { this.settingEl = parent.ownerDocument.createElement('div'); parent.append(this.settingEl); this.controlEl = parent.ownerDocument.createElement('div'); this.settingEl.append(this.controlEl); }
    setName(name: string): this { this.name = name; return this; }
    setDesc(desc: string): this { this.desc = desc; return this; }
    addComponent(build: (el: HTMLElement) => unknown): this { build(this.controlEl); return this; }
    private control(build: (control: MockControl) => unknown): this { const control = new MockControl(); this.controls.push(control); build(control); return this; }
    addText(build: (control: MockControl) => unknown): this { return this.control(build); }
    addButton(build: (control: MockControl) => unknown): this { return this.control(build); }
    addDropdown(build: (control: MockControl) => unknown): this { return this.control(build); }
    addSlider(build: (control: MockControl) => unknown): this { return this.control(build); }
    addToggle(build: (control: MockControl) => unknown): this { return this.control(build); }
}
export class SettingGroup {
    listEl: HTMLElement; heading = ''; settings: Setting[] = [];
    constructor(parent: HTMLElement) { this.listEl = parent.ownerDocument.createElement('div'); parent.append(this.listEl); }
    setHeading(heading: string): this { this.heading = heading; return this; }
    addSetting(build: (setting: Setting) => unknown): this { const setting = new Setting(this.listEl); this.settings.push(setting); build(setting); return this; }
}

export class Value {constructor(protected value:unknown){} toString():string{return String(this.value??'');}isTruthy():boolean{return Boolean(this.value);}}
export class NullValue extends Value {constructor(){super(null);}}
export class NumberValue extends Value {}
export class BooleanValue extends Value {}
export class DateValue extends Value {}
export class ListValue extends Value {constructor(value:Value[]){super(value);}length():number{return (this.value as Value[]).length;}get(i:number):Value{return (this.value as Value[])[i];}}
export class BasesView extends Component {app!:App;config!:any;data!:any;allProperties:any[]=[];constructor(controller:any){super();Object.assign(this,controller);}}
export class Menu {addItem(fn:(item:any)=>void):this {fn({setTitle:()=>({onClick:()=>{}})});return this;}showAtPosition(_pos:unknown):void{}}

export class ItemView extends Component {contentEl=document.createElement("div");containerEl=document.createElement("div");constructor(public leaf:unknown){super();}getViewType(){return "";}getDisplayText(){return "";}}
export const Keymap = { isModEvent: (_event?: unknown): boolean => false };

export class SuggestModal<T> extends Modal { modalEl = document.createElement('div'); limit = 50; emptyStateText = ''; inputEl = document.createElement('input'); setPlaceholder(_p: string): void {} setInstructions(_i: unknown[]): void {} getSuggestions(_q: string): T[] { return []; } renderSuggestion(_v: T, _el: HTMLElement): void {} onChooseSuggestion(_v: T, _e: unknown): void {} }
