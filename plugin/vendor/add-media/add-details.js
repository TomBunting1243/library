// Presentation only. The picker retains ownership of loading, selection and writes.
// Keep the form outside these regions so a late reply never replaces a draft.
const present = value => Array.isArray(value) ? value.length > 0 : Boolean(value);
const joined = parts => [...new Set(parts.filter(present))].join(" · ");

function tmdbScore(data) {
    const n = Number(data?.vote_average);
    return Number.isSafeInteger(data?.vote_count) && data.vote_count >= 25 && n > 0 && n <= 10
        && ["string", "number"].includes(typeof data.vote_average) ? "TMDB " + n.toFixed(1) : "";
}

function score100(source, value) {
    const text = String(value ?? "").trim().replace(/%$/u, "");
    const n = Number(text);
    return /^\d+(?:\.\d+)?$/u.test(text) && n <= 100 ? source + " " + Math.round(n) + (source === "Rotten Tomatoes" ? "%" : "/100") : "";
}

// Never invent a day or shift calendar dates by time zone.
function calendarDate(value, fallback = value) {
    if (!/^\d{4}-\d{2}(-\d{2})?$/u.test(value)) return fallback;
    const month = value.length === 7;
    const day = month ? value + "-01" : value;
    const date = new Date(day + "T00:00:00Z");
    if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== day) return fallback;
    return date.toLocaleDateString("en-GB", { day: month ? undefined : "numeric", month: "short", year: "numeric", timeZone: "UTC" });
}

// Build public destinations only from the displayed result and its proven
// Library match. Neither arbitrary provider URLs nor note fields become hrefs.
const {articleURL, linkedArticle} = require("../../src/title-article-link.ts");
const {canonicalOpenLibraryKey} = require("../../src/book-provider-identities.ts");
const {isbnKey} = require("./bookIdentifiers");
const scalar = value => typeof value === "string" || Number.isSafeInteger(value) ? String(value).trim() : "";
const unique = values => {
    const set = new Set(values.map(scalar).filter(Boolean));
    return set.size === 1 ? [...set][0] : "";
};

function bookDestinations(row, fm) {
    const keys = [row.key, row.openLibraryUrl, fm["Open Library Key"], fm.open_library_key, fm["Open Library URL"], fm.URL, fm.release_date_source]
        .map(canonicalOpenLibraryKey).filter(key => key && !/OL0/u.test(key));
    const editions = keys.filter(key => key.startsWith("/books/"));
    const works = keys.filter(key => key.startsWith("/works/"));
    const conflict = new Set(editions).size > 1 || new Set(works).size > 1;
    const codes = row.firstPublished && !row.file ? [] : [[row.isbn13, 13], [row.isbn10, 10], [row.isbn], [fm["ISBN 13"], 13], [fm.ISBN13, 13],
        [fm["ISBN 10"], 10], [fm.ISBN10, 10], [fm.ISBN]].filter(([raw]) => raw != null && raw !== "");
    let isbn = "", identity = "";
    for (const [raw, length] of codes) {
        const code = scalar(raw).replace(/[- ]/gu, "").toUpperCase();
        const key = isbnKey(code, length);
        if (!key || /^0+$/u.test(code) || (identity && identity !== key)) { isbn = ""; break; }
        identity = key;
        isbn ||= code;
    }
    const path = conflict ? "" : editions[0] || works[0] || (isbn && "/isbn/" + isbn);
    const goodreads = unique([fm["Goodreads ID"], fm.goodreads_id,
        ...[fm["Goodreads URL"], fm.goodreads_url, fm.URL].map(value =>
            /^https:\/\/(?:www\.)?goodreads\.com\/book\/show\/([1-9]\d*)(?:[.-][\w-]+)?\/?$/u.exec(scalar(value))?.[1])]);
    return {path, isbn, goodreads: /^[1-9]\d*$/u.test(goodreads) ? goodreads : ""};
}

// Keep the existing last-match lookup for Add. Preview destinations require
// exactly one owner, even if the existing selection code can display a status.
function previewIndex(entries, ambiguous) {
    const byId = new Map();
    for (const [id, row] of entries) {
        if (byId.has(id)) {
            ambiguous.add(byId.get(id));
            ambiguous.add(row);
        }
        byId.set(id, row);
    }
    return byId;
}

