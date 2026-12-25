
import {type App, DropdownComponent, Notice, Platform, Setting, SettingGroup, ToggleComponent, type ValueComponent, requireApiVersion, setIcon} from "obsidian";
import type {AutoHeader} from "./auto-header";
declare const LIBRARY_BUILD: string;
import type LibraryPlugin from "./main";
import {openMediaFolderEntry} from "./media-folder-entry";
import {DEFAULT_LAYOUTS, KIND_LABELS, buildLine, type Block, type LibrarySettings, type PageKind} from "./settings";
import {button} from "./kit/button";
import {posterSetting, posterDescription} from "./poster-storage-help";
import {metadataServices} from "./metadata-services";
import {SettingsEdit} from "./settings-edit";
import {refreshWishlist} from "./wishlist";
import {TITLE_KINDS, titleShortcuts} from "./title-section-jump";
import {mountMotionSetting} from "./motion-setting";
import {mountFolioAppearanceSetting} from "./folio-appearance-setting";
import {HEADER_LINKS, linkEnabled, setLinkEnabled, type LinkMedium} from "./header-links";

const linksHint = "Choose which links and actions appear on each collection’s titles.";
const wishlistLabel = "Wishlist for books and games";
const sectionCommandsLabel = "Collection section commands";

export class SettingsPanel {
    private kind: PageKind = "movie";
    private linkMedium: LinkMedium = "movie";
    private folderSetup?: {dispose?: () => void};
    private folderButton?: HTMLButtonElement;
    private headerChange = 0;
    private readonly disclosures = new Map<"links" | "jump", HTMLDetailsElement>();
    private updateMediaHints?: () => void;
    private headerRow?: {el: HTMLElement; toggle: ToggleComponent};
    private restoringHeader?: ToggleComponent;
    private pageChanges = new Map<string, SettingsEdit>();
    private displayGeneration = 0;
    private releaseAppearance?: () => void;
    private documentEditor?: import("./document-editor").DocumentEditor;
    private templateControls?: AbortController;

    constructor(private readonly app: App, private plugin: LibraryPlugin & {autoHeader?: Pick<AutoHeader, 'schedule'>}, private readonly tab: {containerEl: HTMLElement}) {}
    private get containerEl(): HTMLElement {return this.tab.containerEl;}

    refresh() {
        this.display();
    }

    private disclosure(parent: HTMLElement, id: "links" | "jump", title: string, hint: string) {
        const details = parent.createEl("details", {cls: "library-settings-disclosure", attr: {"data-library-disclosure": id}});
        details.open = this.disclosures.get(id)?.open ?? false;
        this.disclosures.set(id, details);
        const summary = details.createEl("summary", {attr: {"data-library-summary": id}});
        summary.createSpan({cls: "library-disclosure-title", text: title});
        summary.createSpan({cls: "library-disclosure-hint", text: hint});
        return new SettingGroup(details);
    }

    // Obsidian can park reverse focus on the first setting's non-tabbable wrapper.
    // Leave movement out of either summary to the browser.
    private bindDisclosureFocus(details: HTMLDetailsElement) {
        const summary = details.querySelector<HTMLElement>(":scope > summary");
        const first = details.querySelector<HTMLSelectElement>("select:not(.is-measuring, [hidden], [aria-hidden=true])");
        if (!summary || !first) return;
        first.addEventListener("keydown", event => {
            if (event.key !== "Tab" || !event.shiftKey || event.ctrlKey || event.altKey || event.metaKey || event.defaultPrevented
                || !details.open || first.ownerDocument.activeElement !== first) return;
            summary.focus();
            if (first.ownerDocument.activeElement !== summary) return;
            event.preventDefault();
            event.stopPropagation();
        }, {capture: true});
    }

    hide() {
        this.templateControls?.abort();
        this.clearHeaderWarning();
        this.headerRow = undefined;
        this.updateMediaHints = undefined;
        this.displayGeneration++;
        this.closeMediaFolders();
        this.releaseAppearance?.();
        this.releaseAppearance = undefined;
    }

    private closeMediaFolders() {
        const setup = this.folderSetup;
        this.folderSetup = undefined;
        setup?.dispose?.();
    }

    // A settings readback can rebuild an already reopened panel. Capture the
    // user's current control immediately before replacement, never at save time.
    private preserveLayoutFocus() {
        const parent = this.containerEl, doc = parent.ownerDocument, active = doc.activeElement;
        const key = active?.getAttribute("data-library-layout-focus");
        if (!key || !active || !parent.contains(active) || !parent.isConnected || !doc.hasFocus()) return;
        const kind = this.kind, scroller = parent.closest<HTMLElement>(".vertical-tab-content") ?? parent;
        const top = scroller.scrollTop;
        return () => {
            if (this.plugin.disposed || this.kind !== kind || this.containerEl !== parent || !parent.isConnected
                || parent.ownerDocument !== doc || active.isConnected || doc.activeElement !== doc.body) return;
            const target = [...parent.querySelectorAll<HTMLElement>("[data-library-layout-focus]")]
                .find(el => el.dataset.libraryLayoutFocus === key && !el.matches(".is-measuring") && !el.closest('[hidden],[inert],[aria-hidden="true"]'));
            if (!target || target.closest("details:not([open])")) return;
            scroller.scrollTop = top;
            target.focus({preventScroll: true});
        };
    }

