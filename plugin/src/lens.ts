/** Pure JackLens port. Parsing fixes quoted any-of values; matching stays compatible. */
export type FieldType = 'enum' | 'multi' | 'number' | 'bool' | 'text';
export type LensDirection = 'asc' | 'desc';
export interface LensToken { key: string; negate: boolean; op: string; values?: Array<string | boolean>; value?: number; min?: number; max?: number; }
export interface Lens { text: string; tokens: LensToken[]; sort?: string; direction?: LensDirection; group?: string; }
export interface Preset { label: string; token: string; }
export interface FieldSpec<R> { label?: string; type?: FieldType; get?: (row: R) => unknown; aliases?: string[]; icon?: string; facet?: boolean; facetLimit?: number; unit?: string; format?: ((value: unknown) => string) | null; presets?: Preset[]; contains?: boolean; order?: ((a: string, b: string) => number) | null; suggest?: boolean; }
export interface Field<R> extends FieldSpec<R> { key: string; label: string; type: FieldType; get: (row: R) => unknown; icon: string; facet: boolean; facetLimit: number; unit: string; format: ((value: unknown) => string) | null; presets: Preset[]; contains: boolean; order: ((a: string, b: string) => number) | null; }
export interface Sort<R> { key: string; label: string; suggest?: boolean; get: ((row: R) => unknown) | null; direction?: LensDirection; }
export interface Group<R> { key: string; label: string; get: (row: R) => unknown; empty?: string; order?: (a: string, b: string) => number; }
export interface SchemaSpec<R> { fields?: Record<string, FieldSpec<R>>; text?: Array<((row: R) => unknown) | keyof R>; sorts?: Sort<R>[]; groups?: Group<R>[]; }
export interface Schema<R = Record<string, unknown>> { fields: Record<string, Field<R>>; byName: Map<string, Field<R>>; text: Array<((row: R) => unknown) | keyof R>; sorts: Sort<R>[]; groups: Group<R>[]; flags: Field<R>[]; }
export interface PreparedRow<R> { row: R; values: Record<string, unknown>; folded: Record<string, string | string[]>; haystack: string; }
export interface FacetValue { value: string | boolean; label?: string; count: number; active?: boolean; excluded?: boolean; }
export interface RunOptions<R> { facets?: string[]; prepared?: PreparedRow<R>[]; }
export interface LensResult<R> { items: R[]; groups: Array<[string, R[]]>; facets: Record<string, FacetValue[]>; total: number; }
export interface Suggestion { label: string; detail: string; insert: string; keepOpen?: boolean; }
type TokenPart = { unclosed?: boolean; word?: string; name?: string; value?: string; values?: string[]; negate?: boolean; raw: string };
type ParsedValue = Pick<LensToken, 'op' | 'values' | 'value' | 'min' | 'max'>;
/** Explicit legacy coercion boundary: unknown metadata values retain JavaScript String semantics. */
export const stringValue = (value: unknown): string => String(value);
export const fold = (value: unknown) => stringValue(value ?? "")
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLocaleLowerCase()
    .trim();

const asList = (value: unknown): unknown[] => {
    if (value == null || value === "") return [];
    return (Array.isArray(value) ? value : [value]).filter((item) => item != null && item !== "");
};

