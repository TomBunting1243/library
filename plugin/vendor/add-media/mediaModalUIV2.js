const { linkSheetHeading } = require("../../src/sheet-dialog-heading.ts");
const { catalogImageUrl, pickerImageUrl } = require("../../src/catalog-image.ts");
/**
 * Jack Interface System
 *
 * Shared responsive primitives for every scripted Obsidian interface. The API
 * keeps the original mediaModalUIV2 helpers intact while adding the controls
 * needed by richer search, logging, and generator flows.
 */

// The plugin owns only the nodes it created. A vault script may use the
// original Jack interface in this same document.
const documents = new Map();
const ownedRoots = new WeakSet();
let owners = 0;
let disposed = false;
function retainLibraryUI() {
    disposed = false;
    owners++;
    let released = false;
    return () => {
        if (released) return;
        released = true;
        if (--owners) return;
        disposed = true;
        for (const state of documents.values()) state.close();
    };
}
const RESULTS_PREFS_SLOT = "jack.results.preferences.v2";
const modalBaseCache = new WeakMap();

function ensureStyles(contentEl) {
    const doc = contentEl?.ownerDocument || (typeof document !== "undefined" ? document : null);
    if (!doc?.head || disposed) return;
    const root = contentEl?.closest?.(".modal") || contentEl;
    if (root && root !== doc.body && !root.hasAttribute?.("data-library-add-ui")) {
        root.setAttribute?.("data-library-add-ui", "");
        ownedRoots.add(root);
    }
    const previous = documents.get(doc);
    if (previous) return previous;
    const style = doc.createElement("style");
    style.dataset.libraryAddStyles = "";
    style.textContent = `
        .jack-interface-modal {
            --jack-ui-width: 920px;
            --jack-ui-height: 88dvh;
            width: min(var(--jack-ui-width), calc(100vw - 32px));
            max-width: calc(100vw - 32px);
            max-height: min(var(--jack-ui-height), calc(100dvh - 32px));
            overflow: hidden;
        }
        .jack-interface-modal > .modal-content,
        .jack-interface-modal .modal-content.jack-interface {
            display: flex;
            flex-direction: column;
            min-width: 0;
            min-height: 0;
            max-width: 100%;
            max-height: 100%;
            overflow: hidden;
        }
        .jack-interface,
        .jack-interface *,
        .jack-interface *::before,
        .jack-interface *::after { box-sizing: border-box; }
        .jack-interface {
            --jack-ui-space-1: 4px;
            --jack-ui-space-2: 8px;
            --jack-ui-space-3: 12px;
            --jack-ui-space-4: 16px;
            --jack-ui-space-5: 24px;
            --jack-ui-radius: 12px;
            --jack-ui-control-height: 36px;
            --jack-ui-card-min: 192px;
            --jack-ui-border: 1px solid var(--background-modifier-border);
            container-type: inline-size;
            position:relative;
            color: var(--text-normal);
            background: var(--background-primary);
        }
        .jack-interface :is(button, input, select, textarea) { font: inherit; }
        .jack-interface button:not(.jack-ui-button):not(.jack-ui-step) { min-height:32px; }
        .jack-interface :is(input:not([type="checkbox"]):not([type="radio"]), select, textarea) { min-height:32px; }
        .jack-interface > h2:first-child { margin-top:0; letter-spacing:-.015em; }
        .jack-interface :is(button, input, select, textarea):focus-visible {
            outline: 2px solid var(--interactive-accent);
            outline-offset: 2px;
        }
        .jack-ui-header { flex: 0 0 auto; margin-bottom: var(--jack-ui-space-3); }
        .jack-ui-header-top { display:flex; align-items:flex-start; justify-content:space-between; gap:var(--jack-ui-space-3); }
        .jack-ui-eyebrow { display:none !important; }
        .jack-ui-title { margin:0; font-size:20px; font-weight:700; line-height:1.2; letter-spacing:-.02em; }
        .jack-ui-description { margin:6px 0 0; color:var(--text-muted); font-size:.86rem; line-height:1.42; max-width:68ch; }
        .jack-ui-mobile-nav { display:none; flex:0 0 auto; grid-template-columns:minmax(64px,1fr) minmax(0,2fr) minmax(64px,1fr); align-items:center; gap:8px; min-height:44px; margin:0 0 10px; }
        .jack-ui-mobile-nav-title { overflow:hidden; text-align:center; text-overflow:ellipsis; white-space:nowrap; font-size:1.02rem; font-weight:720; letter-spacing:-.012em; }
        .jack-ui-mobile-nav-leading { justify-self:start; }
        .jack-ui-mobile-nav-trailing { justify-self:end; max-width:112px; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
        .jack-ui-mobile-context { display:none; flex:0 0 auto; margin:0 1px 10px; color:var(--text-muted); font-size:.82rem; line-height:1.35; }
        .jack-ui-search-row { display:flex; gap:var(--jack-ui-space-4); align-items:center; min-width:0; }
        .jack-ui-search {
            width:100%; min-width:0; min-height:var(--jack-ui-control-height); padding:0 13px;
            border:var(--jack-ui-border); border-radius:10px; background:var(--background-primary);
        }
        .jack-interface > .jack-ui-search { margin-bottom:var(--jack-ui-space-4); }
        .jack-ui-toolbar,
        .jack-ui-control-row {
            display:flex; align-items:center; justify-content:space-between; gap:var(--jack-ui-space-2);
            flex-wrap:wrap; min-width:0;
        }
        .jack-ui-control-cluster { display:flex; align-items:center; gap:var(--jack-ui-space-2); flex-wrap:wrap; min-width:0; }
        .jack-ui-select,
        .jack-ui-button {
            min-height:var(--jack-ui-control-height); border:var(--jack-ui-border); border-radius:9px;
            background:var(--background-primary); color:var(--text-normal); padding:0 12px;
        }
        .jack-ui-button { display:inline-flex; align-items:center; justify-content:center; gap:7px; cursor:pointer; font-weight:500; background:var(--background-secondary); border-color:transparent; }
        .jack-ui-button:hover { background:var(--background-modifier-hover); border-color:var(--background-modifier-border-hover); }
        .jack-ui-button:disabled { opacity:.46; cursor:default; box-shadow:none; }
        .jack-ui-button:disabled:hover { background:var(--background-secondary); border-color:transparent; }
        .jack-ui-button.is-active {
            color:var(--interactive-accent); border-color:var(--interactive-accent);
            background:rgba(var(--interactive-accent-rgb), .11);
        }
        .jack-ui-button.mod-cta { color:var(--text-on-accent); background:var(--interactive-accent); border-color:transparent; box-shadow:0 1px 2px rgba(0,0,0,.12); }
        .jack-interface .jack-ui-button.mod-cta { color:#fff !important; }
        .jack-interface .jack-ui-button.mod-cta:disabled,
        .jack-interface .jack-ui-footer button.mod-cta:disabled { color:var(--text-muted) !important; background:var(--background-modifier-border) !important; border-color:transparent !important; opacity:1; }
        .jack-ui-button.is-icon { width:var(--jack-ui-control-height); padding:0; flex:0 0 var(--jack-ui-control-height); }
        .jack-ui-popup-select {
            width:auto; max-width:180px; min-height:var(--jack-ui-control-height); padding:0 30px 0 11px;
            border:var(--jack-ui-border); border-radius:9px; background-color:var(--background-secondary);
            color:var(--text-normal); font-size:.84rem; font-weight:650; cursor:pointer;
        }
        .jack-ui-segmented { display:inline-grid; grid-auto-flow:column; grid-auto-columns:1fr; padding:3px; gap:3px; border-radius:11px; background:var(--background-secondary); min-width:0; }
        .jack-ui-segmented .jack-ui-button { min-height:36px; border:0; background:transparent; white-space:nowrap; }
        .jack-ui-segmented .jack-ui-button.is-active { background:var(--background-primary); box-shadow:var(--shadow-s); }
        .jack-ui-step-rail { display:flex; gap:18px; margin-bottom:var(--jack-ui-space-3); border-bottom:var(--jack-ui-border); overflow-x:auto; scrollbar-width:none; }
        .jack-interface .jack-ui-step { min-height:32px; height:auto; margin:0 0 -1px; padding:0 0 8px; border:0; border-bottom:2px solid transparent; border-radius:0; background:none; box-shadow:none; color:var(--text-faint); font-size:.8rem; font-weight:500; white-space:nowrap; cursor:pointer; }
        .jack-interface .jack-ui-step:disabled { cursor:default; }
        .jack-interface .jack-ui-step.is-active { border-bottom-color:var(--interactive-accent); color:var(--text-normal); font-weight:600; }
        .jack-interface .jack-ui-step.is-complete { color:var(--text-muted); }
        .jack-ui-section { padding:14px; border:var(--jack-ui-border); border-radius:var(--jack-ui-radius); background:var(--background-primary); }
        .jack-ui-section + .jack-ui-section { margin-top:var(--jack-ui-space-3); }
        .jack-ui-section-title { margin:0 0 4px; font-size:14px; font-weight:600; letter-spacing:-.01em; color:var(--text-normal); }
        .jack-ui-section-description { margin:0 0 11px; color:var(--text-muted); font-size:.84rem; line-height:1.38; }
        .jack-ui-field { display:flex; flex-direction:column; gap:5px; min-width:0; }
        .jack-ui-section > .jack-ui-field + .jack-ui-field { margin-top:10px; }
        .jack-ui-field-label { font-size:12px; font-weight:500; color:var(--text-muted); }
        .jack-ui-field :is(input:not([type="checkbox"]):not([type="radio"]), select, textarea) { width:100%; min-width:0; min-height:var(--jack-ui-control-height); border:var(--jack-ui-border); border-radius:9px; background:var(--background-primary); }
        .jack-ui-field :is(input:not([type="checkbox"]):not([type="radio"]), textarea) { padding:8px 11px; }
        .jack-ui-field select { padding:0 10px; }
        .jack-ui-form-grid { display:grid; grid-template-columns:repeat(2, minmax(0, 1fr)); gap:12px; }
        .jack-ui-form-grid > .is-wide { grid-column:1 / -1; }
        .jack-ui-choice-grid { display:grid; grid-template-columns:repeat(auto-fit, minmax(220px, 1fr)); gap:7px; }
        .jack-ui-choice { display:flex; align-items:center; gap:8px; min-height:38px; padding:7px 9px; border:var(--jack-ui-border); border-radius:9px; background:var(--background-primary); font-size:.82rem; line-height:1.25; }
        .jack-ui-choice > input[type="checkbox"] { width:16px !important; height:16px !important; min-width:16px; min-height:16px; flex:0 0 16px; margin:0; }
        .jack-ui-list { flex:1 1 auto; min-height:0; overflow:auto; overscroll-behavior:contain; border:var(--jack-ui-border); border-radius:var(--jack-ui-radius); background:var(--background-primary); }
        [data-jack-results-adopted="true"] { box-sizing:border-box; width:100%; max-width:100%; min-width:0; }
        [data-jack-results-adopted="true"] > * { box-sizing:border-box; max-width:100%; min-width:0; }
        .jack-ui-card-grid {
            display:grid; grid-template-columns:repeat(auto-fill, minmax(min(100%, var(--jack-ui-card-min)), 1fr));
            align-content:start; grid-auto-rows:max-content; gap:var(--jack-ui-space-3); min-width:0;
        }
        .jack-ui-card-grid > .jack-ui-result { height:auto !important; min-height:max-content; overflow:hidden; overflow-wrap:anywhere; }
        .jack-ui-card-grid > .jack-ui-result > * { min-width:0; }
        .jack-interface[data-card-width="compact"] { --jack-ui-card-min:160px; }
        .jack-interface[data-card-width="comfortable"] { --jack-ui-card-min:192px; }
        .jack-interface[data-card-width="wide"] { --jack-ui-card-min:240px; }
        .jack-ui-result { min-height:52px; padding:11px 13px; border-bottom:var(--jack-ui-border); }
        .jack-interface [data-jack-results-view="list"] {
            padding:0 !important; border:0 !important; border-radius:0 !important;
            background:transparent !important;
        }
        .jack-interface [data-jack-results-view="list"] > .selectable-item:has(> .list-thumb-wrap) {
            display:grid !important; grid-template-columns:36px minmax(0, 1fr) 30px;
            align-items:center !important; column-gap:10px !important; width:100% !important;
            min-height:64px; margin:0 !important; padding:6px 8px !important;
            border:0 !important; border-bottom:1px solid var(--background-modifier-border) !important;
            border-radius:0 !important; box-shadow:none;
        }
        .jack-interface [data-jack-results-view="list"] > .selectable-item:has(> .list-thumb-wrap):not(:has(> :nth-child(3))) {
            grid-template-columns:36px minmax(0, 1fr);
        }
        .jack-interface [data-jack-results-view="list"] > .selectable-item:has(> .list-thumb-wrap):last-of-type { border-bottom-color:transparent !important; }
        .jack-interface [data-jack-results-view="list"] > .selectable-item[aria-checked="true"] { box-shadow:inset 2px 0 var(--interactive-accent); }
        .jack-interface [data-jack-results-view="list"] > .selectable-item > .list-thumb-wrap {
            grid-column:1; width:36px !important; height:52px !important; margin:0 !important;
        }
        .jack-interface [data-jack-results-view="list"] > .selectable-item > .list-thumb-wrap + div {
            grid-column:2; min-width:0; overflow:hidden;
        }
        .jack-interface [data-jack-results-view="list"] > .selectable-item > .list-thumb-wrap + div > div {
            overflow:hidden; text-overflow:ellipsis; white-space:nowrap;
        }
        .jack-interface [data-jack-results-view="list"] > .selectable-item:has(> :nth-child(3)) > :last-child:not(.list-thumb-wrap) {
            grid-column:3; justify-self:end; width:30px; min-width:30px; text-align:center;
        }
        .jack-ui-result:last-child { border-bottom:0; }
        .jack-ui-result:is(:hover, .is-selected) { background:var(--background-modifier-hover); }
        .jack-ui-group-header { position:sticky; top:0; z-index:2; padding:9px 12px; background:var(--background-secondary); border-bottom:var(--jack-ui-border); color:var(--text-muted); font-size:.78rem; font-weight:650; letter-spacing:0; }
        .jack-ui-empty { grid-column:1 / -1; width:100%; display:grid; place-items:center; min-height:180px; padding:24px; text-align:center; color:var(--text-muted); font-size:.86rem; }
        .jack-ui-undo-banner { position:fixed; right:18px; bottom:18px; z-index:10050; display:flex; align-items:center; gap:14px; max-width:min(420px, calc(100vw - 32px)); padding:10px 12px 10px 14px; border:var(--jack-ui-border); border-radius:13px; background:var(--background-primary); color:var(--text-normal); box-shadow:var(--shadow-l); }
        .jack-ui-undo-banner-message { min-width:0; line-height:1.35; }
        .jack-ui-undo-banner button { flex:0 0 auto; min-height:32px; color:var(--interactive-accent); font-weight:700; }
        .jack-ui-added-banner { position:absolute; left:20px; bottom:20px; z-index:100; max-width:min(320px, calc(100% - 40px)); padding:10px 14px; border:1px solid color-mix(in srgb, var(--interactive-accent) 38%, transparent); border-radius:11px; background:color-mix(in srgb, var(--interactive-accent) 14%, var(--background-primary)); color:var(--text-normal); box-shadow:var(--shadow-l); cursor:pointer; animation:library-add-ui-added-in .28s cubic-bezier(.2,.8,.2,1); }
        .jack-ui-added-banner:hover, .jack-ui-added-banner.is-expanded { border-color:var(--interactive-accent); background:color-mix(in srgb, var(--interactive-accent) 20%, var(--background-primary)); transform:translateY(-2px); }
        .jack-ui-added-banner-count { display:flex; align-items:center; gap:8px; color:var(--interactive-accent); font-size:.86rem; font-weight:700; line-height:1.25; }
        .jack-ui-added-banner-list { display:none; max-height:240px; margin-top:10px; padding-top:9px; overflow-y:auto; border-top:1px solid color-mix(in srgb, var(--interactive-accent) 25%, transparent); }
        .jack-ui-added-banner:hover .jack-ui-added-banner-list, .jack-ui-added-banner.is-expanded .jack-ui-added-banner-list { display:block; }
        .jack-ui-added-banner-item { display:flex; align-items:center; gap:9px; min-height:38px; padding:6px; border-radius:7px; }
        .jack-ui-added-banner-item:hover { background:color-mix(in srgb, var(--interactive-accent) 12%, transparent); }
        .jack-ui-added-banner-item img { width:28px; height:38px; flex:0 0 28px; object-fit:cover; border-radius:4px; }
        .jack-ui-added-banner-item-label { min-width:0; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
        @keyframes library-add-ui-added-in { from { opacity:0; transform:translateY(12px) scale(.97); } to { opacity:1; transform:translateY(0) scale(1); } }
        .jack-ui-surface-state { grid-column:1 / -1; width:100%; flex:1 1 auto; min-height:0; display:grid; place-items:center; padding:24px 16px; text-align:center; color:var(--text-muted); }
        .jack-ui-surface-state-copy { display:grid; justify-items:center; gap:7px; max-width:32rem; }
        .jack-ui-surface-state-icon { display:grid; place-items:center; width:38px; height:38px; border-radius:11px; background:var(--background-secondary); color:var(--text-faint); font-size:1.05rem; }
        .jack-ui-surface-state-title { color:var(--text-normal); font-size:.94rem; font-weight:700; }
        .jack-ui-surface-state-description { max-width:36ch; font-size:.82rem; line-height:1.4; }
        .jack-ui-surface-state-actions { display:flex; flex-wrap:wrap; justify-content:center; gap:8px; margin-top:4px; }
        .jack-ui-footer { flex:0 0 auto; display:flex; justify-content:space-between; align-items:center; gap:var(--jack-ui-space-4); margin-top:var(--jack-ui-space-3); padding-top:var(--jack-ui-space-3); border-top:var(--jack-ui-border); background:var(--background-primary); }
        .jack-ui-footer-actions { display:flex; align-items:center; justify-content:flex-end; gap:var(--jack-ui-space-2); flex-wrap:wrap; }
        .jack-ui-muted { color:var(--text-muted); font-size:.82rem; }
        .jack-ui-more-controls { position:relative; min-width:0; }
        .jack-ui-more-controls > summary { list-style:none; min-height:var(--jack-ui-control-height); display:flex; align-items:center; justify-content:center; padding:0 12px; border-radius:9px; background:var(--background-secondary); font-size:.84rem; font-weight:600; cursor:pointer; }
        .jack-ui-more-controls > summary::-webkit-details-marker { display:none; }
        .jack-ui-more-panel { position:absolute; right:0; top:calc(100% + 6px); z-index:20; display:grid; gap:8px; width:min(260px, calc(100vw - 32px)); padding:10px; border:var(--jack-ui-border); border-radius:12px; background:var(--background-primary); box-shadow:var(--shadow-l); }
        .jack-ui-more-controls:not([open]) > .jack-ui-more-panel { display:none; }
        .jack-ui-more-panel > * { width:100%; }
        .jack-ui-results-bar { display:flex; align-items:center; gap:8px; min-width:0; margin:8px 0; }
        .jack-interface:is([data-surface-state="idle"],[data-surface-state="empty"]) .jack-ui-results-bar { display:none !important; }
        .jack-interface[data-has-results="false"] .jack-ui-results-bar { display:none !important; }
        .jack-ui-results-bar .jack-ui-results-count { flex:1 1 auto; min-width:0; color:var(--text-muted); font-size:.82rem; }
        .jack-ui-results-bar .jack-ui-button { flex:0 0 auto; }
        .jack-ui-results-bar .jack-ui-button[aria-pressed="true"] { color:var(--interactive-accent); background:rgba(var(--interactive-accent-rgb),.12); }
        .jack-ui-sheet-layer { position:absolute; inset:0; z-index:100; display:flex; align-items:flex-end; justify-content:center; }
        .jack-ui-sheet-backdrop { position:absolute; inset:0; background:rgba(0,0,0,.34); backdrop-filter:blur(2px); }
        .jack-ui-sheet-panel { position:relative; z-index:1; display:flex; flex-direction:column; width:min(620px, calc(100% - 24px)); max-height:min(78dvh, 700px); margin:12px; border:var(--jack-ui-border); border-radius:16px; background:var(--background-primary); box-shadow:var(--shadow-l); overflow:hidden; }
        .jack-ui-sheet-header { display:flex; align-items:center; justify-content:space-between; gap:12px; padding:14px 14px 10px; border-bottom:var(--jack-ui-border); }
        .jack-ui-sheet-title { margin:0; font-size:1.05rem; letter-spacing:-.01em; }
        .jack-ui-sheet-body { min-height:0; overflow:auto; padding:12px 14px; overscroll-behavior:contain; }
        .jack-ui-sheet-section + .jack-ui-sheet-section { margin-top:16px; }
        .jack-ui-sheet-section-title { margin:0 0 7px; color:var(--text-muted); font-size:.78rem; font-weight:650; letter-spacing:0; }
        .jack-ui-option-list { display:grid; gap:0; overflow:hidden; border:var(--jack-ui-border); border-radius:10px; background:var(--background-secondary); }
        .jack-ui-option-list.is-scrollable { max-height:240px; overflow:auto; }
        .jack-ui-option-search { width:100%; min-height:40px; margin:0 0 7px; padding:0 10px; border:var(--jack-ui-border); border-radius:9px; background:var(--background-primary); }
        .jack-ui-option-row { width:100%; min-height:42px; display:flex; align-items:center; justify-content:space-between; gap:12px; padding:8px 11px; border:0; border-radius:0; background:transparent; color:var(--text-normal); text-align:left; cursor:pointer; }
        .jack-ui-option-row + .jack-ui-option-row { border-top:var(--jack-ui-border); }
        .jack-ui-option-row:hover { background:var(--background-modifier-hover); }
        .jack-ui-option-row.is-selected { background:rgba(var(--interactive-accent-rgb),.08); color:var(--text-normal); font-weight:650; }
        .jack-ui-option-check { width:20px; flex:0 0 20px; color:var(--interactive-accent); text-align:center; font-weight:800; }
        .jack-ui-sheet-footer { display:flex; justify-content:space-between; gap:8px; padding:10px 14px calc(10px + env(safe-area-inset-bottom)); border-top:var(--jack-ui-border); }
        .jack-ui-progress-sentinel { grid-column:1 / -1; min-height:48px; display:flex; align-items:center; justify-content:center; color:var(--text-muted); font-size:.8rem; }
        .jack-ui-card-grid[data-card-columns="1"] { grid-template-columns:minmax(0, min(100%, var(--jack-ui-card-min))) !important; justify-content:center; }
        .jack-ui-card-grid[data-card-columns="2"] { grid-template-columns:repeat(2,minmax(0,1fr)) !important; }

        @media (min-width: 601px) {
            .jack-interface .jack-ui-card-grid :is(
                .movie-title,
                .book-title,
                .game-title,
                .show-title,
                .tv-title,
                .movie-upcoming-title,
                .restaurant-result-title,
                .card-title
            ) {
                display:block !important;
                overflow:visible !important;
                text-overflow:clip !important;
                white-space:normal !important;
                -webkit-line-clamp:unset !important;
                -webkit-box-orient:initial !important;
                overflow-wrap:break-word;
            }
            .jack-ui-sheet-layer { align-items:flex-start; justify-content:flex-end; padding:58px 16px 16px; }
            .jack-ui-sheet-backdrop { background:transparent; backdrop-filter:none; -webkit-backdrop-filter:none; }
            .jack-ui-sheet-panel {
                width:min(440px, calc(100% - 32px)); max-height:min(680px, calc(100% - 74px));
                margin:0; border-radius:14px; box-shadow:0 18px 48px rgba(0,0,0,.22), 0 1px 2px rgba(0,0,0,.14);
            }
            .jack-ui-sheet-header { padding:11px 12px 8px; }
            .jack-ui-sheet-title { font-size:.98rem; }
            .jack-ui-sheet-body { display:block; padding:4px 12px 8px; }
            .jack-ui-sheet-section {
                display:grid; grid-template-columns:100px minmax(0, 1fr); align-items:start;
                column-gap:12px; min-width:0; margin:0 !important; padding:10px 0; border-bottom:var(--jack-ui-border);
            }
            .jack-ui-sheet-section:last-child { border-bottom:0; }
            .jack-ui-sheet-section-title { grid-column:1; margin:7px 0 0; }
            .jack-ui-sheet-section > :is(.jack-ui-option-search, .jack-ui-option-list) { grid-column:2; }
            .jack-ui-sheet-section > .jack-ui-option-search + .jack-ui-option-list { margin-top:7px; }
            .jack-ui-option-list { grid-template-columns:1fr; }
            .jack-ui-option-list.is-scrollable { max-height:210px; }
            .jack-ui-option-row { min-height:34px; padding:5px 9px; font-size:.82rem; }
            .jack-ui-sheet-footer { padding:9px 12px; }
        }

        @container (max-width: 560px) {
            .jack-ui-header-top { align-items:stretch; }
            .jack-ui-search-row { display:grid; grid-template-columns:minmax(0, 1fr) auto; }
            .jack-ui-toolbar { align-items:stretch; }
            .jack-ui-control-cluster { display:grid; grid-template-columns:repeat(2, minmax(0, 1fr)); gap:8px; width:100%; }
            .jack-ui-control-cluster > :is(button, select, .jack-ui-segmented) { width:100%; max-width:none; }
            .jack-ui-toolbar { gap:8px; }
            .jack-ui-toolbar > .jack-ui-muted { width:100%; }
            .jack-ui-toolbar .jack-ui-select, .jack-ui-toolbar .jack-ui-button { font-size:.84rem; padding-inline:10px; }
            .jack-ui-toolbar .jack-ui-segmented { grid-column:span 1; }
            .jack-ui-more-controls { width:100%; }
            .jack-ui-toolbar.jack-ui-selection-toolbar { flex-wrap:nowrap; min-height:44px; }
            .jack-ui-selection-toolbar > .jack-ui-control-cluster:first-child { display:flex; width:auto; flex:1 1 auto; }
            .jack-ui-selection-toolbar > .jack-ui-control-cluster:first-child > :not(:first-child) { display:none; }
            .jack-ui-selection-toolbar > .jack-ui-control-cluster:last-child { display:flex; flex-wrap:nowrap; width:auto; }
            .jack-ui-selection-toolbar .jack-ui-button { width:auto; min-height:44px; padding-inline:10px; }
            .jack-ui-footer { position:sticky; bottom:0; z-index:5; flex-direction:row; align-items:center; gap:8px; margin:8px -12px 0 !important; padding:8px 12px calc(8px + env(safe-area-inset-bottom)) !important; box-shadow:0 -6px 18px rgba(0,0,0,.07); }
            .jack-interface-mobile-nav .jack-ui-footer { margin-top:auto !important; }
            .jack-ui-footer > .jack-ui-muted { min-height:0; font-size:.76rem; line-height:1.25; }
            .jack-ui-footer-actions { display:flex; flex:1 1 auto; justify-content:flex-end; gap:8px; width:auto; }
            .jack-ui-footer-actions > button { width:auto; min-width:112px; min-height:46px !important; border-radius:12px; }
            .jack-ui-footer:has(.jack-ui-footer-actions > :nth-child(3)) > .jack-ui-muted { display:none; }
            .jack-ui-footer-actions:has(> :nth-child(3)) > button { flex:1 1 0; min-width:0; padding-inline:8px; }
            .jack-ui-step { font-size:.78rem; padding-inline:6px; }
            .jack-ui-form-grid { grid-template-columns:1fr; gap:10px; }
            .jack-ui-form-grid > .is-wide { grid-column:auto; }
            .jack-ui-card-grid { grid-template-columns:repeat(auto-fill, minmax(min(100%, var(--jack-ui-card-min)), 1fr)); }
            .jack-interface[data-has-results="true"] .jack-ui-header { margin-bottom:8px; }
            .jack-interface[data-has-results="true"] .jack-ui-description { display:none; }
            .jack-ui-results-bar { margin:4px 0 6px; }
            .jack-ui-results-bar .jack-ui-button { min-height:44px; padding-inline:12px; }
            .jack-ui-sheet-panel { width:100%; max-height:78dvh; margin:0; border-width:1px 0 0; border-radius:18px 18px 0 0; }
            .jack-ui-option-row { min-height:48px; }
            .jack-ui-sheet-footer .jack-ui-button { min-height:48px; flex:1 1 0; }
            .jack-ui-undo-banner { left:12px; right:12px; bottom:calc(12px + env(safe-area-inset-bottom)); max-width:none; min-height:52px; }
            .jack-ui-undo-banner button { min-height:44px; min-width:64px; }
        }
        @media (max-width: 600px) {
            .jack-ui-undo-banner { left:12px; right:12px; bottom:calc(12px + env(safe-area-inset-bottom)); width:auto; max-width:none; min-height:52px; }
            .jack-ui-undo-banner button { min-height:44px; min-width:64px; }
            .jack-ui-added-banner { position:sticky; left:auto; bottom:calc(8px + env(safe-area-inset-bottom)); width:100%; max-width:none; margin-top:8px; flex:0 0 auto; }
            .jack-interface-modal {
                width:100vw !important; max-width:100vw !important; height:100dvh !important;
                max-height:100dvh !important; border-radius:0 !important; margin:0 !important; padding:0 !important; transform:none !important;
            }
            .jack-interface-modal > .modal-content,
            .jack-interface-modal .modal-content.jack-interface {
                height:min(100%, var(--jack-ui-visual-height, 100%)) !important;
                max-height:min(100%, var(--jack-ui-visual-height, 100%)) !important;
            }
            .jack-interface-modal.jack-interface-mobile-nav > :is(.modal-close-button, .modal-header-button) { display:none !important; }
            /* Obsidian's iOS host already places the web view below the top
               safe area. Adding env(safe-area-inset-top) here double-inset
               every sheet on a physical iPhone. */
            .jack-interface-mobile-nav .jack-interface { padding-top:8px !important; }
            .jack-interface-mobile-nav .jack-ui-mobile-nav { display:grid; }
            .jack-ui-mobile-nav :is(.jack-ui-mobile-nav-leading, .jack-ui-mobile-nav-trailing) {
                min-width:44px; padding-inline:2px; border:0; border-radius:8px;
                background:transparent; color:var(--interactive-accent); box-shadow:none;
            }
            .jack-ui-mobile-nav .jack-ui-mobile-nav-leading { justify-content:flex-start; }
            .jack-ui-mobile-nav .jack-ui-mobile-nav-trailing { justify-content:flex-end; }
            .jack-ui-mobile-nav select.jack-ui-mobile-nav-trailing {
                justify-self:end; width:auto; max-width:112px; min-height:44px; padding:0 20px 0 4px;
                border:0; background-color:transparent; color:var(--interactive-accent); font-size:.8rem; font-weight:650;
            }
            .jack-ui-mobile-nav :is(.jack-ui-mobile-nav-leading, .jack-ui-mobile-nav-trailing):hover { background:var(--background-modifier-hover); border-color:transparent; }
            .jack-interface-mobile-nav :is(.jack-ui-header, .jack-ui-legacy-heading) { display:none !important; }
            .jack-interface-mobile-nav .jack-ui-mobile-context { display:block; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
            .jack-interface-mobile-nav .jack-ui-legacy-count { display:none !important; }
            .jack-interface { --jack-ui-control-height:46px; }
            .jack-interface button:not(.jack-ui-button):not(.jack-ui-step),
            .jack-interface :is(input:not([type="checkbox"]):not([type="radio"]), select, textarea) { min-height:44px; }
            .jack-interface button { min-width:44px; }
            .jack-interface .jack-ui-step,
            .jack-interface .jack-ui-segmented .jack-ui-button { min-height:44px; }
            .jack-interface:is([data-surface="restaurant-logger"], [data-surface="meal-log"]) .jack-ui-step-rail { gap:4px; margin-bottom:8px; padding:3px; border-radius:11px; background:var(--background-secondary); }
            .jack-interface:is([data-surface="restaurant-logger"], [data-surface="meal-log"]) .jack-ui-step { padding-inline:5px; background:transparent; font-size:.76rem; }
            .jack-interface:is([data-surface="restaurant-logger"], [data-surface="meal-log"]) .jack-ui-step.is-active { background:var(--background-primary); box-shadow:var(--shadow-s); }
            .jack-interface[data-surface="restaurant-logger"] .jack-ui-section,
            .jack-interface[data-surface="workout-log"] .jack-ui-section { padding:12px; border-color:transparent; background:var(--background-secondary); }
            .jack-interface[data-surface="restaurant-logger"] .jack-ui-section + .jack-ui-section,
            .jack-interface[data-surface="workout-log"] .jack-ui-section + .jack-ui-section { margin-top:8px; }
            .jack-interface[data-surface="restaurant-logger"] .jack-ui-section-description,
            .jack-interface[data-surface="workout-log"] .jack-ui-section-description { margin-bottom:8px; }
            .jack-interface[data-surface="workout-log"] .jack-ui-footer > .jack-ui-muted { display:none; }
            .jack-interface[data-surface="workout-log"] .jack-ui-footer-actions { width:100%; }
            .jack-interface[data-surface="workout-log"] .jack-ui-footer-actions > .mod-cta { width:100%; }
            .jack-interface[data-surface-state="idle"] .jack-ui-list {
                flex:0 0 auto;
                min-height:0 !important;
                overflow:visible;
                border:0;
                background:transparent;
            }
            .jack-interface[data-surface-state="idle"] > .is-surface-state {
                flex:0 0 auto !important;
                min-height:0 !important;
                height:auto !important;
                overflow:visible !important;
                border:0 !important;
                background:transparent !important;
            }
            .jack-interface[data-surface-state="idle"] .jack-ui-surface-state {
                min-height:150px;
                padding:22px 12px;
            }
            .jack-interface[data-surface-state="idle"] > .is-surface-state .jack-ui-surface-state {
                min-height:150px !important;
                border:0 !important;
                background:transparent !important;
            }
        }
        @media (min-width: 601px) {
            .jack-interface-modal:has(.jack-interface .jack-ui-results-bar):not(:has(.jack-interface[data-jack-layout="compact"])),
            .jack-interface-modal:has(.jack-interface:is([data-surface="movie-generator"], [data-surface="game-generator"], [data-surface="book-generator"], [data-surface="video-generator"], [data-surface="restaurant-search"])) {
                width:min(1240px, calc(100vw - 72px)) !important;
                max-width:calc(100vw - 72px) !important;
                max-height:calc(100dvh - 72px) !important;
            }
            .jack-interface-modal:has(.jack-interface .jack-ui-results-bar):not(:has(.jack-interface[data-jack-layout="compact"])) > .modal-content,
            .jack-interface-modal:has(.jack-interface .jack-ui-results-bar):not(:has(.jack-interface[data-jack-layout="compact"])) .modal-content.jack-interface,
            .jack-interface-modal:has(.jack-interface:is([data-surface="movie-generator"], [data-surface="game-generator"], [data-surface="book-generator"], [data-surface="video-generator"], [data-surface="restaurant-search"])) > .modal-content,
            .jack-interface-modal:has(.jack-interface:is([data-surface="movie-generator"], [data-surface="game-generator"], [data-surface="book-generator"], [data-surface="video-generator"], [data-surface="restaurant-search"])) .modal-content.jack-interface {
                height:min(860px, calc(100dvh - 72px)) !important;
                min-height:min(680px, calc(100dvh - 72px)) !important;
                max-height:calc(100dvh - 72px) !important;
            }
            .jack-interface-modal:has(.jack-interface[data-modal-size="content"]) {
                width:min(760px, calc(100vw - 72px)) !important;
                max-width:calc(100vw - 72px) !important;
            }
            .jack-interface-modal:has(.jack-interface[data-modal-size="content"]) > .modal-content,
            .jack-interface-modal:has(.jack-interface[data-modal-size="content"]) .modal-content.jack-interface {
                height:auto !important;
                min-height:0 !important;
            }
            .jack-interface-modal:has(.jack-interface .jack-ui-results-bar) .jack-ui-list,
            .jack-interface-modal:has(.jack-interface .jack-ui-results-bar) [role="listbox"] {
                min-height:0 !important;
                max-height:none;
            }
        }
        @media (max-width: 340px) {
            .jack-interface { --jack-ui-space-2:6px; --jack-ui-space-3:10px; }
            .jack-ui-mobile-nav { grid-template-columns:minmax(70px,1fr) minmax(0,1.45fr) minmax(70px,1fr); gap:4px; }
            .jack-ui-mobile-nav :is(.jack-ui-button, button) { padding-inline:7px; font-size:.8rem; }
            .jack-ui-results-bar .jack-ui-button { padding-inline:9px; font-size:.8rem; }
            .jack-ui-footer-actions > button { min-width:104px; padding-inline:10px; }
            .jack-ui-footer > .jack-ui-muted { display:none !important; }
            .jack-interface .selectable-item:has(> .list-thumb-wrap) { min-height:58px; padding:6px 8px !important; margin-bottom:4px !important; gap:0 !important; }
            .jack-interface .selectable-item > .list-thumb-wrap { width:32px !important; height:44px !important; margin-right:8px !important; }
            .jack-interface .selectable-item > .list-thumb-wrap + div { min-width:0; overflow:hidden; }
            .jack-interface .selectable-item > .list-thumb-wrap + div > div:nth-child(2) { flex-wrap:nowrap; min-width:0; overflow:hidden; }
            .jack-interface .selectable-item > .list-thumb-wrap + div > div:nth-child(2) > div { flex:0 1 auto; min-width:0; white-space:nowrap; overflow:hidden; text-overflow:ellipsis; }
            .jack-interface .selectable-item > .list-thumb-wrap + div > div:nth-child(n+3) { display:none !important; }
            .jack-interface [data-jack-results-view="list"] > .selectable-item:has(> .list-thumb-wrap) {
                grid-template-columns:32px minmax(0, 1fr) 28px; column-gap:8px !important;
                min-height:58px; margin:0 !important;
            }
            .jack-interface [data-jack-results-view="list"] > .selectable-item:has(> .list-thumb-wrap):not(:has(> :nth-child(3))) { grid-template-columns:32px minmax(0, 1fr); }
            .jack-interface [data-jack-results-view="list"] > .selectable-item > .list-thumb-wrap { width:32px !important; height:44px !important; margin:0 !important; }
            .jack-interface [data-jack-results-view="list"] > .selectable-item:has(> :nth-child(3)) > :last-child:not(.list-thumb-wrap) { width:28px; min-width:28px; }
            .jack-interface .game-card > .card-image-wrap { aspect-ratio:1 / 1.1 !important; }
            .jack-interface .game-card > .game-info { min-height:52px !important; padding:7px 8px !important; gap:2px !important; }
            .jack-interface .game-card > .game-info .game-meta { padding-top:3px !important; gap:2px !important; }
            .jack-interface .game-card > .game-info .game-meta > div:nth-child(n+2) { display:none !important; }
        }
        @media (prefers-reduced-motion: reduce) {
            .jack-interface *, .jack-interface *::before, .jack-interface *::after { scroll-behavior:auto !important; transition-duration:.01ms !important; animation-duration:.01ms !important; }
        }
        @media (prefers-contrast: more) {
            .jack-interface { --jack-ui-border:2px solid var(--text-muted); }
            .jack-ui-button.is-active, .jack-ui-result.is-selected { outline:2px solid var(--interactive-accent); outline-offset:-2px; }
        }
        @media (forced-colors: active) {
            .jack-interface :is(.jack-ui-button, .jack-ui-result, .jack-ui-section, .jack-ui-list, input, select, textarea) { border:1px solid CanvasText !important; forced-color-adjust:auto; }
            .jack-ui-button.is-active, .jack-ui-result.is-selected { outline:3px solid Highlight !important; }
        }
        @media (prefers-reduced-transparency: reduce) {
            .jack-interface :is(.jack-ui-sheet-backdrop, .added-banner) { backdrop-filter:none !important; -webkit-backdrop-filter:none !important; }
        }
    `;
    // Every selector in this static sheet starts with a Jack class or the
    // adopted-results attribute. Keep specificity unchanged, including lists.
    style.textContent = style.textContent.replace(/(^|,)\s*(?=\.jack-|\[data-jack-results-adopted)/gmu,
        "$&:where([data-library-add-ui], [data-library-add-ui] *)");
    doc.head.appendChild(style);
    const view = doc.defaultView;
    const state = {
        style, controller: new (view?.AbortController || AbortController)(), banner: null,
        close() {
            documents.delete(doc);
            state.banner?.__jackCleanup();
            state.controller.abort();
            style.remove();
            for (const root of doc.querySelectorAll("[data-library-add-ui]")) {
                if (ownedRoots.delete(root)) root.removeAttribute("data-library-add-ui");
            }
            view?.removeEventListener("pagehide", state.close);
        },
    };
    documents.set(doc, state);
    view?.addEventListener("pagehide", state.close);
    return state;
}

function adoptModal(contentEl, options = {}) {
    if (!contentEl) return contentEl;
    if (!ensureStyles(contentEl)) return contentEl;
    const modalEl = contentEl.closest?.(".modal") || contentEl.parentElement;
    if (modalEl) modalEl.classList.add("jack-interface-modal");
    contentEl.classList.add("jack-interface");
    if (options.modal) contentEl.__jackModalInstance = options.modal;
    if (!contentEl.dataset.surface) contentEl.dataset.surface = options.surface || "legacy";
    installInterfaceKeyboard(contentEl);
    scheduleMobileNavigation(contentEl);
    return contentEl;
}

function installInterfaceKeyboard(contentEl) {
    const signal = documents.get(contentEl.ownerDocument)?.controller.signal;
    if (!signal || contentEl.__libraryKeyboardSignal === signal) return;
    contentEl.__libraryKeyboardSignal = signal;
    // Detached, closed modals must remain collectible until the plugin unloads.
    const element = new WeakRef(contentEl);
    signal.addEventListener("abort", () => {
        const el = element.deref();
        if (!el) return;
        for (const key of ["__libraryNavigationGuard", "__libraryConnectionObserver", "__libraryMobileFooterObserver"]) {
            el[key]?.disconnect();
            delete el[key];
        }
        el.ownerDocument.defaultView?.clearTimeout(el.__libraryConnectionTimeout);
        delete el.__libraryConnectionTimeout;
        delete el.__libraryKeyboardSignal;
    }, {once: true});
    installMobileViewportTracking(contentEl, signal);
    const dismissMobileKeyboard = () => {
        const active = contentEl.ownerDocument?.activeElement;
        if (isEditableTarget(active) && contentEl.contains(active)) active.blur?.();
    };
    contentEl.addEventListener("keydown", (event) => {
        const mod = event.metaKey || event.ctrlKey;
        const key = String(event.key || "").toLowerCase();
        const editable = isEditableTarget(event.target);
        const singleLineMobileInput = editable
            && isCompactMobile(contentEl)
            && event.target?.tagName === "INPUT"
            && event.target?.type !== "checkbox"
            && event.target?.type !== "radio";
        if (event.key === "Enter" && singleLineMobileInput && !mod) {
            event.preventDefault();
            event.target.blur?.();
            return;
        }
        if (mod && key === "f") {
            const search = contentEl.querySelector("input[type='search'], input[placeholder*='Search' i], input[placeholder*='Filter' i]");
            if (search) { event.preventDefault(); search.focus(); search.select?.(); }
            return;
        }
        if (mod && key === "enter") {
            const primary = [...contentEl.querySelectorAll(".jack-ui-footer .mod-cta:not([disabled])")].pop()
                || [...contentEl.querySelectorAll(".jack-ui-footer button:not([disabled]):not([data-jack-cancel])")].pop();
            if (primary) { event.preventDefault(); primary.click(); }
            return;
        }
        if (mod && key === "a" && !editable) {
            const selectVisible = [...contentEl.querySelectorAll("button")].find((button) => /select visible/i.test(button.textContent));
            if (selectVisible && !selectVisible.disabled) { event.preventDefault(); selectVisible.click(); }
            return;
        }
        if (event.key === "Escape") {
            const sheetClose = contentEl.querySelector(".jack-ui-sheet-header button");
            if (sheetClose) { event.preventDefault(); event.stopPropagation(); event.stopImmediatePropagation?.(); sheetClose.click(); }
            return;
        }
        if (editable || !["ArrowDown", "ArrowUp", " "].includes(event.key)) return;
        const rows = [...contentEl.querySelectorAll(".jack-ui-result, .selectable-item, [role='option']")].filter((row) => row.offsetParent !== null);
        if (!rows.length) return;
        const index = rows.indexOf(contentEl.ownerDocument.activeElement);
        if (event.key === " ") { if (index >= 0) { event.preventDefault(); rows[index].click(); } return; }
        event.preventDefault();
        const next = event.key === "ArrowDown" ? Math.min(rows.length - 1, index + 1) : Math.max(0, index < 0 ? 0 : index - 1);
        rows[next].focus();
    }, { signal });
    contentEl.addEventListener("focusin", (event) => {
        if (!isCompactMobile(contentEl) || !isEditableTarget(event.target) || event.target?.tagName === "SELECT") return;
        contentEl.classList.add("is-keyboard-active");
        const trailing = contentEl.querySelector(".jack-ui-mobile-nav-trailing");
        if (trailing?.tagName === "DIV" && !trailing.textContent.trim()) {
            trailing.textContent = "Done";
            trailing.setAttribute("role", "button");
            trailing.setAttribute("tabindex", "0");
            trailing.setAttribute("aria-label", "Dismiss keyboard");
            trailing.dataset.jackKeyboardDismiss = "true";
            trailing.onpointerdown = (pointerEvent) => {
                pointerEvent.preventDefault();
                dismissMobileKeyboard();
            };
            trailing.onclick = dismissMobileKeyboard;
            trailing.onkeydown = (keyEvent) => {
                if (keyEvent.key !== "Enter" && keyEvent.key !== " ") return;
                keyEvent.preventDefault();
                dismissMobileKeyboard();
            };
        }
        syncMobileViewportHeight(contentEl);
    }, { signal });
    contentEl.addEventListener("focusout", () => {
        contentEl.ownerDocument?.defaultView?.setTimeout?.(() => {
            const active = contentEl.ownerDocument?.activeElement;
            if (isEditableTarget(active) && contentEl.contains(active) && active.tagName !== "SELECT") return;
            contentEl.classList.remove("is-keyboard-active");
            const dismiss = contentEl.querySelector('[data-jack-keyboard-dismiss="true"]');
            if (dismiss) {
                dismiss.textContent = "";
                dismiss.removeAttribute("role");
                dismiss.removeAttribute("tabindex");
                dismiss.removeAttribute("aria-label");
                delete dismiss.dataset.jackKeyboardDismiss;
                dismiss.onpointerdown = null;
                dismiss.onclick = null;
                dismiss.onkeydown = null;
            }
        }, 0);
    }, { signal });
    contentEl.addEventListener("pointerdown", (event) => {
        const active = contentEl.ownerDocument?.activeElement;
        if (!isCompactMobile(contentEl) || !isEditableTarget(active) || !contentEl.contains(active)) return;
        if (event.target?.closest?.("input, textarea, select, [contenteditable='true'], [data-jack-keyboard-dismiss='true']")) return;
        active.blur?.();
    }, { capture: true, signal });
}

function syncMobileViewportHeight(contentEl) {
    if (!contentEl || !isCompactMobile(contentEl)) return;
    const view = contentEl.ownerDocument?.defaultView;
    const viewportHeight = Math.round(view?.visualViewport?.height || view?.innerHeight || 0);
    if (viewportHeight > 0) contentEl.style.setProperty("--jack-ui-visual-height", `${viewportHeight}px`);
    const active = contentEl.ownerDocument?.activeElement;
    if (isEditableTarget(active) && contentEl.contains(active) && active.tagName !== "SELECT") {
        view?.requestAnimationFrame?.(() => mediaModalUIV2.scrollLibraryElement(active, { block: "center", inline: "nearest" }));
    }
}

function installMobileViewportTracking(contentEl, signal) {
    if (contentEl.__libraryViewportTrackingInstalled) return;
    // Only phones need the visual-viewport (on-screen keyboard) tracking.
    if (!isCompactMobile(contentEl)) return;
    contentEl.__libraryViewportTrackingInstalled = true;
    const view = contentEl.ownerDocument?.defaultView;
    const visualViewport = view?.visualViewport;
    if (!view) return;
    const sync = () => syncMobileViewportHeight(contentEl);
    visualViewport?.addEventListener?.("resize", sync);
    visualViewport?.addEventListener?.("scroll", sync);
    view.addEventListener?.("orientationchange", sync);
    sync();

    const Observer = view.MutationObserver;
    const root = contentEl.ownerDocument?.body;
    const cleanup = () => {
        visualViewport?.removeEventListener?.("resize", sync);
        visualViewport?.removeEventListener?.("scroll", sync);
        view.removeEventListener?.("orientationchange", sync);
        observer?.disconnect();
        contentEl.__libraryViewportTrackingInstalled = false;
        signal.removeEventListener("abort", cleanup);
    };
    let observer;
    signal.addEventListener("abort", cleanup, {once: true});
    if (!Observer || !root) return;
    let wasConnected = contentEl.isConnected;
    // Modals live in direct children of <body>: watching body's children (not
    // its whole subtree) is enough to see this one open and close.
    observer = new Observer(() => {
        if (contentEl.isConnected) {
            wasConnected = true;
            sync();
            return;
        }
        if (wasConnected) cleanup();
    });
    observer.observe(root, { childList: true });
}

function scheduleMobileNavigation(contentEl) {
    const view = contentEl?.ownerDocument?.defaultView;
    if (!view?.setTimeout) return;
    const signal = contentEl.__libraryKeyboardSignal;
    if (!signal || signal.aborted) return;
    if (!contentEl.__libraryNavigationGuard) {
        const GuardObserver = view.MutationObserver;
        if (GuardObserver) {
            let queued = false;
            const guard = new GuardObserver(() => {
                if (queued) return;
                queued = true;
                view.setTimeout(() => {
                    queued = false;
                    if (signal.aborted || !contentEl.isConnected) return;
                    ensureMobileNavigationNow(contentEl);
                }, 0);
            });
            guard.observe(contentEl, { childList: true });
            contentEl.__libraryNavigationGuard = guard;
        }
    }
    const attach = () => {
        if (!contentEl?.isConnected) return false;
        contentEl.__libraryConnectionObserver?.disconnect?.();
        contentEl.__libraryConnectionObserver = null;
        view.clearTimeout(contentEl.__libraryConnectionTimeout);
        delete contentEl.__libraryConnectionTimeout;
        ensureMobileNavigationNow(contentEl);
        return true;
    };
    view.setTimeout(() => {
        if (signal.aborted || attach() || contentEl.__libraryConnectionObserver) return;
        // The mobile navigation only exists on phones; desktop has nothing to wait for.
        if (!isCompactMobile(contentEl)) return;
        const Observer = view.MutationObserver;
        const root = contentEl.ownerDocument?.body;
        if (!Observer || !root) return;
        const observer = new Observer(() => attach());
        observer.observe(root, { childList: true });
        contentEl.__libraryConnectionObserver = observer;
        contentEl.__libraryConnectionTimeout = view.setTimeout(() => {
            observer.disconnect();
            if (contentEl.__libraryConnectionObserver === observer) contentEl.__libraryConnectionObserver = null;
        }, 30000);
    }, 0);
}

function ensureMobileNavigationNow(contentEl) {
    if (!contentEl?.isConnected || !isCompactMobile(contentEl) || contentEl.querySelector(".jack-ui-mobile-nav")) return null;
    const heading = contentEl.querySelector(".jack-ui-title, h1, h2, .modal-title");
    const description = contentEl.querySelector(".jack-ui-description")?.textContent || "";
    const surface = String(contentEl.dataset.surface || "Interface").replace(/[-_]+/g, " ").replace(/\b\w/g, (letter) => letter.toUpperCase());
    heading?.classList.add("jack-ui-legacy-heading");
    const computed = contentEl.ownerDocument.defaultView?.getComputedStyle?.(contentEl);
    if (Number.parseFloat(computed?.paddingLeft || "0") < 8) contentEl.style.padding = "8px 12px 0";
    contentEl.style.overflowX = "hidden";
    const navigation = createMobileNavigation(contentEl, {
        title: heading?.textContent?.trim() || surface,
        leadingLabel: "Cancel",
        onLeading: () => {
            const modalEl = contentEl.closest?.(".modal") || contentEl.parentElement;
            modalEl?.querySelector?.(":scope > .modal-close-button, :scope > .modal-header-button, .modal-close-button, .modal-header-button")?.click?.();
        },
        context: compactMobileContext(description)
    });
    if (navigation.contextEl) contentEl.prepend(navigation.contextEl);
    contentEl.prepend(navigation.nav);
    installMobileFooterCleanup(contentEl);
    return navigation;
}

function installMobileFooterCleanup(contentEl) {
    const clean = () => {
        if (!isCompactMobile(contentEl)) return;
        contentEl.querySelectorAll(".jack-ui-footer button").forEach((button) => {
            if (button.textContent.trim() === "Cancel") button.remove();
        });
        contentEl.querySelectorAll("button").forEach((button) => {
            if (button.textContent.trim() === "Cancel" && !button.closest(".jack-ui-mobile-nav")) button.remove();
        });
        if (!contentEl.querySelector(".jack-ui-footer")) {
            const actionRows = [...contentEl.children].filter((element) => {
                if (element.classList.contains("jack-ui-mobile-nav")) return false;
                const buttons = [...element.querySelectorAll(":scope > button")];
                return buttons.some((button) => button.classList.contains("mod-cta") || /^(?:save|add|update|confirm|done|next|log|move|create|delete|apply)/iu.test(button.textContent.trim()));
            });
            const actionRow = actionRows.at(-1);
            if (actionRow) {
                actionRow.classList.add("jack-ui-footer");
                const buttons = [...actionRow.querySelectorAll(":scope > button")];
                const actionWrap = actionRow.createDiv({ cls: "jack-ui-footer-actions" });
                buttons.forEach((button) => actionWrap.appendChild(button));
            }
        }
        contentEl.querySelectorAll(".jack-ui-footer").forEach((footer) => {
            if (!footer.querySelector("button")) footer.remove();
        });
        if (contentEl.querySelector(".jack-ui-results-bar")) {
            contentEl.querySelectorAll(".jack-ui-footer .jack-ui-muted span, .jack-ui-footer .jack-ui-muted").forEach((element) => {
                if (/^\d+ results(?:\s*·.*)?$/iu.test(element.textContent.trim())) element.remove();
            });
        }
    };
    clean();
    if (contentEl.__libraryMobileFooterObserver) return;
    const view = contentEl.ownerDocument?.defaultView;
    const Observer = view?.MutationObserver;
    if (!Observer) return;
    // At most one clean-up pass per frame, however many nodes a re-render touches.
    let frame = 0;
    const observer = new Observer(() => {
        if (frame) return;
        frame = view.requestAnimationFrame(() => { frame = 0; if (contentEl.isConnected) clean(); });
    });
    observer.observe(contentEl, { childList: true, subtree: true });
    contentEl.__libraryMobileFooterObserver = observer;
}

function createModalBase(ModalCtor) {
    if (typeof ModalCtor !== "function") throw new Error("A valid Obsidian Modal constructor is required.");
    if (modalBaseCache.has(ModalCtor)) return modalBaseCache.get(ModalCtor);
    class JackInterfaceModalBase extends ModalCtor {
        constructor(...args) {
            super(...args);
            adoptModal(this.contentEl, { modal: this });
        }
    }
    modalBaseCache.set(ModalCtor, JackInterfaceModalBase);
    return JackInterfaceModalBase;
}

function applyModalScaffold(contentEl, options = {}) {
    const {
        maxWidth = "920px",
        maxHeight = "88dvh",
        padding = "16px 16px 14px",
        fillHeight = false,
        surface = "default"
    } = options;

    if (!ensureStyles(contentEl)) return contentEl;
    const modalEl = contentEl.closest?.(".modal") || contentEl.parentElement;
    if (modalEl) {
        modalEl.classList.add("jack-interface-modal");
        modalEl.style.setProperty("--jack-ui-width", maxWidth);
        modalEl.style.setProperty("--jack-ui-height", maxHeight);
    }

    contentEl.empty();
    contentEl.classList.add("jack-interface");
    contentEl.classList.remove("is-low-result-count");
    delete contentEl.dataset.surfaceState;
    delete contentEl.dataset.modalSize;
    delete contentEl.dataset.hasResults;
    contentEl.dataset.surface = surface;
    contentEl.style.padding = padding;
    contentEl.style.width = "100%";
    contentEl.style.height = fillHeight ? maxHeight : "auto";
    contentEl.style.maxHeight = maxHeight;
    contentEl.style.minHeight = fillHeight ? "min(560px, 72dvh)" : "0";
    contentEl.style.overflow = "hidden";
    contentEl.style.display = "flex";
    contentEl.style.flexDirection = "column";
    installInterfaceKeyboard(contentEl);
    scheduleMobileNavigation(contentEl);
    return contentEl;
}

function createHeader(contentEl, options = {}) {
    const { title = "", description = "", eyebrow = "", actions = null, mobileNavigation = true, mobileTrailingLabel = "", onMobileTrailing = null } = options;
    let mobileNav = null;
    if (mobileNavigation && !contentEl.querySelector?.(".jack-ui-mobile-nav")) {
        const shortContext = compactMobileContext(description);
        mobileNav = createMobileNavigation(contentEl, {
            title,
            leadingLabel: "Cancel",
            onLeading: () => {
                const modalEl = contentEl.closest?.(".modal") || contentEl.parentElement;
                const closeButton = modalEl?.querySelector?.(":scope > .modal-close-button, :scope > .modal-header-button, .modal-close-button, .modal-header-button");
                closeButton?.click?.();
                if (modalEl?.isConnected) contentEl.__jackModalInstance?.close?.();
            },
            trailingLabel: mobileTrailingLabel,
            onTrailing: onMobileTrailing,
            context: shortContext
        });
    }
    const header = contentEl.createDiv({ cls: "jack-ui-header" });
    const top = header.createDiv({ cls: "jack-ui-header-top" });
    const copy = top.createDiv();
    if (eyebrow) copy.createDiv({ cls: "jack-ui-eyebrow", text: eyebrow });
    if (title) copy.createEl("h2", { cls: "jack-ui-title", text: title });
    if (description) copy.createEl("p", { cls: "jack-ui-description", text: description });
    const actionsEl = top.createDiv({ cls: "jack-ui-control-cluster" });
    if (typeof actions === "function") actions(actionsEl);
    return { header, top, copy, actionsEl, mobileNav };
}

function compactMobileContext(value) {
    const text = String(value || "");
    const end = text.search(/[.!?]\s/u);
    const sentence = (end < 0 ? text : text.slice(0, end + 1)).trim();
    if (sentence.length <= 44) return sentence;
    const clipped = sentence.slice(0, 43).replace(/\s+\S*$/u, "").replace(/[.,;:!?]+$/u, "");
    return `${clipped}…`;
}

function createMobileNavigation(contentEl, options = {}) {
    const { title = "", leadingLabel = "Cancel", trailingLabel = "", onLeading = null, onTrailing = null, context = "" } = options;
    const modalEl = contentEl.closest?.(".modal") || contentEl.parentElement;
    modalEl?.classList.add("jack-interface-mobile-nav");
    const nav = contentEl.createDiv({ cls: "jack-ui-mobile-nav", attr: { role: "navigation", "aria-label": `${title || "Interface"} navigation` } });
    const leading = createButton(nav, { text: leadingLabel, onClick: onLeading });
    leading.classList.add("jack-ui-mobile-nav-leading");
    const titleEl = nav.createDiv({ cls: "jack-ui-mobile-nav-title", text: title });
    const trailing = trailingLabel
        ? createButton(nav, { text: trailingLabel, onClick: onTrailing, ariaLabel: `${trailingLabel}. Change selection.` })
        : nav.createDiv();
    trailing.classList.add("jack-ui-mobile-nav-trailing");
    const contextEl = context ? contentEl.createDiv({ cls: "jack-ui-mobile-context", text: context }) : null;
    installMobileFooterCleanup(contentEl);
    return { nav, leading, titleEl, trailing, contextEl };
}

function renderSurfaceState(contentEl, options = {}) {
    const { kind = "idle", icon = "", title = "", description = "", actions = [] } = options;
    const interfaceEl = contentEl.closest?.(".jack-interface");
    if (interfaceEl) interfaceEl.dataset.surfaceState = kind;
    const stateEl = contentEl.createDiv({ cls: `jack-ui-surface-state is-${kind}`, attr: { role: kind === "error" ? "alert" : "status", "aria-live": kind === "loading" ? "polite" : "off" } });
    const copy = stateEl.createDiv({ cls: "jack-ui-surface-state-copy" });
    if (icon) copy.createDiv({ cls: "jack-ui-surface-state-icon", text: icon, attr: { "aria-hidden": "true" } });
    if (title) copy.createDiv({ cls: "jack-ui-surface-state-title", text: title });
    if (description) copy.createDiv({ cls: "jack-ui-surface-state-description", text: description });
    if (actions.length) {
        const actionsEl = copy.createDiv({ cls: "jack-ui-surface-state-actions" });
        actions.forEach((action) => createButton(actionsEl, action));
    }
    return stateEl;
}

function createSearchInput(contentEl, options = {}) {
    const { placeholder = "Filter…", value = "", onInput = () => {}, autoFocus = true, tp = null, label = "Search" } = options;
    ensureStyles(contentEl);
    const searchInput = contentEl.createEl("input", { type: "search", placeholder, value, cls: "jack-ui-search", attr: { "aria-label": label, autocomplete: "off", enterkeyhint: "done" } });
    searchInput.oninput = (event) => onInput(String(event.target.value || ""));
    if (autoFocus && !(tp?.obsidian?.Platform?.isMobile)) setTimeout(() => searchInput.focus(), 20);
    return searchInput;
}

function createButton(contentEl, options = {}) {
    const { text = "", icon = "", active = false, cta = false, danger = false, iconOnly = false, disabled = false, onClick = null, ariaLabel = "" } = options;
    const button = contentEl.createEl("button", {
        text: icon && !iconOnly ? `${icon} ${text}` : (iconOnly ? icon : text),
        cls: ["jack-ui-button", active ? "is-active" : "", cta ? "mod-cta" : "", danger ? "mod-warning" : "", iconOnly ? "is-icon" : ""].filter(Boolean).join(" "),
        attr: Object.assign({ type: "button" }, ariaLabel ? { "aria-label": ariaLabel } : {})
    });
    // A visible label already explains these controls; keep the richer name
    // for assistive technology and leave icon-only host tooltips alone.
    if (ariaLabel) {
        if (text && !iconOnly) button.style.setProperty("--no-tooltip", "true");
        else button.title = ariaLabel;
    }
    button.disabled = disabled;
    if (onClick) button.onclick = onClick;
    return button;
}

function createPopUpSelect(contentEl, options = {}) {
    const { items = [], value = "", label = "Choose an option", onChange = () => {}, disabled = false } = options;
    const select = contentEl.createEl("select", {
        cls: "jack-ui-select jack-ui-popup-select",
        attr: { "aria-label": label, title: label }
    });
    items.forEach((item) => {
        const normalized = typeof item === "object" ? item : { value: item, label: String(item) };
        select.createEl("option", { value: String(normalized.value), text: normalized.label ?? String(normalized.value) });
    });
    select.value = String(value ?? "");
    select.disabled = disabled;
    select.onchange = (event) => onChange(event.target.value, event);
    return select;
}

function createSegmentedControl(contentEl, options = {}) {
    const { items = [], value = "", onChange = () => {}, ariaLabel = "Options" } = options;
    const root = contentEl.createDiv({ cls: "jack-ui-segmented", attr: { role: "group", "aria-label": ariaLabel } });
    items.forEach((item) => createButton(root, {
        text: item.label ?? String(item.value), icon: item.icon || "", active: item.value === value,
        onClick: () => onChange(item.value)
    }));
    return root;
}

function createStepRail(contentEl, options = {}) {
    const { steps = [], activeIndex = 0, canOpen = (index) => index <= activeIndex, onChange = () => {} } = options;
    const root = contentEl.createDiv({ cls: "jack-ui-step-rail", attr: { role: "tablist" } });
    steps.forEach((label, index) => {
        const button = root.createEl("button", {
            text: `${index + 1}. ${label}`,
            cls: ["jack-ui-step", index === activeIndex ? "is-active" : "", index < activeIndex ? "is-complete" : ""].filter(Boolean).join(" "),
            attr: { role: "tab", "aria-selected": index === activeIndex ? "true" : "false" }
        });
        button.disabled = !canOpen(index);
        button.onclick = () => onChange(index);
    });
    return root;
}

function createSection(contentEl, options = {}) {
    const { title = "", description = "" } = options;
    const section = contentEl.createDiv({ cls: "jack-ui-section" });
    if (title) section.createDiv({ cls: "jack-ui-section-title", text: title });
    if (description) section.createDiv({ cls: "jack-ui-section-description", text: description });
    return section;
}

function createField(contentEl, options = {}) {
    const { label = "", description = "", element = null } = options;
    const wrapper = contentEl.createDiv({ cls: "jack-ui-field" });
    if (label) wrapper.createEl("label", { cls: "jack-ui-field-label", text: label });
    if (description) wrapper.createDiv({ cls: "jack-ui-muted", text: description });
    if (element) wrapper.appendChild(element);
    return wrapper;
}

function createSelectionToolbar(contentEl, options = {}) {
    const { showHint = true, includeVisibleCount = true, includeSelectAll = false } = options;
    const row = contentEl.createDiv({ cls: "jack-ui-toolbar jack-ui-selection-toolbar" });
    const stats = row.createDiv({ cls: "jack-ui-control-cluster" });
    const selectedEl = stats.createSpan({ text: "0 selected", cls: "jack-ui-muted" });
    const visibleEl = includeVisibleCount ? stats.createSpan({ text: "0 visible", cls: "jack-ui-muted" }) : null;
    const hintEl = showHint ? stats.createSpan({ text: "Cmd/Ctrl+A selects visible", cls: "jack-ui-muted" }) : null;
    const actions = row.createDiv({ cls: "jack-ui-control-cluster" });
    const selectAllBtn = includeSelectAll ? createButton(actions, { text: "Select all" }) : null;
    const selectVisibleBtn = createButton(actions, { text: "Select visible" });
    const clearBtn = createButton(actions, { text: "Clear" });
    return {
        row, selectedEl, visibleEl, hintEl, selectAllBtn, selectVisibleBtn, clearBtn,
        setCounts(selectedCount, visibleCount, totalCount) {
            selectedEl.textContent = `${selectedCount} selected`;
            if (visibleEl) visibleEl.textContent = `${visibleCount} visible`;
            if (selectAllBtn) selectAllBtn.disabled = totalCount === 0 || totalCount === selectedCount;
            selectVisibleBtn.disabled = visibleCount === 0 || visibleCount === selectedCount;
            clearBtn.disabled = selectedCount === 0;
            if (hintEl) hintEl.textContent = `${selectedCount}/${totalCount} selected`;
        }
    };
}

function createResultsToolbar(contentEl, options = {}) {
    const {
        count = 0, filters = [], sortOptions = [], sortValue = "", groupOptions = [], groupValue = "",
        direction = "asc", viewMode = "list", cardWidth = "comfortable", includeView = true, onFilter = () => {}, onSort = () => {},
        onGroup = () => {}, onDirection = () => {}, onViewMode = () => {}, onCardWidth = () => {}
    } = options;
    const row = contentEl.createDiv({ cls: "jack-ui-toolbar" });
    const countEl = row.createSpan({ cls: "jack-ui-muted", text: `${count} results`, attr: { "aria-live": "polite" } });
    const controls = row.createDiv({ cls: "jack-ui-control-cluster" });

    filters.forEach((filter) => {
        const select = controls.createEl("select", { cls: "jack-ui-select", attr: { "aria-label": filter.label } });
        select.createEl("option", { text: filter.label, value: filter.allValue ?? "All" });
        filter.options.forEach((item) => {
            const normalized = typeof item === "object" ? item : { label: item, value: item };
            select.createEl("option", { text: normalized.label, value: normalized.value });
        });
        select.value = filter.value ?? filter.allValue ?? "All";
        if (select.value !== (filter.allValue ?? "All")) select.classList.add("is-active");
        select.onchange = () => onFilter(filter.key, select.value);
    });

    if (sortOptions.length) {
        const select = controls.createEl("select", { cls: "jack-ui-select", attr: { "aria-label": "Sort results" } });
        sortOptions.forEach((item) => {
            const normalized = typeof item === "object" ? item : { label: item, value: item };
            select.createEl("option", { text: `Sort: ${normalized.label}`, value: normalized.value });
        });
        select.value = sortValue;
        select.onchange = () => onSort(select.value);
    }
    if (groupOptions.length) {
        const select = controls.createEl("select", { cls: "jack-ui-select", attr: { "aria-label": "Group results" } });
        select.classList.add("jack-ui-secondary-control");
        groupOptions.forEach((item) => {
            const normalized = typeof item === "object" ? item : { label: item, value: item };
            select.createEl("option", { text: normalized.value === "None" ? "Group: None" : `Group: ${normalized.label}`, value: normalized.value });
        });
        select.value = groupValue;
        select.onchange = () => onGroup(select.value);
    }
    if (sortOptions.length) createButton(controls, { text: direction === "asc" ? "Ascending" : "Descending", icon: direction === "asc" ? "↑" : "↓", onClick: () => onDirection(direction === "asc" ? "desc" : "asc"), ariaLabel: "Reverse sort direction" }).classList.add("jack-ui-secondary-control");
    if (includeView) createSegmentedControl(controls, {
        value: viewMode,
        items: [{ value: "list", label: "List" }, { value: "grid", label: "Cards" }],
        onChange: onViewMode,
        ariaLabel: "Result layout"
    });
    if (includeView && viewMode === "grid") {
        contentEl.querySelectorAll("[data-jack-card-width-control]").forEach((element) => element.remove());
        const widthSelect = controls.createEl("select", { cls: "jack-ui-select", attr: { "aria-label": "Card width" } });
        [["Compact cards", "compact"], ["Comfortable cards", "comfortable"], ["Wide cards", "wide"]].forEach(([label, value]) => widthSelect.createEl("option", { text: label, value }));
        widthSelect.value = cardWidth;
        widthSelect.classList.add("jack-ui-secondary-control");
        widthSelect.onchange = () => onCardWidth(widthSelect.value);
    }
    const view = contentEl.ownerDocument?.defaultView;
    if (view?.matchMedia?.("(max-width: 600px)").matches) {
        const secondary = [...controls.querySelectorAll(":scope > .jack-ui-secondary-control")];
        if (secondary.length) {
            const more = controls.createEl("details", { cls: "jack-ui-more-controls" });
            more.createEl("summary", { text: "Options", attr: { "aria-label": "More result options" } });
            const panel = more.createDiv({ cls: "jack-ui-more-panel" });
            secondary.forEach((control) => panel.appendChild(control));
        }
    }
    return { row, countEl, controls };
}

function setCardWidth(contentEl, value = "comfortable") {
    const normalized = ["compact", "comfortable", "wide"].includes(value) ? value : "comfortable";
    contentEl.dataset.cardWidth = normalized;
    return normalized;
}

function createCardGrid(contentEl, options = {}) {
    const { cardWidth = "comfortable", minHeight = "220px" } = options;
    setCardWidth(contentEl.closest?.(".jack-interface") || contentEl, cardWidth);
    const grid = contentEl.createDiv({ cls: "jack-ui-card-grid" });
    grid.style.minHeight = minHeight;
    return grid;
}

function createListContainer(contentEl, options = {}) {
    const { minHeight = "220px" } = options;
    const list = contentEl.createDiv({ cls: "jack-ui-list" });
    list.style.minHeight = minHeight;
    return list;
}

function createFooter(contentEl, options = {}) {
    const { leftText = "" } = options;
    const footer = contentEl.createDiv({ cls: "jack-ui-footer" });
    const leftEl = footer.createDiv({ text: leftText, cls: "jack-ui-muted", attr: { "aria-live": "polite" } });
    const buttonWrap = footer.createDiv({ cls: "jack-ui-footer-actions" });
    return { footer, leftEl, buttonWrap };
}

function createCheckmark(row, options = {}) {
    const { selected = false, tone = "accent" } = options;
    const selectedColor = tone === "danger" ? "var(--text-error)" : "var(--interactive-accent)";
    return row.createDiv({
        text: selected ? "✓" : "",
        attr: { style: `width:20px;height:20px;border:1px solid var(--background-modifier-border);border-radius:6px;display:flex;align-items:center;justify-content:center;background:${selected ? selectedColor : "transparent"};color:var(--text-on-accent);font-weight:700;flex-shrink:0;font-size:.8rem;` }
    });
}

function setRowSelected(row, selected) {
    row.classList.toggle("is-selected", !!selected);
    row.setAttribute("aria-selected", selected ? "true" : "false");
}

function renderEmptyState(container, text) {
    return container.createDiv({ text, cls: "jack-ui-empty" });
}

function createAddedItemsBanner(contentEl, options = {}) {
    if (!contentEl) return null;
    ensureStyles(contentEl);
    contentEl.querySelectorAll(":scope > .jack-ui-added-banner").forEach((element) => element.remove());
    const items = Array.isArray(options.items) ? options.items.filter(Boolean) : [];
    if (!items.length) return null;
    const noun = String(options.noun || "item").trim() || "item";
    const getTitle = typeof options.getTitle === "function" ? options.getTitle : (item) => item?.title || item?.name || "Untitled";
    const getImage = typeof options.getImage === "function" ? options.getImage : (item) => item?.cover || item?.image || "";
    const banner = contentEl.createDiv({ cls: "jack-ui-added-banner" });
    banner.setAttribute("role", "status");
    banner.setAttribute("tabindex", "0");
    banner.setAttribute("aria-live", "polite");
    banner.setAttribute("aria-label", `${items.length} ${noun}${items.length === 1 ? "" : "s"} added. Activate to show details.`);
    const count = banner.createDiv({ cls: "jack-ui-added-banner-count" });
    count.createSpan({ text: "✓", attr: { "aria-hidden": "true" } });
    count.createSpan({ text: `${items.length} ${noun}${items.length === 1 ? "" : "s"} added` });
    const list = banner.createDiv({ cls: "jack-ui-added-banner-list" });
    items.forEach((item) => {
        const row = list.createDiv({ cls: "jack-ui-added-banner-item" });
        const imageValue = getImage(item);
        const imageSource = artworkSource(options.app, imageValue);
        if (imageSource) row.createEl("img", { attr: { src: imageSource, alt: "" } });
        row.createSpan({ cls: "jack-ui-added-banner-item-label", text: String(getTitle(item) || "Untitled") });
        if (typeof options.onItem === "function") {
            row.setAttribute("role", "button");
            row.setAttribute("tabindex", "0");
            const activate = (event) => { event?.stopPropagation?.(); options.onItem(item); };
            row.onclick = activate;
            row.onkeydown = (event) => {
                if (event.key !== "Enter" && event.key !== " ") return;
                event.preventDefault();
                activate(event);
            };
        }
    });
    const toggle = () => banner.classList.toggle("is-expanded");
    count.onclick = (event) => { event.stopPropagation(); toggle(); };
    banner.onkeydown = (event) => {
        if (event.target !== banner || (event.key !== "Enter" && event.key !== " ")) return;
        event.preventDefault();
        toggle();
    };
    return banner;
}

function showUndoBanner(message, undo, options = {}) {
    const doc = options.document || (typeof document !== "undefined" ? document : null);
    if (!doc?.body || typeof undo !== "function") return null;
    const state = ensureStyles(doc.body);
    if (!state) return null;
    state.banner?.__jackCleanup();
    const banner = doc.createElement("div");
    banner.className = "jack-ui-undo-banner";
    banner.dataset.libraryAddUi = "";
    state.banner = banner;
    banner.setAttribute("role", "status");
    banner.setAttribute("aria-live", "polite");
    const copy = doc.createElement("div");
    copy.className = "jack-ui-undo-banner-message";
    copy.textContent = String(message || "Action completed.");
    const button = doc.createElement("button");
    button.type = "button";
    button.textContent = "Undo";
    banner.append(copy, button);
    doc.body.appendChild(banner);
    const view = doc.defaultView;
    const duration = Number(options.duration || 10000);
    let timer = null;
    const keyHandler = (event) => {
        if (event.defaultPrevented || isEditableTarget(event.target)) return;
        if (event.target !== doc.body && event.target !== view && event.target !== doc && !event.target?.closest?.("[data-library-add-ui]")) return;
        if (!(event.metaKey || event.ctrlKey) || event.shiftKey || String(event.key || "").toLowerCase() !== "z" || !banner.isConnected || button.disabled) return;
        event.preventDefault();
        event.stopPropagation();
        event.stopImmediatePropagation?.();
        button.click();
    };
    const detach = () => view?.removeEventListener?.("keydown", keyHandler, true);
    const cleanup = () => {
        if (state.banner === banner) state.banner = null;
        detach();
        if (timer) view?.clearTimeout?.(timer);
        button.onclick = null;
        banner.remove();
    };
    banner.__jackCleanup = cleanup;
    view?.addEventListener?.("keydown", keyHandler, true);
    timer = view?.setTimeout?.(cleanup, duration);
    button.onclick = async () => {
        button.disabled = true;
        try {
            await undo();
            if (state.banner !== banner) return;
            detach();
            if (timer) view?.clearTimeout?.(timer);
            copy.textContent = options.undoneMessage || "Action undone.";
            button.remove();
            timer = view?.setTimeout?.(cleanup, 1200);
        } catch (error) {
            copy.textContent = error?.message || "Undo failed.";
            button.disabled = false;
        }
    };
    return banner;
}

function valueAt(item, accessor) {
    if (typeof accessor === "function") return accessor(item);
    return String(accessor || "").split(".").reduce((value, key) => value?.[key], item);
}

function filterSortGroup(items = [], options = {}) {
    const { query = "", queryFields = [], filters = {}, filterDefinitions = {}, sortBy = "", sortDefinitions = {}, direction = "asc", groupBy = "None", groupDefinitions = {} } = options;
    const normalizedQuery = String(query || "").trim().toLocaleLowerCase();
    let output = [...items];
    if (normalizedQuery) {
        output = output.filter((item) => queryFields.some((field) => String(valueAt(item, field) ?? "").toLocaleLowerCase().includes(normalizedQuery)));
    }
    Object.entries(filters).forEach(([key, expected]) => {
        if (expected == null || expected === "" || expected === "All") return;
        const definition = filterDefinitions[key] || key;
        output = output.filter((item) => {
            const actual = valueAt(item, definition);
            return Array.isArray(actual) ? actual.map(String).includes(String(expected)) : String(actual ?? "") === String(expected);
        });
    });
    const comparator = sortDefinitions[sortBy];
    if (typeof comparator === "function") output.sort((left, right) => comparator(left, right) * (direction === "desc" ? -1 : 1));
    const groups = new Map();
    if (!groupBy || groupBy === "None") groups.set("all", output);
    else {
        const accessor = groupDefinitions[groupBy] || groupBy;
        output.forEach((item) => {
            const raw = valueAt(item, accessor);
            const keys = Array.isArray(raw) && raw.length ? raw : [raw || "Other"];
            keys.forEach((key) => {
                const normalized = String(key || "Other");
                if (!groups.has(normalized)) groups.set(normalized, []);
                groups.get(normalized).push(item);
            });
        });
    }
    return { items: output, groups };
}

function createListRefinement(options = {}) {
    const {
        sortOptions = [{ value: "Name", label: "Name", compare: (a, b) => String(a.title || a.name || "").localeCompare(String(b.title || b.name || "")) }],
        groupOptions = [{ value: "None", label: "None", get: () => "all" }],
        sortValue = sortOptions[0]?.value || "Name",
        groupValue = "None",
        direction = "asc"
    } = options;
    const state = { sortValue, groupValue, direction, renderLimit: 40 };
    const api = {
        state,
        process(items = []) {
            const sort = sortOptions.find((item) => item.value === state.sortValue);
            const output = [...items];
            if (sort?.compare) output.sort((a, b) => sort.compare(a, b) * (state.direction === "desc" ? -1 : 1));
            const groups = new Map();
            const group = groupOptions.find((item) => item.value === state.groupValue);
            output.forEach((item) => {
                const key = state.groupValue === "None" ? "all" : String(group?.get?.(item) || "Other");
                if (!groups.has(key)) groups.set(key, []);
                groups.get(key).push(item);
            });
            return { items: output, groups };
        },
        renderToolbar(contentEl, { count = 0, onChange = () => {} } = {}) {
            api.onChange = onChange;
            api.mobileState ||= { viewMode: "list", cardColumns: 2, cardWidth: "comfortable", filters: {}, sortValue: state.sortValue, groupValue: state.groupValue, direction: state.direction };
            api.mobileState.sortValue = state.sortValue;
            api.mobileState.groupValue = state.groupValue;
            api.mobileState.direction = state.direction;
            return createResultsBar(contentEl, {
                surfaceId: `picker-${contentEl.dataset.surface || "list"}`,
                count, state: api.mobileState,
                sortOptions: sortOptions.map(({ value, label }) => ({ value, label })),
                groupOptions: groupOptions.map(({ value, label }) => ({ value, label })),
                includeView: false,
                onApply: (next) => {
                    state.sortValue = next.sortValue;
                    state.groupValue = next.groupValue;
                    state.direction = next.direction;
                    state.renderLimit = 40;
                    onChange();
                }
            });
        },
        renderGroups(container, groups, renderItem) {
            let index = 0;
            let rendered = 0;
            const total = [...groups.values()].reduce((sum, items) => sum + items.length, 0);
            [...groups.entries()].forEach(([name, items]) => {
                const visibleItems = items.slice(0, Math.max(0, state.renderLimit - rendered));
                if (visibleItems.length && state.groupValue !== "None") container.createDiv({ cls: "jack-ui-group-header", text: `${name} · ${items.length}` });
                visibleItems.forEach((item) => { renderItem(item, index++, items); rendered += 1; });
            });
            if (rendered < total) {
                const more = createButton(container, { text: `Show ${Math.min(40, total - rendered)} more · ${rendered} of ${total}` });
                more.classList.add("jack-ui-progress-sentinel");
                more.style.width = "100%";
                more.onclick = () => { state.renderLimit += 40; api.onChange?.(); };
            }
        }
    };
    return api;
}

async function openFormModal(app, tp, options = {}) {
    const { title = "Details", description = "", eyebrow = "", fields = [], submitLabel = "Continue", initialValues = {} } = options;
    return await new Promise((resolve) => {
        class FormModal extends createModalBase(tp.obsidian.Modal) {
            constructor() { super(app); this.values = { ...initialValues }; this.resolved = false; }
            onOpen() {
                applyModalScaffold(this.contentEl, { maxWidth: options.maxWidth || "620px", maxHeight: options.maxHeight || "88dvh", fillHeight: fields.length > 5, surface: "form" });
                createHeader(this.contentEl, { title, description, eyebrow });
                const body = this.contentEl.createDiv({ attr: { style: "flex:1 1 auto;min-height:0;overflow:auto;padding:2px;" } });
                const section = createSection(body, { title: options.sectionTitle || "Details", description: options.sectionDescription || "" });
                const grid = section.createDiv({ cls: "jack-ui-form-grid" });
                let firstInput = null;
                const formId = String(options.surfaceId || title || "form").toLocaleLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "form";
                fields.forEach((field, fieldIndex) => {
                    const wrap = grid.createDiv({ cls: `jack-ui-field${field.wide ? " is-wide" : ""}` });
                    const fieldId = `jack-${formId}-${String(field.key || fieldIndex).replace(/[^a-z0-9_-]+/gi, "-")}-${fieldIndex}`;
                    const descriptionId = `${fieldId}-description`;
                    const labelTag = field.type === "multiselect" ? "div" : "label";
                    wrap.createEl(labelTag, {
                        cls: "jack-ui-field-label",
                        text: `${field.label}${field.required ? " *" : ""}`,
                        attr: field.type === "multiselect" ? {} : { for: fieldId }
                    });
                    if (field.description) wrap.createDiv({ cls: "jack-ui-muted", text: field.description, attr: { id: descriptionId } });
                    let input;
                    if (field.type === "textarea") input = wrap.createEl("textarea", { attr: { rows: String(field.rows || 3), placeholder: field.placeholder || "" } });
                    else if (field.type === "multiselect") {
                        input = wrap.createDiv({ cls: "jack-ui-choice-grid", attr: { role: "group", "aria-label": field.label, ...(field.description ? { "aria-describedby": descriptionId } : {}) } });
                        const selected = new Set(Array.isArray(initialValues[field.key]) ? initialValues[field.key] : []);
                        (field.options || []).forEach((item) => {
                            const normalized = typeof item === "object" ? item : { label: item, value: item };
                            const label = input.createEl("label", { cls: "jack-ui-choice" });
                            const checkbox = label.createEl("input", { type: "checkbox" }); checkbox.checked = selected.has(normalized.value);
                            label.createSpan({ text: normalized.label });
                            checkbox.onchange = () => { checkbox.checked ? selected.add(normalized.value) : selected.delete(normalized.value); this.values[field.key] = [...selected]; update(); };
                        });
                        this.values[field.key] = [...selected];
                    }
                    else if (field.type === "select") {
                        input = wrap.createEl("select");
                        (field.options || []).forEach((item) => { const normalized = typeof item === "object" ? item : { label: item, value: item }; input.createEl("option", { text: normalized.label, value: normalized.value }); });
                    } else if (field.type === "checkbox") input = wrap.createEl("input", { type: "checkbox" });
                    else input = wrap.createEl("input", { type: field.type || "text", placeholder: field.placeholder || "", attr: { ...(field.min != null ? { min: String(field.min) } : {}), ...(field.max != null ? { max: String(field.max) } : {}), ...(field.step != null ? { step: String(field.step) } : {}) } });
                    const initial = this.values[field.key] ?? field.value ?? (field.type === "checkbox" ? false : "");
                    if (field.type !== "multiselect") {
                        input.id = fieldId;
                        if (field.description) input.setAttribute("aria-describedby", descriptionId);
                        if (field.type === "checkbox") input.checked = !!initial; else input.value = String(initial);
                        this.values[field.key] = initial;
                        input.oninput = () => { this.values[field.key] = field.type === "checkbox" ? input.checked : input.value; update(); };
                        input.onchange = input.oninput;
                    }
                    if (!firstInput) firstInput = input.matches?.("input, select, textarea, button") ? input : input.querySelector?.("input, select, textarea, button");
                });
                const { buttonWrap } = createFooter(this.contentEl, { leftText: options.footerText || "Required fields are marked *" });
                createButton(buttonWrap, { text: "Cancel", onClick: () => this.close() });
                const submit = createButton(buttonWrap, { text: submitLabel, cta: options.submitTone !== "danger", danger: options.submitTone === "danger", onClick: () => commit() });
                const update = () => { submit.disabled = fields.some((field) => field.required && !String(this.values[field.key] ?? "").trim()); };
                const commit = () => { if (submit.disabled) return; this.resolved = true; resolve({ ...this.values }); this.close(); };
                this.contentEl.onkeydown = (event) => { if ((event.metaKey || event.ctrlKey) && event.key === "Enter") { event.preventDefault(); commit(); } };
                update();
                if (!tp.obsidian.Platform.isMobile) setTimeout(() => firstInput?.focus(), 20);
            }
            onClose() { if (!this.resolved) resolve(null); this.contentEl.onkeydown = null; }
        }
        new FormModal().open();
    });
}

async function openChoiceModal(app, tp, options = {}) {
    const items = options.items || [];
    if (!items.length) return null;
    const supportsSearch = options.search !== false && items.length > (options.searchThreshold ?? 8);
    const supportsRefinement = options.refine !== false && (options.alwaysRefine === true || items.length > (options.refineThreshold ?? 8));
    const supportsView = options.includeView ?? items.length > (options.viewThreshold ?? 8);
    const titleOf = options.getTitle || ((item) => item?.title || item?.name || String(item));
    const subtitleOf = options.getSubtitle || (() => "");
    const groupOf = options.getGroup || (() => "Other");
    return await new Promise((resolve) => {
        class ChoiceModal extends createModalBase(tp.obsidian.Modal) {
            constructor() { super(app); this.query = ""; this.sort = "Relevance"; this.group = "None"; this.direction = "asc"; this.view = supportsView && !tp.obsidian.Platform.isMobile ? "grid" : "list"; this.cardWidth = tp.obsidian.Platform.isMobile ? "compact" : "comfortable"; this.resolved = false; }
            onOpen() { this.render(); }
            visible() {
                const query = this.query.trim().toLocaleLowerCase();
                let output = items.filter((item) => !query || `${titleOf(item)} ${subtitleOf(item)}`.toLocaleLowerCase().includes(query));
                if (this.sort === "Name") output = [...output].sort((a, b) => titleOf(a).localeCompare(titleOf(b)) * (this.direction === "desc" ? -1 : 1));
                const groups = new Map();
                output.forEach((item) => { const key = this.group === "None" ? "all" : String(groupOf(item) || "Other"); if (!groups.has(key)) groups.set(key, []); groups.get(key).push(item); });
                return { output, groups };
            }
            render() {
                applyModalScaffold(this.contentEl, { maxWidth: options.maxWidth || "760px", maxHeight: "min(760px, 88dvh)", fillHeight: supportsSearch || supportsRefinement || items.length > 8, surface: options.surfaceId || "choice" });
                createHeader(this.contentEl, { title: options.title || "Choose an Item", description: options.description || "Search and choose one result.", eyebrow: options.eyebrow || "" });
                if (supportsSearch) createSearchInput(this.contentEl, { value: this.query, placeholder: options.placeholder || "Filter results…", tp, onInput: (value) => { this.query = value; this.render(); requestAnimationFrame(() => { const input = this.contentEl.querySelector(".jack-ui-search"); input?.focus(); input?.setSelectionRange(value.length, value.length); }); } });
                const { output, groups } = this.visible();
                this.resultsState ||= { viewMode: this.view, cardColumns: 2, cardWidth: this.cardWidth, filters: {}, sortValue: this.sort, groupValue: this.group, direction: this.direction };
                Object.assign(this.resultsState, { viewMode: this.view, cardWidth: this.cardWidth, sortValue: this.sort, groupValue: this.group, direction: this.direction });
                if (supportsRefinement || supportsView) createResultsBar(this.contentEl, {
                    surfaceId: options.surfaceId || `choice-${String(options.title || "items").toLowerCase().replace(/[^a-z0-9]+/g, "-")}`,
                    count: output.length, state: this.resultsState,
                    sortOptions: supportsRefinement ? ["Relevance", "Name"] : [], groupOptions: supportsRefinement && options.getGroup ? ["None", options.groupLabel || "Group"] : [],
                    includeView: supportsView,
                    onApply: (next) => { this.sort = next.sortValue; this.group = next.groupValue; this.direction = next.direction; this.view = next.viewMode; this.cardWidth = next.cardWidth; this.render(); },
                    onViewMode: (value) => { this.view = value; this.resultsState.viewMode = value; this.render(); }
                });
                else this.contentEl.dataset.hasResults = output.length ? "true" : "false";
                this.view = this.resultsState.viewMode;
                const list = createListContainer(this.contentEl, { minHeight: items.length > 8 ? "280px" : "0" });
                if (this.view === "grid") { list.classList.add("jack-ui-card-grid"); setCardWidth(this.contentEl, this.cardWidth); list.style.padding = "10px"; }
                applyResultsLayout(list, this.contentEl, this.resultsState);
                [...groups.entries()].forEach(([name, groupItems]) => {
                    if (this.group !== "None") { const header = list.createDiv({ cls: "jack-ui-group-header", text: `${name} · ${groupItems.length}` }); if (this.view === "grid") header.style.gridColumn = "1 / -1"; }
                    groupItems.forEach((item) => {
                        const row = list.createDiv({ cls: "jack-ui-result", attr: { role: "button", tabindex: "0", style: `cursor:pointer;${this.view === "grid" ? "border:var(--jack-ui-border);border-radius:11px;" : ""}` } });
                        row.createDiv({ text: titleOf(item), attr: { style: "font-weight:650;line-height:1.3;" } });
                        const subtitle = subtitleOf(item); if (subtitle) row.createDiv({ text: subtitle, cls: "jack-ui-muted", attr: { style: "margin-top:4px;line-height:1.35;" } });
                        const choose = () => { this.resolved = true; resolve(item); this.close(); }; row.onclick = choose; row.onkeydown = (event) => { if (event.key === "Enter" || event.key === " ") { event.preventDefault(); choose(); } };
                    });
                });
                if (!output.length) renderEmptyState(list, options.emptyText || "No matching results.");
                const { buttonWrap } = createFooter(this.contentEl);
                createButton(buttonWrap, { text: "Cancel", onClick: () => this.close() });
            }
            onClose() { if (!this.resolved) resolve(null); }
        }
        new ChoiceModal().open();
    });
}

function isCompactMobile(contentEl) {
    const view = contentEl?.ownerDocument?.defaultView;
    return !!(contentEl?.ownerDocument?.body?.classList?.contains("is-mobile") || view?.innerWidth <= 600);
}

function readResultsPreference(contentEl, surfaceId, defaults = {}) {
    const fallback = { viewMode: defaults.viewMode || "list", cardColumns: defaults.cardColumns || 2, cardWidth: defaults.cardWidth || "comfortable" };
    if (!surfaceId) return fallback;
    try {
        const storage = contentEl.ownerDocument.defaultView.localStorage;
        const records = JSON.parse(storage.getItem(RESULTS_PREFS_SLOT) || "{}");
        return { ...fallback, ...(records[surfaceId] || {}) };
    } catch (_) { return fallback; }
}

function writeResultsPreference(contentEl, surfaceId, value = {}) {
    if (!surfaceId) return;
    try {
        const storage = contentEl.ownerDocument.defaultView.localStorage;
        const records = JSON.parse(storage.getItem(RESULTS_PREFS_SLOT) || "{}");
        records[surfaceId] = { ...(records[surfaceId] || {}), ...value };
        storage.setItem(RESULTS_PREFS_SLOT, JSON.stringify(records));
    } catch (_) {}
}

function normalizeOption(item) {
    return typeof item === "object" ? item : { label: String(item), value: item };
}

function openRefinementSheet(contentEl, options = {}) {
    contentEl.querySelector(".jack-ui-sheet-layer")?.remove();
    const {
        title = "Refine", state = {}, filters = [], sortOptions = [], groupOptions = [],
        includeView = true, includeCardColumns = true, includeCardWidth = includeView, onApply = () => {}, onClose = () => {}
    } = options;
    const draft = { ...state, filters: { ...(state.filters || {}) } };
    const layer = contentEl.createDiv({ cls: "jack-ui-sheet-layer", attr: { role: "dialog", "aria-modal": "true" } });
    const backdrop = layer.createDiv({ cls: "jack-ui-sheet-backdrop" });
    const panel = layer.createDiv({ cls: "jack-ui-sheet-panel" });
    const inertSiblings = [...contentEl.children].filter((element) => element !== layer);
    inertSiblings.forEach((element) => { element.inert = true; });
    const header = panel.createDiv({ cls: "jack-ui-sheet-header" });
    linkSheetHeading(layer, header.createEl("h3", { cls: "jack-ui-sheet-title", text: title }));
    const closeButton = createButton(header, { icon: "×", iconOnly: true, ariaLabel: "Close refinement options" });
    const body = panel.createDiv({ cls: "jack-ui-sheet-body" });

    const view = contentEl.ownerDocument.defaultView;
    let captureEscape = null;
    let scopeEscape = null;
    const close = () => {
        if (captureEscape) view?.removeEventListener?.("keydown", captureEscape, true);
        if (scopeEscape) contentEl.__jackModalInstance?.scope?.unregister?.(scopeEscape);
        inertSiblings.forEach((element) => { element.inert = false; });
        layer.remove();
        onClose();
    };
    captureEscape = (event) => {
        if (event.key !== "Escape" || !layer.isConnected) return;
        event.preventDefault();
        event.stopPropagation();
        event.stopImmediatePropagation?.();
        close();
    };
    view?.addEventListener?.("keydown", captureEscape, true);
    const modalScope = contentEl.__jackModalInstance?.scope;
    if (modalScope?.register) {
        scopeEscape = modalScope.register([], "Escape", () => {
            if (!layer.isConnected) return true;
            close();
            return false;
        });
        const registeredIndex = modalScope.keys?.indexOf?.(scopeEscape) ?? -1;
        if (registeredIndex > 0) {
            modalScope.keys.splice(registeredIndex, 1);
            modalScope.keys.unshift(scopeEscape);
        }
    }
    backdrop.onclick = close;
    closeButton.onclick = close;

    const addSection = (label, entries, selectedValue, onSelect) => {
        if (!entries.length) return;
        const normalizedEntries = entries.map(normalizeOption);
        const section = body.createDiv({ cls: "jack-ui-sheet-section" });
        section.classList.toggle("is-wide", normalizedEntries.length > 8);
        section.createDiv({ cls: "jack-ui-sheet-section-title", text: label });
        const list = section.createDiv({ cls: "jack-ui-option-list" });
        if (normalizedEntries.length > 12) {
            list.classList.add("is-scrollable");
            const search = section.createEl("input", { type: "search", cls: "jack-ui-option-search", placeholder: `Search ${label.toLowerCase()}…`, attr: { "aria-label": `Search ${label}` } });
            section.insertBefore(search, list);
            search.oninput = () => {
                const query = search.value.trim().toLocaleLowerCase();
                buttons.forEach(({ button: optionButton }) => { optionButton.style.display = !query || optionButton.textContent.toLocaleLowerCase().includes(query) ? "flex" : "none"; });
            };
        }
        const buttons = [];
        normalizedEntries.forEach((entry) => {
            const button = list.createEl("button", { cls: "jack-ui-option-row", attr: { type: "button", "data-value": String(entry.value) } });
            button.createSpan({ text: entry.label });
            const check = button.createSpan({ cls: "jack-ui-option-check", text: String(selectedValue) === String(entry.value) ? "✓" : "" });
            button.classList.toggle("is-selected", String(selectedValue) === String(entry.value));
            button.onclick = () => {
                onSelect(entry.value);
                buttons.forEach(({ button: other, check: otherCheck }) => {
                    const selected = other.dataset.value === String(entry.value);
                    other.classList.toggle("is-selected", selected);
                    otherCheck.textContent = selected ? "✓" : "";
                });
            };
            buttons.push({ button, check });
        });
    };

    filters.forEach((filter) => addSection(filter.label, [{ label: filter.allLabel || "All", value: filter.allValue ?? "All" }, ...(filter.options || [])], draft.filters[filter.key] ?? filter.value ?? filter.allValue ?? "All", (value) => { draft.filters[filter.key] = value; }));
    addSection("Sort", sortOptions, draft.sortValue, (value) => { draft.sortValue = value; });
    if (sortOptions.length) addSection("Direction", [{ label: "Ascending", value: "asc" }, { label: "Descending", value: "desc" }], draft.direction || "asc", (value) => { draft.direction = value; });
    addSection("Group", groupOptions, draft.groupValue || "None", (value) => { draft.groupValue = value; });
    if (includeView) addSection("View", [{ label: "List", value: "list" }, { label: "Cards", value: "grid" }], draft.viewMode || "list", (value) => { draft.viewMode = value; });
    if (includeCardColumns) addSection("Card layout", [{ label: "Two columns", value: 2 }, { label: "One column", value: 1 }], Number(draft.cardColumns || 2), (value) => { draft.cardColumns = Number(value); });
    if (includeCardWidth) addSection("Card width", [{ label: "Compact", value: "compact" }, { label: "Comfortable", value: "comfortable" }, { label: "Wide", value: "wide" }], draft.cardWidth || "comfortable", (value) => { draft.cardWidth = value; });

    const footer = panel.createDiv({ cls: "jack-ui-sheet-footer" });
    const reset = createButton(footer, { text: "Reset" });
    const done = createButton(footer, { text: "Done", cta: true });
    reset.onclick = () => {
        draft.filters = {};
        draft.sortValue = sortOptions[0] ? normalizeOption(sortOptions[0]).value : "";
        draft.direction = "asc";
        draft.groupValue = groupOptions[0] ? normalizeOption(groupOptions[0]).value : "None";
        draft.viewMode = "list";
        draft.cardColumns = 2;
        draft.cardWidth = "comfortable";
        onApply(draft);
        close();
    };
    done.onclick = () => { onApply(draft); close(); };
    const keyHandler = (event) => {
        if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); event.stopImmediatePropagation?.(); close(); return; }
        if (event.key !== "Tab") return;
        const focusable = [...panel.querySelectorAll("button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex='-1'])")];
        if (!focusable.length) return;
        const first = focusable[0], last = focusable[focusable.length - 1];
        if (event.shiftKey && contentEl.ownerDocument.activeElement === first) { event.preventDefault(); last.focus(); }
        else if (!event.shiftKey && contentEl.ownerDocument.activeElement === last) { event.preventDefault(); first.focus(); }
    };
    layer.addEventListener("keydown", keyHandler);
    setTimeout(() => closeButton.focus(), 20);
    return { layer, panel, close };
}