    display() {
        const parent = this.containerEl, doc = parent.ownerDocument, active = doc.activeElement;
        const scroller = parent.closest<HTMLElement>(".vertical-tab-content") ?? parent;
        const top = scroller.scrollTop;
        const restoreFocus = this.preserveLayoutFocus();
        const attr = active && doc.hasFocus() && parent.contains(active) && ["data-library-summary", "data-library-action", "data-fd-control", "aria-label"]
            .find(key => active.hasAttribute(key));
        const key = attr && active?.getAttribute(attr);
        this.displayGeneration++;
        const { containerEl } = this;
        this.releaseAppearance?.();
        this.releaseAppearance = undefined;
        containerEl.empty();
        containerEl.addClass("folio-settings");
        const collections = new SettingGroup(containerEl).setHeading("Collections").listEl;
        this.mediaFolders(collections);
        const wishlist = new Setting(collections).setName(wishlistLabel)
            .setDesc("Use Wishlist for titles you want to get and Backlog for titles you already have. Turning this off keeps existing wishlist entries.");
        wishlist.addToggle(toggle => {
            toggle.toggleEl?.setAttribute("aria-label", wishlistLabel);
            this.pageControl(wishlist, "wishlistEnabled", toggle, model => model.wishlistEnabled,
                (model, value) => { model.wishlistEnabled = value; });
        });
        const commands = new Setting(collections).setName(sectionCommandsLabel)
            .setDesc("Add commands such as Books: Reading and Games: Playlists to the command palette.");
        commands.addToggle(toggle => {
            toggle.toggleEl?.setAttribute("aria-label", sectionCommandsLabel);
            this.pageControl(commands, "collectionSectionCommands", toggle, model => model.collectionSectionCommands,
                (model, value) => { model.collectionSectionCommands = value; });
        });
        new Setting(collections).setName("Checkup").setDesc("Check your collections for duplicates and missing details.")
            .addButton(button => {
                button.buttonEl?.setAttribute("data-library-action", "open-checkup");
                button.setButtonText("Open").onClick(() => void this.plugin.openCheckup());
            });
        this.connections(containerEl);
        const notes = new SettingGroup(containerEl).setHeading("Notes and logging").listEl;
        this.noteTemplates(notes);
        this.pagePreference(notes, "markdownOnlyNewNotes", "Markdown only for new media notes",
            "Save properties and plain Markdown without Library or Bases blocks. Existing notes and indexes stay the same.");
        this.pagePreference(notes, "writeMarkdownGrade", "Write letter grade in Markdown",
            "Include your personal grade in the body of Markdown-only media notes. Changing this option does not rewrite existing notes or remove the Rating property.");
        const finishDate = new Setting(notes).setName("Default finish date")
            .setDesc("Suggest a date when you first finish a title. You can change it before saving. Library uses today if the release date is missing, incomplete or in the future.");
        finishDate.addDropdown(dropdown => {
            dropdown.addOption("today", "Today").addOption("release", "Release date");
            dropdown.selectEl?.setAttribute("aria-label", "Default finish date");
            this.pageControl(finishDate, "defaultFinishDate", dropdown, model => model.defaultFinishDate,
                (model, value) => { model.defaultFinishDate = value === "release" ? "release" : "today"; });
        });
        const appearance = this.plugin.folioAppearance;
        if (appearance) {
            const list = new SettingGroup(containerEl).setHeading("Appearance").listEl;
            const unbind = appearance.bind(containerEl);
            const release = mountFolioAppearanceSetting(list, appearance);
            const releaseMotion = this.plugin.motionPreference && mountMotionSetting(list, this.plugin.motionPreference, containerEl);
            this.releaseAppearance = () => {releaseMotion?.(); release(); unbind();};
        }
        this.behaviour(containerEl);
        this.headerLinks(containerEl);
        this.layout(containerEl);
        this.about(containerEl);
        this.updateMediaHints?.();
        for (const measure of containerEl.querySelectorAll<HTMLSelectElement>("select.is-measuring")) measure.tabIndex = -1;
        for (const details of this.disclosures.values()) this.bindDisclosureFocus(details);
        scroller.scrollTop = top;
        if (restoreFocus) restoreFocus();
        else if (attr && key && parent.isConnected && doc.activeElement === doc.body && !this.plugin.disposed) {
            const target = [...parent.querySelectorAll<HTMLElement>(`[${attr}]`)].find(el => el.getAttribute(attr) === key && !el.matches(".is-measuring"));
            if (target && !target.closest('[hidden],[inert],[aria-hidden="true"]')
                && (!target.closest("details:not([open])") || target.matches("summary"))) target.focus({preventScroll: true});
        }
    }

