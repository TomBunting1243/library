function stripQuotes(value) {
    const text = String(value || "").trim();
    return text.replace(/^"(.*)"$/, "$1").replace(/^'(.*)'$/, "$1");
}

function stripWikiLink(value) {
    const text = String(value || "").trim();
    const inner = text.replace(/^\[\[/, "").replace(/\]\]$/, "");
    const parts = inner.split("|");
    return (parts[parts.length - 1] || "").trim();
}

function getStatus(frontmatter) {
    return stripQuotes(frontmatter.Status || frontmatter.status || "");
}

function normalizeStatus(status) {
    const clean = stripQuotes(status);
    if (!clean) return "";

    const lower = clean.toLowerCase();
    if (lower === "complete") return "Completed";
    if (lower === "finished") return "Completed";
    return clean;
}

function getBookTitle(file, frontmatter) {
    const value = frontmatter.Title ?? frontmatter.title;
    if (typeof value === "string") return value.trim() || file.basename;
    if (typeof value === "number") return String(value);
    return file.basename;
}

function getBookAuthor(frontmatter) {
    const raw = frontmatter.Author || frontmatter.author || frontmatter.Authors || frontmatter.authors;
    if (Array.isArray(raw)) {
        if (raw.length === 0) return "Unknown";
        return stripWikiLink(raw[0]);
    }
    if (typeof raw === "string") {
        return stripWikiLink(raw);
    }
    return "Unknown";
}

function getCoverPath(frontmatter) {
    const raw = frontmatter.Cover || frontmatter.cover || frontmatter.Poster || frontmatter.poster;
    if (Array.isArray(raw)) {
        if (raw.length === 0) return "";
        return String(raw[0]).replace(/\[\[|\]\]/g, "").trim();
    }
    if (typeof raw === "string") {
        return raw.replace(/\[\[|\]\]/g, "").trim();
    }
    return "";
}

function coverToSrc(coverPath, app) {
    if (!coverPath) return "";
    if (/^https?:\/\//i.test(coverPath)) return coverPath;

    const normalized = coverPath.replace(/^\//, "");
    try {
        return app.vault.adapter.getResourcePath(normalized);
    } catch (error) {
        return "";
    }
}

module.exports = function bookHelpers(app) {
    return {
        getStatus, normalizeStatus, getBookTitle, getBookAuthor, getCoverPath,
        coverToSrc: path => coverToSrc(path, app)
    };
};