function createResultsBar(contentEl, options = {}) {
    const {
        surfaceId = "", count = 0, state = {}, filters = [], sortOptions = [], groupOptions = [],
        onApply = () => {}, onViewMode = null, label = "results", includeView = true
    } = options;
    const compact = isCompactMobile(contentEl);
    const preferenceSurfaceId = surfaceId ? `${surfaceId}:${compact ? "compact" : "desktop"}` : "";
    const preferences = readResultsPreference(contentEl, preferenceSurfaceId, { viewMode: state.viewMode || "list", cardColumns: state.cardColumns || 2, cardWidth: state.cardWidth || "comfortable" });
    if (!state.__preferencesLoaded) {
        state.viewMode = preferences.viewMode;
        state.cardColumns = preferences.cardColumns;
        state.cardWidth = preferences.cardWidth;
        state.__preferencesLoaded = true;
    }
    contentEl.dataset.hasResults = count > 0 ? "true" : "false";
    contentEl.classList.toggle("is-low-result-count", count > 0 && count <= 3);
    const bar = contentEl.createDiv({ cls: "jack-ui-results-bar" });
    const countEl = bar.createDiv({ cls: "jack-ui-results-count", text: `${count} ${label}`, attr: { "aria-live": "polite" } });
    const refineButton = createButton(bar, { text: "Refine", ariaLabel: "Refine results" });
    const viewButton = createButton(bar, { text: state.viewMode === "grid" ? "Cards" : "List", ariaLabel: `Current view: ${state.viewMode === "grid" ? "Cards" : "List"}. Change view.` });
    refineButton.dataset.interfaceControl = "refine";
    viewButton.dataset.interfaceControl = "view";
    const syncViewButton = () => {
        const cards = state.viewMode === "grid";
        viewButton.textContent = cards ? "Cards" : "List";
        viewButton.setAttribute("aria-label", `Current view: ${cards ? "Cards" : "List"}. Change view.`);
        viewButton.setAttribute("aria-pressed", cards ? "true" : "false");
    };
    syncViewButton();
    viewButton.onclick = () => {
        state.viewMode = state.viewMode === "grid" ? "list" : "grid";
        syncViewButton();
        writeResultsPreference(contentEl, preferenceSurfaceId, { viewMode: state.viewMode });
        if (onViewMode) onViewMode(state.viewMode); else onApply(state);
    };
    if (!includeView) viewButton.remove();
    refineButton.onclick = () => openRefinementSheet(contentEl, {
        state, filters, sortOptions, groupOptions,
        includeView,
        // Keep card density discoverable even when the sheet was opened from
        // List view. Otherwise people have to switch views, dismiss, and reopen
        // Refine before the width choice appears.
        includeCardColumns: includeView && compact,
        onApply: (draft) => {
            Object.assign(state, draft);
            writeResultsPreference(contentEl, preferenceSurfaceId, { viewMode: state.viewMode, cardColumns: state.cardColumns, cardWidth: state.cardWidth });
            onApply(state);
        },
        onClose: () => setTimeout(() => refineButton.focus(), 0)
    });
    if (!filters.length && !sortOptions.length && !groupOptions.length && !includeView) refineButton.remove();
    return { bar, countEl, refineButton, viewButton };
}

