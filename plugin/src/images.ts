import {isResearchRunPath, isTrackingPath} from './tracking-fence';
import {isTrackingFrontmatter} from './tracking-write-retired';
import {catalogImageUrl} from './catalog-image';
export {catalogImageUrl};
import {validComponent} from './media-folders';
import {TFile, type App} from 'obsidian';
export type ImageRole = 'cover' | 'card' | 'banner' | 'episode-still' | 'platform-cover';
export const IMAGE_WIDTHS: Record<ImageRole, number> = {cover:342,card:342,banner:1280,'episode-still':780,'platform-cover':342};
/** A card honors only an actual local sibling Artwork JPEG. Never resolve a
 * missing override fuzzily to a same-named file elsewhere in the vault. */
export function cardPoster(file: TFile, fm: Record<string, unknown>): unknown {
 const path = fm.display_cover, directory = file.parent?.path + '/Artwork', prefix = directory + '/';
 if (typeof path === 'string' && path.startsWith(prefix) && validComponent(path.slice(prefix.length)) && /\.jpe?g$/iu.test(path)) {
  const found = file.vault?.getFileByPath(path);
  if (found?.path === path && found.parent?.path === directory && file.vault.getFolderByPath(directory) === found.parent) return path;
 }
 return fm.Cover ?? fm.Poster ?? fm.poster_url;
}
/** Resolves display URLs only. Source properties and local assets are never rewritten. */
export function createImages(app: App) {

 const local = (raw: unknown, from = ''): TFile | null => {
  const target = String((Array.isArray(raw) ? raw[0] : raw) ?? '').trim().replace(/^!?\[\[/u,'').replace(/\]\]$/u,'').split('|')[0].trim();
  if (!target || /^(?:[a-z][a-z0-9+.-]*:|\/\/)/iu.test(target)) return null;
  const file = app.vault.getAbstractFileByPath(target) ?? app.metadataCache.getFirstLinkpathDest(target,from);
  return file instanceof TFile ? file : null;
 };
 return {local, display(raw: unknown, role: ImageRole = 'cover', from = ''): string {
  if (!(role in IMAGE_WIDTHS)) throw new Error('Library: unknown image role');
  const target = String((Array.isArray(raw) ? raw[0] : raw) ?? '').trim().replace(/^!?\[\[/u,'').replace(/\]\]$/u,'').split('|')[0].trim();
  if (!target) return '';
  if (/^https?:/iu.test(target)) {
   if (from && (isTrackingPath(from) || isResearchRunPath(from) || isTrackingFrontmatter(app.metadataCache.getCache?.(from)?.frontmatter))) return '';
   const safe = catalogImageUrl(target);
   if (!safe) return '';
   const url = new URL(safe);
   if (url.hostname === 'image.tmdb.org') url.pathname = url.pathname.replace(/^\/t\/p\/(?:original|w\d+|h\d+)\//u,`/t/p/w${IMAGE_WIDTHS[role]}/`);

   if (/^is\d+-ssl\.mzstatic\.com$/u.test(url.hostname)) url.pathname = url.pathname.replace(/\/(\d+)x\1bb\.(?:png|jpg|jpeg|webp)$/u,`/${IMAGE_WIDTHS[role]*2}x${IMAGE_WIDTHS[role]*2}bb.jpg`);
   return url.href;
  }
  const file = local(target, from);
  return file ? app.vault.getResourcePath(file) : '';
 }};
}