// A title/author match can be useful for duplicate checks but cannot identify
// a destination. Snapshot only canonical URLs, never a saved edition or note.
function matchedBookLinks(item, match, records) {
    if (match.status !== "match" || !["Open Library Key", "ISBN"].includes(match.reason)) return;
    const picked = bookDestinations(item, {});
    const fm = match.record.frontmatter;
    const saved = bookDestinations({}, fm);
    if (match.reason === "Open Library Key") {
        const key = canonicalOpenLibraryKey(fm["Open Library Key"] || fm.open_library_key);
        if (!key || key !== picked.path || !saved.path) return;
    } else {
        const key = isbnKey(picked.isbn);
        if (!key || key !== isbnKey(saved.isbn)) return;
        if (records.some(record => record !== match.record &&
            [record.isbn, record.isbn10, record.isbn13].some(value => isbnKey(value) === key))) return;
    }
    const article = linkedArticle(fm);
    return {
        Wikipedia: article ? articleURL(article) : "",
        "Goodreads URL": saved.goodreads ? "https://www.goodreads.com/book/show/" + saved.goodreads : ""
    };
}

const validImdb = value => /^tt0*[1-9]\d*$/u.test(scalar(value));
const validId = value => /^[1-9]\d*$/u.test(scalar(value)) && Number.isSafeInteger(Number(value));
const validSlug = value => typeof value === "string" && /^[a-z0-9][\w-]*$/iu.test(value);
const savedSlug = fm => unique([fm["IGDB Slug"], /^https:\/\/www\.igdb\.com\/games\/([\w-]+)\/?$/u.exec(scalar(fm["IGDB URL"]))?.[1]]);

function previewMetadata(kind, row, details, imdb) {
    if (row.file) return row.frontmatter || {};
    if (kind === "book") return details?.matchedBookLinks || {};
    if (!details || details.ambiguousSource) return {};
    if (kind === "game") {
        const fm = row.localGame?.frontmatter;
        if (!fm || !validId(row.id) || scalar(fm["IGDB ID"]) !== scalar(row.id)) return {};
        const slug = savedSlug(fm);
        return validSlug(row.slug) && slug && slug !== row.slug ? {} : fm;
    }
    const fm = (kind === "movie" ? row.existingMatch : row.existing)?.frontmatter;
    if (!fm) return {};
    const ids = [fm.tmdb_id, fm.TMDBId, fm["TMDB ID"]].filter(validId).map(scalar);
    const external = [fm.imdb_id, fm.IMDBId, fm["IMDB ID"]].filter(validImdb).map(scalar);
    if ((validId(row.id) && ids.some(id => id !== scalar(row.id))) || (imdb && external.some(id => id !== imdb))) return {};
    return (ids.includes(scalar(row.id)) || external.includes(imdb)) ? fm : {};
}