    private pagePreference(parent: HTMLElement, key: "plainMarkdown" | "markdownOnlyNewNotes" | "writeMarkdownGrade" | "showMediaTitles", name: string, desc: string) {
        const setting = new Setting(parent).setName(name).setDesc(desc);
        setting.addToggle(toggle => {
            toggle.toggleEl?.setAttribute("aria-label", name);
            this.pageControl(setting, key, toggle,
                model => key === "showMediaTitles" ? model.showMediaTitles !== false : model[key],
                (model, value) => {
                    if (key !== "showMediaTitles") model[key] = value;
                    else if (value) delete model.showMediaTitles;
                    else model.showMediaTitles = false;
                });
        });
        return setting;
    }

    private headerLinks(parent: HTMLElement) {
        const generation = this.displayGeneration;
        const list = this.disclosure(parent, "links", "Header links", linksHint).listEl;
        list.addClass("library-link-settings");
        const media = {movie: "Movies", tv: "TV", book: "Books", game: "Games"};
        const picker = (name: string, desc: string, choices: Record<string, string>) => {
            const row = new Setting(list).setName(name).setDesc(desc);
            const dropdown = new DropdownComponent(row.controlEl).addOptions(choices);
            dropdown.selectEl.setAttribute("aria-label", name);
            return {row, dropdown};
        };
        const style = picker("Link style", "Applies to all collections. Quick note keeps its label.", {text: "Text", icons: "Icons"});
        this.pageControl(style.row, "linkIcons", style.dropdown, model => model.linkIcons ? "icons" : "text",
            (model, value) => {
                if (value === "icons") model.linkIcons = true;
                else delete model.linkIcons;
            });

        // Detach only the switches. A pending save keeps its original control and medium.
        const pages = new Map<LinkMedium, HTMLElement[]>();
        const show = (medium: LinkMedium) => {
            pages.get(this.linkMedium)?.forEach(row => row.remove());
            this.linkMedium = medium;
            if (!pages.has(medium)) pages.set(medium, HEADER_LINKS[medium].map(label => {
                const row = new Setting(list).setName(label);
                row.addToggle(toggle => {
                    toggle.toggleEl?.setAttribute("aria-label", label + " for " + media[medium]);
                    this.pageControl(row, medium + "/" + label, toggle, model => linkEnabled(model, medium, label),
                        (model, value) => setLinkEnabled(model, medium, label, value));
                });
                return row.settingEl;
            }));
            list.append(...pages.get(medium)!);
        };
        picker("Show links for", "Links appear when available.", media).dropdown
            .setValue(this.linkMedium).onChange(value => {
                if (generation === this.displayGeneration && parent.contains(list) && Object.hasOwn(media, value)) show(value as LinkMedium);
            });
        show(this.linkMedium);
    }

    private pageControl<T>(setting: Setting, key: string, control: ValueComponent<T> & {onChange(fn: (value: T) => Promise<void>): unknown},
        read: (model: LibrarySettings) => T, edit: (model: LibrarySettings, value: T) => void) {
        const settings = this.plugin.settings, generation = this.displayGeneration;
        control.setValue(read(settings));
        let restoring = false;
        const restore = () => {
            restoring = true;
            try { control.setValue(read(settings)); }
            finally { restoring = false; }
        };
        control.onChange(async value => {
            if (restoring || this.plugin.disposed || settings !== this.plugin.settings || generation !== this.displayGeneration
                || !setting.settingEl.isConnected || !this.containerEl.contains(setting.settingEl)) return;
            this.clearHeaderWarning();
            const commandsOnly = key === "collectionSectionCommands";
            const request = new SettingsEdit(model => edit(model, value));
            this.pageChanges.set(key, request);
            const latest = () => !this.plugin.disposed && this.pageChanges.get(key) === request;
            const current = () => latest() && this.plugin.settings === settings;
            // Disabling a native select takes keyboard focus away from it.
            if (typeof value === "boolean") control.setDisabled(true);
            try {
                await request.save(this.plugin);
                if (!current()) return;
                request.confirm(settings);
                if (key === "plainMarkdown") this.updateMediaHints?.();
                if (key === "wishlistEnabled") refreshWishlist(this.app);
                if (key === "checkTvEpisodes") this.plugin.tvAiring?.setEnabled(settings.checkTvEpisodes === true);
            } catch {
                if (!current()) return;
                // Publication may have succeeded before the adapter rejected its acknowledgement.
                restore();
                try {
                    await this.plugin.onExternalSettingsChange();
                } catch {
                    // expected: keep the last confirmed choice if storage is unavailable.
                }
                if (latest()) {
                    if (!commandsOnly && this.plugin.settings !== settings) this.plugin.refreshMediaPages?.();
                    new Notice(this.plugin.settings === settings
                        ? "Library couldn’t confirm the change. Reload Library and check the setting."
                        : "Library reloaded settings after a save error. Check the setting.");
                }
                return;
            } finally {
                if (current()) {
                    restore();
                    control.setDisabled(false);
                    if (!commandsOnly) this.plugin.refreshMediaPages?.();
                    if (generation !== this.displayGeneration) this.plugin.settingTab?.refresh();
                }
                if (latest()) this.pageChanges.delete(key);
            }
            if (commandsOnly) this.plugin.refreshSectionCommands?.();
        });
    }

