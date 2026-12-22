import {stringValue} from './lens';
import {moment as obsidianMoment} from 'obsidian';
import type momentFactory from 'moment';
const moment = obsidianMoment as unknown as typeof momentFactory;
const clean = (value: unknown): string => stringValue(value ?? '').trim();
export interface DossierEntry {pick: boolean; outlet: string; people: string; date: string; url: string; title: string; meta: string[]; excerpt: string; verified: boolean; archive?: string;}
/** Research 2.0 (R6) ends a details line with " · [Archived copy](<capture>)" when verify fell back to the Wayback Machine. */
const ARCHIVE = /^\[Archived copy\]\((https:\/\/[^)\s]+)\)$/u;
export interface DossierSource extends DossierEntry {category: string; essential: boolean; kind: string; icon: string; score: string; length: string; views: string;}
export interface DossierCategory {name: string; sources: DossierEntry[]; prose: string[];}
export interface Dossier {header: {status: string[]; researched: string; runRecord: string; scope: string}; categories: DossierCategory[]; sources: DossierSource[]; range: {start: number; end: number};}
function formatDate(value: string): string {
 const text=clean(value).slice(0,10);
 if(!/^\d{4}-\d{2}-\d{2}$/u.test(text))return text;
 const date=moment(text,'YYYY-MM-DD');
 return date.format(date.year()===moment().year()?'D MMM':'D MMM YYYY');
}
export function dossierRange(lines: string[]) {
    let start = lines.findIndex((line) => /^### .*(Criticism Dossier|Deep Research)/u.test(line));
    const status = lines.findIndex((line) => /^Status: \*\*(Complete|Queued|Running|Failed|Published with coverage gaps)\*\*/u.test(line));
    if (start < 0 || (status >= 0 && status < start - 3)) start = status;
    if (start < 0) return null;
    let end = start + 1;
    while (end < lines.length && !(/^#{1,3} /u.test(lines[end]) && !/Dossier|Deep Research/u.test(lines[end]))) end += 1;
    return { start, end };
}

const KIND_ICON: Array<[RegExp,string]> = [[/podcast|audio/iu, "mic"], [/video|making-of|q&a|lecture|trailer/iu, "play"], [/interview|conversation/iu, "message-circle"], [/essay|retrospective|criticism|reassess/iu, "pen-line"], [/report|news|coverage|postmortem|analysis/iu, "newspaper"], [/review/iu, "file-text"]];

/** Parse a dossier (Dossier 2.0 or the 1.0 prompt format) into header facts, categories and sources. */
export function parseDossier(text: string): Dossier | null {
    const lines = text.split("\n");
    const range = dossierRange(lines);
    if (!range) return null;
    const block = lines.slice(range.start, range.end);
    const joined = block.join("\n");
    const header = {
        status: joined.match(/^Status: \*\*([^*]+)\*\*(?: · (\d{4}-\d{2}-\d{2}))?/mu)?.slice(1) ?? [],
        researched: joined.match(/^\*Researched ([^*]+)\*/mu)?.[1] ?? "",
        runRecord: joined.match(/\[\[([^\]|]+)\|run record\]\]/u)?.[1] ?? "",
        scope: clean((block.find((line) => /^Scope:/u.test(line)) ?? "").replace(/^Scope:\s*/u, "").replace(/\*\*/gu, ""))
    };
    const categories: DossierCategory[] = [];
    let category: DossierCategory | null = null;
    let entry: DossierEntry | null = null;
    const finishEntry = () => { if (entry && category) category.sources.push(entry); entry = null; };
    for (const line of block) {
        const heading = line.match(/^(#{3,6})\s+(.*)$/u);
        if (heading) {
            const link = heading[2].match(/^(★\s*)?\[([^\]]+)\]\(([^)]+)\)/u);
            if (link) {
                finishEntry();
                if (!category) { category = { name: "Sources", sources: [], prose: [] }; categories.push(category); }
                // "#### Reviews" › "#### Wikipedia reception" (prose) › review entries: the entries
                // belong to the empty category above the prose block.
                const previous: DossierCategory | undefined = categories[categories.indexOf(category) - 1];
                if (!category.sources.length && category.prose.join("").trim() && previous && !previous.sources.length && !previous.prose.join("").trim()) category = previous;
                const parts = link[2].split(" · ").map((part) => clean(part));
                const date = parts.find((part) => /^\d{4}(-\d{2}){0,2}$/u.test(part)) ?? "";
                entry = { pick: Boolean(link[1]), outlet: parts[0], people: parts.slice(1).filter((part) => part !== date).join(", "), date, url: link[3], title: "", meta: [], excerpt: "", verified: true };
            } else if (/^Read$/iu.test(clean(heading[2]))) {
                break;
            } else if (!/Dossier|Deep Research/u.test(heading[2])) {
                finishEntry();
                category = { name: clean(heading[2]), sources: [], prose: [] };
                categories.push(category);
            }
            continue;
        }
        if (entry) {
            const trimmed = line.trim();
            if (!trimmed) continue;
            if (/^\*No source-text excerpt verified\.\*$/u.test(trimmed)) { entry.verified = false; continue; }
            if (/^\*[^*].*\*$/u.test(trimmed) && !entry.title) { entry.title = trimmed.slice(1, -1); continue; }
            if (/^>/u.test(trimmed)) { entry.excerpt = clean(`${entry.excerpt} ${trimmed.replace(/^>\s?/u, "")}`); continue; }
            if (!entry.meta.length) {
                const parts = trimmed.split(" · ").map((part) => clean(part)).filter(Boolean), archive = parts.length ? ARCHIVE.exec(parts[parts.length - 1]) : null;
                if (archive) { entry.archive = archive[1]; parts.pop(); }
                entry.meta = parts;
                if (!entry.date && /^(\w+ \d{1,2}, )?\d{4}$|^\d{4}-\d{2}(-\d{2})?$/u.test(entry.meta[0] ?? "")) entry.date = entry.meta.shift() ?? "";
            }
        } else if (category && line.trim() && !/^\*Researched|^Status:|^Scope:|^>\s*\[![\w-]+\][+-]?/u.test(line)) category.prose.push(line.replace(/^>\s?/u, "")); // a callout's own header ("> [!reception]- …") isn't prose
    }
    finishEntry();
    const sources = categories.flatMap((entryCategory) => entryCategory.sources.map((source) => {
        const meta = source.meta.join(" ").toLowerCase();
        const kind = source.meta.find((part) => /review|essay|podcast|interview|video|making-of|reporting|retrospective|q&a|analysis|lecture/iu.test(part)) ?? "";
        return {
            ...source,
            category: entryCategory.name,
            essential: /\bessential\b/u.test(meta),
            kind: kind.replace(/^Essential$/iu, ""),
            icon: (KIND_ICON.find(([pattern]) => pattern.test(`${kind} ${entryCategory.name}`))?.[1] ?? "file-text"),
            score: source.meta.find((part) => /^\d+(\.\d+)?\s*\/\s*\d+$/u.test(part)) ?? "",
            length: source.meta.find((part) => /^\d+\s*(min|h)\b/u.test(part)) ?? "",
            views: source.meta.find((part) => /views$/u.test(part)) ?? ""
        };
    }));
    return { header, categories: categories.filter((entryCategory) => entryCategory.sources.length || entryCategory.prose.join("").trim()), sources, range };
}

const sourceDate = (date: string): string => /^\d{4}-\d{2}-\d{2}$/u.test(date) ? formatDate(date) : date.replace(/^(\w+) \d{1,2}, (\d{4})$/u, "$1 $2");

export function sourceMarkdown(source: DossierEntry & Partial<DossierSource>, { excerpt = true } = {}) {
    const date = sourceDate(source.date);
    const tags = [source.essential ? "Essential" : "", source.kind && !/^essential$/iu.test(source.kind) ? source.kind[0].toUpperCase() + source.kind.slice(1) : "", source.score, source.length, source.views]
        .filter((tag): tag is string => Boolean(tag)).map((tag) => `\`${tag.replace(/`/gu, "")}\``).join(" ");
    const lines = [`- ${source.pick ? "★ " : ""}**[${source.outlet.replace(/[[\]]/gu, "")}](${source.url})**${[source.people, date].filter(Boolean).map((part) => ` · ${part}`).join("")}`];
    if (source.title) lines.push(`  *${source.title}*`);
    const archive = source.archive ? `[Archived copy](${source.archive})` : "";
    if (tags || archive) lines.push(`  ${[tags, archive].filter(Boolean).join(" ")}`);
    if (excerpt && source.excerpt) lines.push(`  > ${source.excerpt}`);
    return lines.join("\n");
}