function previewLinks(kind, row, item, details) {
    const providerImdb = [details?.imdb, row.imdb_id, row.external_ids?.imdb_id].find(validImdb);
    const fm = previewMetadata(kind, row, details, providerImdb);
    const title = scalar(details?.title || item.title).replace(/[\uD800-\uDFFF]/gu, "�");
    const year = /^\d{4}$/u.test(scalar(item.year)) ? scalar(item.year) : "";
    const exact = [], searches = [];
    const add = (site, url, search) => {
        if (url) exact.push({text: site, url});
        else if (search) searches.push({text: site, url: search, search: true});
    };
    const query = encodeURIComponent(title);
    const film = kind === "movie";
    if (film || kind === "tv") {
        const id = !row.file && validId(row.id) ? scalar(row.id) : unique([fm.tmdb_id, fm.TMDBId, fm["TMDB ID"]]);
        const imdb = providerImdb || unique([fm.imdb_id, fm.IMDBId, fm["IMDB ID"]]);
        const tmdb = validId(id);
        if (tmdb) add("TMDB", "https://www.themoviedb.org/" + kind + "/" + id);
        if (validImdb(imdb)) add("IMDb", "https://www.imdb.com/title/" + imdb + "/");
        if (film && tmdb) add("Letterboxd", "https://letterboxd.com/tmdb/" + id + "/");
    } else if (kind === "game") {
        const slug = validSlug(row.slug) ? row.slug : savedSlug(fm);
        add("IGDB", validSlug(slug) && "https://www.igdb.com/games/" + slug,
            title && "https://www.igdb.com/search?type=1&q=" + query);
        const meta = scalar(fm["Metacritic URL"] || fm.metacritic_url);
        add("Metacritic", /^https:\/\/www\.metacritic\.com\/game\/[\w-]+\/?$/u.test(meta) && meta,
            title && !/^\.{1,2}$/u.test(title) && "https://www.metacritic.com/search/" + query + "/");
    } else if (kind === "book") {
        if (row.source === "googleBooks" && row.googleBooksUrl === "https://books.google.com/books?id=" + row.googleBooksId
            && /^[A-Za-z0-9_-]{1,128}$/u.test(row.googleBooksId)) add("Google Books", row.googleBooksUrl);
        const {path, isbn, goodreads} = bookDestinations(row, fm);
        add("Open Library", path && "https://openlibrary.org" + path, title && "https://openlibrary.org/search?q=" + query);
        add("Goodreads", goodreads && "https://www.goodreads.com/book/show/" + goodreads,
            (isbn || title) && "https://www.goodreads.com/search?q=" + (isbn || query));
    }
    const article = linkedArticle(fm);
    const topic = [title, film && year, {movie: "film", tv: "TV series", game: "video game", book: "book"}[kind]].filter(Boolean).join(" ");
    add("Wikipedia", article && articleURL(article), title && "https://en.wikipedia.org/w/index.php?search=" + encodeURIComponent(topic));
    if (film || kind === "tv") {
        const rt = scalar(fm["Rotten Tomatoes URL"] || fm.rt_url);
        const type = /^https:\/\/www\.rottentomatoes\.com\/(m|tv)\/[\w-]+\/?$/u.exec(rt)?.[1];
        add("Rotten Tomatoes", type === (film ? "m" : "tv") && rt, title && "https://www.rottentomatoes.com/search?search=" + query);
    }
    return [...exact, ...searches];
}