    private mediaFolders(parent: HTMLElement) {
        const {controlEl} = new Setting(parent).setName("Media folders").setDesc("Choose where Library finds and adds titles.");
        this.folderButton = controlEl.createEl('button', {text: "Choose folders…", type: 'button',
            attr: {'data-library-action': 'choose-media-folders'}});
        this.folderButton.onclick = () => { this.openMediaFolders(); };
    }

    private openMediaFolders() {
        if (this.folderSetup || !this.containerEl.isConnected) return;
        const setup: NonNullable<SettingsPanel['folderSetup']> = {};
        this.folderSetup = setup;
        setup.dispose = openMediaFolderEntry(this.app, this.plugin, this.containerEl, () => this.folderSetup === setup, () => {
            this.folderSetup = undefined;
            if (this.containerEl.isConnected) this.folderButton?.focus();
        });
    }

    private connections(parent: HTMLElement) {
        const generation = this.displayGeneration;
        metadataServices(parent, this.app, () => !this.plugin.disposed && generation === this.displayGeneration, undefined, {
            afterTmdb: group => group.addSetting(setting => {
                const name = "Check for new TV episodes";
                setting.setName(name)
                    .setDesc("Send show IDs to TMDB daily, including queued and finished shows. Failed checks retry hourly. Requires a TMDB key.")
                    .addToggle(toggle => {
                        toggle.toggleEl?.setAttribute("aria-label", name);
                        this.pageControl(setting, "checkTvEpisodes", toggle,
                            model => model.checkTvEpisodes === true, (model, value) => { model.checkTvEpisodes = value; });
                    });
            }),
            afterServices: group => {
                group.addSetting(setting => setting.setName(posterSetting).setDesc(posterDescription)
                    .addToggle(toggle => {
                        toggle.toggleEl?.setAttribute("aria-label", posterSetting);
                        this.pageControl(setting, "downloadNewPosters", toggle, model => model.downloadNewPosters,
                            (model, value) => { model.downloadNewPosters = value; });
                    }));
                group.addSetting(setting => {
                    const name = "Metadata cache";
                    setting.setName(name).setDesc("Reuse results from TMDB, IGDB and Open Library on this device for the selected number of hours.")
                        .addSlider(slider => {
                            const hours = (value: number) => value === 1 ? "1 hour" : value + " hours";
                            slider.setLimits(1, 72, 1);
                            const input = slider.sliderEl;
                            input?.setAttribute("aria-label", name);
                            // Older versions of Obsidian only show a tooltip while dragging.
                            let output: HTMLElement | undefined;
                            if (typeof slider.setDisplayFormat === "function" && requireApiVersion("1.13.0")) slider.setDisplayFormat(hours);
                            else output = setting.controlEl.createSpan({cls: "library-cache-hours"});
                            const display = (value: number) => {
                                input?.setAttribute("aria-valuetext", hours(value));
                                if (output) output.textContent = hours(value);
                            };
                            input?.addEventListener("input", () => display(input.valueAsNumber));
                            this.pageControl(setting, "metadata", slider, model => {
                                const value = model.cacheMinutes.metadata / 60;
                                display(value);
                                return value;
                            }, (model, value) => { model.cacheMinutes.metadata = value * 60; });
                        });
                });
            },
        });
    }