/**
 * The research dossier as styled Markdown: a summary callout, "Start here" picks,
 * then each category as a heading with its sources as a list. Prose (e.g. the
 * Wikipedia reception) folds into a callout. Reads the Dossier 2.0 and 1.0 formats.
 */
export function dossierMarkdown(rawLines: string[]) {
    const dossier = parseDossier(rawLines.join("\n"));
    if (!dossier) return rawLines.join("\n");
    const { header, categories, sources } = dossier;
    const [status = "Unknown", statusDate = ""] = header.status;
    const researched = header.researched.split(" · ");
    const method = researched.slice(1).filter((part) => !/^\d+ items$/u.test(part)).map((part) => (/^[A-Z]{3,}$/u.test(part) ? part[0] + part.slice(1).toLowerCase() : part));
    const headerLine = rawLines.find((line) => /^\*Researched /u.test(line)) ?? "";
    const links = [...headerLine.matchAll(/\[\[([^\]|]+)\|([^\]]+)\]\]/gu)].map(([, target, label]) => `[[${target}|${label[0].toUpperCase()}${label.slice(1)}]]`);
    const out = ["### Research dossier", ""];
    out.push(`> [!dossier] ${sources.length} sources · ${status} ${statusDate ? formatDate(statusDate) : ""}`.trimEnd());
    const facts = [...method, ...links].join(" · ");
    if (facts) out.push(`> ${facts}`);
    if (header.scope) out.push(">", `> **Scope.** ${header.scope}`);
    const listed = categories.filter((category) => category.sources.length);
    if (listed.length > 1) out.push(">", `> ${listed.map((category) => `[[#${category.name} · ${category.sources.length}|${category.name.replace(/,.*$/u, "")} ${category.sources.length}]]`).join(" · ")}`);
    out.push("");

    // Start here is the editor's Essential picks. ★ marks a favourite in Dossier 2.0 and v1.3+, so it only stands in for
    // picks in older dossiers that have no Essential at all.
    const essential = sources.filter((source) => source.essential);
    const start = (essential.length ? essential : sources.filter((source) => source.pick)).slice(0, 8);
    if (start.length) {
        out.push("#### Start here", "");
        for (const source of start) {
            out.push(`> [!pick] [${source.outlet.replace(/[[\]]/gu, "")}](${source.url})${[source.people, sourceDate(source.date)].filter(Boolean).map((part) => ` · ${part}`).join("")}`);
            if (source.excerpt) out.push(`> “${source.excerpt.replace(/^[“"]|[”"]$/gu, "")}”`);
            else if (source.title) out.push(`> *${source.title}*`);
            const tags = [source.kind ? source.kind[0].toUpperCase() + source.kind.slice(1) : "", source.length].filter((tag): tag is string => Boolean(tag)).map((tag) => `\`${tag}\``).join(" ");
            const trail = [tags, source.archive ? `[Archived copy](${source.archive})` : ""].filter(Boolean).join(" ");
            if (source.excerpt && source.title) out.push(`> — *${source.title}*${trail ? ` ${trail}` : ""}`);
            else if (trail) out.push(`> ${trail}`);
            out.push("");
        }
    }
    for (const category of categories) {
        if (category.sources.length) {
            out.push(`#### ${category.name} · ${category.sources.length}`, "");
            // Picks already quoted under Start here keep their line here, not their excerpt.
            for (const source of category.sources.map((entry) => sources.find((full) => full.url === entry.url && full.category === category.name) ?? entry)) out.push(sourceMarkdown(source, { excerpt: !start.includes(source as DossierSource) }));
            out.push("");
        }
        const prose = category.prose.map((line) => line.trim()).filter(Boolean);
        if (prose.length) {
            out.push(`> [!reception]- ${category.name}${category.sources.length ? "" : ` · ${prose.length} paragraph${prose.length === 1 ? "" : "s"}`}`);
            prose.forEach((line, index) => out.push(...(index ? [">"] : []), `> ${line}`));
            out.push("");
        }
    }
    return out.join("\n");
}