const {bookPageProgress, bookPagePercent, bookRecordedProgress} = require("../../src/book-progress-model.ts");
const meaningful = value => /^(unknown( author)?|n\/a|null|undefined)$/iu.test(scalar(value)) ? "" : scalar(value);
const cleanNames = values => [...new Set((values || []).map(meaningful).filter(Boolean))];
const positive = value => /^[1-9]\d*$/u.test(scalar(value)) && Number.isSafeInteger(Number(value)) ? Number(value) : 0;
const preciseDate = value => /^[1-9]\d{3}$/u.test(scalar(value)) ? scalar(value) : calendarDate(scalar(value), "");
function todayLocal() {
    const now = new Date();
    return new Date(now.getTime() - now.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
}

// Only the split reading layout gets these lines. Keep each number and unit
// together when the header runs onto a second line.
function readingIdentity(row, item, kind, details, facts, take, state, renderValue) {
    const lead = take({book: "Author", tv: "Created by", game: "Developer"}[kind]);
    const {book = {}, series = {}, game = {}} = details || {};
    const names = book.authors?.length ? cleanNames(book.authors) : Array.isArray(lead) ? cleanNames(lead) : meaningful(lead);
    if (present(names)) renderValue(row("jp-credit", {book: "By ", tv: "Created by ", game: "Developed by "}[kind]), names);
    const units = (cls, values) => {
        const parts = [...new Set(values.filter(present))];
        if (!parts.length) return;
        const line = row(cls, "");
        parts.forEach((text, i) => {
            if (i) line.append(" · ");
            line.createSpan({cls: "jp-fact-unit", text});
        });
    };
    let progress, date, network;
    if (kind === "tv") {
        const count = (value, noun) => {
            const n = positive(value);
            return n ? n + " " + noun + (n === 1 ? "" : "s") : "";
        };
        const airing = new Map([["returning series", "Returning"], ["returning", "Returning"], ["ended", "Ended"],
            ["canceled", "Cancelled"], ["cancelled", "Cancelled"], ["in production", "In production"], ["planned", "Planned"], ["pilot", "Pilot"]])
            .get(scalar(series.airing).toLowerCase());
        units("jp-highlight", [count(series.seasons, "season"), count(series.episodes, "episode"), airing]);
        date = preciseDate(series.first) || preciseDate(item.year);
        network = meaningful(series.network);
        const ended = airing === "Ended";
        const airDate = scalar(ended ? series.last : series.next);
        if (/^\d{4}-\d{2}-\d{2}$/u.test(airDate) && preciseDate(airDate)
            && (ended ? airDate <= todayLocal() : airing !== "Cancelled" && airDate >= todayLocal())) {
            facts.set(ended ? "Last aired" : "Next episode", preciseDate(airDate));
        }
    } else if (kind === "book") {
        const pages = positive(take("Pages"));
        const first = preciseDate(take("First published"));
        const published = preciseDate(take("Published")) || preciseDate(item.year);
        if (book.work) { facts.delete("Publisher"); facts.delete("ISBN"); }
        const publication = first || (book.work && published);
        units("jp-highlight", [!book.work && pages && pages + (pages === 1 ? " page" : " pages"),
            publication ? "First published " + publication : published && "Published " + published]);
        take("Progress");
        const current = bookPageProgress(book.page, pages);
        const fraction = bookRecordedProgress(book.progress);
        if (current) progress = bookPagePercent(current.page, pages) + "%";
        else if (fraction !== null) progress = Math.round(fraction * 100) + "%";
        const finished = take("Finished");
        for (const [label, raw] of [["Started", book.started], ["Finished", finished]]) {
            if (/^\d{4}-\d{2}-\d{2}$/u.test(scalar(raw)) && preciseDate(raw) && raw <= todayLocal()) facts.set(label, preciseDate(raw));
        }
    } else {
        date = preciseDate(take("Released")) || preciseDate(item.year);
        const type = meaningful(game.type);
        const inTitle = value => scalar(item.title).toLowerCase().includes(value.toLowerCase());
        const category = type !== "Main game" && !inTitle(type) && type;
        const modes = cleanNames(game.modes).filter(mode => mode !== category && !inTitle(mode));
        units("jp-highlight", [category, ...modes.slice(0, 2)]);
        take("Modes");
        if (modes.length > 2) facts.set("More modes", modes.slice(2));
        const old = take("Platforms");
        const platforms = cleanNames([game.primary, ...(game.platforms || [])].map(value => value === "PC (Microsoft Windows)" ? "Windows" : value));
        if (platforms.length) {
            facts.set("Platforms", platforms.slice(0, 6));
            if (platforms.length > 6) facts.set("More platforms", platforms.slice(6));
        } else if (old || item.platforms) facts.set("Platforms", old || item.platforms);
        take("Played");
        const hours = /^\d+(\.\d+)?$/u.test(scalar(game.hours)) ? Math.round(Number(game.hours) * 10) / 10 : 0;
        if (hours > 0 && Number.isFinite(hours)) progress = hours + " h played";
    }
    units("jp-peek-sub", [date, network, details?.score ? details.score + "/10" : details?.reception]);
    const status = game.saved && !game.status ? "" : meaningful(state || item.badge);
    if (status === "Possible duplicate") row("jp-record", status);
    else if (status || progress || series.saved || book.saved || game.saved) {
        const current = row("jp-record", "In library");
        if (status && status !== "In library") {
            current.append(" · ");
            current.createSpan({cls: "jp-current " + (item.badgeTone ? "is-" + item.badgeTone : ""), text: status});
        }
        if (progress) current.append(" · " + progress);
    }
}

function identity(titles, item, kind, details, renderValue, wide = false, compactPreview = false) {
    const facts = new Map((details?.facts || []).filter(pair => pair && present(pair[1])));
    const take = label => {
        const value = facts.get(label);
        facts.delete(label);
        return value;
    };
    const film = item.film;
    const state = take("Status") || take("In library") || film?.status;
    const grade = take("Grade") || film?.grade;
    const watched = take("Watched");
    const history = take("Your history");
    const row = (cls, text) => titles.createDiv({ cls, text });
    // The compact dialog is named by this element. Keep it through hydration.
    const caption = titles.firstElementChild || row("jp-peek-title", "");
    caption.setText(details?.title || item.title);
    while (caption.nextSibling) caption.nextSibling.remove();
    const subtitle = film?.original || details?.subtitle;
    if (wide && kind === "book") {
        if (meaningful(subtitle) && scalar(subtitle).toLowerCase() !== scalar(item.title).toLowerCase()) row("jp-original", scalar(subtitle));
    } else if (typeof subtitle === "string" && subtitle.trim() && subtitle !== item.title) row("jp-original", subtitle);
    if (wide && kind !== "movie") {
        readingIdentity(row, item, kind, details, facts, take, state, renderValue);
        for (const [label, value] of facts) {
            const clean = Array.isArray(value) ? cleanNames(value) : meaningful(value);
            if (present(clean)) facts.set(label, clean);
            else facts.delete(label);
        }
        return {facts, history, wide};
    }
    const lead = take("Director") || take("Directed by") || take("Author") || take("Developer") || take("Created by") || film?.directors;
    if (present(lead)) {
        const credit = row("jp-credit", kind === "movie" ? "Directed by " : kind === "book" ? "By " : kind === "tv" ? "Created by " : "");
        renderValue(credit, lead);
    }
    let line, filmFacts;
    if (film) {
        const genres = take("Genres")?.split(", ") || film.genres;
        if (genres.length > 2) facts.set("Also", genres.slice(2).join(", "));
        const released = take("Released");
        if (film.coming && released && released !== film.coming) facts.set("Released", released);
        filmFacts = [film.coming || released || calendarDate(film.released, item.year), take("Runtime") || film.runtime, genres.slice(0, 2).join(", ")];
        line = joined(filmFacts);
    } else if (kind === "book") {
        const pages = take("Pages"), first = take("First published");
        line = joined([first ? "First published " + first : calendarDate(take("Published")) || item.year, pages && pages + (Number(pages) === 1 ? " page" : " pages"), take("Publisher"), take("Progress")]);
    } else if (kind === "game") {
        line = joined([calendarDate(take("Released")) || item.year, take("Platforms") || item.platforms, take("Played"), take("Genres"), take("Modes")]);
    } else {
        line = details?.meta ?? item.year;
    }
    const score = details?.score || film?.rating;
    const reception = score ? score + "/10" : details?.reception;
    // A short billing line leaves the complete linked cast in the disclosure.
    const cast = !wide && (film || kind === "tv") && details?.people?.slice(0, 2);
    if (compactPreview && filmFacts) {
        const [date, runtime, genres] = filmFacts;
        // Each pair can wrap between units. CSS supplies the separator only
        // when both units fit on the same line.
        for (const pair of [[date, runtime], [genres, reception]]) {
            if (!pair.some(present)) continue;
            const group = row("jp-peek-sub jp-movie-meta", "");
            for (const text of pair.filter(present)) {
                if (group.childElementCount) group.append(" ");
                group.createSpan({cls: text === reception ? "jp-fact-unit jp-score" : "jp-fact-unit", text});
            }
        }
    } else if (cast?.length) {
        if (line) row("jp-peek-sub", line);
        renderValue(row("jp-peek-sub", joined([reception, "With "])), cast);
    } else if (line || reception) row("jp-peek-sub", joined([line, reception]));
    const status = state || (!film && item.badge);
    const when = film?.watched || watched;
    if (status || grade || when) {
        const current = row("jp-record", "In library · ");
        if (status) current.createSpan({cls: "jp-current " + (item.badgeTone ? "is-" + item.badgeTone : ""), text: status});
        if (grade) current.appendText((status ? " · " : "") + grade);
        if (when) current.appendText((status || grade ? " · " : "") + (status === "Watched" ? "" : "Watched ") + when);
    }
    return {facts, history, wide};
}

let synopsisId = 0;
function describe(body, details, item, kind, extra, renderValue, win) {
    body.empty();
    const overview = details?.overview || item.film?.overview;
    let observer;
    if (overview) {
        const plot = body.createEl("p", { cls: "jp-peek-overview is-brief", text: overview });
        const more = body.createEl("button", { cls: "jp-plot-toggle", text: "Show more", attr: {type: "button", "aria-expanded": "false"} });
        plot.id = "jp-synopsis-" + (++synopsisId);
        more.setAttribute("aria-controls", plot.id);
        plot.addEventListener("click", event => {
            if (more.hidden || event.defaultPrevented || event.detail > 1) return;
            const selection = win.getSelection();
            if (selection?.rangeCount && !selection.isCollapsed && selection.getRangeAt(0).intersectsNode(plot)) return;
            more.click();
        });
        const measure = () => {
            if (plot.hasClass("is-brief") && plot.clientHeight) more.hidden = plot.scrollHeight <= plot.clientHeight + 1;
        };
        more.addEventListener("click", () => {
            const open = plot.hasClass("is-brief");
            plot.toggleClass("is-brief", !open);
            more.setText(open ? "Show less" : "Show more");
            more.setAttribute("aria-expanded", String(open));
            if (!open) measure();
            // Opening a long synopsis must not jump to the final paragraph.
            if (!open) plot.scrollIntoView?.({block: "nearest"});
        });
        measure();
        if (win.ResizeObserver) {
            observer = new win.ResizeObserver(measure);
            observer.observe(plot);
        }
    }
    if (extra.history) body.createDiv({cls: "jp-own-history", text: extra.history});
    showFacts(body, details, kind, extra, renderValue);
    return () => observer?.disconnect();
}

// Reflow the cached credits without replacing the synopsis, controls or draft.
function showFacts(body, details, kind, {facts, wide}, renderValue) {
    const previous = body.querySelector(".jp-detail-list");
    const expanded = previous?.open;
    for (const child of body.querySelectorAll(":scope > .jp-peek-facts, :scope > .jp-peek-links, :scope > .jp-detail-list")) child.remove();
    const people = details?.people?.filter(present) || [];
    const links = details?.links?.filter(present) || [];
    const cast = kind === "movie" || kind === "tv";
    const key = new Map();
    const rest = new Map();
    if (wide) {
        if (cast && people.length) {
            key.set("Cast", people.slice(0, 4));
            if (people.length > 4) rest.set("More cast", people.slice(4));
        }
        const labels = {movie: ["Written by", "Studio"], tv: ["Genres", "Next episode", "Last aired"], book: ["Publisher"], game: ["Platforms", "Genres"]};
        for (const label of labels[kind]) if (facts.has(label)) key.set(label, facts.get(label));
        if (kind === "book") {
            const subjects = cleanNames(details?.book?.subjects || people);
            if (subjects.length) key.set("Subjects", subjects.slice(0, 3));
            if (subjects.length > 3) rest.set("More subjects", subjects.slice(3));
        }
    } else {
        if (kind === "book" && facts.has("ISBN")) rest.set("ISBN", facts.get("ISBN"));
        if (people.length) rest.set(cast ? "Cast" : "Categories", people);
    }
    for (const [label, value] of facts) if (!key.has(label)) rest.set(label, value);
    const rows = (parent, entries) => {
        if (!entries.size) return;
        const list = parent.createDiv({cls: "jp-peek-facts"});
        entries.forEach((value, label) => {
            const line = list.createDiv({cls: "jp-peek-fact is-rich"});
            line.createSpan({text: label});
            const cell = line.createSpan();
            renderValue(cell, value);
            const extra = wide && kind === "game" && label === "Platforms" && rest.get("More platforms");
            if (extra?.length) cell.createSpan({cls: "jp-more-platforms", text: " +" + extra.length + " more"});
        });
    };
    const sources = parent => {
        if (!links.length) return;
        const row = parent.createDiv({cls: "jp-peek-links"});
        if (!details.desktopLinks) return links.forEach(link => renderValue(row, link));
        for (const search of [false, true]) {
            const group = links.filter(link => Boolean(link.search) === search);
            if (!group.length) continue;
            const line = row.createSpan({cls: "jp-source-group"});
            group.forEach(link => renderValue(line, link));
        }
    };
    rows(body, key);
    if (wide) sources(body);
    if (rest.size || (!wide && links.length)) {
        const group = body.createEl("details", {cls: "jp-detail-list"});
        group.createEl("summary", {text: !wide && cast && people.length ? "Cast and details" : "More details"});
        if (expanded) group.open = true;
        rows(group, rest);
        if (!wide) sources(group);
    }
}

module.exports = {previewIndex, matchedBookLinks, previewLinks, identity, describe, showFacts, calendarDate, tmdbScore, score100};
