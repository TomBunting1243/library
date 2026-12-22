const hubs: Readonly<Record<string, string>> = {
    'Library/Articles/Articles.md': 'articles',
    'Library/Podcast/Podcast.md': 'podcast',
    'Library/YouTube/YouTube.md': 'youtube',
};

export function isTrackingPath(path: string): boolean {
    return /^Library\/(?:Articles?|Podcasts?|YouTube)(?:\/|$)/iu.test(path);
}

const researchRunFolders = [
    'Resources/AI Research/Requests',
    'Projects/Library System/Research 2.0/Requests',
    'Projects/Library System/Research 2.0/Status',
];

export function isResearchRunPath(path: string): boolean {
    return researchRunFolders.some(folder => path === folder || path.startsWith(folder + '/'));
}

export function isRetiredTrackingView(view: string): boolean {
    // Keep recognizing the dashboard aliases after their registrations are removed.
    const name = view.replace(/^Resources\/Views\//u, '').replace(/\/view\.js$/u, '').replace(/\/+$/u, '');
    return name === 'reading-hub' || name === 'library-listening' || name === 'library-reading';
}

export function isRetiredPlexView(view: string): boolean {
    return /^(?:Resources\/Views\/)?media-plex(?:\/view\.js)?\/*$/u.test(view.trim());
}

export function isOriginalTrackingHubFence(path: string, view: string, json: string | undefined): boolean {
    const kind = hubs[path];
    if (!kind || !json || !/^(?:Resources\/Views\/)?reading-hub(?:\/view\.js)?$/u.test(view)) return false;
    try {
        const input: unknown = JSON.parse(json);
        return typeof input === 'object' && input !== null && 'kind' in input && input.kind === kind;
    } catch {
        return false;
    }
}

export function renderLiteralFence(el: HTMLElement, source: string, handoff = false): HTMLElement {
    const pre = (el.ownerDocument.win as typeof window).createEl('pre');
    const code = pre.createEl('code', {text: source});
    if (handoff) {
        code.addClass('language-library');
        pre.setAttribute('data-folio-tracking-fence', '1');
    }
    el.replaceChildren(pre);
    return pre;
}