class ResultSurfaceController {
    constructor(config = {}) {
        this.contentEl = config.contentEl;
        this.listEl = config.listEl;
        this.surfaceId = config.surfaceId || this.contentEl?.dataset?.surface || "results";
        this.state = config.state || { viewMode: "list", cardColumns: 2, cardWidth: "comfortable", filters: {} };
        this.capabilities = Object.assign({ refine: true, view: false }, config.capabilities || {});
        this.filters = this.capabilities.refine ? (config.filters || []) : [];
        this.sortOptions = this.capabilities.refine && this.capabilities.sort !== false ? (config.sortOptions || []) : [];
        this.groupOptions = this.capabilities.refine && this.capabilities.group !== false ? (config.groupOptions || []) : [];
        this.onApply = typeof config.onApply === "function" ? config.onApply : () => {};
        this.onViewMode = typeof config.onViewMode === "function" ? config.onViewMode : null;
        this.label = config.label || "results";
        this.count = Number(config.count || 0);
        this.progressive = config.progressive !== false;
        this.pageSize = Number(config.pageSize || 0);
        this.observer = null;
        this.renderObserver = null;
        this.progressiveTimer = null;
        if (!this.contentEl || !this.listEl) throw new Error(`ResultSurfaceController(${this.surfaceId}) requires contentEl and listEl`);
        if (this.capabilities.view && !this.onViewMode && typeof config.onApply !== "function") {
            throw new Error(`ResultSurfaceController(${this.surfaceId}) declared View without a renderer`);
        }
        this.mount();
    }

