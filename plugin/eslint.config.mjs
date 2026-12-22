import obsidianmd from 'eslint-plugin-obsidianmd';
import library from './lint/library-words.mjs';
export default [
  ...obsidianmd.configs.recommended,
  {ignores:['dist/**','tests/**','staging/**','*.mjs','src/kit/*.test.ts']},
  {files:['src/**/*.ts'],languageOptions:{parserOptions:{projectService:true}},rules:{}},
  // 0.5.0 and 0.6.0 switched these off or narrowed them in `recommended`. Library keeps them at their 0.4.2 strength
  // so the upgrade loosens nothing. (no-misused-promises moved to obsidianmd/no-misused-promises, which is on.)
  {files:['src/**/*.ts'],rules:{
    'obsidianmd/ui/sentence-case':['warn',{enforceCamelCaseLower:true}],
    '@typescript-eslint/no-require-imports':'error',
    '@typescript-eslint/no-deprecated':['warn',{allow:[]}],
    'eslint-comments/no-restricted-disable':['error','obsidianmd/*','no-console','no-restricted-globals','@typescript-eslint/no-restricted-imports','no-alert','@typescript-eslint/no-deprecated','@typescript-eslint/no-explicit-any','@microsoft/sdl/no-document-write','no-eval','@microsoft/sdl/no-inner-html','obsidianmd/no-nodejs-modules'],
    'no-implied-eval':'error',
    'no-undef':['warn',{typeof:false}],
  }},

  {files:['src/**/*.ts'],plugins:{library},rules:{'library/words':'error'}},
  // The plan requires CommonJS compilation of existing vault scripts. This
  // waiver applies only to the three reviewed compiler/import boundaries.
  {files:['src/script-loader.ts','src/module-loader.ts','src/services.ts'],rules:{'obsidianmd/rule-custom-message':'off','@typescript-eslint/no-implied-eval':'off','@typescript-eslint/no-unsafe-call':'off'}},
  // API v1 explicitly lives on globalThis; UI work still uses owner documents.
  {files:['src/main.ts','src/plugin-core.ts','src/plugin-readiness.ts'],rules:{'obsidianmd/no-global-this':'off'}},
  // prefer-active-doc (new in 0.5.0): two sites stay on the main window until a screen task makes them per window.
  // plugin-page-widgets.ts: the keyboard focus-ring listeners and body class (registerDomEvent(document, ...)); per-window rings change what popouts show.
  // live-widgets.ts: the playlist header lookup; activeDocument would miss the main window's header while a popout has focus.
  {files:['src/plugin-page-widgets.ts','src/live-widgets.ts'],rules:{'obsidianmd/prefer-active-doc':'off'}},
  {files:['src/theater-picker.ts'],rules:{'obsidianmd/ui/sentence-case':['warn',{enforceCamelCaseLower:true,brands:['OpenStreetMap','Nominatim','Overpass']}]}},
  {files:['src/library-pages.ts','src/year-header.ts'],rules:{'obsidianmd/ui/sentence-case':['warn',{enforceCamelCaseLower:true,brands:['Library Home','Library']}]}},

  {files:['src/margins-view.ts'],rules:{'obsidianmd/ui/sentence-case':['error',{brands:['Slotbox']}]}},
  // 0.6.0 reads the "In Slotbox" button label in slotbox-control.ts; same approved product name, same brand list.
  {files:['src/slotbox-control.ts'],rules:{'obsidianmd/ui/sentence-case':['warn',{enforceCamelCaseLower:true,brands:['Slotbox']}]}},
  // Keep “Open in Plex” readable by screen readers while checking the rest of the label.
  {files:['src/private-now.ts'],rules:{'obsidianmd/ui/sentence-case':['warn',{enforceCamelCaseLower:true,brands:['Plex']}]}},
  // 0.6.0 reads awards-widget.ts's screen-reader suffix ' seen' (it follows a count, "12 seen") as a sentence start. Rewording it is a screen task.
  {files:['src/awards-widget.ts'],rules:{'obsidianmd/ui/sentence-case':'off'}},

  {files:['src/reference-header.ts','src/reference-names.ts','src/editor-surfaces.ts','src/quick-sheet-modal.ts','src/main.ts','src/now-view.ts','src/page-header.ts','src/plex-panel.ts','src/tv-controller.ts','src/tv-sheets.ts','src/tv-add.ts','src/production-bridge-book.ts','src/media-add.ts','src/media-add-controller.ts'],rules:{'obsidianmd/ui/sentence-case':'off'}},
  // The same approved command labels, moved out of main.ts with their registrations.
  {files:['src/plugin-editor.ts','src/plugin-hub-views.ts'],rules:{'obsidianmd/ui/sentence-case':'off'}},


  {files:['src/settings.ts','src/settings-tab.ts'],rules:{'obsidianmd/settings-tab/prefer-setting-definitions':'off','@typescript-eslint/no-deprecated':'off','obsidianmd/ui/sentence-case':'off'}},
];