    private noteTemplates(parent: HTMLElement) {
        this.templateControls?.abort();
        const controller = this.templateControls = new AbortController();
        const setting = new Setting(parent).setName("Note templates").setDesc("Choose the sections and text for new notes. Preview changes before applying a layout to existing notes.");
        setting.controlEl.addClass("library-kit");
        const invoker = () => this.containerEl.querySelector<HTMLElement>('[data-fd-control="arrange-note-templates"]');
        const arrange = button(setting.controlEl, {
            kind: "secondary", label: "Arrange…", identity: "arrange-note-templates", signal: controller.signal,
            onClick: () => {
                if (this.documentEditor?.isEditingTemplate || this.plugin.disposed) return;
                arrange.disabled = true;
                void import("./document-editor").then(({DocumentEditor}) => {
                    if (controller.signal.aborted || this.plugin.disposed || this.documentEditor?.isEditingTemplate) return;
                    this.documentEditor = new DocumentEditor(this.plugin, invoker);
                    this.documentEditor.open();
                }).catch(() => {
                    if (!controller.signal.aborted && !this.plugin.disposed) new Notice("Library couldn’t open Note templates. Try again.");
                }).finally(() => {arrange.disabled = false;});
            },
        });
    }

    private layout(parent: HTMLElement) {
        const generation = this.displayGeneration, settings = this.plugin.settings;
        const current = () => generation === this.displayGeneration && parent === this.containerEl
            && !this.plugin.disposed && this.plugin.settings === settings;
        const save = async (edit: (model: LibrarySettings) => void, latest = () => true, restore?: () => void) => {
            this.clearHeaderWarning();
            const request = new SettingsEdit(edit);
            try {
                await request.save(this.plugin);
            } catch {
                if (!current() || !latest()) return false;
                restore?.();
                // A rejected acknowledgement can follow publication. Reload through
                // the existing guarded path, never write a guessed rollback.
                try {
                    await this.plugin.onExternalSettingsChange();
                } catch {
                    // expected: the previous confirmed value stays visible if the store is unreadable.
                }
                if (!this.plugin.disposed && latest()) {
                    new Notice(this.plugin.settings === settings
                        ? "Library couldn’t confirm the change. Reload Library and check the setting."
                        : "Library reloaded settings after a save error. Check the setting.");
                }
                return false;
            }
            if (this.plugin.disposed || this.plugin.settings !== settings || !latest()) return false;
            if (current()) request.confirm(settings);
            return true;
        };
        const group = this.disclosure(parent, "jump", "Jump to section", "Choose and reorder shortcuts in the Reading view menu.");
        const scroller = parent.closest<HTMLElement>(".vertical-tab-content") ?? parent;
        let preview: Setting, selection = 0;
        group.addSetting(setting => {
            setting.setName("Page type").setDesc("This changes the menu only. Your note stays as written.");
            setting.addDropdown(dropdown => {
                dropdown.selectEl?.setAttribute("aria-label", "Page type");
                dropdown.selectEl?.setAttribute("data-library-layout-focus", "type");
                TITLE_KINDS.forEach(kind => { dropdown.addOption(kind, kind === "tv-show" ? "TV show" : KIND_LABELS[kind]); });
                dropdown.setValue(this.kind).onChange(value => {
                    if (!current()) return;
                    selection++;
                    this.kind = value as PageKind;
                    showPage();
                    dropdown.selectEl.focus({preventScroll: true});
                });
            });
            setting.addButton(button => {
                button.buttonEl?.setAttribute("data-library-layout-focus", "reset");
                button.setButtonText("Reset order").onClick(() => {
                    if (current()) page.reset(button.buttonEl);
                });
            });
        });
        group.addSetting(setting => {
            preview = setting.setName("Menu preview");
            preview.settingEl.setAttribute("aria-live", "polite");
        });

        // Switching kinds is local to this group. Keep pending switches and their
        // save guards alive until the actual Settings display is retired.
        const buildPage = (kind: PageKind) => {
            const defaults = titleShortcuts(kind, DEFAULT_LAYOUTS[kind]);
            const labels = new Map(defaults.map(row => [row.id, row.label]));
            const shortcut = (block: Block) => labels.has(block.id);
            const blocks = settings.layouts[kind].filter(shortcut).map(block => ({...block}));
            const list = group.listEl.createDiv({ cls: "folio-layout-list", attr: { role: "list" } });
            const active = () => current() && list.parentElement === group.listEl;
            const updatePreview = () => {
                if (!active()) return;
                const shortcuts = titleShortcuts(kind, blocks);
                preview.setDesc(shortcuts.map(row => row.id === "summary" ? "Summary (when visible)" : row.label).join(" · ") || "No section shortcuts selected.");
            };
            let moving = false, dragFrom = -1;
            const cancelDrag = () => {
                dragFrom = -1;
                list.querySelectorAll(".is-dragging, .is-drop").forEach(row => row.classList.remove("is-dragging", "is-drop"));
            };
            const reorder = async (order: (visible: Block[]) => Block[], focus: () => void) => {
                if (!active() || moving) return;
                moving = true;
                const selected = selection, doc = parent.ownerDocument, initialFocus = doc.activeElement;
                const saved = await save(model => {
                    // Fill only shortcut slots. A sparse older layout may need more
                    // headings on Reset, which belong after its last existing slot.
                    const layout = model.layouts[kind], ordered = order(layout.filter(shortcut));
                    let next = 0;
                    model.layouts[kind] = layout.map(block => shortcut(block) ? ordered[next++] : block).concat(ordered.slice(next));
                });
                moving = false;
                if (!saved || !current()) return;
                pages.delete(kind);
                if (!active()) return;
                const focused = doc.activeElement;
                const restoreFocus = this.preserveLayoutFocus();
                showPage();
                if (restoreFocus) restoreFocus();
                else if (selected === selection && initialFocus === doc.body && focused === doc.body && doc.activeElement === doc.body) focus();
            };
            const reset = (button: HTMLButtonElement) => {
                const focus = () => button.focus({preventScroll: true});
                if (blocks.length === defaults.length && blocks.every((block, i) => block.on && block.id === defaults[i].id)) {
                    focus();
                    return;
                }
                void reorder(visible => {
                    // Read the confirmed values at save time, including an earlier queued toggle.
                    const hidden = new Set(visible.filter(block => !block.on).map(block => block.id));
                    return defaults.map(({id}) => ({id, on: !hidden.has(id)}));
                }, focus);
            };
            const move = (from: number, to: number, control: string) => {
                if (from < 0 || from >= blocks.length || to < 0 || to >= blocks.length || from === to) return;
                const id = blocks[from].id;
                void reorder(visible => {
                    const source = visible.findIndex(block => block.id === id);
                    if (source < 0) return visible;
                    const [item] = visible.splice(source, 1);
                    visible.splice(to, 0, item);
                    return visible;
                }, () => {
                    page.list.children[to]?.querySelector<HTMLElement>(`[data-layout-control="${control}"]`)?.focus({preventScroll: true});
                });
            };
            blocks.forEach((block, index) => {
                const label = labels.get(block.id)!;
                const row = list.createDiv({ cls: `folio-layout-row${block.on ? "" : " is-off"}`, attr: { role: "listitem", draggable: String(!Platform.isMobile) } });
                const grip = row.createSpan({ cls: "folio-layout-grip", attr: { "aria-hidden": "true" } });
                setIcon(grip, "grip-vertical");
                const name = row.createDiv({ cls: "folio-layout-name" });
                name.createSpan({ text: label });
                const controls = row.createDiv({ cls: "folio-layout-controls" });
                // Visually hidden names instead of aria-label: Obsidian turns aria-label into a hover tooltip.
                const up = controls.createEl("button", { cls: "clickable-icon" });
                setIcon(up, "chevron-up");
                up.createSpan({ cls: "folio-sr", text: `Move ${label} up` });
                up.dataset.layoutControl = "up";
                up.setAttribute("aria-disabled", String(index === 0));
                up.addEventListener("click", () => move(index, index - 1, "up"));
                const down = controls.createEl("button", { cls: "clickable-icon" });
                setIcon(down, "chevron-down");
                down.createSpan({ cls: "folio-sr", text: `Move ${label} down` });
                down.dataset.layoutControl = "down";
                down.setAttribute("aria-disabled", String(index === blocks.length - 1));
                down.addEventListener("click", () => move(index, index + 1, "down"));
                let toggleChange = 0;
                const show = (on: boolean) => {
                    block.on = on;
                    row.toggleClass("is-off", !on);
                    updatePreview();
                };
                const toggle = new ToggleComponent(controls).setValue(block.on).onChange(async on => {
                    // setValue can itself notify. A detached page must keep its last displayed choice.
                    if (on === block.on) return;
                    if (!active() || moving) {toggle.setValue(block.on); return;}
                    const change = ++toggleChange;
                    show(on);
                    await save(model => {
                        const target = model.layouts[kind].find(item => item.id === block.id);
                        if (target) target.on = on;
                    }, () => change === toggleChange, () => {
                        const confirmed = settings.layouts[kind].find(item => item.id === block.id);
                        if (!confirmed) return;
                        show(confirmed.on);
                        toggle.setValue(confirmed.on);
                    });
                });
                toggle.toggleEl.dataset.layoutControl = "toggle";
                for (const el of [up, down, toggle.toggleEl]) el.dataset.libraryLayoutFocus = block.id + "/" + el.dataset.layoutControl;
                toggle.toggleEl.setAttribute("aria-description", "Only changes the Reading view menu.");
                toggle.toggleEl.createSpan({ cls: "folio-sr", text: `Show ${label}` });
                row.addEventListener("dragstart", () => { dragFrom = index; row.addClass("is-dragging"); });
                row.addEventListener("dragend", cancelDrag);
                row.addEventListener("dragover", event => {
                    if (dragFrom < 0) return;
                    event.preventDefault();
                    row.addClass("is-drop");
                });
                row.addEventListener("dragleave", () => row.removeClass("is-drop"));
                row.addEventListener("drop", event => {
                    if (dragFrom < 0) return;
                    event.preventDefault();
                    const from = dragFrom, focused = list.ownerDocument.activeElement as HTMLElement | null;
                    cancelDrag();
                    move(from, index, focused && list.children[from].contains(focused) ? focused.dataset.layoutControl ?? "toggle" : "toggle");
                });
            });
            return {list, updatePreview, reset, cancelDrag};
        };
        const pages = new Map<PageKind, ReturnType<typeof buildPage>>();
        let page: ReturnType<typeof buildPage>;
        const showPage = () => {
            const scrollTop = scroller.scrollTop;
            page?.cancelDrag();
            const next = pages.get(this.kind) ?? buildPage(this.kind);
            if (page && page !== next) page.list.replaceWith(next.list);
            page = next;
            pages.set(this.kind, page);
            page.updatePreview();
            scroller.scrollTop = scrollTop;
        };
        showPage();
    }