    mount() {
        this.contentEl.dataset.surface = this.surfaceId;
        this.listEl.setAttribute("role", "listbox");
        if (!this.listEl.getAttribute("aria-label")) this.listEl.setAttribute("aria-label", `${this.label[0]?.toUpperCase() || "R"}${this.label.slice(1)}`);
        [...this.contentEl.querySelectorAll("[data-results-controller]")]
            .find((element) => element.dataset.resultsController === this.surfaceId)?.remove();
        const rendererView = this.state.viewMode || "list";
        this.controls = createResultsBar(this.contentEl, {
            surfaceId: this.surfaceId,
            count: this.count,
            label: this.label,
            state: this.state,
            filters: this.filters,
            sortOptions: this.sortOptions,
            groupOptions: this.groupOptions,
            includeView: Boolean(this.capabilities.view),
            onApply: (next) => this.apply(next),
            onViewMode: this.capabilities.view ? (value) => this.setView(value) : null
        });
        this.controls.bar.dataset.resultsController = this.surfaceId;
        this.listEl.before(this.controls.bar);
        if (rendererView !== this.state.viewMode) {
            this.contentEl.ownerDocument.defaultView.setTimeout(() => {
                if (!this.listEl?.isConnected) return;
                if (this.onViewMode) this.onViewMode(this.state.viewMode, this.state);
                else this.onApply(this.state);
                this.applyLayout();
            }, 0);
        }
        this.applyLayout();
        if (this.progressive) {
            const ViewMutationObserver = this.contentEl.ownerDocument.defaultView.MutationObserver;
            this.renderObserver = new ViewMutationObserver((mutations) => {
                const meaningful = mutations.some((mutation) => [...mutation.addedNodes, ...mutation.removedNodes]
                    .some((node) => node.nodeType === 1 && !node.classList?.contains("jack-ui-progress-sentinel")));
                if (!meaningful) return;
                this.contentEl.ownerDocument.defaultView.clearTimeout(this.progressiveTimer);
                this.progressiveTimer = this.contentEl.ownerDocument.defaultView.setTimeout(() => {
                    if (!this.listEl?.isConnected) return;
                    normalizeResultDetails(this.listEl);
                    this.applyProgressiveWindow();
                }, 0);
            });
            this.renderObserver.observe(this.listEl, { childList: true });
        }
        return this;
    }

