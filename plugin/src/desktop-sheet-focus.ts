/** Desktop Obsidian scrolls the modal behind a sticky action row. Native Tab
 * can see the field inside that scrollport even when the footer covers it. */
export function bindDesktopFinishFocus(modal: HTMLElement): (() => void) | undefined {
    const doc = modal.ownerDocument, win = doc.defaultView;
    if (!win || !modal.matches('.library-finish-modal:not(.library-mobile-sheet,.library-seen)')) return;
    const content = modal.querySelector<HTMLElement>(':scope > .library-finish');
    const footer = content?.querySelector<HTMLElement>(':scope > .library-finish-actions');
    if (!content || !footer) return;
    let frame = 0;
    const reveal = () => {
        frame = 0;
        const field = doc.activeElement;
        if (!modal.isConnected || modal.inert || !field || !content.contains(field) || footer.contains(field)
            || !field.matches('textarea,input,select,button,[role="switch"],[role="checkbox"],.checkbox-container')
            || field.closest('[hidden],[inert],.library-sheet-suspended')) return;
        const body = content.scrollHeight > content.clientHeight && /^(auto|scroll)$/u.test(win.getComputedStyle(content).overflowY)
            ? content : modal;
        if (body.scrollHeight <= body.clientHeight) return;
        const port = body.getBoundingClientRect().top + body.clientTop, viewport = win.visualViewport;
        const fade = parseFloat(win.getComputedStyle(footer).getPropertyValue('--library-finish-fade')) || 0;
        const top = Math.max(port, viewport?.offsetTop ?? 0) + 12;
        const bottom = Math.min(port + body.clientHeight, viewport ? viewport.offsetTop + viewport.height : win.innerHeight,
            footer.getBoundingClientRect().top - fade) - 12;
        const box = field.getBoundingClientRect();
        if (!box.height || bottom <= top) return;
        const label = field.closest('.setting-item')?.querySelector('.setting-item-name')?.getBoundingClientRect();
        const start = label?.height && box.bottom - label.top <= bottom - top ? Math.min(label.top, box.top) : box.top;
        const delta = box.height > bottom - top ? box.top - top
            : box.bottom > bottom ? box.bottom - bottom : Math.min(0, start - top);
        if (Math.abs(delta) >= .5) body.scrollBy({top: delta, behavior: 'instant'});
    };
    // Coalesce native focus scrolling and text growth. Deliberately ignore
    // scroll events in the form itself so reading elsewhere stays possible.
    const queue = () => {if (!frame) frame = win.requestAnimationFrame(reveal);};
    const observer = win.ResizeObserver && new win.ResizeObserver(queue);
    for (const el of [modal, content, ...content.children]) observer?.observe(el);
    const lifetime = new win.AbortController(), options = {signal: lifetime.signal};
    content.addEventListener('focusin', queue, options);
    content.addEventListener('input', queue, options);
    win.addEventListener('resize', queue, options);
    win.visualViewport?.addEventListener('resize', queue, options);
    win.visualViewport?.addEventListener('scroll', queue, options);
    if (content.contains(doc.activeElement)) queue();
    return () => {
        lifetime.abort();
        observer?.disconnect();
        if (frame) win.cancelAnimationFrame(frame);
    };
}
