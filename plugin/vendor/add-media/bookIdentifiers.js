"use strict";

// Compare the first twelve EAN digits only after checking the original
// check digit. A 979 ISBN has no ten-digit equivalent.
const isbnKey = (value, length) => {
    if (typeof value !== "string") return "";
    const code = value.replace(/[-\s]/gu, "").toUpperCase();
    if (length && code.length !== length) return "";
    if (/^\d{9}[\dX]$/u.test(code)) {
        const sum = [...code].reduce((total, digit, i) => total + (10 - i) * (digit === "X" ? 10 : Number(digit)), 0);
        return sum % 11 === 0 ? "978" + code.slice(0, 9) : "";
    }
    if (!/^97[89]\d{10}$/u.test(code)) return "";
    const sum = [...code].reduce((total, digit, i) => total + (i % 2 ? 3 : 1) * Number(digit), 0);
    return sum % 10 === 0 ? code.slice(0, 12) : "";
};
const oneIsbn = identifiers => {
    let key = "";
    for (const entry of identifiers) {
        const length = entry?.type === "ISBN_10" ? 10 : entry?.type === "ISBN_13" ? 13 : 0;
        const next = length && isbnKey(entry.identifier, length);
        if (!next || (key && key !== next)) return "";
        key = next;
    }
    return key;
};

function descriptionText(raw) {
    const text = typeof raw === "string" ? raw : raw?.value;
    return typeof text === "string" ? text.replace(/\r\n?/gu, "\n").trim() : "";
}

function editionFields(book, isbn) {
    const expected = isbnKey(isbn);
    const ids = ["isbn_10", "isbn_13"].flatMap(field =>
        [book?.identifiers?.[field] ?? []].flat().map(identifier => ({ type: field.toUpperCase(), identifier })));
    if (!expected || oneIsbn(ids) !== expected || !/^\/books\/OL\d+M$/u.test(book?.key)
        || typeof book.title !== "string" || !book.title.trim()) return undefined;
    const date = typeof book.publish_date === "string" ? book.publish_date.trim() : "";
    const publishedDate = /^\d{4}(?:-(?:0[1-9]|1[012])(?:-(?:0[1-9]|[12]\d|3[01]))?)?$/u.test(date)
        && (date.length !== 10 || new Date(date).toISOString().startsWith(date)) ? date : "";
    return {
        firstPublished: false,
        openLibraryUrl: "https://openlibrary.org" + book.key,
        publisher: Array.isArray(book.publishers) ? book.publishers.map(entry => entry?.name)
            .filter(name => typeof name === "string" && name.trim()).join(", ") : "",
        publishedDate, publishYear: publishedDate.slice(0, 4),
        pages: Number.isSafeInteger(book.number_of_pages) && book.number_of_pages > 0 ? book.number_of_pages : 0,
    };
}

module.exports = { isbnKey, oneIsbn, descriptionText, editionFields };