    apply(next = this.state) {
        Object.assign(this.state, next);
        this.onApply(this.state);
        this.applyLayout();
        return this.state;
    }

    setView(value) {
        this.state.viewMode = value;
        if (this.onViewMode) this.onViewMode(value, this.state);
        else this.onApply(this.state);
        this.applyLayout();
    }

    applyLayout() {
        applyResultsLayout(this.listEl, this.contentEl, this.state);
        return this.listEl;
    }

    updateCount(count) {
        this.count = Number(count || 0);
        this.contentEl.dataset.hasResults = this.count > 0 ? "true" : "false";
        this.contentEl.classList.toggle("is-low-result-count", this.count > 0 && this.count <= 3);
        if (this.controls?.countEl) this.controls.countEl.textContent = `${this.count} ${this.label}`;
    }

    refresh(count = this.count) {
        this.updateCount(count);
        this.applyLayout();
        normalizeResultDetails(this.listEl);
        if (this.progressive) this.applyProgressiveWindow();
        this.contentEl.ownerDocument.defaultView.requestAnimationFrame(() => {
            this.applyLayout();
            if (this.progressive) this.applyProgressiveWindow();
        });
    }

    applyProgressiveWindow() {
        if (!this.listEl?.isConnected) return;
        this.observer?.disconnect?.();
        this.listEl.querySelector(":scope > .jack-ui-progress-sentinel")?.remove();
        const compact = isCompactMobile(this.contentEl);
        const pageSize = this.pageSize || (this.state.viewMode === "grid" || compact ? 20 : 40);
        if (!Number.isFinite(this.state.renderLimit) || this.state.renderLimit < pageSize) this.state.renderLimit = pageSize;
        const children = [...this.listEl.children];
        const items = children.filter((element) => !element.classList.contains("jack-ui-group-header") && !element.classList.contains("group-header"));
        items.forEach((item) => {
            if (!item.hasAttribute("role")) item.setAttribute("role", "option");
            if (!item.hasAttribute("tabindex")) item.setAttribute("tabindex", "0");
        });
        items.forEach((item, index) => {
            if (index < this.state.renderLimit) item.style.removeProperty("display");
            else item.style.setProperty("display", "none", "important");
        });
        children.filter((element) => element.classList.contains("jack-ui-group-header") || element.classList.contains("group-header")).forEach((header) => {
            let sibling = header.nextElementSibling;
            let visible = false;
            while (sibling && !sibling.classList.contains("jack-ui-group-header") && !sibling.classList.contains("group-header")) {
                if (sibling.style.display !== "none") { visible = true; break; }
                sibling = sibling.nextElementSibling;
            }
            header.style.display = visible ? "" : "none";
        });
        const shown = Math.min(this.state.renderLimit, items.length);
        if (shown >= items.length) return;
        const sentinel = this.listEl.ownerDocument.createElement("button");
        sentinel.type = "button";
        sentinel.className = "jack-ui-button jack-ui-progress-sentinel";
        sentinel.textContent = `Show ${Math.min(pageSize, items.length - shown)} more · ${shown} of ${items.length}`;
        sentinel.addEventListener("click", () => { this.state.renderLimit += pageSize; this.applyProgressiveWindow(); });
        this.listEl.appendChild(sentinel);
        const Observer = this.listEl.ownerDocument.defaultView?.IntersectionObserver;
        if (Observer) {
            this.observer = new Observer((entries) => {
                if (!entries.some((entry) => entry.isIntersecting)) return;
                this.state.renderLimit += pageSize;
                this.applyProgressiveWindow();
            }, { root: this.listEl, rootMargin: "180px" });
            this.observer.observe(sentinel);
        }
        this.listEl.dataset.jackProgressiveWindow = "true";
    }

