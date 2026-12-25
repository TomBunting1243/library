"use strict";

function releaseDatePrecision(value) {
    const text = String(value || "").trim();
    if (/^\d{4}-\d{2}-\d{2}$/u.test(text)) return "day";
    if (/^\d{4}-\d{2}$/u.test(text)) return "month";
    if (/^\d{4}$/u.test(text)) return "year";
    return "unknown";
}

function duplicateReviewError(item, match) {
    const title = item.title || item.canonicalTitle || "Untitled";
    const paths = (match.records || []).map((record) => record.path).filter(Boolean);
    const detail = paths.length ? ` Candidates: ${paths.join(", ")}` : "";
    return new Error(`Possible duplicate for "${title}" (${match.reason}). Review before adding.${detail}`);
}

function applySearchMetadata(frontmatter, item, identity, today) {
    const candidate = identity.candidateFromSearchItem(item);
    const preferredUrl = candidate.source === "googleBooks" ? candidate.googleBooksUrl : candidate.openLibraryUrl || "";
    identity.applyCanonicalSchema(frontmatter, candidate, { today });
    if (candidate.publishYear) frontmatter["Publish Year"] = candidate.publishYear;
    if (candidate.publishedDate) {
        frontmatter["Release Date"] = candidate.publishedDate;
        frontmatter.release_date_precision = releaseDatePrecision(candidate.publishedDate);
        frontmatter.release_date_type = "Publication date (edition)";
        frontmatter.release_date_source = preferredUrl;
    }
    if (candidate.publisher) frontmatter.Publisher = candidate.publisher;
    if (Number(candidate.pages) > 0) frontmatter.Pages = Number(candidate.pages);
    if (candidate.cover) {
        frontmatter.Cover = candidate.cover;
        frontmatter["Poster URL"] = candidate.cover;
    }
    if (preferredUrl) frontmatter.URL = preferredUrl;
}

function applyBookMove(fm, item, destination, today, queuePosition, helpers, identity) {
    fm["Date Modified"] = today;
    // A work or another edition must never replace existing publication metadata.
    if (item && !item.firstPublished && !["ISBN", "ISBN 10", "ISBN 13", "ISBN10", "ISBN13",
        "Google Books ID", "google_books_id", "Open Library Key", "open_library_key",
        "Google Books URL", "Open Library URL", "URL", "Publisher", "Pages", "Release Date", "Publish Year"].some(key => fm[key])) {
        applySearchMetadata(fm, item, identity, today);
        if (item.author) fm.Author = [item.author];
        delete fm["Release Phase"];
    }
    if (Object.hasOwn(fm, "Status") || !Object.hasOwn(fm, "status")) fm.Status = destination;
    if (helpers.normalizeStatus(destination) === "Queue") {
        if (Number.isFinite(queuePosition)) fm["Queue Position"] = queuePosition;
        else if (!Number.isFinite(Number(fm["Queue Position"]))) fm["Queue Position"] = 999;
    } else delete fm["Queue Position"];
}

module.exports = { applyBookMove, duplicateReviewError };