const quote = (value: unknown): string => {
    const text = stringValue(value);
    return /[\s,:"\\]/u.test(text) ? JSON.stringify(text) : text;
};

/* ------------------------------------------------------------ schema */

export function defineSchema<R = Record<string, unknown>>(spec: SchemaSpec<R> = {}): Schema<R> {
    const fields: Record<string, Field<R>> = {};
    const byName = new Map<string, Field<R>>();
    Object.entries(spec.fields || {}).forEach(([key, field]) => {
        const normalized: Field<R> = {
            key,
            label: field.label || key,
            type: field.type || "enum",
            get: field.get || ((row) => row?.[key as keyof R]),
            icon: field.icon || "",
            facet: field.facet !== false && ["enum", "multi", "bool"].includes(field.type || "enum"),
            facetLimit: field.facetLimit || 8,
            unit: field.unit || "",
            format: field.format || null,
            presets: field.presets || [],
            contains: field.contains === true,
            suggest: field.suggest,
            order: field.order || null
        };
        fields[key] = normalized;
        [key, ...(field.aliases || [])].forEach((name) => byName.set(fold(name), normalized));
    });
    return {
        fields,
        byName,
        text: spec.text || [],
        sorts: spec.sorts || [],
        groups: spec.groups || [],
        flags: Object.values(fields).filter((field) => field.type === "bool")
    };
}

/* ------------------------------------------------------------ parsing */

/** Scan commas outside quotes; quoted commas/escapes belong to one value. */
function tokenize(input: unknown): TokenPart[] {
    const text = stringValue(input || '');
    const parts: TokenPart[] = [];
    let at = 0, unclosed = false;
    const readValue = (): string => {
        if (text[at] !== '"') {
            const start = at;
            while (at < text.length && !/[\s,]/u.test(text[at])) at++;
            return text.slice(start, at);
        }
        const quoteStart = at++;
        let value = '';
        while (at < text.length) {
            const ch = text[at++];
            if (ch === '"') {
                try { return JSON.parse(text.slice(quoteStart, at)) as string; } catch { return value; }
            }
            if (ch === '\\' && at < text.length) { const escaped = text[at++]; value += /["\\]/u.test(escaped) ? escaped : '\\' + escaped; }
            else value += ch;
        }
        unclosed = true;
        return value;
    };
    while (at < text.length) {
        if (/\s/u.test(text[at])) { at++; continue; }
        const start = at;
        const key = text.slice(at).match(/^(-?)([^\s:"]+):/u);
        if (key) {
            at += key[0].length;
            const values = [readValue()];
            while (at < text.length) {
                let comma = at;
                while (/\s/u.test(text[comma] ?? '') && comma < text.length) comma++;
                if (text[comma] !== ',') break;
                at = comma + 1;
                while (at < text.length && /\s/u.test(text[at])) at++;
                values.push(readValue());
            }
            parts.push({name: key[2], negate: key[1] === '-', values, value: values.join(','), raw: text.slice(start, at)});
        } else {
            let word: string;
            if (text[at] === '"') word = readValue();
            else { while (at < text.length && !/\s/u.test(text[at])) at++; word = text.slice(start, at); }
            parts.push({word, raw: text.slice(start, at)});
        }
    }
    if (unclosed) parts[parts.length - 1].unclosed = true;
    return parts;
}

/** Suggestions replace a whole field, including spaces, escapes and comma-separated quoted values. */
export function queryFragment(value: string): string {
    const part = tokenize(value).at(-1);
    return part && value.endsWith(part.raw) ? part.raw : '';
}

/** Only the editable field requires validation. Existing stored queries retain their historical parser. */
export function queryIssue<R>(value: string, schema: Schema<R>): string | undefined {
    for (const part of tokenize(value)) {
        if (part.unclosed) return 'Close the quotation mark to finish this search.';
        if (!part.name) continue;
        const key = fold(part.name);
        if (!schema.byName.has(key) && key !== 'is' && key !== 'has') continue;
        if (part.values?.some(item => !item.trim()) || !parse(part.raw, schema).tokens.length) {
            return `Finish the “${part.name}” filter or put it in quotes to search for those words.`;
        }
    }
    return undefined;
}

function parseValue<R>(field: Field<R>, rawValue: unknown, list?: string[]): ParsedValue | null {
    const value = stringValue(rawValue ?? "").trim();
    if (field.type === "number") {
        const range = value.match(/^(-?[\d.]+)\s*\.\.\s*(-?[\d.]+)$/u);
        if (range && Number.isFinite(Number(range[1])) && Number.isFinite(Number(range[2]))) return { op: "range", min: Number(range[1]), max: Number(range[2]) };
        const decade = value.match(/^(\d{3})0s$/u);
        if (decade) return { op: "range", min: Number(`${decade[1]}0`), max: Number(`${decade[1]}9`) };
        const compare = value.match(/^(>=|<=|>|<|=)?\s*(-?[\d.]+)$/u);
        if (compare && Number.isFinite(Number(compare[2]))) return { op: compare[1] || "=", value: Number(compare[2]) };
        return null;
    }
    if (field.type === "bool") {
        if (/^(yes|true|1|y)$/iu.test(value) || value === "") return { op: "is", values: [true] };
        if (/^(no|false|0|n)$/iu.test(value)) return { op: "is", values: [false] };
        return null;
    }
    const values = (list ?? value.split(",")).map((item) => item.trim()).filter(Boolean);
    return values.length ? { op: "is", values } : null;
}

/** "heat genre:crime -is:favorite" → { text, tokens[] }. Unknown keys stay text. */
export function parse<R>(input: unknown, schema: Schema<R>): Lens {
    const words: string[] = [];
    const tokens: LensToken[] = [];
    tokenize(input).forEach((part) => {
        if (part.word != null) { words.push(part.word); return; }
        let field = schema.byName.get(fold(part.name));
        let value = part.value;
        if (fold(part.name) === "is" || fold(part.name) === "has") {
            field = schema.byName.get(fold(part.value));
            value = "yes";
            if (!field || field.type !== "bool") { words.push(part.raw); return; }
        }
        const parsed = field ? parseValue(field, value, part.values) : null;
        if (!field || !parsed) { words.push(part.raw); return; }
        tokens.push({ key: field.key, negate: part.negate === true, ...parsed });
    });
    return { text: words.join(" ").trim(), tokens };
}

export function formatToken<R>(token: LensToken, schema: Schema<R>): string {
    const field = schema.fields[token.key];
    if (!field) return "";
    const prefix = token.negate ? "-" : "";
    if (field.type === "bool") {
        const yes = token.values?.[0] !== false;
        return `${prefix}${yes ? "is" : `${field.key}`}:${yes ? field.key : "no"}`;
    }
    if (token.op === "range") return `${prefix}${field.key}:${token.min}..${token.max}`;
    if (field.type === "number") return `${prefix}${field.key}:${token.op === "=" ? "" : token.op}${token.value}`;
    return `${prefix}${field.key}:${(token.values ?? []).map(quote).join(",")}`;
}

export function serialize<R>(lens: Lens, schema: Schema<R>): string {
    return [...(lens.tokens || []).map((token) => formatToken(token, schema)), (lens.text && (lens.text.startsWith(',') || /["\\\n\r\t]/u.test(lens.text) || tokenize(lens.text).some(part => part.name && (schema.byName.has(fold(part.name)) || ['is', 'has'].includes(fold(part.name))))) ? JSON.stringify(lens.text) : lens.text) || ""].filter(Boolean).join(" ");
}

/** A short human label for a token chip: "Crime", "not Michael Mann", "Runtime < 120". */
export function describeToken<R>(token: LensToken, schema: Schema<R>): string {
    const field = schema.fields[token.key];
    if (!field) return "";
    const not = token.negate ? "not " : "";
    if (field.type === "bool") return `${token.negate === (token.values?.[0] !== false) ? "Not " : ""}${field.label}`;
    const show = (value: unknown) => (field.format ? field.format(value) : stringValue(value));
    if (token.op === "range") {
        if (field.key === "decade" || (token.max! - token.min! === 9 && token.min! % 10 === 0 && field.key === "year")) return `${not}${token.min}s`;
        return `${not}${field.label} ${show(token.min)}–${show(token.max)}`;
    }
    if (field.type === "number") return `${not}${field.label} ${token.op === "=" ? "" : `${token.op.replace(">=", "≥").replace("<=", "≤")} `}${show(token.value)}`;
    return `${not}${(token.values ?? []).map(show).join(" or ")}`;
}

/* ------------------------------------------------------------ matching */

export function prepare<R>(rows: R[], schema: Schema<R>): PreparedRow<R>[] {
    // Scope normalization reuse to one preparation: no stale metadata or locale cache.
    const fields = Object.values(schema.fields), normalizations = new Map<string,string>();
    const cachedFold = (value: unknown): string => {const text = stringValue(value ?? ''); const prior = normalizations.get(text); if (prior !== undefined) return prior; const next = fold(text); normalizations.set(text,next); return next;};
    return rows.map((row) => {
        const values: Record<string, unknown> = {};
        const folded: Record<string, string | string[]> = {};
        fields.forEach((field) => {
            const raw = field.get(row);
            if (field.type === "number" || field.type === "bool") values[field.key] = raw;
            else {
                values[field.key] = asList(raw);
                folded[field.key] = field.type === "text" ? cachedFold((values[field.key] as unknown[]).join(" ")) : (values[field.key] as unknown[]).map(cachedFold);
            }
        });
        const haystack = cachedFold(schema.text.map((get) => (typeof get === "function" ? get(row) : row?.[get])).flat().filter(Boolean).join(" "));
        return { row, values, folded, haystack };
    });
}

function tokenMatches<R>(prepared: PreparedRow<R>, token: LensToken & {folded?: string[]}, schema: Schema<R>): boolean {
    const field = schema.fields[token.key];
    const actual = prepared.values[token.key];
    let hit;
    if (field.type === "number") {
        const number = Number(actual);
        if (actual == null || actual === "" || !Number.isFinite(number)) hit = false;
        else if (token.op === "range") hit = number >= token.min! && number <= token.max!;
        else if (token.op === ">") hit = number > token.value!;
        else if (token.op === ">=") hit = number >= token.value!;
        else if (token.op === "<") hit = number < token.value!;
        else if (token.op === "<=") hit = number <= token.value!;
        else hit = number === token.value;
    } else if (field.type === "bool") {
        hit = Boolean(actual) === (token.values?.[0] !== false);
    } else if (field.type === "text") {
        const hay = prepared.folded[token.key] as string;
        hit = (token.folded ?? []).some((value) => hay.includes(value));
    } else {
        const set = prepared.folded[token.key] as string[];
        hit = field.contains
            ? (token.folded ?? []).some((value) => set.some((entry) => entry.includes(value)))
            : (token.folded ?? []).some((value) => set.includes(value));
    }
    return token.negate ? !hit : hit;
}

function textMatches<R>(prepared: PreparedRow<R>, words: string[]): boolean {
    return words.every((word) => prepared.haystack.includes(word));
}

/* ------------------------------------------------------------ running */

function compareValues(left: unknown, right: unknown, collator: Intl.Collator): number {
    const a = Array.isArray(left) ? (left as unknown[])[0] : left;
    const b = Array.isArray(right) ? (right as unknown[])[0] : right;
    const emptyA = a == null || a === "";
    const emptyB = b == null || b === "";
    if (emptyA || emptyB) return emptyA === emptyB ? 0 : emptyA ? 1 : -1;
    if (typeof a === "number" && typeof b === "number") return a - b;
    return collator.compare(stringValue(a), stringValue(b));
}

/**
 * run(rows, { text, tokens, sort, direction, group }, schema, { facets })
 * → { items, groups: [[name, items]], facets: { key: [{ value, count, active }] }, total }
 */
export function run<R>(rows: R[], lens: Lens, schema: Schema<R>, options: RunOptions<R> = {}): LensResult<R> {
    const prepared = options.prepared || prepare(rows, schema);
    const tokens = (lens.tokens || []).filter((token) => schema.fields[token.key])
        .map((token) => (token.values ? { ...token, folded: token.values.map(fold) } : token));
    const words = fold(lens.text || "").split(/\s+/u).filter(Boolean);
    const passes = (item: PreparedRow<R>, skipKey: string | null = null) => textMatches(item, words)
        && tokens.every((token) => token.key === skipKey || tokenMatches(item, token, schema));

    let matched = prepared.filter((item) => passes(item));

    const sort = schema.sorts.find((entry) => entry.key === lens.sort) || null;
    if (sort?.get) {
        const direction = (lens.direction || sort.direction || "asc") === "desc" ? -1 : 1;
        const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });
        matched = matched
            .map((item, index) => ({ item, index, key: sort.get!(item.row) }))
            .sort((left, right) => {
                const primary = compareValues(left.key, right.key, collator);
                const emptyLeft = left.key == null || left.key === "";
                const emptyRight = right.key == null || right.key === "";
                if (emptyLeft !== emptyRight) return emptyLeft ? 1 : -1;
                return (primary * direction) || left.index - right.index;
            })
            .map((entry) => entry.item);
    }

    const items = matched.map((item) => item.row);

    const groupSpec = schema.groups.find((entry) => entry.key === lens.group) || null;
    const groups: Array<[string, R[]]> = [];
    if (groupSpec?.get) {
        const map = new Map<string, R[]>();
        items.forEach((row) => {
            const name = stringValue(asList(groupSpec.get(row))[0] ?? groupSpec.empty ?? "Other");
            if (!map.has(name)) map.set(name, []);
            map.get(name)!.push(row);
        });
        const entries = [...map.entries()];
        if (groupSpec.order) entries.sort((a, b) => groupSpec.order!(a[0], b[0]));
        groups.push(...entries);
    } else groups.push(["", items]);

    const facets: Record<string, FacetValue[]> = {};
    (options.facets || []).forEach((key) => {
        const field = schema.fields[key];
        if (!field) return;
        const pool = prepared.filter((item) => passes(item, key));
        const activeValues = new Set(tokens.filter((token) => token.key === key && !token.negate).flatMap((token) => (token.values || []).map((value) => fold(value))));
        const excluded = new Set(tokens.filter((token) => token.key === key && token.negate).flatMap((token) => (token.values || []).map((value) => fold(value))));
        if (field.type === "bool") {
            const count = pool.filter((item) => Boolean(item.values[key])).length;
            facets[key] = [{ value: true, label: field.label, count, active: tokens.some((token) => token.key === key && !token.negate), excluded: tokens.some((token) => token.key === key && token.negate) }];
            return;
        }
        const counts = new Map<string, {value: string; count: number}>();
        pool.forEach((item) => {
            const seen = new Set<string>();
            const originals = item.values[key] as unknown[];
            (item.folded[key] as string[]).forEach((id, index) => {
                const value = originals[index];
                if (!id || seen.has(id)) return;
                seen.add(id);
                const entry = counts.get(id) || { value: stringValue(value), count: 0 };
                entry.count += 1;
                counts.set(id, entry);
            });
        });
        facets[key] = [...counts.entries()]
            .map(([id, entry]) => ({ ...entry, label: field.format ? field.format(entry.value) : entry.value, active: activeValues.has(id), excluded: excluded.has(id) }))
            .sort((a, b) => (field.order ? field.order(a.value, b.value) : (b.count - a.count) || stringValue(a.value).localeCompare(stringValue(b.value))));
    });

    return { items, groups, facets, total: prepared.length };
}

/* ------------------------------------------------------------ editing */

/** Toggle one facet value: off → include → (optionally) exclude → off. */
export function toggleValue(lens: Lens, key: string, value: string | boolean, { exclude = false } = {}): Lens {
    const tokens = (lens.tokens || []).map((token) => ({ ...token, values: token.values ? [...token.values] : token.values }));
    const id = fold(value);
    const holderIndex = tokens.findIndex((token) => token.key === key && token.values?.some((entry) => fold(entry) === id));
    if (holderIndex >= 0) {
        const holder = tokens[holderIndex];
        const wasNegated = holder.negate;
        holder.values = holder.values!.filter((entry) => fold(entry) !== id);
        if (!holder.values.length) tokens.splice(holderIndex, 1);
        if (exclude && !wasNegated) tokens.push({ key, negate: true, op: "is", values: [value] });
        return { ...lens, tokens };
    }
    const target = tokens.find((token) => token.key === key && token.op === "is" && token.negate === exclude);
    if (target && !exclude) target.values!.push(value);
    else tokens.push({ key, negate: exclude, op: "is", values: [value] });
    return { ...lens, tokens };
}

export function toggleFlag(lens: Lens, key: string): Lens {
    const tokens = [...(lens.tokens || [])];
    const index = tokens.findIndex((token) => token.key === key);
    if (index < 0) tokens.push({ key, negate: false, op: "is", values: [true] });
    else if (!tokens[index].negate) tokens[index] = { ...tokens[index], negate: true };
    else tokens.splice(index, 1);
    return { ...lens, tokens };
}

export function removeToken(lens: Lens, index: number): Lens {
    const tokens = [...(lens.tokens || [])];
    tokens.splice(index, 1);
    return { ...lens, tokens };
}

/* ------------------------------------------------------------ suggestions */

/**
 * Completions for the word being typed. "gen" → field keys; "genre:cr" →
 * values with counts; "run" → presets. Returns [{ label, detail, insert }]
 * where `insert` replaces the fragment.
 */
export function suggest<R>(fragment: unknown, schema: Schema<R>, facetValues: Record<string, FacetValue[]> = {}, { limit = 8 } = {}): Suggestion[] {
    const text = stringValue(fragment || "");
    const negate = text.startsWith("-");
    const body = negate ? text.slice(1) : text;
    const colon = body.indexOf(":");
    const out: Suggestion[] = [];
    if (colon < 0) {
        const query = fold(body);
        if (!query) return out;
        Object.values(schema.fields).forEach((field) => {
            if (field.suggest !== false && (fold(field.key).startsWith(query) || fold(field.label).startsWith(query))) {
                if (field.type === "bool") out.push({ label: field.label, detail: "is", insert: `${negate ? "-" : ""}is:${field.key} ` });
                else out.push({ label: field.label, detail: `${field.key}:`, insert: `${negate ? "-" : ""}${field.key}:`, keepOpen: true });
                field.presets.forEach((preset) => out.push({ label: preset.label, detail: field.label, insert: `${negate ? "-" : ""}${preset.token} ` }));
            }
        });
        return out.slice(0, limit);
    }
    const name = fold(body.slice(0, colon));
    const partial = fold(body.slice(colon + 1).replace(/^"/u, ""));
    if (name === "is") {
        schema.flags.filter((field) => field.suggest !== false && (fold(field.key).startsWith(partial) || fold(field.label).startsWith(partial)))
            .forEach((field) => out.push({ label: field.label, detail: "is", insert: `${negate ? "-" : ""}is:${field.key} ` }));
        return out.slice(0, limit);
    }
    const field = schema.byName.get(name);
    if (!field || field.suggest === false) return out;
    if (field.type === "number") {
        field.presets.forEach((preset) => out.push({ label: preset.label, detail: field.label, insert: `${negate ? "-" : ""}${preset.token} ` }));
        return out.slice(0, limit);
    }
    (facetValues[field.key] || [])
        .filter((entry) => !partial || fold(entry.value).includes(partial))
        .sort((a, b) => Number(fold(b.value).startsWith(partial)) - Number(fold(a.value).startsWith(partial)) || b.count - a.count)
        .slice(0, limit)
        .forEach((entry) => out.push({ label: entry.label ?? stringValue(entry.value), detail: stringValue(entry.count), insert: `${negate ? "-" : ""}${field.key}:${quote(entry.value)} ` }));
    return out;
}

/* ------------------------------------------------------------ helpers */

/** "2h 50m" / "170 min" / 170 → minutes. */
export function minutes(value: unknown): number | null {
    if (typeof value === "number") return Number.isFinite(value) ? value : null;
    const text = stringValue(value ?? "").trim();
    if (!text) return null;
    const hours = text.match(/(\d+)\s*h/iu);
    const mins = text.match(/(\d+)\s*m/iu);
    if (hours || mins) return Number(hours?.[1] || 0) * 60 + Number(mins?.[1] || 0);
    const plain = Number(text);
    return Number.isFinite(plain) ? plain : null;
}

export function decadeOf(year: unknown): string {
    const number = Number(stringValue(year ?? "").slice(0, 4));
    return Number.isFinite(number) && number > 1800 ? `${Math.floor(number / 10) * 10}s` : "";
}

export const api = { VERSION: "2026-09-29.1", fold, defineSchema, parse, serialize, formatToken, describeToken, prepare, run, toggleValue, toggleFlag, removeToken, suggest, minutes, decadeOf };

export const JackLens = Object.assign(function JackLens() { return api; }, api);
export default JackLens;