    private behaviour(parent: HTMLElement) {
        const settings = this.plugin.settings, generation = this.displayGeneration;
        const group = new SettingGroup(parent).setHeading("Media pages");
        const plainDesc = "Hide headers and widgets and show Library blocks as text in Reading view and Live Preview. Your files stay the same.";
        const plain = this.pagePreference(group.listEl, "plainMarkdown", "Plain view for media notes", plainDesc);
        group.addSetting(setting => {
            const name = "Automatic headers and widgets";
            setting.setName(name).setDesc("Add a header and controls to supported notes. Embedded Library blocks have their own setting.")
                .addToggle(toggle => {
                    toggle.toggleEl?.setAttribute("aria-label", name);
                    const row = {el: setting.settingEl, toggle};
                    this.headerRow = row;
                    toggle.setValue(settings.productionHeader).onChange(value => {
                        if (toggle === this.restoringHeader || generation !== this.displayGeneration
                            || parent !== this.containerEl || row !== this.mountedHeader()) return;
                        void this.changeHeader(settings, value);
                    });
                });
        });
        const titleDesc = "Show the title beside the cover even when Obsidian shows the filename.";
        const titles = this.pagePreference(group.listEl, "showMediaTitles", "Always show titles in headers", titleDesc);
        group.addSetting(setting => {
            const name = "Interactive Library blocks";
            setting.setName(name).setDesc("Show embedded Library views, including Home and collection pages. Turn this off to see their code.")
                .addToggle(toggle => {
                    toggle.toggleEl?.setAttribute("aria-label", name);
                    this.pageControl(setting, "renderBlocks", toggle,
                        model => model.renderBlocks, (model, value) => { model.renderBlocks = value; });
                    const control = toggle.toggleEl;
                    // Obsidian's forward traversal from this switch can skip Header links.
                    control?.addEventListener("keydown", event => {
                        const doc = control.ownerDocument;
                        if (event.key !== "Tab" || event.shiftKey || event.ctrlKey || event.altKey || event.metaKey
                            || event.defaultPrevented || doc.activeElement !== control || generation !== this.displayGeneration
                            || parent !== this.containerEl || !parent.isConnected || !parent.contains(control)) return;
                        const summary = this.disclosures.get("links")?.querySelector<HTMLElement>(":scope > summary");
                        if (!summary || !parent.contains(summary) || summary.closest('[hidden],[inert],[aria-hidden="true"]')) return;
                        const visible = summary.checkVisibility?.({checkOpacity: true, checkVisibilityCSS: true})
                            ?? (summary.getClientRects().length > 0 && doc.defaultView?.getComputedStyle(summary).visibility === "visible");
                        if (!visible) return;
                        summary.focus();
                        if (doc.activeElement !== summary) return;
                        event.preventDefault();
                        event.stopPropagation();
                    }, {capture: true});
                });
        });
        this.updateMediaHints = () => {
            const hint = !settings.plainMarkdown && !settings.productionHeader ? " Shown when headers are on." : "";
            plain.setDesc(settings.plainMarkdown
                ? "Plain view hides headers, widgets and links on media notes. Your choices below are saved." : plainDesc);
            titles.setDesc(titleDesc + hint);
            const summary = this.disclosures.get("links")?.querySelector(".library-disclosure-hint");
            if (summary) summary.textContent = linksHint + hint;
        };
    }

