


export function artGlow(sheet: HTMLElement | null | undefined, src: string | null | undefined): void {
    if (!sheet) return;
    sheet.toggleClass('has-art-glow', Boolean(src));
    sheet.setCssProps({'--library-art-glow': src ? `url(${JSON.stringify(src)})` : 'none'});
}
