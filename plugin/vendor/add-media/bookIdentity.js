"use strict";

const {pinnedGoogleBook} = require("../../src/book-provider-identities.ts");
const { isbnKey } = require("./bookIdentifiers");

function cleanText(value) {
    return String(value ?? "").replace(/\s+/g, " ").trim();
}

function normalizeText(value) {
    return cleanText(value)
        .normalize("NFKD")
        .replace(/[\u0300-\u036f]/g, "")
        .toLowerCase()
        .replace(/&/g, " and ")
        .replace(/[^a-z0-9]+/g, " ")
        .trim();
}

function normalizeIdentifier(value) {
    if (typeof value !== "string" && !Number.isSafeInteger(value)) return "";
    const code = String(value).replace(/[-\s]/gu, "").toUpperCase();
    return isbnKey(code) ? code : "";
}

function normalizeProviderId(value) {
    return cleanText(value).replace(/^google:/i, "");
}

function normalizeOpenLibraryKey(value) {
    const key = cleanText(value);
    if (!key) return "";
    const match = key.match(/\/(works|books)\/[^/?#]+/i);
    return match ? match[0] : key;
}

function normalizeYear(value) {
    return cleanText(value).match(/\b(1[0-9]{3}|20[0-9]{2}|21[0-9]{2})\b/)?.[1] || "";
}

function unique(values) {
    const result = [];
    const seen = new Set();
    for (const value of values || []) {
        const text = cleanText(value);
        const key = normalizeText(text);
        if (!text || !key || seen.has(key)) continue;
        seen.add(key);
        result.push(text);
    }
    return result;
}

function normalizeList(value) {
    if (Array.isArray(value)) return value.flatMap(normalizeList);
    if (value === undefined || value === null || value === "") return [];
    return [cleanText(value)].filter(Boolean);
}

function stripWikiLink(value) {
    const text = cleanText(value);
    const match = text.match(/^\[\[([\s\S]+?)\]\]$/);
    if (!match) return text;
    const pieces = match[1].split("|");
    return cleanText(pieces[pieces.length - 1]);
}

function stripYearSuffix(value) {
    return cleanText(value).replace(/\s*\((?:1[0-9]{3}|20[0-9]{2}|21[0-9]{2})\)\s*$/, "").trim();
}

function splitTitle(rawTitle, explicitSubtitle = "") {
    const suppliedTitle = stripYearSuffix(rawTitle) || "Untitled";
    let subtitle = cleanText(explicitSubtitle);
    let title = suppliedTitle;

    if (subtitle) {
        const suffixPattern = new RegExp(`\\s*[:–—-]\\s*${escapeRegExp(subtitle)}$`, "i");
        title = suppliedTitle.replace(suffixPattern, "").trim() || suppliedTitle;
    } else {
        const colonIndex = suppliedTitle.indexOf(":");
        if (colonIndex > 2 && colonIndex < suppliedTitle.length - 2) {
            title = suppliedTitle.slice(0, colonIndex).trim();
            subtitle = suppliedTitle.slice(colonIndex + 1).trim();
        }
    }

    const canonicalTitle = subtitle
        ? `${title}: ${subtitle}`
        : suppliedTitle;
    return {
        title,
        canonicalTitle,
        subtitle,
        aliases: normalizeText(canonicalTitle) !== normalizeText(title) ? [canonicalTitle] : []
    };
}

function escapeRegExp(value) {
    return String(value).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function authorsFrom(value) {
    return unique(normalizeList(value).map(stripWikiLink).filter((author) => {
        const normalized = normalizeText(author);
        return normalized && normalized !== "unknown" && normalized !== "unknown author";
    }));
}

function candidateFromSearchItem(item = {}) {
    const info = item.volumeInfo || {};
    const identifiers = info.industryIdentifiers || [];
    const isbn10 = normalizeIdentifier(
        item.isbn10 || identifiers.find((entry) => entry?.type === "ISBN_10")?.identifier || ""
    );
    const isbn13 = normalizeIdentifier(
        item.isbn13 || identifiers.find((entry) => entry?.type === "ISBN_13")?.identifier || ""
    );
    const titleParts = splitTitle(item.title || info.title, item.subtitle || info.subtitle);
    const authors = unique([
        ...normalizeList(item.authors),
        ...normalizeList(info.authors),
        item.author
    ]).filter((author) => !["unknown", "unknown author"].includes(normalizeText(author)));
    const publishedDate = cleanText(item.publishedDate || info.publishedDate);
    const googleBooksId = normalizeProviderId(
        item.googleBooksId || item.providerIds?.googleBooks ||
        ((item.provider === "googleBooks" ||
            String(item.id || "").startsWith("google:") ||
            (!item.provider && item.volumeInfo && item.id)) ? item.id : "")
    );
    const openLibraryKey = normalizeOpenLibraryKey(
        item.openLibraryKey || item.key || item.providerIds?.openLibrary || ""
    );
    const googleBooksUrl = cleanText(item.googleBooksUrl || (googleBooksId && !openLibraryKey ? info.infoLink : ""));
    const openLibraryUrl = cleanText(item.openLibraryUrl || (openLibraryKey ? `https://openlibrary.org${openLibraryKey}` : ""));

    return {
        ...item,
        title: titleParts.title,
        canonicalTitle: titleParts.canonicalTitle,
        subtitle: titleParts.subtitle,
        aliases: unique([...titleParts.aliases, ...normalizeList(item.aliases)]),
        authors,
        author: authors[0] || "Unknown Author",
        publisher: cleanText(item.publisher || info.publisher),
        publishedDate,
        publishYear: normalizeYear(item.publishYear || publishedDate),
        description: typeof item.description === "string" ? item.description.trim() : cleanText(info.description),
        pages: Number(item.pages || info.pageCount || 0),
        categories: unique([...normalizeList(item.categories), ...normalizeList(info.categories)]),
        cover: cleanText(
            item.cover || info.imageLinks?.thumbnail || info.imageLinks?.smallThumbnail
        ).replace(/^http:/i, "https:"),
        isbn10,
        isbn13,
        isbn: normalizeIdentifier(item.isbn || isbn13 || isbn10),
        googleBooksId,
        googleBooksUrl,
        openLibraryKey,
        key: openLibraryKey,
        openLibraryUrl,
        readwiseBookId: cleanText(item.readwiseBookId || item["Readwise Book ID"]),
        metadataSources: unique([
            ...normalizeList(item.metadataSources),
            googleBooksUrl,
            openLibraryUrl
        ])
    };
}

function recordFromFile(file, frontmatter = {}) {
    const titleParts = splitTitle(
        frontmatter.Title || frontmatter.title || stripYearSuffix(file?.basename),
        frontmatter.Subtitle || frontmatter.subtitle || ""
    );
    const canonicalTitle = cleanText(
        frontmatter["Canonical Title"] || frontmatter.canonicalTitle || titleParts.canonicalTitle
    );
    const aliases = unique([
        ...normalizeList(frontmatter.aliases),
        canonicalTitle,
        stripYearSuffix(file?.basename)
    ]);
    const authors = authorsFrom(
        frontmatter.Author || frontmatter.author || frontmatter.Authors || frontmatter.authors
    );

    const pin = pinnedGoogleBook(frontmatter);
    return {
        file,
        path: file?.path || "",
        title: titleParts.title,
        canonicalTitle,
        subtitle: cleanText(frontmatter.Subtitle || frontmatter.subtitle || titleParts.subtitle),
        aliases,
        titleKeys: new Set(unique([titleParts.title, canonicalTitle, ...aliases]).map(normalizeText)),
        authors,
        authorKeys: new Set(authors.map(normalizeText)),
        year: normalizeYear(frontmatter["Publish Year"] || frontmatter["Release Date"]),
        isbn10: normalizeIdentifier(frontmatter["ISBN 10"] || frontmatter.ISBN10),
        isbn13: normalizeIdentifier(frontmatter["ISBN 13"] || frontmatter.ISBN13),
        isbn: normalizeIdentifier(frontmatter.ISBN),
        googleBooksId: pin.kind === "google" ? pin.id : normalizeProviderId(frontmatter["Google Books ID"] || frontmatter.google_books_id),
        openLibraryKey: normalizeOpenLibraryKey(frontmatter["Open Library Key"] || frontmatter.open_library_key),
        readwiseBookId: cleanText(frontmatter["Readwise Book ID"] || frontmatter.readwise_book_id),
        frontmatter
    };
}

function candidateKeys(candidate) {
    const normalized = candidateFromSearchItem(candidate);
    return {
        ...normalized,
        titleKeys: new Set(unique([
            normalized.title,
            normalized.canonicalTitle,
            ...normalizeList(normalized.aliases)
        ]).map(normalizeText)),
        authorKeys: new Set(authorsFrom(normalized.authors).map(normalizeText)),
        year: normalizeYear(normalized.publishYear || normalized.publishedDate)
    };
}

function intersects(left, right) {
    for (const value of left) if (right.has(value)) return true;
    return false;
}

function decisiveResult(matches, reason) {
    if (matches.length === 1) return { status: "match", reason, record: matches[0], records: matches };
    if (matches.length > 1) return { status: "conflict", reason, record: null, records: matches };
    return null;
}

function matchCandidate(rawCandidate, records = []) {
    const candidate = candidateKeys(rawCandidate);
    const identityTiers = [
        ["Readwise Book ID", "readwiseBookId", (value) => cleanText(value)],
        ["Google Books ID", "googleBooksId", normalizeProviderId],
        ["Open Library Key", "openLibraryKey", normalizeOpenLibraryKey]
    ];

    for (const [reason, key, normalize] of identityTiers) {
        const value = normalize(candidate[key]);
        if (!value) continue;
        const result = decisiveResult(records.filter((record) => normalize(record[key]) === value), reason);
        if (result) return result;
    }

    const candidateIsbns = new Set([candidate.isbn13, candidate.isbn10, candidate.isbn]
        .map(normalizeIdentifier)
        .filter(Boolean));
    if (candidateIsbns.size) {
        const isbnMatches = records.filter((record) => [record.isbn13, record.isbn10, record.isbn]
            .map(normalizeIdentifier)
            .some((isbn) => isbn && candidateIsbns.has(isbn)));
        const result = decisiveResult(isbnMatches, "ISBN");
        if (result) return result;
    }

    const titleMatches = records.filter((record) => intersects(candidate.titleKeys, record.titleKeys));
    if (candidate.authorKeys.size) {
        const titleAuthorMatches = titleMatches.filter(
            (record) => record.authorKeys.size && intersects(candidate.authorKeys, record.authorKeys)
        );
        const result = decisiveResult(titleAuthorMatches, "title and author");
        if (result) return result;
    }

    const reviewMatches = titleMatches.filter((record) => {
        if (!candidate.year || !record.year) return true;
        return candidate.year === record.year;
    });
    if (reviewMatches.length) {
        return {
            status: "ambiguous",
            reason: candidate.year ? "title and year require review" : "title requires review",
            record: null,
            records: reviewMatches
        };
    }

    return { status: "none", reason: "no identity match", record: null, records: [] };
}

function isLocked(value) {
    return value === true || ["true", "yes", "locked", "1"].includes(normalizeText(value));
}

function applyCanonicalSchema(frontmatter, rawCandidate, options = {}) {
    const candidate = candidateFromSearchItem(rawCandidate);
    const today = cleanText(options.today);
    const titleLocked = isLocked(frontmatter["Title Locked"] ?? frontmatter.title_locked);
    if (!titleLocked) {
        frontmatter.Title = candidate.title;
        frontmatter["Canonical Title"] = candidate.canonicalTitle;
        frontmatter.Subtitle = candidate.subtitle || "";
        const displayTitle = cleanText(frontmatter.Title || candidate.title);
        const aliases = unique([
            ...normalizeList(frontmatter.aliases),
            ...candidate.aliases,
            candidate.canonicalTitle
        ]).filter((alias) => normalizeText(alias) !== normalizeText(displayTitle));
        frontmatter.aliases = aliases;
    }
    frontmatter.Type = "book";

    if (candidate.isbn10) frontmatter["ISBN 10"] = candidate.isbn10;
    if (candidate.isbn13) frontmatter["ISBN 13"] = candidate.isbn13;
    if (candidate.source === "googleBooks" && candidate.googleBooksId && candidate.googleBooksUrl === "https://books.google.com/books?id=" + candidate.googleBooksId) {
        frontmatter["Google Books ID"] = candidate.googleBooksId; frontmatter["Google Books URL"] = candidate.googleBooksUrl;
    }
    if (candidate.openLibraryKey) frontmatter["Open Library Key"] = candidate.openLibraryKey;
    if (candidate.openLibraryUrl) frontmatter["Open Library URL"] = candidate.openLibraryUrl;
    if (candidate.readwiseBookId) frontmatter["Readwise Book ID"] = candidate.readwiseBookId;

    frontmatter["Readwise Search Title"] = candidate.title;
    if (!cleanText(frontmatter["Readwise Sync Status"])) frontmatter["Readwise Sync Status"] = "unmapped";
    if (frontmatter["Readwise Checked At"] === undefined) frontmatter["Readwise Checked At"] = "";
    if (!cleanText(frontmatter["Metadata Review Status"])) {
        frontmatter["Metadata Review Status"] = cleanText(options.reviewStatus) || "needs-review";
    }
    if (frontmatter["Metadata Reviewed At"] === undefined) frontmatter["Metadata Reviewed At"] = "";
    const sources = unique([
        ...normalizeList(frontmatter["Metadata Sources"]),
        ...candidate.metadataSources
    ]);
    frontmatter["Metadata Sources"] = sources;
    if (today) frontmatter["Date Modified"] = today;
    return frontmatter;
}

const api = {
    normalizeIdentifier, normalizeList, candidateFromSearchItem, recordFromFile,
    matchCandidate, applyCanonicalSchema
};

module.exports = function bookIdentity() { return api; };