    private mountedHeader() {
        const row = this.headerRow;
        return row?.el.isConnected && this.containerEl.contains(row.el) && row.el.contains(row.toggle.toggleEl) ? row : undefined;
    }

    private clearHeaderWarning() {
        this.headerRow?.el.querySelector(".library-header-save-warning")?.remove();
    }

    private async changeHeader(settings: LibrarySettings, value: boolean) {
        if (this.plugin.disposed || settings !== this.plugin.settings) return;
        const change = ++this.headerChange;
        this.clearHeaderWarning();
        const current = () => !this.plugin.disposed && settings === this.plugin.settings && change === this.headerChange;
        // Settings can reopen while the save or its readback is pending. Resolve
        // the live switch each time, suppressing only its synchronous setValue callback.
        const syncHeader = () => {
            const toggle = this.mountedHeader()?.toggle;
            if (!toggle || !current()) return;
            this.restoringHeader = toggle;
            try { toggle.setValue(settings.productionHeader); }
            finally { this.restoringHeader = undefined; }
            return toggle;
        };
        const {productionHeader, productionHeaderChosen} = settings;
        const request = new SettingsEdit(model => {
            model.productionHeader = value;
            model.productionHeaderChosen = true;
        });
        try {
            await request.save(this.plugin);
            if (current()) request.confirm(settings);
        } catch {
            if (!current()) return;
            // The adapter can reject on either side of publication. Reconcile through the
            // normal guarded reload, without writing an assumed previous value to disk.
            const blocked = syncHeader();
            blocked?.setDisabled(true);
            try {
                await this.plugin.onExternalSettingsChange();
            } catch {
                // Keep an acknowledged image intact during reload. Only fall back
                // if the read itself fails and storage has fenced further saves.
                if (current() && request.confirmed) {
                    settings.productionHeader = productionHeader;
                    if (productionHeaderChosen === undefined) delete settings.productionHeaderChosen;
                    else settings.productionHeaderChosen = productionHeaderChosen;
                    syncHeader();
                }
            } finally {
                if (current() && blocked && blocked === this.mountedHeader()?.toggle) blocked.setDisabled(false);
            }
            if (!this.plugin.disposed && change === this.headerChange) {
                const message = settings === this.plugin.settings
                    ? "Library couldn’t confirm the page header change. Reload Library and check the setting."
                    : "Library reloaded settings after a save error. Check the page header switch.";
                // Reload rebuilds the panel. Report beside the live switch, never the detached toggle.
                const row = this.mountedHeader()?.el;
                if (!row) {
                    new Notice(message);
                } else {
                    const info = row.querySelector<HTMLElement>(".setting-item-info") ?? row;
                    const warning = info.createDiv({cls: "library-header-save-warning", attr: {role: "alert"}});
                    warning.createEl("strong", {text: message});
                    warning.scrollIntoView?.({block: "nearest", inline: "nearest"});
                }
            }
            return;
        }
        if (current()) {
            syncHeader();
            this.updateMediaHints?.();
            this.plugin.autoHeader?.schedule();
            this.plugin.refreshMediaPages?.();
        }
    }

