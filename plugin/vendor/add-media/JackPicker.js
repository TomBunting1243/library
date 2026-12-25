const { pickerImageUrl } = require("../../src/catalog-image.ts");
/*
 * Library's bundled Add picker. Adapted from the JackPicker source recorded in
 * provenance.json. The shared vault script also serves Folio Views and remains
 * independent of this modal's interaction and lifecycle rules.
 *
 * plugin/esbuild.config.mjs packages the original picker CSS in styles.css.
 * Keep the public ensureStyles hook without injecting another sheet at runtime.
 */
const { displayStatus } = require("../../src/display-format.ts");
const STYLE_VERSION = "2026-10-22.28";
const PREFS_KEY = "jack.picker.v1";
const CHUNK = 60;

function JackPicker() {
    const ensureStyles = () => {};

    const readPrefs = (id) => {
        try { return JSON.parse(window.localStorage.getItem(PREFS_KEY) || "{}")[id] || {}; } catch (_) { return {}; }
    };
    const writePrefs = (id, value) => {
        try {
            const all = JSON.parse(window.localStorage.getItem(PREFS_KEY) || "{}");
            all[id] = { ...(all[id] || {}), ...value };
            window.localStorage.setItem(PREFS_KEY, JSON.stringify(all));
        } catch (_) {}
    };

    /**
     * mount(parent, config) → controller
     *
     * config: {
     *   obsidian, Lens, schema, id, title, compact,
     *   scopes: [{ key, label }], scope, onScope(key),
     *   lens: { text, tokens, sort, direction, group },
     *   facets: [fieldKey], flags: [fieldKey],
     *   rows: [] | remote: { key(lens) → string|null, fetch(lens) → Promise<rows>, idle(lens) → bool },
     *   item(row) → { key, title, year, meta, cover, badge, badgeTone, icon },
     *   isSelected(row), onPick(row),
     *   footer: { destinations, destination, lockDestination, onDestination, primaryText(), primaryEnabled(), onPrimary(), summary(), added: [{ title, onOpen }] },
     *   empty(context) → { icon, title, actions: [{ text, onClick }] },
     *   placeholder(lens), onLensChange(lens)
     * }
     */
    const mount = (parent, config) => {
        const obsidian = config.obsidian || globalThis.__JackObsidian || require("obsidian");
        const { setIcon, Menu } = obsidian;
        const Lens = config.Lens;
        const schema = config.schema;
        // A write receipt describes the saved result, never a match for another write.
        // Keep the original rows and schema identity for selection, drafts and parsing.
        const status = config.savedStatus;
        const resultsSchema = status && schema.fields.library && schema.fields.new ? {
            ...schema,
            fields: {
                ...schema.fields,
                library: { ...schema.fields.library, get: row => status(row) || schema.fields.library.get(row) },
                new: { ...schema.fields.new, get: row => !status(row) && schema.fields.new.get(row) }
            },
            groups: schema.groups.map(group => group.key === "library"
                ? { ...group, get: row => status(row) || group.get(row) } : group)
        } : schema;
        const detail = config.mediaKind ? require("./add-details") : null;
        const doc = parent.ownerDocument || document;
        const win = doc.defaultView || window;
        ensureStyles(doc);

        const prefs = config.bookSearch ? {} : readPrefs(config.id);
        // View is remembered per layout: posters on the desk, a list on the phone.
        const viewPrefId = () => config.id + (config.compact ? ":compact" : "");
        const viewPref = readPrefs(viewPrefId()).view;
        const state = {
            lens: {
                text: config.lens?.text || "",
                tokens: [...(config.lens?.tokens || [])],
                sort: prefs.sort ?? config.lens?.sort ?? "",
                direction: prefs.direction ?? config.lens?.direction ?? "",
                group: prefs.group ?? config.lens?.group ?? ""
            },
            view: viewPref || config.view || "list",
            rows: config.rows || [],
            prepared: null,
            result: null,
            busy: false,
            error: null,
            remoteKey: null,
            page: 1,
            hasMore: false,
            loadingMore: false,
            requestId: 0,
            active: -1,
            rendered: 0,
            flat: [],
            suggestions: [],
            suggestActive: 0
        };
        if (!schema.sorts.some((sort) => sort.key === state.lens.sort)) state.lens.sort = config.lens?.sort || "";
        if (state.lens.group && !schema.groups.some((group) => group.key === state.lens.group)) state.lens.group = "";

        const icon = (el, name) => { el.empty?.(); setIcon(el, name); return el; };

        /* ---------------------------------------------- skeleton */
        const root = parent.createDiv({ cls: `jp library-ui${config.compact ? " is-compact" : ""}${config.inline ? " is-inline" : ""}${config.multi === false ? " is-single" : ""}` });
        if (detail) root.dataset.mediaKind = config.mediaKind;
        let destroyed = false;
        const head = root.createDiv({ cls: "jp-head" });
        const titleEl = head.createEl("h2", { cls: "jp-title", text: config.title });
        if (config.titleMenu?.length) {
            titleEl.addClass("jp-title-button");
            titleEl.setAttribute("role", "button");
            titleEl.tabIndex = 0;
            icon(titleEl.createSpan({ cls: "library-picker-icon" }), "chevron-down");
            const openTitleMenu = () => {
                const menu = new Menu();
                config.titleMenu.forEach((entry) => menu.addItem((item) => item.setTitle(entry.label).setIcon(entry.icon || "circle").setChecked(Boolean(entry.current)).onClick(entry.onClick)));
                const rect = titleEl.getBoundingClientRect();
                menu.showAtPosition({ x: rect.left, y: rect.bottom + 4 }, doc);
            };
            titleEl.addEventListener("click", openTitleMenu);
            titleEl.addEventListener("keydown", (event) => { if (event.key === "Enter" || event.key === " ") { event.preventDefault(); openTitleMenu(); } });
        }


        const bar = root.createDiv({ cls: "jp-bar" });
        const pickerActive = () => root.isConnected && !root.hidden && !root.closest("[inert]");
        const chooseSource = key => { if (key !== config.scope) config.onScope?.(key, lensText()); };
        if ((config.scopes || []).length > 1) {
            const seg = bar.createDiv({ cls: "jp-seg jp-seg-source", attr: { role: "group" } });
            const sourceName = seg.createSpan({ cls: "library-visually-hidden", text: "Source", attr: { id: `jp-source-${Math.random().toString(36).slice(2, 8)}` } });
            seg.setAttribute("aria-labelledby", sourceName.id);
            config.scopes.forEach((scope) => {
                const button = seg.createEl("button", { text: scope.label, attr: { type: "button", "aria-pressed": String(scope.key === config.scope) } });
                button.addEventListener("click", () => chooseSource(scope.key));
            });
        }
        const sources = bar.querySelector(".jp-seg-source");
        const sourceLine = detail && sources ? doc.createElement("div") : null;
        if (sourceLine) {
            sourceLine.className = "jp-source-line";
            // In a keyboard-height sheet the source occupies the leading end of
            // the search row. Both controls use the same per-source lens handoff.
            const chooser = sourceLine.createEl("button", { cls: "jp-source-menu", attr: { type: "button", "aria-haspopup": "menu" } });
            chooser.createSpan({ cls: "library-visually-hidden", text: "Source " });
            chooser.createSpan({ text: config.scopes.find(scope => scope.key === config.scope)?.label });
            icon(chooser.createSpan({ attr: { "aria-hidden": "true" } }), "chevron-down");
            chooser.addEventListener("click", () => {
                const menu = new Menu();
                config.scopes.forEach(scope => menu.addItem(item => item.setTitle(scope.label)
                    .setChecked(scope.key === config.scope).onClick(() => { if (config.compact && pickerActive()) chooseSource(scope.key); })));
                const rect = chooser.getBoundingClientRect();
                menu.showAtPosition({ x: rect.left, y: rect.bottom + 4 }, doc);
            });
        }
        const field = bar.createDiv({ cls: "jp-field" });
        const glass = icon(field.createSpan({ cls: "jp-glass" }), "search");
        const tokensEl = field.createDiv({ cls: "library-picker-tokens" });

        const inputName = field.createSpan({ cls: "library-visually-hidden", text: "Search and filter", attr: { id: `jp-search-${Math.random().toString(36).slice(2, 8)}` } });
        const input = field.createEl("input", { cls: "jp-input", attr: { type: "text", "aria-labelledby": inputName.id, autocomplete: "off", autocorrect: "off", autocapitalize: "none", spellcheck: "false", enterkeyhint: "search" } });
        input.value = state.lens.text;
        const suggestEl = field.createDiv({ cls: "jp-suggest", attr: { role: "listbox" } });
        suggestEl.hidden = true;
        field.addEventListener("pointerdown", (event) => { if (event.target === field || event.target === tokensEl) { event.preventDefault(); input.focus(); } });

        const sortButton = bar.createEl("button", { cls: "jp-tool", attr: { type: "button" } });
        const renderTool = () => {
            const compactMedia = detail && config.compact;
            icon(sortButton, config.bookSearch || compactMedia ? "ellipsis" : "arrow-up-down");
            sortButton.createSpan({ cls: "library-visually-hidden", text: config.bookSearch ? "View and saved searches" : "Sort and group" });
            if (detail) {
                sortButton.setAttribute("aria-haspopup", "menu");
                if (!config.bookSearch) {
                    sortButton.createSpan({ cls: "library-visually-hidden jp-with-view", text: " and view" });
                    if (compactMedia && config.saved) sortButton.createSpan({ cls: "library-visually-hidden", text: ", saved searches" });
                }
            }
        };
        renderTool();
        const viewSeg = bar.createDiv({ cls: "jp-seg jp-view", attr: { role: "group" } });
        const viewName = viewSeg.createSpan({ cls: "library-visually-hidden", text: "View", attr: { id: `jp-view-${Math.random().toString(36).slice(2, 8)}` } });
        viewSeg.setAttribute("aria-labelledby", viewName.id);
        const chooseView = key => {
            state.view = key;
            viewButtons.forEach(([k, b]) => b.setAttribute("aria-pressed", String(k === key)));
            writePrefs(viewPrefId(), { view: key });
            renderResults();
        };
        const views = [["list", "list", "List"], ["grid", "layout-grid", "Posters"]];
        const viewButtons = views.map(([key, name, label]) => {
            const button = viewSeg.createEl("button", { cls: "is-icon", attr: { type: "button", "aria-pressed": String(state.view === key) } });
            icon(button, name);
            button.createSpan({ cls: "library-visually-hidden", text: label });
            button.addEventListener("click", () => chooseView(key));
            return [key, button];
        });

        const facetsEl = root.createDiv({ cls: "jp-facets" });
        const main = root.createDiv({ cls: "jp-main" });
        const results = main.createDiv({ cls: "jp-results", attr: { tabindex: "-1" } });
        // Desktop preview panel beside the results; phones use press-and-hold.
        let aside = config.preview && !config.compact ? main.createDiv({ cls: "jp-aside", attr: { "aria-live": "polite" } }) : null;
        if (aside) root.addClass("has-preview");
        const foot = root.createDiv({ cls: "jp-foot" });
        const summary = foot.createDiv({ cls: "jp-summary" });
        let savedCountLink = null, savedCountText = "", savedCountEntries = [];
        const savedCount = () => {
            const footer = config.footer || {};
            const added = footer.added?.() || [];
            return {added, label: added.length ? footer.countText?.() || `${added.length} added` : ""};
        };
        const savedReceiptTarget = () => {
            if (destroyed || !savedCountLink?.isConnected || savedCountLink.parentElement !== summary
                || savedCountLink.closest("[hidden],[inert]")) return;
            const {added, label} = savedCount();
            if (added.length && label === savedCountText && added.length === savedCountEntries.length) return savedCountLink;
        };
        const actions = foot.createDiv({ cls: "jp-actions" });
        let primary = null;
        let secondary = null;
        let destinationSeg = null;
        let destinationKey;
        let destinationChoice = null;
        let manualActions = null;

        /* ---------------------------------------------- lens helpers */
        // The live lens: committed tokens plus whatever is typed so far
        // (a finished `genre:crime` filters before you press space).
        // A half-typed token (`genre:cr`) doesn't filter until it names a
        // real value, so results don't blink to zero mid-word.
        const liveLens = () => {
            const value = input.value;
            if (config.bookSearch) {
                const parsed = Lens.parse(value, schema);
                return { ...state.lens, text: parsed.text, tokens: [...state.lens.tokens, ...parsed.tokens] };
            }
            const fragment = /\s$/u.test(value) ? "" : (value.match(/(\S+)$/u)?.[1] || "");
            const settled = Lens.parse(value.slice(0, value.length - fragment.length), schema);
            const tokens = [...state.lens.tokens, ...settled.tokens.map(canonical)];
            let text = settled.text;
            if (fragment) {
                const typed = Lens.parse(fragment, schema);
                const token = typed.tokens[0];
                if (token) {
                    const field = schema.fields[token.key];
                    const known = !["enum", "multi"].includes(field.type) || token.values.every((entry) => (state.allFacets?.[token.key] || []).some((facet) => Lens.fold(facet.value) === Lens.fold(entry)));
                    if (known) tokens.push(canonical(token));
                } else if (!/^-?[^\s:]+:/u.test(fragment)) text = [text, fragment].filter(Boolean).join(" ");
            }
            return { ...state.lens, text, tokens };
        };
        // Match the library's casing ("crime" → "Crime") so chips read right.
        const canonical = (token) => {
            if (!token.values || !["enum", "multi"].includes(schema.fields[token.key]?.type)) return token;
            const facets = state.allFacets?.[token.key] || [];
            return { ...token, values: token.values.map((entry) => facets.find((facet) => Lens.fold(facet.value) === Lens.fold(entry))?.value ?? entry) };
        };
        const lensText = () => Lens.serialize(liveLens(), schema);

        const commitTyped = ({ keepFragment = false } = {}) => {
            const value = input.value;
            const fragmentMatch = keepFragment ? value.match(/(\S*)$/u) : null;
            const settled = keepFragment ? value.slice(0, value.length - (fragmentMatch?.[1]?.length || 0)) : value;
            const parsed = Lens.parse(settled, schema);
            if (!parsed.tokens.length) return false;
            state.lens.tokens.push(...parsed.tokens.map(canonical));
            input.value = [parsed.text, fragmentMatch?.[1] || ""].filter(Boolean).join(" ");
            return true;
        };

        const setLens = (next, { focus = true } = {}) => {
            state.lens = { ...state.lens, ...next, tokens: next.tokens ?? state.lens.tokens };
            if (next.text != null) input.value = next.text;
            update();
            if (focus && !config.compact) input.focus();
        };

        /* ---------------------------------------------- tokens */
        const renderTokens = () => {
            tokensEl.empty();
            state.lens.tokens.forEach((token, index) => {
                const chip = tokensEl.createSpan({ cls: `jp-token${token.negate ? " is-negated" : ""}` });
                const field = schema.fields[token.key];
                const label = field && ["enum", "multi"].includes(field.type) && !token.negate
                    ? Lens.describeToken(token, schema)
                    : Lens.describeToken(token, schema);
                chip.createSpan({ text: label });
                const remove = chip.createEl("button", { attr: { type: "button" } });
                icon(remove, "x");
                remove.createSpan({ cls: "library-visually-hidden", text: `Remove ${label}` });
                remove.addEventListener("click", (event) => {
                    event.stopPropagation();
                    state.lens = Lens.removeToken(state.lens, index);
                    update();
                    input.focus();
                });
            });
        };

        /* ---------------------------------------------- suggestions */
        const currentFragment = () => {
            const upToCaret = input.value.slice(0, input.selectionStart ?? input.value.length);
            const match = upToCaret.match(/(-?[^\s:"]+:"[^"]*|\S+)$/u);
            return match ? match[1] : "";
        };
        // An empty, focused field offers recent searches and the filters
        // themselves — the syntax is discoverable by tapping, not reading.
        const starterSuggestions = () => {
            const recents = readPrefs(config.id).recent || [];
            const current = Lens.serialize(liveLens(), schema);
            const saved = config.saved?.list?.() || [];
            const out = saved.slice(0, 5).map((entry) => ({ label: entry.name, detail: "Saved", icon: "bookmark", replaceAll: entry.lens }));
            recents.filter((entry) => entry && entry !== current && !saved.some((item) => item.lens === entry)).slice(0, 3)
                .forEach((entry) => out.push({ label: entry, detail: "Recent", icon: "history", replaceAll: entry }));
            (config.bookSearch ? Object.keys(schema.fields) : config.facets || []).forEach((key) => {
                const field = schema.fields[key];
                if (field && (config.bookSearch || (state.allFacets?.[key] || []).length > 1)) out.push({ label: field.label, detail: `${key}:`, icon: "list-filter", insert: `${key}:`, keepOpen: true });
            });
            Object.values(schema.fields).filter((field) => field.type === "number" && field.presets.length).forEach((field) => {
                const preset = field.presets[0];
                out.push({ label: preset.label, detail: preset.token, icon: "sliders-horizontal", insert: `${preset.token} ` });
            });
            return out.slice(0, 11);
        };
        const rememberSearch = () => {
            const text = Lens.serialize(liveLens(), schema).trim();
            if (!text) return;
            const recents = (readPrefs(config.id).recent || []).filter((entry) => entry !== text);
            writePrefs(config.id, { recent: [text, ...recents].slice(0, 6) });
        };
        // Starters show when an empty field is focused, not after every token.
        const renderSuggestions = ({ starters = false } = {}) => {
            const fragment = currentFragment();
            const facetValues = state.allFacets || {};
            const focused = doc.activeElement === input;
            const showStarters = focused && !fragment && !input.value.trim() && (starters || state.startersOpen);
            state.startersOpen = showStarters;
            state.suggestions = !focused ? [] : fragment ? Lens.suggest(fragment, schema, facetValues, { limit: 7 }) : (showStarters ? starterSuggestions() : []);
            suggestEl.empty();
            suggestEl.hidden = !state.suggestions.length;
            state.suggestActive = Math.min(state.suggestActive, Math.max(0, state.suggestions.length - 1));
            state.suggestions.forEach((entry, index) => {
                const button = suggestEl.createEl("button", { cls: index === state.suggestActive ? "is-active" : "", attr: { type: "button", role: "option" } });
                const label = button.createSpan({ cls: "jp-suggest-label" });
                if (entry.icon) icon(label.createSpan({ cls: "jp-suggest-icon" }), entry.icon);
                label.createSpan({ text: entry.label });
                if (entry.detail) button.createEl("small", { text: entry.detail });
                // pointerdown beats the input's blur on touch and mouse alike.
                button.addEventListener("pointerdown", (event) => { event.preventDefault(); acceptSuggestion(index); });
            });
        };
        const acceptSuggestion = (index) => {
            const entry = state.suggestions[index];
            if (!entry) return;
            if (entry.replaceAll != null) {
                const parsed = Lens.parse(entry.replaceAll, schema);
                state.lens = { ...state.lens, tokens: parsed.tokens.map(canonical) };
                input.value = parsed.text;
                state.suggestActive = 0;
                update();
                if (config.compact) input.blur(); else input.focus();
                renderSuggestions();
                return;
            }
            const caret = input.selectionStart ?? input.value.length;
            const before = input.value.slice(0, caret);
            const fragment = currentFragment();
            const start = before.length - fragment.length;
            input.value = `${input.value.slice(0, start)}${entry.insert}${input.value.slice(caret).replace(/^\S*/u, "")}`;
            const nextCaret = start + entry.insert.length;
            input.setSelectionRange(nextCaret, nextCaret);
            state.suggestActive = 0;
            if (!entry.keepOpen) commitTyped({ keepFragment: false });
            update();
            input.focus();
            renderSuggestions();
        };

        /* ---------------------------------------------- facet bar */
        const openFacetMenu = (fieldKey, anchor, { exclude = false } = {}) => {
            const fieldDef = schema.fields[fieldKey];
            const entries = state.allFacets?.[fieldKey] || [];
            const menu = new Menu();
            if (exclude) menu.addItem((item) => item.setTitle(`Exclude ${fieldDef.label.toLowerCase()}`).setIcon("minus-circle").setDisabled(true));
            const shown = entries.slice(0, 24);
            shown.forEach((entry) => {
                menu.addItem((item) => {
                    const title = doc.createDocumentFragment();
                    title.createSpan({ text: entry.label });
                    title.createSpan({ text: `  ${entry.count}`, cls: "library-add-facet-count" });
                    item.setTitle(title);
                    item.setChecked(exclude ? entry.excluded : (entry.active || entry.excluded));
                    if (entry.excluded) item.setIcon("minus-circle");
                    item.onClick((event) => {
                        state.lens = Lens.toggleValue(state.lens, fieldKey, entry.value, { exclude: exclude || Boolean(event?.altKey) });
                        update();
                    });
                });
            });
            if (entries.length > shown.length) {
                menu.addSeparator();
                menu.addItem((item) => item.setTitle(`Search ${entries.length} ${fieldDef.label.toLowerCase()} values…`).setIcon("search").onClick(() => {
                    input.value = `${input.value.trim() ? `${input.value.trim()} ` : ""}${fieldKey}:`;
                    input.focus();
                    update();
                    renderSuggestions();
                }));
            }
            menu.addSeparator();
            menu.addItem((item) => item.setTitle(exclude ? "Include instead…" : "Exclude…").setIcon(exclude ? "plus-circle" : "minus-circle").onClick(() => {
                // Reopen on the next frame: the current menu is still closing.
                win.requestAnimationFrame(() => openFacetMenu(fieldKey, anchor, { exclude: !exclude }));
            }));
            if (state.lens.tokens.some((token) => token.key === fieldKey)) {
                menu.addItem((item) => item.setTitle(`Clear ${fieldDef.label.toLowerCase()}`).setIcon("x").onClick(() => {
                    state.lens = { ...state.lens, tokens: state.lens.tokens.filter((token) => token.key !== fieldKey) };
                    update();
                }));
            }
            const rect = anchor.getBoundingClientRect();
            menu.showAtPosition({ x: rect.left, y: rect.bottom + 4 }, doc);
        };

        const renderFacets = () => {
            facetsEl.empty();
            const live = liveLens();
            if (config.compact) {
                const keys = [...(config.facets || []), ...(config.flags || [])];
                const active = live.tokens.filter(token => keys.includes(token.key)).length;
                const facets = (config.facets || []).filter(key => schema.fields[key] &&
                    (state.allFacets?.[key]?.length >= 2 || live.tokens.some(token => token.key === key)));
                const flags = (config.flags || []).filter(key => schema.fields[key]);
                const hasMenu = !detail || facets.length || flags.length || live.tokens.length;
                const button = !config.bookSearch && hasMenu && facetsEl.createEl("button", { cls: "jp-filters", text: `Filters${active ? ` · ${active}` : ""}`, attr: { type: "button", "aria-haspopup": "menu" } });
                if (button) button.addEventListener("click", () => {
                    const menu = new Menu();
                    facets.forEach(key => {
                        const field = schema.fields[key];
                        menu.addItem(item => item.setTitle(field.label).setChecked(live.tokens.some(token => token.key === key)).onClick(() => win.requestAnimationFrame(() => openFacetMenu(key, button))));
                    });
                    flags.forEach(key => {
                        const field = schema.fields[key];
                        menu.addItem(item => item.setTitle(field.label).setChecked(live.tokens.some(token => token.key === key)).onClick(() => { state.lens = Lens.toggleFlag(state.lens, key); update(); }));
                    });
                    if (live.tokens.length) { menu.addSeparator(); menu.addItem(item => item.setTitle("Clear filters").setIcon("x").onClick(() => { state.lens = { ...state.lens, tokens: [] }; input.value = Lens.parse(input.value, schema).text; update(); })); }
                    const rect = button.getBoundingClientRect(); menu.showAtPosition({ x: rect.left, y: rect.bottom + 4 }, doc);
                });
                if (detail) {
                    if (facetsEl.parentElement !== bar) bar.insertBefore(facetsEl, sortButton);
                    if (sourceLine && sources.parentElement !== sourceLine) {
                        sourceLine.prepend(sources);
                        bar.prepend(sourceLine);
                    }
                    facetsEl.hidden = !button;
                    return;
                }
                // Other compact pickers keep their controls below search.
                const trail = facetsEl.createDiv({ cls: "jp-facet-trail" });
                trail.append(sortButton, viewSeg);
                facetsEl.hidden = false;
                return;
            }
            (config.facets || []).forEach((key) => {
                const fieldDef = schema.fields[key];
                const entries = state.allFacets?.[key] || [];
                if (!fieldDef || entries.length < 2 && !live.tokens.some((token) => token.key === key)) return;
                const active = live.tokens.filter((token) => token.key === key);
                const chip = facetsEl.createEl("button", { cls: `jp-chip${active.some((token) => !token.negate) ? " is-active" : active.length ? " is-negated" : ""}`, attr: { type: "button", "aria-haspopup": "menu" } });
                const valueText = active.length ? active.map((token) => Lens.describeToken(token, schema)).join(", ") : fieldDef.label;
                chip.createSpan({ text: valueText.length > 28 ? `${valueText.slice(0, 27)}…` : valueText });
                icon(chip.createSpan({ cls: "library-picker-icon" }), "chevron-down");
                chip.addEventListener("click", () => openFacetMenu(key, chip));
            });
            const flags = (config.flags || []).filter((key) => schema.fields[key]);
            if (flags.length && facetsEl.childElementCount) facetsEl.createDiv({ cls: "jp-divider" });
            flags.forEach((key) => {
                const fieldDef = schema.fields[key];
                const entry = state.allFacets?.[key]?.[0];
                const token = live.tokens.find((item) => item.key === key);
                if (!token && !entry?.count) return;
                const negated = token && (token.negate === (token.values?.[0] !== false));
                const chip = facetsEl.createEl("button", { cls: `jp-chip${token ? (negated ? " is-negated" : " is-active") : ""}`, attr: { type: "button", "aria-pressed": String(Boolean(token)) } });
                if (fieldDef.icon) icon(chip.createSpan({ cls: "library-picker-icon" }), fieldDef.icon);
                chip.createSpan({ text: negated ? `Not ${fieldDef.label.toLowerCase()}` : fieldDef.label });
                if (!token && entry) chip.createSpan({ cls: "jp-chip-count", text: String(entry.count) });
                chip.addEventListener("click", () => { state.lens = Lens.toggleFlag(state.lens, key); update(); });
            });
            if (live.tokens.length) {
                const clear = facetsEl.createEl("button", { cls: "jp-chip is-quiet", text: "Clear", attr: { type: "button" } });
                clear.addEventListener("click", () => {
                    state.lens = { ...state.lens, tokens: [] };
                    input.value = Lens.parse(input.value, schema).text;
                    update();
                });
            }
            const holding = !facetsEl.childElementCount && awaiting();
            facetsEl.toggleClass("is-holding", holding);
            facetsEl.hidden = !facetsEl.childElementCount && !holding;
        };

        /* ---------------------------------------------- sort menu */
        sortButton.addEventListener("click", () => {
            const menu = new Menu();
            if (config.bookSearch || (detail && config.compact && win.getComputedStyle(viewSeg).display === "none")) {
                views.forEach(([key, name, label]) => menu.addItem(item => item.setTitle(label)
                    .setIcon(name).setChecked(state.view === key)
                    .onClick(() => { if ((config.bookSearch || config.compact) && pickerActive()) chooseView(key); })));
                if (!config.bookSearch) menu.addSeparator();
            }
            schema.sorts.filter(sort => sort.suggest !== false || sort.key === state.lens.sort).forEach((sort) => menu.addItem((item) => item.setTitle(sort.label).setChecked(state.lens.sort === sort.key).onClick(() => {
                const same = state.lens.sort === sort.key;
                state.lens.sort = sort.key;
                state.lens.direction = same ? (state.lens.direction === "desc" ? "asc" : "desc") : (sort.direction || "asc");
                writePrefs(config.id, { sort: state.lens.sort, direction: state.lens.direction });
                update();
            })));
            if (state.lens.sort) {
                menu.addSeparator();
                [["asc", "Ascending", "arrow-up"], ["desc", "Descending", "arrow-down"]].forEach(([key, label, name]) => menu.addItem((item) => item.setTitle(label).setIcon(name).setChecked((state.lens.direction || "asc") === key).onClick(() => {
                    state.lens.direction = key;
                    writePrefs(config.id, { direction: key });
                    update();
                })));
            }
            if (schema.groups.length) {
                menu.addSeparator();
                [{ key: "", label: "No grouping" }, ...schema.groups].forEach((group) => menu.addItem((item) => item.setTitle(group.key ? `Group by ${group.label.toLowerCase()}` : group.label).setChecked((state.lens.group || "") === group.key).onClick(() => {
                    state.lens.group = group.key;
                    writePrefs(config.id, { group: group.key });
                    update();
                })));
            }
            if (config.saved) {
                const currentText = Lens.serialize(liveLens(), schema).trim();
                const existing = (config.saved.list() || []).find((entry) => entry.lens === currentText);
                menu.addSeparator();
                if (existing) menu.addItem((item) => item.setTitle(`Remove "${existing.name}"`).setIcon("bookmark-minus").onClick(async () => { await config.saved.remove(existing.name); update(); }));
                else if (currentText) menu.addItem((item) => item.setTitle("Save search…").setIcon("bookmark-plus").onClick(() => askName("Save search", suggestName(), async (name) => { await config.saved.save(name, currentText); update(); })));
            }
            const rect = sortButton.getBoundingClientRect();
            menu.showAtPosition({ x: rect.left, y: rect.bottom + 4 }, doc);
        });
        const suggestName = () => {
            const lens = liveLens();
            return [...lens.tokens.map((token) => Lens.describeToken(token, schema)), lens.text ? `"${lens.text}"` : ""].filter(Boolean).join(" · ").slice(0, 60);
        };
        // A small in-sheet prompt (no window.prompt, which mobile Obsidian lacks).
        const askName = (title, initial, onDone) => {
            root.querySelector(":scope > .jp-peek")?.remove();
            const layer = root.createDiv({ cls: "jp-peek" });
            const card = layer.createDiv({ cls: "jp-peek-card is-prompt" });
            const titleId = `jp-prompt-${Math.random().toString(36).slice(2, 8)}`;
            card.createDiv({ cls: "jp-peek-title", text: title, attr: { id: titleId } });
            const field = card.createEl("input", { cls: "jp-prompt-input", attr: { type: "text", "aria-labelledby": titleId } });
            field.value = initial;
            const bar = card.createDiv({ cls: "jp-peek-actions" });
            const cancel = bar.createEl("button", { text: "Cancel", attr: { type: "button" } });
            const save = bar.createEl("button", { cls: "mod-cta", text: "Save", attr: { type: "button" } });
            const close = () => { layer.remove(); input.focus(); };
            const done = () => { const name = field.value.trim(); if (!name) return; layer.remove(); onDone(name); };
            cancel.addEventListener("click", close);
            save.addEventListener("click", done);
            field.addEventListener("keydown", (event) => {
                if (event.key === "Enter") { event.preventDefault(); done(); }
                else if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); close(); }
            });
            field.focus({ preventScroll: true });
            field.select();
        };

        /* ---------------------------------------------- results */
        const pick = (row) => { rememberSearch(); config.onPick?.(row); };
        const coverEl = (parentEl, item) => {
            const cover = parentEl.createDiv({ cls: "jp-cover" });
            const src = pickerImageUrl(item.cover);
            if (src) {
                const img = cover.createEl("img", { attr: { src, alt: "", loading: "lazy", decoding: "async" } });
                const shown = () => img.addClass("is-loaded");
                if (img.complete && img.naturalWidth) shown(); else img.addEventListener("load", shown, { once: true });
                img.addEventListener("error", () => {
                    // setIcon replaces its target's children. Keep the cover's badge and check.
                    const fallback = doc.createElement("span");
                    setIcon(fallback, item.icon || "image");
                    img.replaceWith(...fallback.childNodes);
                }, { once: true });
            } else setIcon(cover, item.icon || "image");
            return cover;
        };

        // Rows are reused across keystrokes: same row, same look → same node.
        const elementCache = new WeakMap();
        const suppressClick = new WeakSet();
        const indexOf = (el) => Number(el.dataset.index);

        const currentRow = (el, row) => !destroyed && root.isConnected && !root.closest("[hidden], [inert]")
            && results.contains(el) && elementCache.get(row)?.button === el;
        let cancelGesture, touchInput = false;
        const interrupt = () => cancelGesture?.();
        win.addEventListener("blur", interrupt);
        results.addEventListener("pointerdown", (event) => {
            interrupt();
            touchInput = Boolean(event.pointerType && event.pointerType !== "mouse");
            // A cancelled swipe may have no click. Never spend its suppression
            // on the first click from the user's next pointer sequence.
            suppressClick.delete(event.target.closest?.("[role=option]"));
        }, true);

        const attachGestures = (el, wrap, row) => {
            let startX = 0, startY = 0, axis = "", dx = 0, pressTimer = 0, pointerId = null;
            const reset = () => {
                win.clearTimeout(pressTimer);
                if (cancelGesture === cancel) cancelGesture = null;
                if (wrap) {
                    el.style.transition = "transform .18s ease";
                    el.style.transform = "";
                    wrap.removeClass("is-right", "is-left", "is-armed");
                }
                const id = pointerId;
                axis = ""; dx = 0; pointerId = null;
                if (id != null && el.hasPointerCapture?.(id)) el.releasePointerCapture(id);
            };
            const cancel = () => {
                if (axis === "x") suppressClick.add(el);
                reset();
            };
            el.addEventListener("pointerdown", (event) => {
                if (event.button !== 0 || event.isPrimary === false || !currentRow(el, row)) return;
                cancelGesture = cancel;
                startX = event.clientX; startY = event.clientY; axis = ""; dx = 0; pointerId = event.pointerId;
                el.style.transition = "";
                if (config.onLongPress && event.pointerType !== "mouse") {
                    pressTimer = win.setTimeout(() => {
                        if (axis || cancelGesture !== cancel || !currentRow(el, row)) return;
                        suppressClick.add(el);
                        reset();
                        config.onLongPress(row);
                    }, 450);
                }
            });
            el.addEventListener("pointermove", (event) => {
                if (event.pointerId !== pointerId) return;
                const mx = event.clientX - startX, my = event.clientY - startY;
                if (!axis && Math.hypot(mx, my) > 8) {
                    win.clearTimeout(pressTimer);
                    axis = wrap && Math.abs(mx) > Math.abs(my) * 1.3 ? "x" : "y";
                    if (axis === "x") el.setPointerCapture?.(event.pointerId);
                }
                if (axis !== "x") return;
                const side = mx > 0 ? "right" : "left";
                const action = config.swipe?.[side];
                dx = action ? Math.max(-132, Math.min(132, mx)) : mx / 4;
                el.style.transform = `translateX(${dx}px)`;
                wrap.toggleClass("is-right", dx > 0);
                wrap.toggleClass("is-left", dx < 0);
                wrap.toggleClass("is-armed", Boolean(action) && Math.abs(dx) > 88);
            });
            el.addEventListener("pointerup", (event) => {
                if (event.pointerId !== pointerId) return;
                const end = event.clientX - startX;
                // A release can arrive without the final move. Both positions
                // must be beyond the same edge on this still-visible result.
                const commit = axis === "x" && Math.abs(dx) > 88 && end * Math.sign(dx) > 88
                    && Math.abs(end) > Math.abs(event.clientY - startY) * 1.3 && currentRow(el, row);
                const action = commit && config.swipe?.[dx > 0 ? "right" : "left"];
                cancel();
                if (action) action.run(row);
            });
            for (const type of ["pointercancel", "lostpointercapture"]) {
                el.addEventListener(type, event => {
                    if (event.pointerId !== pointerId) return;
                    // Touch starts with implicit capture on the artwork or label.
                    // Its loss bubbles when this row takes over a horizontal drag.
                    if (type === "lostpointercapture" && event.target !== el && el.hasPointerCapture?.(pointerId)) return;
                    cancel();
                });
            }
        };

        const optionId = index => `${inputName.id}-result-${index}`;
        const itemSignature = (item, swipe) => [state.view, config.compact, swipe, item.title, item.year, item.meta, item.metaShort, item.film?.coming, item.badge, item.cover].join("|");
        const resultMeta = text => config.compact && config.mediaKind === "tv"
            ? text.replace(/★ (?=\d)/gu, "★\u00a0") : text;
        const gridCaption = (el, item) => {
            const meta = [item.film?.coming || item.year, item.metaShort ?? item.meta].filter(Boolean).join(" · ");
            if (meta) {
                const caption = el.createDiv({ cls: "jp-meta", text: resultMeta(meta) });
                // A film's complete list caption already includes the short
                // fact. Show only the remaining facts below it on desktop.
                if (detail && item.film && item.metaShort && item.meta?.startsWith(item.metaShort)) {
                    const rest = item.meta.slice(item.metaShort.length);
                    if (rest.startsWith(", ")) caption.createSpan({ cls: "jp-movie-extra is-inline", text: rest });
                    else if (rest.startsWith(" · ")) caption.createSpan({ cls: "jp-movie-extra", text: rest.slice(3) });
                }
            }
        };
        const renderItem = (container, row, index) => {
            const item = config.item(row);
            const selected = Boolean(config.isSelected?.(row));
            const grid = state.view === "grid";
            const swipe = Boolean(config.compact && !grid && config.swipe);
            const signature = itemSignature(item, swipe);
            const cached = elementCache.get(row);
            if (cached?.signature === signature) {
                cached.button.dataset.index = String(index);
                cached.button.id = optionId(index);
                cached.button.classList.toggle("is-selected", selected);
                cached.button.setAttribute("aria-selected", String(selected));
                container.appendChild(cached.node);
                return cached.button;
            }
            const wrap = swipe ? container.createDiv({ cls: "jp-swipe" }) : null;
            if (wrap) {
                const right = config.swipe.right;
                const left = config.swipe.left;
                if (right) { const bg = wrap.createDiv({ cls: `jp-swipe-bg is-right${right.tone ? ` is-${right.tone}` : ""}` }); if (right.icon) icon(bg.createSpan(), right.icon); bg.createSpan({ text: right.label }); }
                if (left) { const bg = wrap.createDiv({ cls: `jp-swipe-bg is-left${left.tone ? ` is-${left.tone}` : ""}` }); bg.createSpan({ text: left.label }); if (left.icon) icon(bg.createSpan(), left.icon); }
            }
            const el = (wrap || container).createEl("button", { cls: `${grid ? "jp-card" : "jp-row"}${selected ? " is-selected" : ""}`, attr: { type: "button", role: "option", tabindex: "-1", id: optionId(index), "aria-selected": String(selected), "data-index": String(index) } });
            if (grid) {
                const cover = coverEl(el, item);
                if (item.badge) {
                    const badge = cover.createSpan({ cls: "jp-badge", text: item.badge });
                    if (detail && item.badgeTone) badge.dataset.tone = item.badgeTone;
                }
                icon(cover.createSpan({ cls: "jp-check", attr: { "aria-hidden": "true" } }), "check");
                el.createDiv({ cls: "jp-name", text: item.title });
                gridCaption(el, item);
            } else {
                coverEl(el, item);
                const copy = el.createDiv({ cls: "jp-copy" });
                const name = copy.createDiv({ cls: "jp-name", text: item.title });
                const when = item.film?.coming || item.year;
                if (when) name.createEl("small", { text: String(when) });
                // Phones give the title the full width: the badge leads the detail line.
                const badgeInline = config.compact && item.badge;
                if (item.meta || badgeInline) {
                    const meta = copy.createDiv({ cls: "jp-meta" });
                    if (badgeInline) meta.createSpan({ cls: `jp-badge is-inline${item.badgeTone ? ` is-${item.badgeTone}` : ""}`, text: item.badge });
                    if (item.meta) meta.appendText(resultMeta(item.meta));
                }
                const trail = el.createDiv({ cls: "jp-trail", attr: { "aria-hidden": "true" } });
                if (item.badge && !badgeInline) trail.removeAttribute("aria-hidden");
                if (item.badge && !badgeInline) trail.createSpan({ cls: `jp-badge${item.badgeTone ? ` is-${item.badgeTone}` : ""}`, text: item.badge });
                icon(trail.createSpan({ cls: "jp-check" }), "check");
            }
            el.addEventListener("click", (event) => {
                if (!currentRow(el, row)) return;
                if (suppressClick.delete(el) && (event.detail || event.pointerType)) return;
                setActive(indexOf(el), false);
                pick(row);
            });
            // Desktop double-click adds. A second tap only toggles, so a stray
            // double-tap on a phone never writes.
            el.addEventListener("dblclick", (event) => {
                event.preventDefault();
                if (config.compact || touchInput || event.sourceCapabilities?.firesTouchEvents || !currentRow(el, row)) return;
                rememberSearch();
                config.onConfirm?.(row);
            });
            el.addEventListener("mousemove", () => { if (state.active !== indexOf(el)) setActive(indexOf(el), false); });
            el.addEventListener("contextmenu", (event) => { if (config.onLongPress && config.compact) event.preventDefault(); });
            if (config.compact && (config.swipe || config.onLongPress)) attachGestures(el, wrap, row);
            elementCache.set(row, { signature, node: wrap || el, button: el });
            return el;
        };

        let observer = null;
        let container = null;
        const appendChunk = () => {
            const end = Math.min(state.flat.length, state.rendered + CHUNK);
            for (let i = state.rendered; i < end; i += 1) {
                const entry = state.flat[i];
                if (entry.header != null) {
                    const header = container.createDiv({ cls: "jp-group" });
                    header.createSpan({ text: entry.header });
                    header.createEl("small", { text: String(entry.count) });
                    if (config.bookSearch) {
                        header.addClass("jp-book-source");
                        header.setAttribute("role", "heading");
                        header.setAttribute("aria-level", "3");
                    }
                } else renderItem(container, entry.row, entry.index);
            }
            state.rendered = end;
            results.querySelector(":scope > .jp-more")?.remove();
            const remoteMore = state.rendered >= state.flat.length && state.hasMore;
            if (state.rendered < state.flat.length || remoteMore) {
                const more = results.createDiv({ cls: `jp-more${remoteMore ? " is-remote" : ""}` });
                if (remoteMore) more.createDiv({ cls: "jp-busy" });
                observer?.disconnect();
                observer = new win.IntersectionObserver((entries) => {
                    if (!entries.some((entry) => entry.isIntersecting)) return;
                    if (state.rendered < state.flat.length) appendChunk(); else loadMore();
                }, { root: results, rootMargin: "600px" });
                observer.observe(more);
            }
        };

        const renderState = () => {
            const context = { lens: liveLens(), busy: state.busy, error: state.error, total: state.rows.length, clear: () => setLens({ tokens: [], text: Lens.parse(input.value, schema).text }), retry: () => { state.remoteKey = null; update(); } };
            const spec = config.empty?.(context) || { icon: "search", title: "No matches" };
            const box = results.createDiv({ cls: "jp-state" });
            icon(box.createDiv({ cls: "jp-state-icon" }), spec.icon || "search");
            box.createDiv({ cls: "jp-state-title", text: spec.title });
            if (spec.actions?.length) {
                const row = box.createDiv({ cls: "jp-state-actions" });
                spec.actions.forEach((action) => {
                    const button = row.createEl("button", { text: action.text, attr: { type: "button" } });
                    button.addEventListener("click", action.onClick);
                });
            }
        };

        const renderSkeleton = () => {
            const grid = state.view === "grid";
            const box = results.createDiv({ cls: `${grid ? "jp-grid" : "jp-list"} jp-skeleton`, attr: { "aria-busy": "true" } });
            const loadingName = box.createSpan({ cls: "library-visually-hidden", text: "Loading", attr: { id: `jp-loading-${Math.random().toString(36).slice(2, 8)}` } });
            box.setAttribute("aria-labelledby", loadingName.id);
            for (let i = 0; i < (grid ? 12 : 8); i += 1) {
                if (grid) { const card = box.createDiv({ cls: "jp-card" }); card.createDiv({ cls: "jp-cover" }); card.createDiv({ cls: "jp-bone is-title" }); card.createDiv({ cls: "jp-bone is-meta" }); }
                else { const row = box.createDiv({ cls: "jp-row" }); row.createDiv({ cls: "jp-cover" }); const copy = row.createDiv({ cls: "jp-copy" }); copy.createDiv({ cls: "jp-bone is-title" }); copy.createDiv({ cls: "jp-bone is-meta" }); }
            }
        };

        const renderResults = ({ keepScroll = false } = {}) => {
            interrupt();
            const focused = container?.contains(doc.activeElement);
            const scrollTop = results.scrollTop;
            observer?.disconnect();
            container = null;
            results.empty();
            state.flat = [];
            state.rendered = 0;
            const items = state.result?.items || [];
            root.toggleClass("has-one-match", items.length === 1);
            if (detail) {
                const count = items.length;
                const total = count ? count === 1 ? "1 " + config.singular : count + (state.hasMore ? "+" : "") + " matches" : "";
                facetsEl.querySelector(".jp-match-count")?.remove();
                sourceLine?.querySelector(".jp-match-count")?.remove();
                if (total) {
                    const line = config.compact && sourceLine ? sourceLine : facetsEl;
                    line.createSpan({ cls: "jp-match-count", text: total });
                    line.hidden = false;
                }
            }
            if (!items.length) {
                if (state.busy) renderSkeleton();
                else renderState();
                state.active = -1;
                schedulePreview();
                if (focused) input.focus({ preventScroll: true });
                return;
            }
            let index = 0;
            const grouped = state.result.groups.length > 1 || state.result.groups[0]?.[0];
            state.result.groups.forEach(([name, rows]) => {
                if (grouped) state.flat.push({ header: name, count: rows.length });
                rows.forEach((row) => state.flat.push({ row, index: index++ }));
            });
            container = results.createDiv({ cls: state.view === "grid" ? "jp-grid" : "jp-list", attr: {
                role: "listbox", tabindex: "0", "aria-label": config.resultsName || config.title,
                "aria-multiselectable": String(config.multi !== false)
            } });
            container.addEventListener("focus", () => {
                if (state.active < 0) setActive(Math.max(0, items.findIndex(row => config.isSelected?.(row))), false);
            });
            appendChunk();
            while (keepScroll && state.rendered < state.flat.length && container.scrollHeight < scrollTop + results.clientHeight) appendChunk();
            if (keepScroll) results.scrollTop = scrollTop;
            if (state.active >= index) state.active = index - 1;
            while (state.active >= 0 && state.rendered < state.flat.length && !container.querySelector(`[data-index="${state.active}"]`)) appendChunk();
            highlight();
            if (focused) container.focus({ preventScroll: true });
        };

        const itemEls = () => [...results.querySelectorAll("[data-index]")];
        const highlight = (scroll = false) => {
            schedulePreview();
            itemEls().forEach((el) => el.classList.toggle("is-active", Number(el.dataset.index) === state.active));
            const active = container?.querySelector(`[data-index="${state.active}"]`);
            if (active) container.setAttribute("aria-activedescendant", active.id);
            else container?.removeAttribute("aria-activedescendant");
            if (scroll) active?.scrollIntoView?.({ block: "nearest" });
        };
        const setActive = (index, scroll = true) => {
            const total = state.result?.items.length || 0;
            if (!total) return;
            state.active = Math.max(0, Math.min(total - 1, index));
            while (state.rendered < state.flat.length && !results.querySelector(`[data-index="${state.active}"]`)) appendChunk();
            highlight(scroll);
        };
        const columns = () => {
            if (state.view !== "grid") return 1;
            const cards = itemEls();
            if (cards.length < 2) return 1;
            const top = cards[0].offsetTop;
            const index = cards.findIndex((el) => el.offsetTop !== top);
            return index > 0 ? index : cards.length;
        };

        /* ---------------------------------------------- preview */
        // config.preview(row) → Promise<{ facts: [[label, value]], overview, people: [] }>
        let previewRow = null;
        let previewTimer = 0;
        const previewTokens = new Map();
        const retirePreview = box => {
            previewTokens.get(box)?.release?.();
            previewTokens.delete(box);
            box?.classList.remove("has-key-facts");
        };
        let closePeek;
        // Values may be text, { text, link } (a vault note: opens in a new tab, native page preview on hover),
        // { text, url } (an external page) or an array of either.
        let lastControls = null;
        const layoutPreview = () => previewTokens.get(aside)?.layout?.();
        const refreshPreview = () => {
            layoutPreview();
            if (!lastControls?.el.isConnected || !config.previewControls) return;
            lastControls.el.empty();
            config.previewControls(lastControls.row, lastControls.el);
        };
        const renderValue = (el, value) => {
            if (Array.isArray(value)) { value.forEach((entry, index) => { if (index) el.appendText(", "); renderValue(el, entry); }); return; }
            if (!value || typeof value !== "object") { el.appendText(String(value ?? "")); return; }
            if (value.link) {
                const a = el.createEl("a", { cls: "internal-link", text: value.text, attr: { href: value.link, "data-href": value.link } });
                a.addEventListener("click", (event) => { event.preventDefault(); config.app?.workspace.openLinkText(value.link, "", true); });
                a.addEventListener("mouseover", (event) => config.app?.workspace.trigger("hover-link", { event, source: "preview", hoverParent: root, targetEl: a, linktext: value.link }));
                return;
            }
            if (value.url) {
                const link = el.createEl("a", { cls: "external-link", text: value.text, attr: { href: value.url, target: "_blank", rel: "noopener" } });
                if (value.search === true && el.hasClass("jp-source-group")) {
                    const label = "Search " + value.text;
                    link.setAttribute("aria-label", label);
                    link.setAttribute("title", label);
                }
                return;
            }
            el.appendText(String(value.text ?? ""));
        };
        // Update the existing controls in place. A full refresh would replace
        // the compact preview trigger and lose its focus target on Close.
        const paintMovieYear = (row, item) => {
            const cached = elementCache.get(row);
            if (cached && results.contains(cached.button)) {
                const el = cached.button, grid = state.view === "grid";
                if (grid) {
                    el.querySelector(":scope > .jp-meta")?.remove();
                    gridCaption(el, item);
                } else {
                    const name = el.querySelector(".jp-name");
                    name.querySelector("small")?.remove();
                    if (item.year) name.createEl("small", { text: String(item.year) });
                }
                cached.signature = itemSignature(item, Boolean(config.compact && !grid && config.swipe));
            }
        };
        const syncMovieYear = (row, item) => {
            paintMovieYear(row, item);
            if (config.checkedPreview?.() !== row) return;
            // A refetch may have replaced the visible row during hydration.
            // Its own caption decides whether it matches the retained selection.
            for (const candidate of state.result?.items || []) {
                if (candidate !== row && candidate.id === row.id && config.isSelected?.(candidate)) {
                    paintMovieYear(candidate, config.item(candidate));
                }
            }
            const text = config.footer?.summary?.();
            if (!text) return;
            const show = summary.querySelector(".jp-show-detail");
            if (show) {
                show.firstElementChild.setText(text);
                show.setAttribute("aria-label", "Preview " + text.replace("\n", " · "));
            } else summary.querySelector(":scope > span:not(.jp-hint)")?.setText(text);
        };
        const renderPreviewInto = async (box, row, { actions = [], stepBody } = {}) => {
            // Details is a sibling step above the hidden picker. Its controls stay
            // mounted while only the read-only preview within it is hydrated.
            const owned = () => stepBody
                ? box.isConnected && stepBody.contains(box) && root.parentElement?.contains(stepBody)
                : root.contains(box);
            if (destroyed || !owned()) return;
            const compactPreview = Boolean(detail && box !== aside && config.compact);
            retirePreview(box);
            const token = {};
            previewTokens.set(box, token);
            box.scrollTop = 0;
            box.empty();
            let item = config.item(row);
            const head = box.createDiv({ cls: "jp-peek-head" });
            if (!detail || item.cover) coverEl(head.createDiv({ cls: "jp-peek-cover" }), item);
            const titles = head.createDiv({ cls: "jp-peek-titles" });
            const keyFacts = () => compactPreview || box === aside && !(config.mediaKind === "movie" && config.footer?.destination?.() === "Completed")
                && win.getComputedStyle(box).getPropertyValue("--detail-key-facts").trim() === "1";
            if (detail) {
                box.toggleClass("has-key-facts", keyFacts());
                detail.identity(titles, item, config.mediaKind, null, renderValue, false, compactPreview);
            }
            else {
                titles.createDiv({ cls: "jp-peek-title", text: item.title });
                const sub = [item.year, item.badge].filter(Boolean).join(" · ");
                if (sub) titles.createDiv({ cls: "jp-peek-sub", text: sub });
            }
            const body = detail ? box.createDiv({cls: "jp-peek-body"}) : null;
            // Desktop pane only: an owner may place native controls about this row under its title.
            if (box === aside && config.previewControls && (config.editPreview || config.isSelected?.(row))) {
                const el = box.createDiv({ cls: "jp-peek-controls" });
                lastControls = { row, el };
                config.previewControls(row, el);
            }
            const content = body || box.createDiv({ cls: "jp-peek-body" });
            if (item.film?.overview) content.createEl("p", {cls: "jp-peek-overview is-brief", text: item.film.overview});
            else {
                content.createDiv({ cls: "jp-bone is-title" });
                content.createDiv({ cls: "jp-bone is-meta" });
            }
            if (actions.length) {
                const bar = box.createDiv({ cls: "jp-peek-actions" });
                actions.forEach((action) => {
                    const button = bar.createEl("button", { cls: action.cta ? "mod-cta" : "", text: action.text, attr: { type: "button" } });
                    button.addEventListener("click", action.run);
                });
            }
            let details = null;
            const live = () => !destroyed && previewTokens.get(box) === token && owned();
            const movieSearch = config.id === "movie-add:tmdb";
            const guardMovie = movieSearch || (compactPreview && config.mediaKind === "movie");
            try { details = guardMovie ? await config.preview(row, live) : await config.preview(row); } catch (error) { details = null; }
            // Reading virtualizes a still-owned picker subtree. Hydrate it while
            // detached so reconnecting the same row cannot retain completed bones.
            // Disposal, replacement within this box and removed peek targets still cancel.
            if (!live()) return;
            if (movieSearch && details) {
                const previous = item;
                item = config.item(row);
                if (previous.year !== item.year) syncMovieYear(row, item);
            }
            if (detail) {
                if (details?.facts) details = { ...details, facts: details.facts.map(pair =>
                    pair && (pair[0] === "Status" || pair[0] === "In library")
                        ? [pair[0], displayStatus(pair[1], config.mediaKind)] : pair) };
                let wide, desktop;
                token.layout = () => {
                    const next = keyFacts();
                    const split = compactPreview || box === aside && win.getComputedStyle(box).getPropertyValue("--detail-sources").trim() === "1";
                    if (!live() || (wide === next && desktop === split)) return;
                    const scroller = stepBody || box;
                    const active = doc.activeElement;
                    const editing = stepBody ? !box.contains(active) : active?.closest(".jp-peek-controls");
                    const field = editing && scroller.contains(active) ? active : null;
                    const anchor = field || (stepBody?.scrollTop ? box.nextElementSibling : null);
                    const before = anchor?.getBoundingClientRect().top;
                    box.toggleClass("has-key-facts", next);
                    const rest = detail.identity(titles, item, config.mediaKind, details, renderValue, next, compactPreview);
                    const presentation = split ? {...details, desktopLinks: true, links: detail.previewLinks(config.mediaKind, row, item, details)} : details;
                    if (wide === undefined) token.release = detail.describe(content, presentation, item, config.mediaKind, rest, renderValue, win);
                    else detail.showFacts(content, presentation, config.mediaKind, rest, renderValue);
                    if (compactPreview && !details && !item.film && item.meta) {
                        content.prepend(content.createDiv({ cls: "jp-peek-empty", text: item.meta }));
                    }
                    wide = next;
                    desktop = split;
                    if (anchor && (!field || field === doc.activeElement)) scroller.scrollTop += anchor.getBoundingClientRect().top - before;
                };
                token.layout();
                return;
            }
            content.empty();
            if (!details) { if (item.meta) content.createDiv({ cls: "jp-peek-empty", text: item.meta }); return; }
            if (details.title) head.querySelector(".jp-peek-title")?.setText(details.title);
            if (details.meta) content.createDiv({ cls: "jp-peek-meta", text: details.meta });
            const facts = (details.facts || []).filter((fact) => fact && (Array.isArray(fact[1]) ? fact[1].length : fact[1]));
            if (facts.length) {
                const list = content.createDiv({ cls: "jp-peek-facts" });
                facts.forEach(([label, value]) => {
                    const fact = list.createDiv({ cls: "jp-peek-fact" });
                    fact.createSpan({ text: label });
                    const rich = Array.isArray(value) || (value && typeof value === "object");
                    if (rich) fact.addClass("is-rich");
                    renderValue(fact.createSpan(), value);
                });
            }
            if (details.overview) { const p = content.createEl("p", { cls: "jp-peek-overview", text: details.overview }); if (box === aside) { p.addClass("is-clamped"); p.addEventListener("click", () => p.toggleClass("is-clamped", !p.hasClass("is-clamped"))); } }
            if (details.people?.length) renderValue(content.createDiv({ cls: "jp-peek-people" }), details.people.slice(0, 8));
            if (details.links?.length) { const links = content.createDiv({ cls: "jp-peek-links" }); details.links.forEach((link) => renderValue(links, link)); }
        };
        // An owner may take over the details pane (a builder, a form) and later give it back.
        let asideRender = null;
        const setAside = (render) => {
            if (!aside) return false;
            win.clearTimeout(previewTimer);
            retirePreview(aside);
            asideRender = render || null;
            previewRow = null;
            lastControls = null;
            aside.empty();
            aside.toggleClass("is-owned", Boolean(asideRender));
            if (asideRender) asideRender(aside); else schedulePreview();
            return true;
        };
        const schedulePreview = () => {
            if (destroyed || !aside || asideRender) return;
            win.clearTimeout(previewTimer);
            // The selection owns the editor even when filtering hides its row.
            // Passive focus may move the highlight without moving a draft.
            const checked = config.checkedPreview?.();
            const items = state.result?.items || [];
            const row = checked || items[state.active] || items[0] || null;
            const editable = Boolean(row && config.previewControls && (config.editPreview || checked));
            aside.toggleClass("has-draft", Boolean(checked));
            const outside = checked && !items.some(entry => entry === checked || config.isSelected?.(entry));
            const outsideLabel = () => {
                const current = aside.querySelector(".jp-outside");
                if (!outside) current?.remove();
                else if (!current && aside.firstChild) {
                    const note = aside.createDiv({cls: "jp-outside", text: "Outside results"});
                    aside.prepend(note);
                }
            };
            outsideLabel();
            if (row === previewRow && aside.childElementCount && editable === Boolean(lastControls)) return;
            const show = () => {
                if (destroyed || asideRender) return;
                previewRow = row;
                lastControls = null;
                if (!row) { retirePreview(aside); aside.empty(); return; }
                renderPreviewInto(aside, row);
                outsideLabel();
            };
            // Change editor and owner in one turn. Only read-only hover is delayed.
            if (checked || lastControls || !row) show();
            else previewTimer = win.setTimeout(show, 140);
        };
        // Phones: press-and-hold opens the same preview as a card over the list.
        const peek = (row) => {
            if (destroyed) return;
            closePeek?.();
            const origin = doc.activeElement;
            const layer = root.createDiv({ cls: "jp-peek", attr: { role: "dialog", "aria-modal": "true" } });
            const card = layer.createDiv({ cls: "jp-peek-card" });
            const close = () => {
                if (closePeek !== close) return;
                retirePreview(card);
                closePeek = null;
                layer.remove();
                if (!destroyed && origin?.isConnected && root.contains(origin)) origin.focus({preventScroll: true});
            };
            closePeek = close;
            const selected = Boolean(config.isSelected?.(row));
            renderPreviewInto(card, row, {
                actions: [
                    { text: "Close", run: close },
                    { text: selected ? "Deselect" : "Select", cta: !selected, run: () => { close(); pick(row); } }
                ]
            });

            card.querySelector(".jp-peek-actions button")?.focus({preventScroll: true});
            layer.addEventListener("keydown", event => {
                if (event.key === "Escape" && !event.isComposing) {event.preventDefault(); event.stopPropagation(); close();}
                if (event.key !== "Tab") return;
                const targets = [...card.querySelectorAll("button:not([disabled]),a[href],summary")].filter(el => !el.hidden && el.getClientRects().length);
                if (!targets.length) return;
                const last = targets[targets.length - 1];
                if (event.shiftKey && event.target === targets[0]) {event.preventDefault(); last.focus();}
                else if (!event.shiftKey && event.target === last) {event.preventDefault(); targets[0].focus();}
            });
            const peekTitle = layer.querySelector(".jp-peek-title");
            if (peekTitle) { peekTitle.id = `jp-peek-${Math.random().toString(36).slice(2, 8)}`; layer.setAttribute("aria-labelledby", peekTitle.id); }
            layer.addEventListener("click", (event) => { if (event.target === layer) close(); });
        };
        if (config.preview && !config.onLongPress) config.onLongPress = peek;

        /* ---------------------------------------------- footer */
        const renderFooter = ({ submitting = false } = {}) => {
            const footer = config.footer || {};
            foot.classList.toggle("is-post-save-idle", Boolean(footer.postSaveIdle?.()));
            // The saved-count button owns its short visual confirmation. Routine
            // search/layout redraws must not destroy it, cancel its animation or
            // leave the menu pointing at entries from an earlier render.
            const {added, label} = savedCount();
            if (!added.length || savedCountLink?.parentElement !== summary || label !== savedCountText || added.length !== savedCountEntries.length) {
                savedCountLink?.remove();
                savedCountLink = null;
            }
            savedCountText = label;
            savedCountEntries = added;
            for (const child of [...summary.childNodes]) if (child !== savedCountLink) child.remove();
            const beforeCount = el => {
                if (savedCountLink) summary.insertBefore(el, savedCountLink);
            };
            const text = footer.summary?.() || "";
            const checked = config.checkedPreview?.();
            if (text && checked && detail && config.preview && !aside?.offsetWidth && !(config.compact && footer.isBatch?.())) {
                const show = summary.createEl("button", {cls: "jp-show-detail", attr: {type: "button", "aria-label": "Preview " + text.replace("\n", " · ")}});
                show.createSpan({text});
                icon(show.createSpan({attr: {"aria-hidden":"true"}}), "chevron-right");
                show.addEventListener("click", () => { if (show.isConnected && config.checkedPreview?.() === checked) peek(checked); });
                beforeCount(show);
            } else if (text) beforeCount(summary.createSpan({ text }));
            if (added.length && !savedCountLink) {
                const link = summary.createEl("button", { cls: "jp-link", text: label, attr: { type: "button" } });
                savedCountLink = link;
                link.addEventListener("click", () => {
                    if (savedReceiptTarget() !== link) return;
                    const menu = new Menu();
                    savedCountEntries.forEach((entry) => menu.addItem((item) => item.setTitle(entry.title).setIcon("file-text").onClick(entry.onOpen)));
                    const rect = link.getBoundingClientRect();
                    menu.showAtPosition({ x: rect.left, y: rect.top - 8 }, doc);
                });
            }
            if (!text && !added.length && !config.compact) {
                const hint = summary.createSpan({ cls: "jp-hint" });
                hint.createEl("kbd", { text: "↑↓" });
                hint.append(" move · ");
                hint.createEl("kbd", { text: "↵" });
                hint.append(" pick · ");
                hint.createEl("kbd", { text: "⌘↵" });
                hint.append(" add");
            }
            const key = footer.destinations?.join("\n");
            if (destinationKey !== key) {
                destinationKey = key;
                const focused = destinationSeg?.contains(doc.activeElement) || destinationChoice === doc.activeElement;
                destinationSeg?.remove();
                destinationChoice?.remove();
                destinationChoice = destinationSeg = null;
                if (footer.destinations?.length && !footer.lockDestination) {
                    destinationSeg = actions.createDiv({ cls: `jp-seg${footer.destinations.length > 4 ? " has-many-destinations" : ""}`, attr: { role: "group" } });
                    const destinationName = destinationSeg.createSpan({ cls: "library-visually-hidden", text: "Add to", attr: { id: `jp-destination-${Math.random().toString(36).slice(2, 8)}` } });
                    destinationSeg.setAttribute("aria-labelledby", destinationName.id);
                    const chooseDestination = destination => {
                        if (destroyed || !footer.destinations.includes(destination)) return;
                        footer.onDestination?.(destination);
                        renderFooter();
                    };
                    if (detail) {
                        destinationChoice = doc.createElement("select");
                        destinationChoice.className = "dropdown jp-destination";
                        destinationChoice.setAttribute("aria-labelledby", destinationName.id);
                        destinationChoice.addEventListener("change", (event) => {
                            if (event.currentTarget !== destinationChoice) return;
                            const value = destinationChoice.value;
                            if (!destroyed && root.isConnected && root.contains(destinationChoice)
                                && !destinationChoice.disabled && !destinationChoice.closest("[hidden], [inert]")
                                && doc.defaultView?.getComputedStyle(destinationChoice).display !== "none"
                                && footer.destinations.includes(value)) chooseDestination(value);
                        });
                    }
                    footer.destinations.forEach((destination) => {
                        const label = config.mediaKind ? displayStatus(destination, config.mediaKind) : destination;
                        destinationChoice?.createEl("option", { text: label, attr: { value: destination } });
                        const button = destinationSeg.createEl("button", { text: label, attr: { type: "button", "data-value": destination } });
                        button.addEventListener("click", () => {
                            if (destinationSeg?.contains(button)) chooseDestination(destination);
                        });
                    });
                    actions.prepend(destinationSeg);
                    if (focused) input.focus({preventScroll: true});
                }
            }
            if (!primary) {
                primary = actions.createEl("button", { cls: "mod-cta", attr: { type: "button" } });
                primary.addEventListener("click", () => { if (!primary.disabled) footer.onPrimary?.(); });
            }
            destinationSeg?.querySelectorAll("button").forEach((button) => button.setAttribute("aria-pressed", String(button.dataset.value === footer.destination?.())));
            if (destinationChoice) {
                if (!destinationChoice.parentElement) destinationSeg.after(destinationChoice);
                destinationChoice.value = footer.destination?.() || "";
            }
            const secondarySpec = footer.secondary?.() || null;
            if (secondarySpec && !secondary) {
                secondary = doc.createElement("button");
                secondary.type = "button";
                secondary.className = "jp-secondary";
                secondary.addEventListener("click", () => { if (!secondary.disabled) footer.secondary?.()?.run?.(); });
                actions.insertBefore(secondary, primary);
            }
            if (secondary) {
                secondary.hidden = !secondarySpec;
                if (secondarySpec) {
                    const manual = detail && secondarySpec.text === "Add without lookup";
                    if (manual && secondary.parentElement !== manualActions) {
                        secondary.empty();
                        secondary.setAttribute("aria-label", secondarySpec.text);
                        icon(secondary.createSpan({ cls: "jp-manual-icon", attr: { "aria-hidden": "true" } }), "pen-line");
                        secondary.createSpan({ cls: "jp-manual-label" });
                        manualActions = head.createDiv({ cls: "jp-actions jp-manual-actions" });
                        manualActions.append(secondary);
                    } else if (!manual) {
                        if (secondary.parentElement !== actions) actions.insertBefore(secondary, primary);
                        manualActions?.remove();
                        manualActions = null;
                        secondary.removeAttribute("aria-label");
                        secondary.textContent = secondarySpec.text;
                    }
                    if (manual) secondary.querySelector(".jp-manual-label").textContent = config.compact ? "Manual" : secondarySpec.text;
                    secondary.disabled = secondarySpec.enabled === false;
                }
            }
            primary.textContent = footer.primaryText?.() || "Add";
            const disabled = footer.primaryEnabled ? !footer.primaryEnabled() : false;
            // Transfer focus before disabling Add. The browser keeps its keyboard
            // or pointer modality, and a later receipt never steals focus.
            if (submitting && disabled && config.compact && detail && doc.activeElement === primary
                && !root.closest("[hidden],[inert]")) {
                container?.focus({ preventScroll: true });
            }
            primary.disabled = disabled;
        };

        /* ---------------------------------------------- update loop */
        let remoteTimer = null;
        const runRemote = (lens) => {
            const remote = config.remote;
            if (!remote) return;
            const key = remote.key(lens);
            if (key === state.remoteKey) return;
            const requestId = ++state.requestId;
            state.remoteKey = key;
            win.clearTimeout(remoteTimer);
            if (key == null) { state.rows = []; state.prepared = null; state.busy = false; state.error = null; state.hasMore = false; compute(); return; }
            state.busy = true;
            state.error = null;
            renderBusy();
            remoteTimer = win.setTimeout(async () => {
                /* cached requests resolve without the typing delay */
                try {
                    const rows = await remote.fetch(lens, 1);
                    if (requestId !== state.requestId) return;
                    state.rows = rows || [];
                    state.page = 1;
                    state.hasMore = Boolean(remote.pageSize && state.rows.length >= remote.pageSize);
                } catch (error) {
                    if (requestId !== state.requestId) return;
                    state.rows = [];
                    state.error = error;
                } finally {
                    if (requestId === state.requestId) {
                        state.busy = false;
                        state.prepared = null;
                        compute();
                    }
                }
            }, remote.cached?.(lens) ? 0 : (remote.delay ?? 280));
        };

        // Next remote page, appended in place when the list's end scrolls in.
        const loadMore = async () => {
            const remote = config.remote;
            if (!remote || !state.hasMore || state.loadingMore || state.busy) return;
            state.loadingMore = true;
            const requestId = state.requestId;
            const lens = liveLens();
            try {
                const rows = (await remote.fetch(lens, state.page + 1)) || [];
                if (requestId !== state.requestId) return;
                const idOf = remote.rowKey || ((row) => row.id);
                const seen = new Set(state.rows.map(idOf));
                const fresh = rows.filter((row) => !seen.has(idOf(row)));
                state.page += 1;
                state.hasMore = rows.length >= remote.pageSize && fresh.length > 0;
                if (fresh.length) {
                    state.rows = [...state.rows, ...fresh];
                    state.prepared = null;
                    compute({ keepScroll: true });
                }
            } catch (error) {
                state.hasMore = false;
            } finally {
                state.loadingMore = false;
            }
        };

        // A remote source's first rows are in flight: lay out as if they were here, so their arrival doesn't shift the sheet.
        const awaiting = () => Boolean(config.remote && state.busy && !state.rows.length);

        const renderBusy = () => {
            root.toggleClass("is-busy", Boolean(state.busy && state.result?.items.length));
            field.querySelector(".jp-busy")?.remove();
            if (state.busy) field.insertBefore(doc.createElement("span"), suggestEl).className = "jp-busy";
        };

        // A filter chip shares the field on phones. Keep the full source hint for a wider layout
        // without querying the source or disturbing the user's selection when the pane resizes.
        let sourceHint = "Search";
        const renderHint = () => {
            input.placeholder = detail && config.compact && state.lens.tokens.length ? "Search" : sourceHint;
        };

        const compute = ({ keepScroll = false } = {}) => {
            if (destroyed) return;
            const lens = liveLens();
            if (config.bookSearch) {
                // Preserve provider order and the row indices used by preview and selection.
                const groups = state.rows.length ? [["Open Library", state.rows]] : [];
                state.result = { items: state.rows, groups, facets: {}, total: state.rows.length };
            } else {
                if (!state.prepared) state.prepared = Lens.prepare(state.rows, resultsSchema);
                const facetKeys = [...(config.facets || []), ...(config.flags || [])];
                // Remote rows already answer the text; filter them by tokens only.
                const filterLens = config.remote ? { ...lens, text: "" } : lens;
                state.result = Lens.run(state.rows, filterLens, resultsSchema, { prepared: state.prepared, facets: facetKeys });
            }
            // Recently added also uses an empty sort key. An explicit choice supplies a direction.
            if (config.mediaKind && config.scope === "local" && !config.remote && !lens.sort && !lens.direction && !lens.group && lens.text) {
                const query = Lens.fold(lens.text);
                const title = schema.sorts.find(sort => sort.key === "title")?.get;
                if (query && title && state.result.items.length > 1) {
                    // Keep every admitted row and its relative order within each partition, including remakes.
                    const exact = [], rest = [];
                    for (const row of state.result.items) (Lens.fold(title(row)) === query ? exact : rest).push(row);
                    if (exact.length && rest.length) {
                        // Keyboard selection uses items, while the rendered list uses groups.
                        const items = exact.concat(rest);
                        state.result = { ...state.result, items, groups: [["", items]] };
                    }
                }
            }
            state.allFacets = state.result.facets;
            root.toggleClass("has-results", state.rows.length > 0 || awaiting());
            sourceHint = config.placeholder?.(lens) || "Search";
            renderHint();
            renderBusy();
            renderTokens();
            renderFacets();
            renderResults({ keepScroll });
            renderFooter();
            if (state.startersOpen) renderSuggestions();
            config.onLensChange?.(lens);
        };

        const update = () => {
            state.active = -1;
            if (config.remote) runRemote(liveLens());
            compute();
        };

        /* ---------------------------------------------- keyboard */
        input.addEventListener("input", () => {
            state.startersOpen = false;
            if (/\s$/u.test(input.value) && commitTyped()) { /* token committed */ }
            state.suggestActive = 0;
            update();
            renderSuggestions();
        });
        // A note's genre link already supplies the filter. Keep its matches visible
        // on automatic focus, including the title-menu correction after open.
        const browseGenre = config.mediaKind === "movie" && config.lens?.tokens?.some(token => token.key === "genre");
        let restoringFocus = false;
        input.addEventListener("focus", () => renderSuggestions({ starters: !restoringFocus }));
        if (browseGenre) input.addEventListener("click", () => {
            if (suggestEl.hidden && !input.value) renderSuggestions({ starters: true });
        });
        // Links and lists are intents, not search text: hand them to the sheet.
        input.addEventListener("paste", (event) => {
            const text = event.clipboardData?.getData("text/plain") || "";
            if (!config.onPaste || !text.trim()) return;
            const trimmed = text.trim();
            const intent = /\n\s*\S/u.test(trimmed) || /^(https?:\/\/|www\.)/iu.test(trimmed) || /^(97[89])?\d{9}[\dX]$/iu.test(trimmed.replace(/[-\s]/gu, ""));
            if (!intent) return;
            event.preventDefault();
            config.onPaste(text);
        });
        input.addEventListener("blur", () => win.setTimeout(() => {
            if (doc.activeElement !== input) { suggestEl.hidden = true; state.startersOpen = false; }
        }, 120));
        const dismissSuggestions = () => {
            if (destroyed || doc.activeElement !== input || suggestEl.hidden || !state.suggestions.length) return false;
            state.startersOpen = false;
            suggestEl.hidden = true;
            return true;
        };
        input.addEventListener("keydown", (event) => {
            if (event.isComposing) return;
            const suggesting = !suggestEl.hidden && state.suggestions.length;
            if (suggesting && (event.key === "ArrowDown" || event.key === "ArrowUp")) {
                event.preventDefault();
                state.suggestActive = (state.suggestActive + (event.key === "ArrowDown" ? 1 : -1) + state.suggestions.length) % state.suggestions.length;
                renderSuggestions();
                return;
            }
            if (suggesting && (event.key === "Tab" || (event.key === "Enter" && !(event.metaKey || event.ctrlKey)))) {
                event.preventDefault();
                acceptSuggestion(state.suggestActive);
                return;
            }
            if (event.key === "Escape" && dismissSuggestions()) {
                event.preventDefault();
                event.stopPropagation();
                return;
            }
            if (event.key === "Backspace" && input.selectionStart === 0 && input.selectionEnd === 0 && state.lens.tokens.length) {
                event.preventDefault();
                state.lens = Lens.removeToken(state.lens, state.lens.tokens.length - 1);
                update();
                return;
            }
            if (event.key === "ArrowDown") { event.preventDefault(); setActive(state.active + 1); container?.focus({ preventScroll: true }); return; }
            if (event.key === "Enter" && !(event.metaKey || event.ctrlKey)) {
                event.preventDefault();
                commitTyped();
                if (config.compact) input.blur();
                if (config.remote) { state.remoteKey = null; update(); }
                else update();
                if (state.result?.items.length === 1) pick(state.result.items[0]);
            }
        });
        // Dragging the results puts the keyboard away, including after narrowing.
        results.addEventListener("touchstart", () => { if (config.compact && doc.activeElement === input) input.blur(); }, { passive: true });
        results.addEventListener("keydown", (event) => {
            const total = state.result?.items.length || 0;
            if (!total) return;
            const step = columns();
            if (event.key === "ArrowDown") { event.preventDefault(); setActive(state.active + step); }
            else if (event.key === "ArrowUp") {
                event.preventDefault();
                if (state.active - step < 0) { state.active = -1; highlight(); input.focus(); }
                else setActive(state.active - step);
            } else if (state.view === "grid" && event.key === "ArrowRight") { event.preventDefault(); setActive(state.active + 1); }
            else if (state.view === "grid" && event.key === "ArrowLeft") { event.preventDefault(); setActive(state.active - 1); }
            else if ((event.key === "Enter" || event.key === " ") && !(event.metaKey || event.ctrlKey) && state.active >= 0) {
                event.preventDefault();
                pick(state.result.items[state.active]);
            } else if (event.key.length === 1 && !event.metaKey && !event.ctrlKey && !event.altKey) {
                input.focus();
            }
        });
        const onGlobalKey = (event) => {
            if ((event.metaKey || event.ctrlKey) && event.key === "Enter") {
                event.preventDefault();
                if (primary && !primary.disabled) config.footer?.onPrimary?.();
            } else if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "f") {
                event.preventDefault();
                input.focus();
                input.select();
            }
        };
        root.addEventListener("keydown", onGlobalKey);

        /* ---------------------------------------------- layout */
        // The modal can cross both the phone and the separate preview breakpoints
        // without a new search. Reuse the mounted source, selection and drafts.
        const changeLayout = compact => {
            config.compact = compact;
            if (detail) renderTool();
            root.toggleClass("is-compact", compact);
            renderHint();
            if (!compact && config.preview && !aside) {
                aside = main.createDiv({ cls: "jp-aside", attr: { "aria-live": "polite" } });
                root.addClass("has-preview");
            }
            if (aside) aside.hidden = compact;
            if (!compact) {
                if (sourceLine) {
                    bar.prepend(sources);
                    sourceLine.remove();
                }
                if (detail) root.insertBefore(facetsEl, main);
                // Moving the already placed Sort button on widening drops keyboard focus.
                if (sortButton.parentElement !== bar || viewSeg.parentElement !== bar ||
                    sortButton.nextElementSibling !== viewSeg || viewSeg.nextElementSibling) {
                    bar.append(sortButton, viewSeg);
                }
            }
            state.view = readPrefs(viewPrefId()).view || (compact ? "list" : config.wideView || config.view || "grid");
            viewButtons.forEach(([key, b]) => b.setAttribute("aria-pressed", String(key === state.view)));
            renderFacets();
            renderResults({ keepScroll: true });
        };

        /* ---------------------------------------------- controller */
        update();
        // Inline (in a note): never steal focus from the page on render.
        if (!config.compact && !config.inline) {
            // Obsidian may choose the first title-menu tab stop after onOpen.
            // Never override a deliberate move, including an early Shift-Tab.
            const opening = new win.AbortController();
            const cancel = () => opening.abort();
            for (const event of ["pointerdown", "keydown"]) root.addEventListener(event, cancel, {capture: true, signal: opening.signal});
            const focusSearch = options => {
                restoringFocus = !!browseGenre;
                try { input.focus(options); } finally { restoringFocus = false; }
            };
            focusSearch();
            [30, 120].forEach((delay) => win.setTimeout(() => {
                if (!opening.signal.aborted && !destroyed && !config.compact && input.isConnected && !root.hidden
                    && (doc.activeElement === doc.body || doc.activeElement === titleEl)) {
                    focusSearch({ preventScroll: true });
                    if (!browseGenre && doc.activeElement === input && !state.suggestions.length && !input.value) renderSuggestions({ starters: true });
                }
                if (delay === 120) cancel();
            }, delay));
        }

        return {
            root,
            input,
            get lens() { return liveLens(); },
            get searchRevision() { return state.requestId; },
            get items() { return state.result?.items || []; },
            setRows(rows) {
                state.rows = rows || [];
                state.prepared = null;
                compute({ keepScroll: config.compact && Boolean(config.mediaKind) });
            },
            refresh() { compute({ keepScroll: true }); },
            invalidateStatus() { state.prepared = null; },
            refreshFooter: renderFooter,
            savedReceiptTarget,
            dismissSuggestions,
            changeLayout,
            refreshPreview, layoutPreview,
            setAside,
            get hasAside() { return Boolean(aside && aside.offsetWidth > 0); },
            /** Show exactly these rows (a resolved link) until the lens changes. */
            pin(rows, { text = "", error = null } = {}) {
                win.clearTimeout(remoteTimer);
                state.error = error;
                input.value = text;
                state.lens = { ...state.lens, tokens: [] };
                state.rows = rows || [];
                state.prepared = null;
                state.hasMore = false;
                state.busy = false;
                state.remoteKey = config.remote ? config.remote.key(liveLens()) : null;
                state.requestId += 1;
                compute();
            },
            peek,
            mountStepPreview(body, row) {
                const box = body.createDiv({ cls: "jp-step-preview" });
                renderPreviewInto(box, row, { stepBody: body });
                return () => retirePreview(box);
            },
            askName,
            dismissPreview() { if (!closePeek) return false; closePeek(); return true; },
            get rows() { return state.rows; },
            reload() { state.remoteKey = null; update(); },
            setLens,
            focus() { input.focus(); },
            destroy() {
                destroyed = true;
                closePeek?.();
                for (const box of previewTokens.keys()) retirePreview(box);
                interrupt();
                win.removeEventListener("blur", interrupt);
                observer?.disconnect();
                win.clearTimeout(remoteTimer);
                win.clearTimeout(previewTimer);
                root.remove();
            }
        };
    };

    /**
     * openSheet(app, spec) — a complete add sheet around mount(): selection,
     * destination, commit, the "added" list and source switching. Media
     * adapters (TV, books, games) supply only data and a commit function.
     *
     * spec: {
     *   obsidian, Lens, id, title, noun: ["show", "shows"], icon, titleMenu,
     *   sources: { [key]: { label, schema, facets, flags, rows?() , remote?, placeholder, item(row), empty?(ctx), lens? } },
     *   source, keyOf(row), multi (default true),
     *   destinations: [..], destination, lockDestination,
     *   canPick?(row) → true | "reason", primaryText?(count, destination),
     *   commit(rows, destination, sheet) → Promise<{ files: [TFile], failures: [] }>
     * }
     */
    /**
     * showStep(host, spec) — a full-sheet step in the picker's language (the
     * details/rating screens after a pick). Returns { root, body, setPrimary, close }.
     * spec: { obsidian, compact, title, subtitle, render(body, api), primaryText,
     *         onPrimary(), secondaryText, onSecondary(), backText, backHidden, onBack() }
     */
    const showStep = (host, spec) => {
        const obsidian = spec.obsidian || globalThis.__JackObsidian || require("obsidian");
        const { setIcon } = obsidian;
        const doc = host.ownerDocument || document;
        ensureStyles(doc);
        const root = host.createDiv({ cls: `jp library-ui jp-step${spec.compact ? " is-compact" : ""}` });
        const head = root.createDiv({ cls: "jp-head" });
        if (spec.onBack) {

            const back = head.createEl("button", { cls: "jp-back", attr: { type: "button" } });
            setIcon(back.createSpan({ cls: "library-picker-icon", attr: { "aria-hidden": "true" } }), "chevron-left");
            back.createSpan({ cls: spec.backHidden ? "library-visually-hidden" : "", text: spec.backText || "Back" });
            back.addEventListener("click", () => spec.onBack());
        }
        const titles = head.createDiv({ cls: "jp-step-titles" });
        titles.createEl("h2", { cls: "jp-title", text: spec.title });
        if (spec.subtitle) titles.createSpan({ cls: "jp-count", text: spec.subtitle });
        const body = root.createDiv({ cls: "jp-step-body" });
        const foot = root.createDiv({ cls: "jp-foot" });
        foot.createDiv({ cls: "jp-summary" });
        const actions = foot.createDiv({ cls: "jp-actions" });
        let secondary = null;
        if (spec.secondaryText) {
            secondary = actions.createEl("button", { cls: "jp-secondary", text: spec.secondaryText, attr: { type: "button" } });
            secondary.addEventListener("click", () => spec.onSecondary?.());
        }
        const primary = actions.createEl("button", { cls: "mod-cta", text: spec.primaryText || "Done", attr: { type: "button" } });
        primary.addEventListener("click", () => { if (!primary.disabled) spec.onPrimary?.(); });
        root.addEventListener("keydown", (event) => {
            if ((event.metaKey || event.ctrlKey) && event.key === "Enter") { event.preventDefault(); if (!primary.disabled) spec.onPrimary?.(); }
        });
        const api = {
            root, body, primary,
            setPrimary(text, enabled = true) { if (text) primary.textContent = text; primary.disabled = !enabled; },
            close() { api.releasePreview?.(); root.remove(); }
        };
        spec.render?.(body, api);
        return api;
    };

    /* Form pieces for steps: quiet labels, chips, segmented, toggles, text. */
    const form = (obsidian = globalThis.__JackObsidian || require("obsidian")) => {
        const { setIcon } = obsidian;
        const section = (parent, label, aside = "") => {
            const el = parent.createDiv({ cls: "jp-form-section" });
            if (label) {
                const head = el.createDiv({ cls: "jp-form-label" });
                head.createSpan({ text: label });
                if (aside) head.createEl("small", { text: aside });
            }
            return el;
        };
        /** options: [{ value, label, tone }]; multi → value is an array. */
        const chips = (parent, options, value, onChange, { multi = false, grid = false } = {}) => {
            const box = parent.createDiv({ cls: `jp-choice${grid ? " is-grid" : ""}`, attr: { role: multi ? "group" : "radiogroup" } });
            let current = multi ? [...(value || [])] : value;
            const buttons = options.map((option) => {
                const button = box.createEl("button", { cls: "jp-chip", text: option.label, attr: { type: "button", role: multi ? "checkbox" : "radio" } });
                button.addEventListener("click", () => {
                    if (multi) current = current.includes(option.value) ? current.filter((entry) => entry !== option.value) : [...current, option.value];
                    else current = current === option.value ? current : option.value;
                    sync();
                    onChange(current);
                });
                return [option, button];
            });
            const sync = () => buttons.forEach(([option, button]) => {
                const on = multi ? current.includes(option.value) : current === option.value;
                button.toggleClass("is-active", on);
                button.setAttribute("aria-checked", String(on));
            });
            sync();
            return { el: box, set(next) { current = multi ? [...next] : next; sync(); } };
        };
        const toggle = (parent, label, value, onChange) => {
            const row = parent.createEl("label", { cls: "jp-toggle" });
            row.createSpan({ text: label });
            const wrap = row.createDiv({ cls: `checkbox-container${value ? " is-enabled" : ""}` });
            const box = wrap.createEl("input", { attr: { type: "checkbox" } });
            box.checked = Boolean(value);
            const flip = (event) => { event.preventDefault(); box.checked = !box.checked; wrap.toggleClass("is-enabled", box.checked); onChange(box.checked); };
            wrap.addEventListener("click", flip);
            return box;
        };
        const text = (parent, { placeholder = "", value = "", rows = 3, onInput }) => {
            const area = parent.createEl("textarea", { cls: "jp-textarea", attr: { rows: String(rows), placeholder } });
            area.value = value;
            area.addEventListener("input", () => onInput?.(area.value));
            return area;
        };
        /** A searchable single-choice list (theaters, playlists). */
        const pickList = (parent, { items, value, onChange, placeholder = "Search", empty = "Nothing here" }) => {
            const wrap = parent.createDiv({ cls: "jp-picklist" });
            const searchName = wrap.createSpan({ cls: "library-visually-hidden", text: placeholder, attr: { id: `jp-picklist-${Math.random().toString(36).slice(2, 8)}` } });
            const search = wrap.createEl("input", { cls: "jp-picklist-search", attr: { type: "text", placeholder, "aria-labelledby": searchName.id } });
            const list = wrap.createDiv({ cls: "jp-picklist-list", attr: { role: "listbox" } });
            let current = value;
            const draw = () => {
                list.empty();
                const query = search.value.trim().toLowerCase();
                const shown = items.filter((item) => !query || item.label.toLowerCase().includes(query));
                if (!shown.length) list.createDiv({ cls: "jp-picklist-empty", text: empty });
                shown.forEach((item) => {
                    const on = item.value === current;
                    const row = list.createEl("button", { cls: `jp-picklist-row${on ? " is-selected" : ""}`, attr: { type: "button", role: "option", "aria-selected": String(on) } });
                    row.createSpan({ text: item.label });
                    const check = row.createSpan({ cls: "jp-picklist-check" });
                    if (on) setIcon(check, "check");
                    row.addEventListener("click", () => { current = item.value; onChange(current); draw(); });
                });
            };
            search.addEventListener("input", draw);
            draw();
            return wrap;
        };
        return { section, chips, toggle, text, pickList };
    };

    const openSheet = (appRef, spec) => {
        const obsidian = spec.obsidian || globalThis.__JackObsidian || require("obsidian");
        const { Notice } = obsidian;
        const Modal = obsidian.mobileSheet?.Modal || obsidian.Modal;
        const mediaKind = /^(movie|tv|book|game)-add$/u.test(spec.id) ? spec.id.split("-")[0] : null;
        const statusLabel = value => mediaKind ? displayStatus(value, mediaKind) : value;
        const multiFor = (source) => (typeof spec.multi === "function" ? spec.multi(source) : spec.multi !== false);
        const [one, many] = spec.noun || ["item", "items"];

        class JackPickerSheet extends Modal {
            constructor(app) {
                super(app);
                // Obsidian handles modal Escape before the input sees keydown.
                // A matching binding in the child scope can shadow the modal's own
                // Escape even when it returns true. Handle exactly one layer here.
                if (this.scope && typeof obsidian.Scope === "function") {
                    this.scope = new obsidian.Scope(this.scope);
                    this.scope.register([], "Escape", event => {
                        if (event.isComposing || event.repeat || event.defaultPrevented || !this.modalEl.isConnected || this.modalEl.closest("[inert]")) return true;
                        event.preventDefault();
                        event.stopPropagation();
                        if (this.step) this.step.root.querySelector(".jp-back")?.click();
                        else if (!this.picker?.dismissPreview?.() && !this.picker?.dismissSuggestions?.()) this.close();
                        return false;
                    });
                }
                this.selected = new Map();
                this.added = [];
                this.hasSaved = false;
                this.edits = new Map();
                this.receipts = new Map();
                this.savedResults = new Map();
                this.source = spec.source || Object.keys(spec.sources)[0];
                this.destination = spec.destination || spec.destinations?.[0] || "";
                this.lensBySource = Object.fromEntries(Object.entries(spec.sources).map(([key, source]) => [key, source.lens || { text: spec.initialSearch || "", tokens: [] }]));
                this.busy = false;
            }

            onOpen() {
                const modal = this.modalEl;
                const doc = modal.ownerDocument;
                const win = doc.defaultView;
                const viewport = win.visualViewport;
                const preview = Object.values(spec.sources).some(source => source.preview);
                const compact = () => typeof spec.compact === "boolean" ? spec.compact
                    : Boolean(obsidian.Platform?.isMobile || win.matchMedia?.("(max-width: 600px)")?.matches);
                const classes = () => {
                    this.compact = compact();
                    modal.toggleClass("is-compact", this.compact);
                    modal.toggleClass("has-preview-width", !this.compact && preview);
                };
                modal.addClass("jp-modal", "jp-sheet");
                classes();
                this.render();

                let remembered, returnFrom, destinationFocus;
                const remember = event => {
                    if (event.target === returnFrom) return;
                    returnFrom = null;
                    destinationFocus = event.target.closest?.(".jp-foot .jp-seg button, .jp-foot .jp-destination");
                    remembered = event.target.closest?.(".jp-aside") ? event.target : null;
                };
                const layout = () => {
                    if (!modal.isConnected || !this.picker) return;
                    if (compact() !== this.compact) {
                        classes();
                        this.step?.root.toggleClass("is-compact", this.compact);
                        this.picker.changeLayout(this.compact);
                    }
                    if (this.compact && !obsidian.mobileSheet?.ownsElement?.(modal)) {
                        modal.style.setProperty("--jp-vv", `${Math.round(viewport?.height || win.innerHeight)}px`);
                        modal.style.setProperty("--jp-vv-top", `${Math.round(viewport?.offsetTop || 0)}px`);
                    }
                    if (this.step || modal.closest("[inert]")) return;
                    this.picker.refreshFooter();
                    this.picker.layoutPreview();
                    if (destinationFocus?.isConnected && (doc.activeElement === destinationFocus || doc.activeElement === doc.body)
                        && !destinationFocus.getClientRects().length) {
                        const other = this.picker.root.querySelector(destinationFocus.tagName === "SELECT"
                            ? ".jp-foot .jp-seg button[aria-pressed=true]" : ".jp-foot .jp-destination");
                        if (other?.getClientRects().length) other.focus({ preventScroll: true });
                    }
                    if (!remembered?.isConnected || !modal.contains(remembered)) return;
                    const current = doc.activeElement;
                    if (!this.picker.hasAside && (current === remembered || current === doc.body)) {
                        returnFrom = this.picker.root.querySelector(".jp-foot .jp-actions .mod-cta:not(:disabled), .jp-foot .jp-actions .jp-secondary:not([hidden]):not(:disabled)");
                        returnFrom?.focus({ preventScroll: true });
                    } else if (this.picker.hasAside && returnFrom && (current === returnFrom || current === doc.body)) {
                        returnFrom = null;
                        remembered.focus({ preventScroll: true });
                    }
                };
                const size = win.ResizeObserver && new win.ResizeObserver(layout);
                size?.observe(modal);
                modal.addEventListener("focusin", remember);
                win.addEventListener("resize", layout);
                win.addEventListener("orientationchange", layout);
                viewport?.addEventListener("resize", layout);
                viewport?.addEventListener("scroll", layout);
                this.stopLayout = () => {
                    size?.disconnect();
                    modal.removeEventListener("focusin", remember);
                    win.removeEventListener("resize", layout);
                    win.removeEventListener("orientationchange", layout);
                    viewport?.removeEventListener("resize", layout);
                    viewport?.removeEventListener("scroll", layout);
                };
                layout();
            }

            // Follow only the submitted provider identifiers. Never infer a sibling
            // edition or remake from a shared title, or disturb a newer receipt.
            rememberResults(rows, destination) {
                if (!spec.resultKey || !rows?.length || this.retired) return;
                const receipt = { destination };
                const keys = new Set(rows.map(spec.resultKey).filter(Boolean));
                const previous = new Map();
                for (const key of keys) {
                    previous.set(key, this.savedResults.get(key));
                    this.savedResults.set(key, receipt);
                }
                this.picker?.invalidateStatus?.();
                return () => {
                    for (const [key, prior] of previous) {
                        if (this.savedResults.get(key) !== receipt) continue;
                        if (prior) this.savedResults.set(key, prior);
                        else this.savedResults.delete(key);
                    }
                    if (this.retired || !this.modalEl.isConnected) return;
                    const source = spec.sources[this.source];
                    if (source.rows) this.picker.setRows(source.rows());
                    else {
                        this.picker.invalidateStatus?.();
                        this.picker.refresh();
                    }
                };
            }

            // Keep each confirmation with its originating sheet, through a
            // change of source, the editor step, or a return to search.
            receiptArea() {
                const picker = this.picker?.root;
                if (!this.retired && this.modalEl.isConnected && picker && this.modalEl.contains(picker)
                    && picker.querySelector(":scope > .jp-foot")) {
                    const root = this.step?.root || picker;
                    if (this.modalEl.contains(root) && !root.hidden) return root.querySelector(":scope > .jp-foot");
                }
            }

            savedReceiptTarget(files) {
                const picker = this.picker;
                const root = picker?.root;
                if (this.retired || this.step || !this.modalEl.isConnected || !root?.isConnected
                    || !this.modalEl.contains(root) || root.closest("[hidden],[inert]")
                    || !files.every(file => this.added.includes(file))) return;
                const current = picker.savedReceiptTarget?.();
                if (current) return current;
                picker.refreshFooter();
                return picker.savedReceiptTarget?.();
            }

            placeReceipts() {
                const foot = this.receiptArea();
                if (this.receipts.size && foot && this.dock?.parentElement !== foot) foot.prepend(this.dock);
            }

            showReceipt(row, transfer) {
                if (!this.receiptArea()?.isConnected) return;
                this.dock ??= this.contentEl.ownerDocument.createElement("div");
                this.dock.className = "jp-receipts";
                const message = this.dock.createDiv({ cls: "jp-message", attr: { role: "status" } });
                message.append(row);
                this.receipts.set(row, transfer);
                this.placeReceipts();
                this.dock.scrollTop = this.dock.scrollHeight;
                return () => {
                    this.receipts.delete(row);
                    message.remove();
                    if (!this.receipts.size) {
                        this.dock.remove();
                        this.dock = null;
                    }
                };
            }

            onClose() {
                this.retired = true;
                this.stopLayout?.();
                for (const transfer of this.receipts.values()) transfer();
                this.picker?.destroy();
                this.contentEl.empty();
            }

            render() {
                this.picker?.destroy();
                this.contentEl.empty();
                const source = spec.sources[this.source];
                const sheet = this;
                const savedStatus = source.remote && spec.resultKey
                    ? row => this.savedResults.get(spec.resultKey(row))?.destination : undefined;
                this.picker = mount(this.contentEl, {
                    app: appRef, obsidian, Lens: spec.Lens,
                    id: `${spec.id}:${this.source}`,
                    mediaKind,
                    singular: one,
                    schema: source.schema,
                    bookSearch: source.bookSearch,
                    title: spec.title,
                    titleMenu: spec.titleMenu,
                    resultsName: `${source.label} · ${many}`,
                    checkedPreview: () => [...this.selected.values()].reverse().find(entry => entry.source === this.source)?.row,
                    editPreview: spec.editPreview,
                    compact: this.compact,
                    scopes: Object.entries(spec.sources).map(([key, entry]) => ({ key, label: entry.label })),
                    scope: this.source,
                    onScope: (key) => { this.lensBySource[this.source] = this.picker.lens; this.source = key; spec.onSource?.(key, this); this.render(); },
                    lens: this.lensBySource[this.source],
                    wideView: source.view || "grid",
                    view: this.compact ? "list" : (source.view || "grid"),
                    multi: multiFor(this.source),
                    facets: source.facets, flags: source.flags,
                    rows: source.rows ? source.rows() : [],
                    remote: source.remote || null,
                    placeholder: source.placeholder,
                    savedStatus,
                    item: row => {
                        const item = source.item(row);
                        const status = savedStatus?.(row);
                        // Keep grades separate from the status and compute colour from its raw value.
                        if (!mediaKind && !status) return item;
                        const label = statusLabel(status || (item.film ? item.film.status : item.badge));
                        const badge = item.film ? [label, item.film.grade].filter(Boolean).join(" · ") : label;
                        return { ...item, badge, badgeTone: status ? spec.tone(status) : item.badgeTone,
                            ...(item.film ? { film: { ...item.film, status: label } } : {}) };
                    },
                    isSelected: (row) => this.selected.has(spec.keyOf(row)),
                    onPick: (row) => this.pick(row),
                    onConfirm: (row) => {
                        const key = spec.keyOf(row);
                        if (!this.selected.has(key)) this.pick(row);
                        if (this.selected.has(key)) this.commit();
                    },
                    onLensChange: (lens) => { this.lensBySource[this.source] = lens; },
                    empty: source.empty,
                    onLongPress: spec.onLongPress ? (row) => spec.onLongPress(row, this) : undefined,
                    preview: source.preview,
                    previewControls: source.previewControls ? (row, el) => source.previewControls(row, el, this) : null,
                    swipe: spec.swipe ? {
                        right: spec.swipe.right && { ...spec.swipe.right, run: (row) => spec.swipe.right.run(row, this) },
                        left: spec.swipe.left && { ...spec.swipe.left, run: (row) => spec.swipe.left.run(row, this) }
                    } : null,
                    saved: typeof spec.saved === "function" ? spec.saved(this.source) : spec.saved,
                    onPaste: spec.onPaste ? (text) => spec.onPaste(text, this) : null,
                    footer: {
                        destinations: spec.destinations,
                        lockDestination: spec.lockDestination,
                        destination: () => this.destination,
                        onDestination: (value) => { if (value === this.destination) return; this.destination = value; this.picker?.refreshPreview?.(); },
                        summary: () => this.summary(this.compact && mediaKind ? " " : " · "),
                        isBatch: () => this.selected.size > 1,
                        postSaveIdle: () => {
                            // The queue records successful writes in added. Undo can remove
                            // the last receipt without starting a fresh picker session.
                            if (this.added.length) this.hasSaved = true;
                            return mediaKind && this.compact && this.hasSaved && !this.busy && !this.selected.size;
                        },
                        countText: () => {
                            const n = this.added.length;
                            if (!this.edits.size) return;
                            if (this.edits.size === n && [...this.edits.values()].every(kind => kind === "rewatch"))
                                return n === 1 ? "1 rewatch" : n + " rewatches";
                            return n === 1 ? "1 change" : n + " changes";
                        },
                        added: () => this.added.map(file => ({ title: file.basename, onOpen: () => {
                            if (this.retired || !this.added.includes(file) || sheet.app.vault.getFileByPath(file.path) !== file) return;
                            this.close();
                            sheet.app.workspace.getLeaf(false).openFile(file);
                        } })),
                        primaryText: () => (this.busy ? `Adding ${this.selected.size}…` : (spec.primaryText?.(this.selected.size, this.destination) || (this.selected.size > 1 ? `Add ${this.selected.size} ${many} to ${String(statusLabel(this.destination)).toLowerCase()}` : `Add to ${String(statusLabel(this.destination)).toLowerCase()}`))),
                        primaryEnabled: () => !this.busy && this.selected.size > 0 && (spec.canCommit ? spec.canCommit(this) : true),
                        onPrimary: () => this.commit(),
                        secondary: spec.secondary ? () => spec.secondary(this) : null
                    }
                });
                this.placeReceipts();
            }

            /** A step over the picker (details, rating). Back returns to the same list. */
            showStep(stepSpec) {
                this.picker.root.hidden = true;
                this.step?.close();
                const api = showStep(this.contentEl, {
                    obsidian, compact: this.compact, ...stepSpec,
                    onBack: () => {
                        if (this.step !== api || this.retired || !api.root.isConnected || api.root.closest("[inert]")) return;
                        this.closeStep();
                        stepSpec.onBack?.();
                        const root = this.picker?.root;
                        // A Back callback may open a replacement step or move focus itself.
                        if (this.step || this.retired || !root?.isConnected || root.closest("[hidden],[inert]")) return;
                        const doc = root.ownerDocument;
                        if (doc.activeElement === doc.body) {
                            root.querySelector('.jp-results > [role="listbox"][aria-activedescendant]')?.focus({preventScroll: true});
                        }
                    }
                });
                this.step = api;
                this.placeReceipts();
                return api;
            }

            closeStep() {
                this.step?.close();
                this.step = null;
                this.picker.root.hidden = false;
                this.placeReceipts();
                this.picker.refresh();
                if (this.selected.size) this.picker.refreshPreview?.();
            }

            selectedRows() { return [...this.selected.values()].map((entry) => entry.row); }

            /** Select rows programmatically (a resolved link, a bulk match). */
            select(rows) {
                if (!multiFor(this.source)) [...this.selected].forEach(([key, entry]) => { if (entry.source === this.source) this.selected.delete(key); });
                (multiFor(this.source) ? rows : rows.slice(0, 1)).forEach((row) => this.selected.set(spec.keyOf(row), { row, source: this.source }));
                this.picker.refresh();
            }

            summary(separator = " · ") {
                const entries = [...this.selected.values()];
                if (!entries.length) return spec.idleSummary?.(this) || "";
                const custom = spec.summary?.(this);
                if (custom) return custom;
                if (entries.length === 1) {
                    const item = spec.sources[entries[0].source].item(entries[0].row);
                    const author = this.compact && spec.id === "book-add" ? item.metaShort : "";
                    return [item.title, item.year || author].filter(Boolean).join(separator);
                }
                return `${entries.length} ${many} selected`;
            }

            pick(row) {
                const allowed = spec.canPick ? spec.canPick(row) : true;
                if (allowed !== true) { new Notice(String(allowed)); return; }
                const key = spec.keyOf(row);
                const multi = multiFor(this.source);
                if (this.selected.has(key)) {
                    this.selected.delete(key);
                } else {
                    // Single-pick sources replace their own earlier pick.
                    if (!multi) [...this.selected].forEach(([other, entry]) => { if (entry.source === this.source) this.selected.delete(other); });
                    this.selected.set(key, { row, source: this.source });
                }
                this.picker.refresh();
            }

            async commit() {
                if (this.busy || this.step || !this.selected.size || !this.modalEl.isConnected || this.modalEl.inert) return;
                if (spec.canCommit && !spec.canCommit(this)) { this.picker.refreshFooter(); return; }
                this.busy = true;
                const rows = [...this.selected.entries()];
                this.picker.refreshFooter({ submitting: true });
                let result = { files: [], failures: [] };
                try {
                    result = (await spec.commit(rows.map(([, entry]) => entry.row), this.destination, this)) || result;
                } catch (error) {
                    console.error("Library: media picker commit failed");
                    result.failures = [{ message: error.message || String(error) }];
                } finally {
                    this.busy = false;
                }
                if (result.handedOff) {
                    if (!this.step && this.modalEl.isConnected) this.picker.refreshFooter();
                    return;
                }
                // A later pick (even a re-pick of the same key) owns a new entry.
                const clearSubmitted = () => {
                    for (const [key, entry] of rows) {
                        if (this.selected.get(key) === entry) this.selected.delete(key);
                    }
                };
                if (result.queued) {
                    // The write queue reports progress, Undo and failures itself.
                    if (!result.retainSelection) clearSubmitted();
                    if (this.modalEl.isConnected) this.picker.refresh();
                    return;
                }
                const files = (result.files || []).filter(Boolean);
                this.added.push(...files);
                if (!result.failures?.length) clearSubmitted();
                else new Notice(`${result.failures.length} ${result.failures.length === 1 ? one : many} couldn't be added and stay selected.`);
                if (files.length) new Notice(`${files.length === 1 ? files[0].basename : `${files.length} ${many}`} → ${statusLabel(this.destination)}`);
                if (!this.modalEl.isConnected) return;
                const source = spec.sources[this.source];
                if (source.rows) this.picker.setRows(source.rows());
                else this.picker.refresh();
            }
        }

        const sheet = new JackPickerSheet(appRef);
        sheet.open();
        return sheet;
    };

    return { mount, openSheet, showStep, form, ensureStyles, VERSION: STYLE_VERSION };
}

module.exports = JackPicker;