    destroy() {
        this.observer?.disconnect?.();
        this.renderObserver?.disconnect?.();
        this.contentEl?.ownerDocument?.defaultView?.clearTimeout?.(this.progressiveTimer);
        this.controls?.bar?.remove();
        this.controls = null;
    }
}

function applyResultsLayout(container, contentEl, state = {}) {
    const surfaceState = contentEl.dataset.surfaceState;
    if (surfaceState === "idle" || surfaceState === "empty") {
        container.classList.remove("jack-ui-card-grid");
        delete container.dataset.cardColumns;
        container.style.removeProperty("grid-template-columns");
        container.style.removeProperty("gap");
        return container;
    }
    const grid = state.viewMode === "grid";
    container.classList.toggle("jack-ui-card-grid", grid);
    container.dataset.jackResultsView = grid ? "grid" : "list";
    container.style.setProperty("display", grid ? "grid" : "block", "important");
    const compact = isCompactMobile(contentEl);
    if (compact) container.dataset.cardColumns = String(Number(state.cardColumns || 2));
    else delete container.dataset.cardColumns;
    container.style.width = "100%";
    container.style.maxWidth = "100%";
    container.style.minWidth = "0";
    setCardWidth(contentEl, state.cardWidth || "comfortable");
    if (grid) {
        const columns = compact
            ? `repeat(${Number(state.cardColumns || 2)}, minmax(0, 1fr))`
            : "repeat(auto-fill, minmax(min(100%, var(--jack-ui-card-min)), 1fr))";
        container.style.setProperty("grid-template-columns", columns, "important");
        container.style.setProperty("gap", "var(--jack-ui-space-3)");
    } else {
        container.style.removeProperty("grid-template-columns");
        container.style.removeProperty("gap");
    }
    return container;
}

