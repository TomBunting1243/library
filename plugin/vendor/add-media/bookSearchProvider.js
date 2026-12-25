"use strict";
const {googleDiscoveryMayFallback} = require("../../src/providers/google-discovery-policy.ts");
const { catalogImageUrl } = require("../../src/catalog-image.ts");

function normalizeQuery(value) {
    return String(value || "")
        .normalize("NFKC")
        .replace(/\b([\p{L}\p{N}.-]+)[’']s\b/gu, "$1")
        .replace(/\b([\p{L}\p{N}.-]+s)[’']\b/gu, "$1")
        .replace(/[“”"]/g, " ")
        .replace(/\s+/g, " ")
        .trim();
}

function normalizeIsbn(value) {
    return String(value || "").replace(/[^0-9X]/gi, "").toUpperCase();
}

function unique(values) {
    return Array.from(new Set((values || []).filter((value) => value !== undefined && value !== null && value !== "")));
}

const { isbnKey, oneIsbn, descriptionText } = require("./bookIdentifiers");

function publishedYear(item) {
    return String(item?.volumeInfo?.publishedDate || "").match(/\b(\d{4})\b/)?.[1] || "";
}

function namedAuthors(entries) {
    return unique((Array.isArray(entries) ? entries : []).map(entry =>
        typeof entry === "string" ? entry : entry?.name)
        .filter(name => typeof name === "string" && !/^(?:unknown(?: author)?|\/authors\/OL\d+A)$/iu.test(name.trim()))
        .map(name => name.trim()));
}

function readableSubjects(entries) {
    const labels = (Array.isArray(entries) ? entries : []).map(entry =>
        typeof entry === "string" ? entry : entry?.name);
    return unique(labels.filter(label => typeof label === "string" && !/^\s*(?:form|genre|nyt)\s*:/iu.test(label))
        .map(label => label.trim())).slice(0, 12);
}

function mapOpenLibraryBook(doc, rank, baseUrl) {
    // Search documents aggregate ISBNs across editions. None identify the work itself.
    const publishedDate = /^\d{4}$/u.test(String(doc?.first_publish_year)) ? String(doc.first_publish_year) : "";
    const key = String(doc?.key || "");
    const cover = Number.isSafeInteger(doc.cover_i) && doc.cover_i > 0 ? `https://covers.openlibrary.org/b/id/${doc.cover_i}-M.jpg` : "";
    return {
        id: `openlibrary:${key}`,
        provider: "openLibrary",
        providers: ["openLibrary"],
        providerIds: { openLibrary: key },
        openLibraryKey: key,
        openLibraryUrl: key ? `${baseUrl}${key}` : "",
        rank,
        volumeInfo: {
            title: String(doc?.title || "Untitled"),
            subtitle: String(doc?.subtitle || ""),
            authors: namedAuthors(doc.author_name),
            publishedDate,
            description: "",
            categories: readableSubjects(doc.subject),
            imageLinks: cover ? { thumbnail: cover, smallThumbnail: cover } : {},
        }
    };
}

// Google owns an edition. A volume result cannot supply an Open Library work or substitute
// for another edition of the same title. Return only facts we can retain in a user's note.
function googleVolumeRow(volume, expectedId) {
    const info = volume?.volumeInfo, id = volume?.id;
    if (volume?.source !== "googleBooks" || typeof id !== "string" || !/^[A-Za-z0-9_-]{1,128}$/u.test(id)
        || (expectedId !== undefined && expectedId !== id) || volume.sourceUrl !== "https://books.google.com/books?id=" + id
        || typeof info?.title !== "string" || !info.title.trim()) return null;
    const ids = info.industryIdentifiers ?? [];
    if (!Array.isArray(ids) || (ids.length && !oneIsbn(ids))) return null;
    const code = type => normalizeIsbn(ids.find(entry => entry.type === type)?.identifier);
    const isbn10 = code("ISBN_10"), isbn13 = code("ISBN_13"), authors = namedAuthors(info.authors);
    const date = info.publishedDate ?? "";
    const publishedDate = typeof date === "string" && /^\d{4}(?:-(?:0[1-9]|1[012])(?:-(?:0[1-9]|[12]\d|3[01]))?)?$/u.test(date)
        && (date.length !== 10 || new Date(date).toISOString().startsWith(date)) ? date : "";
    return {source: "googleBooks", providers: ["googleBooks"], googleBooksId: id, googleBooksUrl: volume.sourceUrl,
        title: info.title.trim(), subtitle: info.subtitle || "", authors, author: authors[0] || "Unknown Author",
        isbn: isbn13 || isbn10, isbn10, isbn13, firstPublished: false, publishedDate, publishYear: publishedDate.slice(0, 4),
        publisher: info.publisher || "", pages: Number.isSafeInteger(info.pageCount) && info.pageCount > 0 ? info.pageCount : 0,
        categories: readableSubjects(info.categories), cover: "", description: ""};
}

function sameGoogleEdition(a, b) {
    return a?.source === "googleBooks" && b?.source === "googleBooks"
        && ["googleBooksId", "googleBooksUrl", "title", "subtitle", "isbn10", "isbn13", "publishedDate", "publisher", "pages"]
            .every(key => a[key] === b[key]) && JSON.stringify(a.authors) === JSON.stringify(b.authors)
        && JSON.stringify(a.categories) === JSON.stringify(b.categories);
}

function bookSearchProvider(_app, tp, options = {}) {
    // Resolve at operation time so a disposed sheet cannot adopt another owner's clients.
    const clients = () => tp.user.addProviders ? tp.user.addProviders() : options.providers;

    async function searchOpenLibrary(query, limit) {
        const open = clients()?.openLibrary;
        if (!open?.search) throw new Error("OpenLibrary search failed");
        const result = await open.search(query, {limit: Math.min(Math.max(limit, 1), 60)});
        return result.docs.filter(doc => typeof doc?.title === "string" && doc.title.trim() && /^\/works\/OL\d+W$/u.test(doc.key)).map((doc, rank) =>
            mapOpenLibraryBook(doc, rank, "https://openlibrary.org"));
    }

    async function search(rawQuery, options = {}) {
        const query = normalizeQuery(rawQuery);
        const providerQuery = fields => [query, ...(options.constraints || []).flatMap(token =>
            token.values.map(value => (token.negate ? "-" : "") + fields[token.key] + ":" + JSON.stringify(value)))].join(" ").trim();
        if (!query && !options.constraints?.length) return { query: "", items: [], providers: [], warnings: [] };
        const limit = Number(options.limit || 40);
        const active = () => !options.current || options.current();
        const check = () => {if (!active()) throw new Error("Library: Book search is no longer active");};
        check();
        const request = providerQuery({author: "author", publisher: "publisher", category: "subject"});
        let warning = "";
        if (!options.openLibraryOnly) {
            const google = clients()?.googleBooks;
            const configured = await google?.configured?.();
            check();
            if (configured) {
                options.onSource?.("googleBooks");
                const googleQuery = providerQuery({author: "inauthor", publisher: "inpublisher", category: "subject"});
                try {
                    const volumes = await google.search(googleQuery, {limit: Math.min(40, limit)});
                    check();
                    if (!Array.isArray(volumes)) throw Object.assign(new Error("Invalid Google Books list"), {provider:"googleBooks",code:"payload"});
                    const items = volumes.map(volume => {
                        const row = googleVolumeRow(volume);
                        if (!row) throw Object.assign(new Error("Invalid Google Books volume"), {provider:"googleBooks",code:"payload"});
                        return row;
                    });
                    return {query, items, providers: ["googleBooks"], warnings: [], canTryOpenLibrary: !items.length};
                } catch (error) {
                    check();
                    if (!googleDiscoveryMayFallback(error)) throw error;
                    warning = error.code === "rate-limit" ? "Google Books is rate-limited." : "Google Books is temporarily unavailable.";
                }
            }
        }
        check();
        options.onSource?.("openLibrary");
        // Preserve the backup provider's typed busy/rate-limit error (and retry interval).
        const items = await searchOpenLibrary(request, limit);
        check();
        return { query, items, providers: ["openLibrary"], warnings: warning ? [warning] : [] };
    }

    function toPlaylistItem(item, rank = item?.rank || 0) {
        if (item?.source === "googleBooks") return {...item, rank};
        const info = item?.volumeInfo || {};
        return {
            rank,
            key: item?.openLibraryKey || "",
            title: String(info.title || "Untitled"),
            subtitle: String(info.subtitle || ""),
            author: String(info.authors?.[0] || "Unknown Author"),
            authors: unique(info.authors || []),
            publisher: String(info.publisher || ""),
            publishedDate: String(info.publishedDate || ""),
            publishYear: publishedYear(item),
            firstPublished: item.provider === "openLibrary",
            description: descriptionText(info.description),
            pages: Number.isSafeInteger(info.pageCount) && info.pageCount > 0 ? info.pageCount : 0,
            categories: unique(info.categories || []),
            cover: catalogImageUrl(info.imageLinks?.thumbnail) || catalogImageUrl(info.imageLinks?.smallThumbnail),
            isbn: "", isbn13: "", isbn10: "",
            openLibraryUrl: String(item?.openLibraryUrl || ""),
            source: item?.provider || "",
            providers: item?.providers || []
        };
    }

    return { search, toPlaylistItem, normalizeQuery };
}

// Edition documents and ISBN records expose different shapes. Neither may
// borrow bibliographic fields from a work's arrays of unrelated editions.
function editionRow(data, expectedKey, requestedIsbn) {
    if (typeof expectedKey !== "string" || !/^\/books\/OL\d+M$/u.test(expectedKey) ||
        data?.key !== expectedKey || typeof data.title !== "string" || !data.title.trim()) return null;
    const ids = ["isbn_10", "isbn_13"].flatMap(field =>
        [data.identifiers?.[field] ?? [], data[field] ?? []].flat().map(identifier => ({ type: field.toUpperCase(), identifier })));
    const declared = data.identifiers?.openlibrary;
    if (declared != null && (!Array.isArray(declared) || declared.some(id => "/books/" + id !== expectedKey))) return null;
    const checked = oneIsbn(ids);
    if (ids.length && !checked) return null;
    if (requestedIsbn != null && (!checked || isbnKey(requestedIsbn) !== checked)) return null;
    const code = type => checked ? normalizeIsbn(ids.find(entry => entry.type === type)?.identifier) : "";
    const isbn10 = code("ISBN_10"), isbn13 = code("ISBN_13");
    const names = entries => unique((Array.isArray(entries) ? entries : []).map(entry =>
        typeof entry === "string" ? entry : entry?.name).filter(name => typeof name === "string" && name.trim()));
    const authors = namedAuthors(data.authors);
    const cover = Array.isArray(data.covers) && data.covers.find(id => Number.isSafeInteger(id) && id > 0);
    const image = [data.cover?.medium, data.cover?.large, data.cover?.small]
        .map(catalogImageUrl).find(url => url.startsWith("https://covers.openlibrary.org/b/"));
    const date = typeof data.publish_date === "string" ? data.publish_date.trim() : "";
    const publishedDate = /^\d{4}(?:-(?:0[1-9]|1[012])(?:-(?:0[1-9]|[12]\d|3[01]))?)?$/u.test(date)
        && (date.length !== 10 || new Date(date).toISOString().startsWith(date)) ? date : date.match(/\b\d{4}$/u)?.[0] || "";
    return {
        key: expectedKey, openLibraryUrl: "https://openlibrary.org" + expectedKey, source: "openLibrary", providers: ["openLibrary"],
        title: data.title.trim(), subtitle: typeof data.subtitle === "string" ? data.subtitle.trim() : "",
        authors, author: authors[0] || "Unknown Author", description: descriptionText(data.description),
        publisher: names(data.publishers).join(", "), pages: Number.isSafeInteger(data.number_of_pages) && data.number_of_pages > 0 ? data.number_of_pages : 0,
        categories: readableSubjects(data.subjects), firstPublished: false, publishedDate, publishYear: publishedDate.slice(0, 4),
        isbn10, isbn13, isbn: isbn13 || isbn10,
        cover: cover ? `https://covers.openlibrary.org/b/id/${cover}-M.jpg` : image || ""
    };
}

// A document often has author keys only. Use ISBN metadata solely to fill
// absent names and artwork after verifying the same edition in both responses.
async function enrichEdition(row, provider) {
    if (!row?.isbn || (row.authors.length && row.cover) || typeof provider?.isbn !== "function") return row;
    try {
        const detail = editionRow(await provider.isbn(row.isbn), row.key, row.isbn);
        if (!detail || detail.title !== row.title) return row;
        if (row.authors.length && detail.authors.length && !row.authors.some(name => detail.authors.includes(name))) return row;
        const authors = row.authors.length ? row.authors : detail.authors;
        return { ...row, authors, author: authors[0] || row.author, cover: row.cover || detail.cover };
    } catch {
        return row;
    }
}

bookSearchProvider.namedAuthors = namedAuthors;
bookSearchProvider.readableSubjects = readableSubjects;
bookSearchProvider.enrichEdition = enrichEdition;
bookSearchProvider.editionRow = editionRow;
bookSearchProvider.googleVolumeRow = googleVolumeRow;
bookSearchProvider.sameGoogleEdition = sameGoogleEdition;
module.exports = bookSearchProvider;