    private about(parent: HTMLElement) {
        const running = this.plugin.manifest as typeof this.plugin.manifest & { plugin_runtime?: { installedAt?: string } };
        const group = new SettingGroup(parent).setHeading("About");
        group.addSetting((setting) => {
            setting.setName("Version").setDesc(buildLine(running.version, running.plugin_runtime?.installedAt, LIBRARY_BUILD));
            void (async () => {
                try {
                    const synced = JSON.parse(await this.app.vault.adapter.read(`${this.app.vault.configDir}/plugins/${running.id}/manifest.json`)) as { version?: string; plugin_runtime?: { installedAt?: string } };
                    if (synced.version && synced.version !== running.version) setting.setDesc(`${buildLine(running.version, running.plugin_runtime?.installedAt, LIBRARY_BUILD)} · Version ${synced.version} is installed. Restart Obsidian to load it.`);
                } catch { /* the running build is still shown */ }
            })();
        });
        group.addSetting(setting => {
            setting.setName("Credits");
            setting.settingEl.addClass("library-provider-credits");
            const credits = parent.ownerDocument.createDocumentFragment();
            const tmdb = parent.ownerDocument.createElement("div");
            tmdb.className = "library-tmdb-credit";
            const external = {target: "_blank", rel: "noopener noreferrer"};
            tmdb.createEl("a", {attr: {...external, href: "https://www.themoviedb.org/"}})
                .createSpan({cls: "library-tmdb-logo", attr: {role: "img", "aria-label": "TMDB"}});
            tmdb.createSpan({text: "This product uses the TMDB API but is not endorsed or certified by TMDB."});
            const books = parent.ownerDocument.createElement("div");
            books.createEl("a", {attr: {...external, href: "https://openlibrary.org/"}, text: "Book data and covers from Open Library."});
            const games = parent.ownerDocument.createElement("div");
            games.createEl("a", {attr: {...external, href: "https://www.igdb.com/"}, text: "Game data provided by IGDB."});
            credits.append(tmdb, books, games);
            setting.setDesc(credits);
        });

    }
}
