/** How far below the preview's top a heading must sit to clear something this view paints over it there (the
 * phone's floating header), or 0. Hit-tests the heading's own centre, as a reader's eye or tap would land. */
export function coverInset(container: HTMLElement, preview: HTMLElement, heading: HTMLElement): number {
    const doc = container.ownerDocument, win = doc.defaultView ?? window, r = heading.getBoundingClientRect();
    const hit = doc.elementFromPoint?.(r.left + Math.min(40, Math.max(1, r.width / 2)), r.top + r.height / 2) as HTMLElement | null | undefined;
    if (!hit || heading.contains(hit) || preview.contains(hit) || !container.contains(hit)) return 0;
    const cover = hit.closest<HTMLElement>('.view-header') ?? hit;
    for (let el: HTMLElement | null = cover; el && el !== container; el = el.parentElement) {
        const style = win.getComputedStyle(el);
        if (style.visibility === 'hidden' || style.display === 'none' || Number(style.opacity) === 0) return 0;
    }
    return Math.max(0, cover.getBoundingClientRect().bottom - preview.getBoundingClientRect().top);
}