function createProgressiveRenderer(container, options = {}) {
    const {
        items = [], state = {}, renderItem = () => {}, listPageSize = 40, cardPageSize = 20,
        onCount = () => {}, emptyText = "No results.", observerRoot = container
    } = options;
    const requestedPageSize = state.viewMode === "grid" ? cardPageSize : listPageSize;
    const pageSize = state.viewMode !== "grid" && isCompactMobile(container.closest?.(".jack-interface") || container)
        ? Math.min(20, requestedPageSize)
        : requestedPageSize;
    if (!Number.isFinite(state.renderLimit) || state.renderLimit < pageSize) state.renderLimit = pageSize;
    const shown = items.slice(0, state.renderLimit);
    container.empty();
    if (!shown.length) renderEmptyState(container, emptyText);
    shown.forEach((item, index) => renderItem(item, index));
    onCount(shown.length, items.length);
    let observer = null;
    if (shown.length < items.length) {
        const sentinel = container.createDiv({ cls: "jack-ui-progress-sentinel", text: `Loading more · ${shown.length} of ${items.length}` });
        const view = container.ownerDocument.defaultView;
        observer = new view.IntersectionObserver((entries) => {
            if (!entries.some((entry) => entry.isIntersecting)) return;
            observer.disconnect();
            state.renderLimit += pageSize;
            options.onLoadMore?.();
        }, { root: observerRoot, rootMargin: "240px" });
        observer.observe(sentinel);
    }
    return { shown, observer };
}

function installProgressiveScroll(container, options = {}) {
    const { hasMore = false, onLoadMore = () => {}, threshold = 320 } = options;
    container.onscroll = null;
    if (!hasMore) return null;
    let scheduled = false;
    let loading = false;
    const check = () => {
        scheduled = false;
        if (loading || container.scrollHeight - container.scrollTop - container.clientHeight > threshold) return;
        loading = true;
        onLoadMore();
    };
    container.onscroll = () => {
        if (scheduled) return;
        scheduled = true;
        container.ownerDocument.defaultView.requestAnimationFrame(check);
    };
    return { check, disconnect: () => { container.onscroll = null; } };
}

