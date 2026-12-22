

export type DashboardView = 'media-hub' | 'media-lens' | 'media-library-lens' | 'library-home' | 'library-year' | 'library-wrap' | 'library-reviews' | 'library-margins';
const VIEWS = new Set<string>(['media-hub', 'media-lens', 'media-library-lens', 'library-home', 'library-year', 'library-wrap', 'library-reviews', 'library-margins']);
/** "media-hub", "Resources/Views/media-hub" (and its view.js) → "media-hub"; anything else → null. */
export function dashboardViewName(view: string): DashboardView | null {
    const name = view.trim().replace(/^Resources\/Views\//u, '').replace(/\/view\.js$/u, '').replace(/\/+$/u, '');
    return VIEWS.has(name) ? name as DashboardView : null;
}
export function isDashboardView(view: string): boolean { return dashboardViewName(view) !== null; }