function adoptLegacyResultsSurface(contentEl, modal, options = {}) {
    const inferredSurface = options.surfaceId || modal?.constructor?.name || "legacy-results";
    adoptModal(contentEl, { surface: inferredSurface });
    // Generic wrapper classes adopt a modal before the concrete renderer is
    // known. Never let unrelated legacy surfaces share one preference bucket.
    if (!contentEl.dataset.surface || ["legacy", "default", "legacy-results"].includes(contentEl.dataset.surface)) {
        contentEl.dataset.surface = inferredSurface;
    }
    if (!modal) return null;
    const compact = isCompactMobile(contentEl);
    if (compact) {
        ensureMobileNavigationNow(contentEl);
        contentEl.style.height = "100%";
        contentEl.style.maxHeight = "100%";
        contentEl.style.padding = "8px 12px 0";
    }
    contentEl.style.overflowX = "hidden";
    const legacyHeading = contentEl.querySelector(":scope > h1, :scope > h2");
    legacyHeading?.classList.add("jack-ui-legacy-heading");
    const searchInput = contentEl.querySelector("input[type='search'], input[type='text']");
    const searchRow = searchInput?.parentElement;
    if (searchRow) {
        searchRow.classList.add("jack-ui-search-row");
        searchInput.classList.add("jack-ui-search");
        searchInput.style.minWidth = "0";
        const actionHost = [...searchRow.children].find((element) => element !== searchInput && element.querySelector?.("button"));
        const sourceButtons = actionHost ? [...actionHost.querySelectorAll(":scope > button")] : [];
        if (sourceButtons.length > 1 && !actionHost.querySelector(".jack-ui-more-controls")) {
            const more = actionHost.createEl("details", { cls: "jack-ui-more-controls" });
            more.createEl("summary", { text: "Sources", attr: { "aria-label": "More search sources" } });
            const panel = more.createDiv({ cls: "jack-ui-more-panel" });
            sourceButtons.forEach((button) => { button.classList.add("jack-ui-button"); panel.appendChild(button); });
        }
    }
    const listEl = options.listEl || modal.listEl || contentEl.querySelector(".game-grid,.show-grid,.movie-grid,.platform-grid,.jack-ui-list,[class*='-grid']");
    if (!listEl || listEl.dataset.jackResultsAdopted === "true") return modal.__legacyResultsBar || null;
    listEl.dataset.jackResultsAdopted = "true";
    const selects = [...contentEl.querySelectorAll("select")]
        .filter((select) => !select.closest(".jack-ui-footer, .jack-ui-sheet-layer"));
    if (!selects.length && !modal.viewMode) return null;

    const filters = [];
    let sortOptions = [];
    let groupOptions = [];
    const bindings = new Map();
    const inferProperty = (label) => {
        const normalized = String(label || "").toLowerCase();
        const map = { year: "filterYear", genre: "filterGenre", platform: "filterPlatform", network: "filterNetwork", status: "filterStatus", rating: "filterRating", source: "filterSource", ownership: "filterOwnership" };
        return Object.entries(map).find(([key]) => normalized.includes(key))?.[1] || null;
    };
    selects.forEach((select, index) => {
        const entries = [...select.options].map((option) => ({ label: option.textContent.trim(), value: option.value }));
        const first = entries[0]?.label || select.getAttribute("aria-label") || select.dataset.label || `Filter ${index + 1}`;
        if (/^sort/i.test(first) || /sort results/i.test(select.getAttribute("aria-label") || "")) {
            sortOptions = entries.map((entry) => ({ label: entry.label.replace(/^Sort(?::| By)?\s*/i, "") || "Relevancy", value: entry.value }));
            bindings.set("sort", select);
        } else if (/^group/i.test(first) || /group results/i.test(select.getAttribute("aria-label") || "")) {
            groupOptions = entries.map((entry) => ({ label: entry.label.replace(/^Group(?::| By)?\s*/i, "") || "None", value: entry.value }));
            bindings.set("group", select);
        } else {
            const key = inferProperty(first) || `legacy_${index}`;
            filters.push({ key, label: first.replace(/^All\s+/i, "").replace(/:\s*All$/i, ""), allLabel: entries[0]?.label || "All", allValue: entries[0]?.value ?? "All", options: entries.slice(1) });
            bindings.set(key, select);
        }
        const wrapper = select.parentElement;
        if (wrapper) wrapper.style.display = "none";
    });

    const glyphButtons = [...contentEl.querySelectorAll("button")].filter((button) => ["≡", "⊞"].includes(button.textContent.trim()));
    const textViewButtons = [...contentEl.querySelectorAll("button")].filter((button) => ["List", "Cards"].includes(button.textContent.trim()));
    const legacyViewButton = glyphButtons[0] || textViewButtons[0] || null;
    if (legacyViewButton) legacyViewButton.style.display = "none";
    const directionButton = [...contentEl.querySelectorAll("button")].find((button) => ["↑", "↓"].includes(button.textContent.trim()) && !button.closest(".jack-ui-list"));
    if (directionButton) directionButton.style.display = "none";

    const capitalizedView = ["List", "Cards"].includes(modal.viewMode);
    const normalizedView = modal.viewMode === "Cards" ? "grid" : modal.viewMode === "List" ? "list" : (modal.viewMode || "list");
    const state = modal.__legacyResultsState || {
        viewMode: normalizedView, cardColumns: 2, cardWidth: "comfortable", filters: {},
        sortValue: modal.sortBy || modal.sortMode || sortOptions[0]?.value || "Relevancy",
        groupValue: modal.groupBy || groupOptions[0]?.value || "None",
        direction: modal.sortDirection || "asc"
    };
    filters.forEach((filter) => { const select = bindings.get(filter.key); state.filters[filter.key] = select?.value ?? filter.allValue ?? "All"; });
    state.sortValue = bindings.get("sort")?.value ?? state.sortValue;
    state.groupValue = bindings.get("group")?.value ?? state.groupValue;
    state.viewMode = normalizedView || state.viewMode;
    modal.__legacyResultsState = state;
    const applyLegacyLayout = (next) => {
        const nativeGrid = next.viewMode === "grid"
            ? [...listEl.children].find((element) => element.querySelector?.(".jack-ui-result") && getComputedStyle(element).display === "grid")
            : null;
        if (nativeGrid) {
            listEl.classList.remove("jack-ui-card-grid");
            delete listEl.dataset.cardColumns;
            listEl.style.removeProperty("grid-template-columns");
            listEl.style.removeProperty("gap");
        }
        return applyResultsLayout(nativeGrid || listEl, contentEl, next);
    };

    const applyState = (next) => {
        filters.forEach((filter) => {
            const value = next.filters[filter.key] ?? filter.allValue ?? "All";
            const property = inferProperty(filter.label) || filter.key;
            if (property in modal) modal[property] = value;
            const select = bindings.get(filter.key); if (select) select.value = value;
        });
        if ("sortBy" in modal) modal.sortBy = next.sortValue;
        else if ("sortMode" in modal) modal.sortMode = next.sortValue;
        if ("groupBy" in modal) modal.groupBy = next.groupValue;
        if ("sortDirection" in modal) modal.sortDirection = next.direction;
        modal.viewMode = capitalizedView ? (next.viewMode === "grid" ? "Cards" : "List") : next.viewMode;
        modal.applyFilters?.();
        modal.updateFilterDropdowns?.();
        if (typeof modal.updateResults === "function") modal.updateResults();
        else if (typeof modal.updateList === "function") modal.updateList();
        else if (typeof modal.renderList === "function") modal.renderList();
        applyLegacyLayout(next);
        requestAnimationFrame(() => applyLegacyLayout(next));
    };

    const count = Number(modal.filtered?.length ?? modal.filteredResults?.length ?? modal.results?.length ?? modal.items?.length ?? 0);
    const resultBar = createResultsBar(contentEl, {
        surfaceId: options.surfaceId || contentEl.dataset.surface || modal.constructor.name,
        count, state, filters, sortOptions, groupOptions, includeView: "viewMode" in modal,
        onApply: applyState,
        onViewMode: (value) => {
            state.viewMode = value;
            const current = modal.viewMode === "Cards" ? "grid" : modal.viewMode === "List" ? "list" : modal.viewMode;
            if (legacyViewButton && current !== value) legacyViewButton.click();
            else { modal.viewMode = capitalizedView ? (value === "grid" ? "Cards" : "List") : value; applyState(state); }
            applyLegacyLayout(state);
            requestAnimationFrame(() => applyLegacyLayout(state));
        }
    });
    const preferredViewDiffers = state.viewMode !== normalizedView;
    listEl.before(resultBar.bar);
    const progressiveState = modal.__legacyProgressiveState || { listLimit: isCompactMobile(contentEl) ? 20 : 40, gridLimit: 20, observer: null };
    modal.__legacyProgressiveState = progressiveState;
    const applyProgressiveWindow = () => {
        progressiveState.observer?.disconnect?.();
        progressiveState.observer = null;
        listEl.querySelector(":scope > .jack-ui-progress-sentinel")?.remove();
        const grid = state.viewMode === "grid";
        const limitKey = grid ? "gridLimit" : "listLimit";
        const pageSize = grid || isCompactMobile(contentEl) ? 20 : 40;
        const items = [...listEl.children].filter((element) => !element.classList.contains("jack-ui-group-header") && !element.classList.contains("jack-ui-progress-sentinel"));
        items.forEach((item, index) => {
            if (item.dataset.jackOriginalDisplay === undefined) item.dataset.jackOriginalDisplay = item.style.display || "";
            item.style.display = index < progressiveState[limitKey] ? item.dataset.jackOriginalDisplay : "none";
        });
        const headers = [...listEl.querySelectorAll(":scope > .jack-ui-group-header")];
        headers.forEach((header) => {
            let sibling = header.nextElementSibling;
            let visible = false;
            while (sibling && !sibling.classList.contains("jack-ui-group-header")) {
                if (!sibling.classList.contains("jack-ui-progress-sentinel") && sibling.style.display !== "none") { visible = true; break; }
                sibling = sibling.nextElementSibling;
            }
            header.style.display = visible ? "" : "none";
        });
        const shown = Math.min(progressiveState[limitKey], items.length);
        if (shown >= items.length) return;
        const sentinel = listEl.ownerDocument.createElement("button");
        sentinel.type = "button";
        sentinel.className = "jack-ui-button jack-ui-progress-sentinel";
        sentinel.textContent = `Show ${Math.min(pageSize, items.length - shown)} more · ${shown} of ${items.length}`;
        sentinel.style.gridColumn = "1 / -1";
        sentinel.addEventListener("click", () => { progressiveState[limitKey] += pageSize; applyProgressiveWindow(); });
        listEl.appendChild(sentinel);
        const Observer = listEl.ownerDocument.defaultView?.IntersectionObserver;
        if (Observer) {
            progressiveState.observer = new Observer((entries) => {
                if (!entries.some((entry) => entry.isIntersecting)) return;
                progressiveState.observer.disconnect();
                progressiveState[limitKey] += pageSize;
                applyProgressiveWindow();
            }, { rootMargin: "180px" });
            progressiveState.observer.observe(sentinel);
        }
        listEl.dataset.jackProgressiveWindow = "true";
    };
    const adaptLegacyFooter = () => {
        contentEl.querySelectorAll(".jack-ui-selection-toolbar.jack-ui-footer").forEach((toolbar) => {
            toolbar.classList.remove("jack-ui-footer");
            toolbar.children[0]?.classList.remove("jack-ui-muted");
            toolbar.children[1]?.classList.remove("jack-ui-footer-actions");
        });
        const candidate = contentEl.lastElementChild;
        const legacyFooter = candidate !== listEl && !candidate?.classList?.contains("jack-ui-selection-toolbar") && candidate?.querySelector?.("button") && /selected|target status/i.test(candidate.textContent) ? candidate : null;
        if (!legacyFooter) return;
        legacyFooter.classList.add("jack-ui-footer");
        const footerChildren = [...legacyFooter.children];
        if (footerChildren[0]) footerChildren[0].classList.add("jack-ui-muted");
        if (footerChildren[1]) footerChildren[1].classList.add("jack-ui-footer-actions");
        footerChildren[0]?.querySelectorAll?.("span").forEach((span) => { if (/^\d+ results/iu.test(span.textContent.trim())) span.remove(); });
        const selectedCount = Number(
            modal.selected?.size
            ?? modal.selectedKeys?.size
            ?? modal.selectedItems?.size
            ?? (modal.selectedTmdb ? 1 : 0)
        );
        const primary = [...legacyFooter.querySelectorAll("button")].pop();
        if (primary) {
            primary.disabled = selectedCount === 0;
            primary.setAttribute("aria-disabled", selectedCount === 0 ? "true" : "false");
        }
        if (isCompactMobile(contentEl)) legacyFooter.style.display = selectedCount > 0 ? "flex" : "none";
        installMobileFooterCleanup(contentEl);
    };
    adaptLegacyFooter();
    contentEl.ownerDocument.defaultView.requestAnimationFrame(adaptLegacyFooter);
    applyLegacyLayout(state);
    applyProgressiveWindow();
    modal.__legacyResultsBar = resultBar;

    // Legacy renderers own their own update methods. Keep the shared count in
    // sync without asking each older script to duplicate Results Surface code.
    const updateMethod = typeof modal.updateList === "function" ? "updateList" : typeof modal.updateResults === "function" ? "updateResults" : null;
    const needsUpdateWrap = updateMethod && (!modal.__legacyResultsUpdateWrapped || modal.__legacyResultsListEl !== listEl);
    if (needsUpdateWrap) {
        modal.__legacyResultsOriginalUpdates ||= {};
        modal.__legacyResultsOriginalUpdates[updateMethod] ||= modal[updateMethod].bind(modal);
        const originalUpdateList = modal.__legacyResultsOriginalUpdates[updateMethod];
        modal[updateMethod] = (...args) => {
            const output = originalUpdateList(...args);
            adaptLegacyFooter();
            applyProgressiveWindow();
            const syncCount = () => {
                const currentCount = Number(
                    modal.filtered?.length
                    ?? modal.filteredResults?.length
                    ?? modal.results?.length
                    ?? modal.items?.length
                    ?? 0
                );
                const activeBar = modal.__legacyResultsBar;
                if (activeBar?.countEl?.isConnected) activeBar.countEl.textContent = `${currentCount} results`;
                contentEl.dataset.hasResults = currentCount > 0 ? "true" : "false";
            };
            syncCount();
            contentEl.ownerDocument.defaultView.requestAnimationFrame(() => { syncCount(); applyProgressiveWindow(); });
            return output;
        };
        modal.__legacyResultsUpdateWrapped = true;
        modal.__legacyResultsListEl = listEl;
    }
    // Preference loading happens while many legacy modals are still building
    // their footer/action controls. Apply it on the next frame, after onOpen
    // has completed, so the underlying renderer and the visible View control
    // can never disagree about whether this is a list or a card collection.
    if (preferredViewDiffers) {
        contentEl.ownerDocument.defaultView.setTimeout(() => {
            if (contentEl.isConnected) applyState(state);
        }, 50);
    }
    return resultBar;
}

function isEditableTarget(target) {
    if (!target) return false;
    if (target.isContentEditable) return true;
    return ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName);
}

function registerSelectionShortcuts(modal, handlers = {}) {
    const { onSelectVisible = null, onClearSelection = null, onApply = null } = handlers;
    const targetEl = modal.contentEl || modal.modalEl;
    if (!targetEl?.addEventListener) return;
    targetEl.addEventListener("keydown", (event) => {
        if (!modal.modalEl?.isConnected || !modal.modalEl.contains(event.target)) return;
        const editable = isEditableTarget(event.target);
        const isMod = event.metaKey || event.ctrlKey;
        const key = String(event.key || "").toLowerCase();
        if (isMod && !event.shiftKey && key === "a" && !editable && onSelectVisible) { event.preventDefault(); onSelectVisible(); return; }
        if (isMod && event.shiftKey && key === "a" && onClearSelection) { event.preventDefault(); onClearSelection(); return; }
        if (key === "enter" && !editable && onApply) { event.preventDefault(); onApply(); }
    });
}

const DEFAULT_ARTWORK_KEYS = Object.freeze([
    "display_cover", "Cover", "cover", "PosterURL", "posterUrl", "poster_url", "Poster URL",
    "Poster", "poster", "Image", "image", "Thumbnail", "thumbnail"
]);

function normalizeArtworkValue(rawValue) {
    const scalar = Array.isArray(rawValue) ? rawValue.find((value) => String(value || "").trim()) : rawValue;
    let value = String(scalar || "").trim();
    value = value.replace(/^!?\[\[/, "").replace(/\]\]$/, "").split("|")[0].split("#")[0].trim();
    return value;
}

function normalizeDisplayText(value, options = {}) {
    const separator = options.separator || ", ";
    if (Array.isArray(value)) {
        return value.map((item) => normalizeDisplayText(item, options)).filter(Boolean).join(separator);
    }
    return String(value ?? "")
        .replace(/!?\[\[([^\]|#]+)(?:#[^\]|]+)?(?:\|([^\]]+))?\]\]/gu, (_match, target, alias) => {
            const label = String(alias || target || "").trim();
            return label.split("/").pop().trim();
        })
        .replace(/\s*,\s*/gu, ", ")
        .replace(/^(["'])([\s\S]*)\1$/u, "$2")
        .trim();
}

function normalizeResultDetails(root) {
    if (!root?.ownerDocument) return root;
    const walker = root.ownerDocument.createTreeWalker(root, 4);
    const nodes = [];
    while (walker.nextNode()) nodes.push(walker.currentNode);
    nodes.forEach((node) => {
        if (!node.nodeValue?.includes("[[")) return;
        const parent = node.parentElement;
        if (!parent || parent.closest("script, style, code, pre, textarea, input")) return;
        node.nodeValue = normalizeDisplayText(node.nodeValue);
    });
    return root;
}

function resolveArtworkPath(app, file, frontmatter = {}, keys = DEFAULT_ARTWORK_KEYS) {
    const raw = keys.map((key) => frontmatter?.[key]).find((value) => normalizeArtworkValue(value));
    const value = normalizeArtworkValue(raw);
    if (!value) return null;
    if (/^(?:[a-z][a-z0-9+.-]*:|\/\/)/i.test(value)) return catalogImageUrl(value) || null;
    const sourcePath = typeof file === "string" ? file : file?.path || "";
    const linked = app?.metadataCache?.getFirstLinkpathDest?.(value, sourcePath);
    if (linked?.path) return linked.path;
    return app?.vault?.getAbstractFileByPath?.(value)?.path || null;
}

function artworkSource(app, value) {
    const normalized = normalizeArtworkValue(value);
    if (!normalized) return "";
    if (/^(?:[a-z][a-z0-9+.-]*:|\/\/)/i.test(normalized)) return pickerImageUrl(normalized);
    const file = app?.vault?.getFileByPath?.(normalized) || app?.metadataCache?.getFirstLinkpathDest?.(normalized, "");
    return file ? pickerImageUrl(app.vault.getResourcePath(file)) : "";
}

function renderArtwork(container, options = {}) {
    if (!container) return null;
    const {
        app,
        value,
        alt = "",
        fallbackText = "",
        compact = false,
        loading = "lazy"
    } = options;
    container.querySelectorAll(":scope > img, :scope > .no-image, :scope > .cover-fallback").forEach((node) => node.remove());
    const fallback = container.ownerDocument.createElement("div");
    fallback.className = compact ? "cover-fallback" : "no-image";
    fallback.textContent = compact ? (fallbackText || "—") : fallbackText;
    if (compact) fallback.style.cssText = "font-size:10px;font-weight:700;color:var(--text-faint);";
    container.prepend(fallback);
    const src = artworkSource(app, value);
    if (!src) return { image: null, fallback };
    const image = container.ownerDocument.createElement("img");
    image.src = src;
    image.alt = alt;
    image.loading = loading;
    image.addEventListener("load", () => fallback.remove(), { once: true });
    image.addEventListener("error", () => image.remove(), { once: true });
    fallback.after(image);
    return { image, fallback };
}

const api = {
    retainLibraryUI,
    ensureStyles,
    adoptModal,
    createModalBase,
    applyModalScaffold,
    createHeader,
    createMobileNavigation,
    renderSurfaceState,
    createSearchInput,
    createButton,
    createPopUpSelect,
    createSegmentedControl,
    createStepRail,
    createSection,
    createField,
    createSelectionToolbar,
    createResultsToolbar,
    setCardWidth,
    createCardGrid,
    createListContainer,
    createFooter,
    createAddedItemsBanner,
    showUndoBanner,
    createCheckmark,
    setRowSelected,
    renderEmptyState,
    filterSortGroup,
    createListRefinement,
    openFormModal,
    openChoiceModal,
    isCompactMobile,
    readResultsPreference,
    writeResultsPreference,
    openRefinementSheet,
    createResultsBar,
    ResultSurfaceController,
    applyResultsLayout,
    createProgressiveRenderer,
    installProgressiveScroll,
    adoptLegacyResultsSurface,
    registerSelectionShortcuts,
    normalizeDisplayText,
    normalizeResultDetails,
    normalizeArtworkValue,
    resolveArtworkPath,
    artworkSource,
    renderArtwork
};

function mediaModalUIV2() { return api; }
mediaModalUIV2.scrollLibraryElement = (el, options) => el.scrollIntoView?.({ ...options, behavior: "instant" });
Object.assign(mediaModalUIV2, api);
module.exports = mediaModalUIV2;
