// Scoped app facades share the host metadata cache. Retain only a monotonic
// deadline on the host, never a query. The plugin owns the result lifetime.
const nextSearch = new WeakMap();
const searches = new WeakMap();
function searchSession(owner, signal) {
    if (!searches.has(owner)) {
        const state = {cache: new Map(), pending: new Map()};
        searches.set(owner, state);
        signal?.addEventListener("abort", () => {
            state.cache.clear();
            state.pending.clear();
            searches.delete(owner);
        }, {once: true});
    }
    return searches.get(owner);
}

module.exports = (app, tp, signal) => {
    const { requestUrl } = tp.obsidian;
    const NOMINATIM_SEARCH_URL = "https://nominatim.openstreetmap.org/search";
    const OVERPASS_SEARCH_URL = "https://overpass-api.de/api/interpreter";
    const THEATER_HINT_PATTERN = /\b(amc|regal|landmark|cinemark|cineplex|odeon|plex|screen|cinema|theatre|theater|movies?|metreon|parkway|grand lake|flix)\b/i;

    const host = app.metadataCache || app;
    function checkSearch() {
        if (signal?.aborted) throw new Error("Theater search closed.");
    }
    function pause(ms) {
        return new Promise(resolve => {
            const done = () => {
                clearTimeout(timer);
                signal?.removeEventListener("abort", done);
                resolve();
            };
            const timer = setTimeout(done, ms);
            signal?.addEventListener("abort", done, {once: true});
        });
    }

    function yamlQuote(value) {
        return JSON.stringify(String(value ?? ""));
    }

    function normalizeText(value) {
        return String(value || "").replace(/\s+/g, " ").trim();
    }

    function getTheaterFiles() {
        return app.vault.getMarkdownFiles()
            .filter(file => {
                if (/^(?:Library\/(?:Articles?|Podcasts?|YouTube)|Resources\/AI Research\/Requests|Projects\/Library System\/Research 2\.0\/(?:Requests|Status))(?:\/|$)/iu.test(file.path)
                    || /(?:^|\/)resume_session\.md$/iu.test(file.path)) return false;
                const fm = app.metadataCache.getFileCache(file)?.frontmatter;
                const types = Object.entries(fm || {}).filter(([key]) => key.toLowerCase() === "type");
                return !fm?.jack_preview_of && types.length === 1 && typeof types[0][1] === "string" && /^movie[ -]theater$/iu.test(types[0][1].trim())
                    && !/[#^[\]\\|\p{Cc}]/u.test(file.path) && !file.path.split("/").some(part => !part || part.startsWith("."));
            })
            .sort((left, right) => left.basename.localeCompare(right.basename));
    }

    function formatTheaterLink(theaterFile) {
        const pathWithoutExtension = theaterFile.path.replace(/\.md$/, "");
        return `[[${pathWithoutExtension}|${theaterFile.basename}]]`;
    }

    function buildTheaterLookup(theaterFiles = getTheaterFiles()) {
        const lookup = new Map();

        for (const theaterFile of theaterFiles) {
            const pathWithoutExtension = theaterFile.path.replace(/\.md$/, "");
            const frontmatter = app.metadataCache.getFileCache(theaterFile)?.frontmatter ?? {};
            const officialName = normalizeText(frontmatter["Official Name"]);
            const keys = [
                theaterFile.basename,
                theaterFile.name,
                theaterFile.path,
                pathWithoutExtension,
                officialName
            ];

            for (const key of keys) {
                const normalizedKey = normalizeText(key).toLowerCase();
                if (normalizedKey && !lookup.has(normalizedKey)) {
                    lookup.set(normalizedKey, theaterFile);
                }
            }
        }

        return lookup;
    }

    function getTheaterChoices() {
        return getTheaterFiles().map((file) => {
            const pathWithoutExtension = file.path.replace(/\.md$/, "");
            return {
                label: file.basename,
                path: pathWithoutExtension,
                value: `[[${pathWithoutExtension}|${file.basename}]]`
            };
        });
    }

    function resolveTheaterFile(rawValue, lookup, exactLinks = false) {
        const cleaned = normalizeText(rawValue).replace(/^["']|["']$/g, "");
        if (!cleaned || cleaned === "-" || cleaned.toUpperCase() === "N/A") return null;

        const linkMatch = cleaned.match(/^\[\[([^\]]+)\]\]$/);
        const candidates = [];

        if (linkMatch) {
            const [target, alias] = linkMatch[1].split("|");
            const normalizedTarget = normalizeText(target);
            if (exactLinks) {
                // A selected venue is the only lookup entry. Other targets must
                // not resolve to it via an alias or a shared filename.
                const key = normalizedTarget.replace(/\.md$/iu, "");
                const file = lookup.get(key.toLowerCase());
                return file && (file.path === key + ".md" || file.basename === key) ? file : null;
            }
            const basename = normalizedTarget.split("/").pop() || normalizedTarget;
            candidates.push(normalizedTarget);
            candidates.push(normalizedTarget.replace(/\.md$/, ""));
            candidates.push(basename.replace(/\.md$/, ""));
            if (alias) candidates.push(normalizeText(alias));
        }

        candidates.push(cleaned);
        candidates.push(cleaned.replace(/\.md$/, ""));

        const theaterLookup = lookup ?? buildTheaterLookup();
        for (const candidate of candidates) {
            const normalizedCandidate = normalizeText(candidate).toLowerCase();
            if (!normalizedCandidate) continue;
            if (theaterLookup.has(normalizedCandidate)) {
                return theaterLookup.get(normalizedCandidate);
            }
        }

        return null;
    }

    function normalizeHistoryTheater(rawValue, lookup, exactLinks) {
        const normalizedValues = Array.isArray(rawValue) ? rawValue : [rawValue];
        const firstValue = normalizeText(normalizedValues[0]);
        if (!firstValue) return "-";
        if (firstValue.toUpperCase() === "N/A") return "N/A";

        const theaterFile = resolveTheaterFile(firstValue, lookup, exactLinks);
        if (theaterFile) return formatTheaterLink(theaterFile);

        return firstValue;
    }

    function escapeTableCell(value) {
        return String(value || "")
            .replace(/\|/g, "\\|")
            .replace(/\r?\n/g, " ")
            .trim();
    }

    function splitMarkdownTableRow(row) {
        let trimmed = String(row || "").trim();
        if (trimmed.startsWith("|")) trimmed = trimmed.slice(1);
        if (trimmed.endsWith("|")) trimmed = trimmed.slice(0, -1);

        const cells = [];
        let current = "";
        let escaped = false;

        for (const character of trimmed) {
            if (escaped) {
                current += character;
                escaped = false;
                continue;
            }

            if (character === "\\") {
                escaped = true;
                current += character;
                continue;
            }

            if (character === "|") {
                cells.push(current.trim());
                current = "";
                continue;
            }

            current += character;
        }

        cells.push(current.trim());
        return cells.map((cell) => cell.replace(/\\\|/g, "|").replace(/\\\\/g, "\\"));
    }

    function parseCompletionHistory(content) {
        const match = String(content || "").match(/### Completion History\s*\n\n((?:\|.*\|\s*\n?)+)/);
        if (!match) return null;

        const tableText = match[1].trimEnd();
        const lines = tableText
            .split("\n")
            .map((line) => line.trim())
            .filter((line) => line.startsWith("|"));

        if (lines.length < 2) return null;

        const headers = splitMarkdownTableRow(lines[0]);
        const headerMap = headers.map((header) => header.toLowerCase());
        const rows = lines.slice(2).map((line) => {
            const cells = splitMarkdownTableRow(line);
            const entry = {};
            headerMap.forEach((header, index) => {
                entry[header] = normalizeText(cells[index] || "");
            });
            return entry;
        }).filter((entry) => entry.date);

        return {
            start: match.index,
            end: match.index + match[0].length,
            headers: headerMap,
            rows,
            hasTheaterColumn: headerMap.includes("theater")
        };
    }

    function normalizeTheaterName(value) {
        let cleaned = normalizeText(value);

        if (/^(AMC|Regal|Cinemark|Cineplex|Odeon|Landmark)\b/i.test(cleaned)) {
            cleaned = cleaned.replace(/\s+\d{1,2}\b$/, "");
        }

        return cleaned;
    }

    function pickCity(address = {}) {
        return normalizeText(
            address.city ||
            address.town ||
            address.village ||
            address.hamlet ||
            address.borough ||
            address.municipality ||
            address.county
        );
    }

    function pickRegion(address = {}) {
        return normalizeText(address.state || address.region || address.province || address.county);
    }

    function buildAddressLine(address = {}) {
        const street = normalizeText([
            address.house_number,
            address.road || address.pedestrian || address.footway || address.path
        ].filter(Boolean).join(" "));

        if (!street) return "";

        const locality = [
            pickCity(address),
            pickRegion(address),
            normalizeText(address.postcode),
            normalizeText(address.country)
        ].filter(Boolean).join(", ");

        return locality ? `${street}, ${locality}` : street;
    }

    function normalizeWebsite(value) {
        const normalized = normalizeText(value);
        if (!normalized) return "";
        if (/^https?:\/\//i.test(normalized)) return normalized;
        if (/^[a-z0-9.-]+\.[a-z]{2,}(?:\/.*)?$/i.test(normalized)) {
            return `https://${normalized}`;
        }
        return "";
    }

    function pickWebsite(...values) {
        for (const value of values) {
            const website = normalizeWebsite(value);
            if (website) return website;
        }
        return "";
    }

    function buildTheaterSeed(result, query) {
        const address = result.address || {};
        const rawName = normalizeText(result.namedetails?.name || result.name || String(result.display_name || query).split(",")[0]);
        const noteName = normalizeTheaterName(rawName || String(query || "").split(",")[0] || "New Theater");
        const latitude = normalizeText(result.lat);
        const longitude = normalizeText(result.lon);
        const website = pickWebsite(
            result.extratags?.website,
            result.extratags?.["contact:website"],
            result.extratags?.url,
            result.extratags?.["contact:url"]
        );

        return {
            noteName,
            officialName: rawName || noteName,
            website,
            addressLine: buildAddressLine(address),
            city: pickCity(address),
            region: pickRegion(address),
            country: normalizeText(address.country),
            latitude,
            longitude,
            displayLabel: normalizeText(result.display_name),
            query: normalizeText(query)
        };
    }

    function looksLikeMovieTheater(text) {
        return THEATER_HINT_PATTERN.test(normalizeText(text));
    }

    function isMovieTheaterResult(result) {
        const name = normalizeText(result.namedetails?.name || result.name || result.display_name);
        const category = normalizeText(result.category).toLowerCase();
        const type = normalizeText(result.type).toLowerCase();

        if (type === "cinema") return true;
        if (category === "amenity" && type === "cinema") return true;
        if ((type === "theatre" || type === "theater") && looksLikeMovieTheater(name)) return true;
        if (looksLikeMovieTheater(name) && ["amenity", "building", "tourism", "leisure"].includes(category)) return true;

        return false;
    }

    function buildAddressFromTags(tags = {}, fallbackAddress = {}) {
        return {
            house_number: normalizeText(tags["addr:housenumber"] || fallbackAddress.house_number),
            road: normalizeText(tags["addr:street"] || fallbackAddress.road || fallbackAddress.pedestrian || fallbackAddress.footway || fallbackAddress.path),
            city: normalizeText(tags["addr:city"] || fallbackAddress.city),
            town: normalizeText(tags["addr:town"] || fallbackAddress.town),
            village: normalizeText(tags["addr:village"] || fallbackAddress.village),
            hamlet: normalizeText(tags["addr:hamlet"] || fallbackAddress.hamlet),
            borough: normalizeText(tags["addr:borough"] || fallbackAddress.borough),
            municipality: normalizeText(tags["addr:municipality"] || fallbackAddress.municipality),
            county: normalizeText(tags["addr:county"] || fallbackAddress.county),
            state: normalizeText(tags["addr:state"] || fallbackAddress.state),
            region: normalizeText(tags["addr:region"] || fallbackAddress.region),
            province: normalizeText(tags["addr:province"] || fallbackAddress.province),
            postcode: normalizeText(tags["addr:postcode"] || fallbackAddress.postcode),
            country: normalizeText(tags["addr:country"] || fallbackAddress.country)
        };
    }

    function computeDistanceKm(originLat, originLon, targetLat, targetLon) {
        const toRadians = (value) => value * (Math.PI / 180);
        const earthRadiusKm = 6371;
        const dLat = toRadians(targetLat - originLat);
        const dLon = toRadians(targetLon - originLon);
        const lat1 = toRadians(originLat);
        const lat2 = toRadians(targetLat);

        const a = Math.sin(dLat / 2) ** 2 +
            Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLon / 2) ** 2;
        const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
        return earthRadiusKm * c;
    }

    function buildNearbyTheaterSeed(element, query, fallbackAddress = {}, origin = null) {
        const tags = element.tags || {};
        const rawName = normalizeText(tags.name || tags.brand || tags.operator || tags["brand:wikidata"]);
        const latitude = normalizeText(element.lat || element.center?.lat);
        const longitude = normalizeText(element.lon || element.center?.lon);
        if (!rawName || !latitude || !longitude) return null;

        const address = buildAddressFromTags(tags, fallbackAddress);
        const city = pickCity(address);
        const region = pickRegion(address);
        const country = normalizeText(address.country);
        const website = pickWebsite(
            tags.website,
            tags["contact:website"],
            tags.url,
            tags["contact:url"]
        );
        const distanceKm = origin
            ? computeDistanceKm(origin.latitude, origin.longitude, Number(latitude), Number(longitude))
            : null;

        return {
            noteName: normalizeTheaterName(rawName),
            officialName: rawName,
            website,
            addressLine: buildAddressLine(address),
            city,
            region,
            country,
            latitude,
            longitude,
            displayLabel: normalizeText([rawName, city, region, country].filter(Boolean).join(", ")),
            query: normalizeText(query),
            distanceKm
        };
    }

    function dedupeTheaterSeeds(seeds) {
        const deduped = new Map();
        for (const seed of seeds) {
            const key = [
                normalizeText(seed.noteName).toLowerCase(),
                normalizeText(seed.city).toLowerCase(),
                normalizeText(seed.region).toLowerCase(),
                normalizeText(seed.country).toLowerCase()
            ].join("::");

            if (!deduped.has(key)) {
                deduped.set(key, seed);
            }
        }

        return Array.from(deduped.values());
    }

    function scoreSearchResult(result, queryLower) {
        const haystack = `${result.display_name || ""} ${result.name || ""}`.toLowerCase();
        let score = Number(result.importance || 0);

        if (result.category === "amenity" && ["cinema", "theatre", "arts_centre"].includes(result.type)) {
            score += 10;
        }

        if (haystack.includes("cinema")) score += 3;
        if (haystack.includes("theatre") || haystack.includes("theater")) score += 3;
        if (queryLower && haystack.includes(queryLower)) score += 2;

        return score;
    }

    async function runNominatimSearch(query, limit = 8) {
        const params = new URLSearchParams({
            q: normalizeText(query),
            format: "jsonv2",
            addressdetails: "1",
            namedetails: "1",
            extratags: "1",
            limit: String(limit)
        });

        const response = await requestUrl({
            url: `${NOMINATIM_SEARCH_URL}?${params.toString()}`,
            method: "GET",
            headers: {
                "Accept": "application/json",
                "User-Agent": "FolioLibrary/1.0 (Obsidian)"
            },
            throw: false
        });

        if (response.status !== 200) {
            throw new Error(`search returned ${response.status}`);
        }

        return Array.isArray(response.json) ? response.json : [];
    }

    async function searchNearbyTheaters(query, localityResult) {
        const latitude = Number(localityResult?.lat);
        const longitude = Number(localityResult?.lon);
        if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) return [];

        const fallbackAddress = localityResult.address || {};
        const radiiMeters = [20000, 40000];

        for (const radius of radiiMeters) {
            const overpassQuery = `[out:json][timeout:20];
(
  nwr(around:${radius},${latitude},${longitude})[amenity=cinema];
);
out center tags;`;
            const params = new URLSearchParams({ data: overpassQuery });
            checkSearch();
            const response = await requestUrl({
                url: `${OVERPASS_SEARCH_URL}?${params.toString()}`,
                method: "GET",
                headers: {
                    "Accept": "application/json",
                    "User-Agent": "FolioLibrary/1.0 (Obsidian)"
                },
                throw: false
            });

            if (response.status !== 200) {
                continue;
            }

            const elements = Array.isArray(response.json?.elements) ? response.json.elements : [];
            const nearbySeeds = elements
                .map((element) => buildNearbyTheaterSeed(element, query, fallbackAddress, { latitude, longitude }))
                .filter(Boolean)
                .sort((left, right) => (left.distanceKm ?? Number.MAX_SAFE_INTEGER) - (right.distanceKm ?? Number.MAX_SAFE_INTEGER));

            if (nearbySeeds.length) {
                return dedupeTheaterSeeds(nearbySeeds);
            }
        }

        return [];
    }

    async function searchTheaters(query) {
        const normalizedQuery = normalizeText(query);
        if (!normalizedQuery) return [];

        checkSearch();
        const key = normalizedQuery.toLowerCase();
        const {cache, pending} = searchSession(signal || host, signal);
        const cached = cache.get(key);
        if (cached && cached.until > performance.now()) return cached.rows.map(row => ({...row}));
        if (!pending.has(key)) {
            const work = lookup(normalizedQuery, key).then(rows => {
                checkSearch();
                if (cache.size >= 12) cache.delete(cache.keys().next().value);
                cache.set(key, {rows, until: performance.now() + 300000});
                return rows;
            }).finally(() => pending.delete(key));
            pending.set(key, work);
        }
        const rows = await pending.get(key);
        checkSearch();
        return rows.map(row => ({...row}));
    }

    async function lookup(normalizedQuery, cacheKey) {
        // Every waiter must recheck after waking. Other searches may have
        // taken the next slot while the event loop was suspended.
        for (;;) {
            checkSearch();
            const delay = (nextSearch.get(host) || 0) - performance.now();
            if (delay <= 0) break;
            await pause(Math.ceil(delay));
        }
        nextSearch.set(host, performance.now() + 1100);
        const nominatimResults = await runNominatimSearch(normalizedQuery, 8);
        checkSearch();
        const directMatches = nominatimResults
            .filter((result) => normalizeText(result.lat) && normalizeText(result.lon))
            .filter((result) => isMovieTheaterResult(result))
            .sort((left, right) => scoreSearchResult(right, cacheKey) - scoreSearchResult(left, cacheKey))
            .map((result) => buildTheaterSeed(result, normalizedQuery));

        let finalResults = dedupeTheaterSeeds(directMatches);
        if (!finalResults.length) {
            const localityAnchor = nominatimResults.find((result) => normalizeText(result.lat) && normalizeText(result.lon)) || null;
            finalResults = await searchNearbyTheaters(normalizedQuery, localityAnchor);
        }

        return finalResults;
    }

    function findExistingTheaterFile(seed) {
        const theaterLookup = buildTheaterLookup();
        const byNoteName = theaterLookup.get(normalizeText(seed.noteName).toLowerCase());
        if (byNoteName) return byNoteName;

        const byOfficialName = theaterLookup.get(normalizeText(seed.officialName).toLowerCase());
        if (byOfficialName) return byOfficialName;

        return null;
    }

    function renderTheaterNote(seed) {
        return `---
Type: Movie Theater
Official Name: ${yamlQuote(seed.officialName)}
Website: ${yamlQuote(seed.website || "")}
Address: ${yamlQuote(seed.addressLine || "")}
City: ${yamlQuote(seed.city || "")}
Region: ${yamlQuote(seed.region || "")}
Country: ${yamlQuote(seed.country || "")}
location: ${yamlQuote(`${seed.latitude},${seed.longitude}`)}
coordinates:
  - ${yamlQuote(seed.latitude)}
  - ${yamlQuote(seed.longitude)}
---
`;
    }

    async function openTheaterNote(file) {
        if (!file) return null;
        await app.workspace.getLeaf(false).openFile(file);
        return { file, created: false };
    }

    async function createOrUpdateTheaterNote(seed, options = {}) {
        const parent = options.movieFolder;
        if (!parent || parent.split("/").some(part => !part || part.startsWith(".")) || !app.vault.getAbstractFileByPath(parent)
            || /[\\/#^[\]|\p{Cc}]/u.test(seed.noteName) || !seed.noteName || seed.noteName.startsWith(".")) throw Error("Choose a valid Movies folder and theater.");
        const folder = parent + "/Theaters";
        const existingFile = findExistingTheaterFile(seed);

        if (existingFile) {
            if (options.openNote) {
                return await openTheaterNote(existingFile);
            }

            return { file: existingFile, created: false };
        }

        if (!app.vault.getAbstractFileByPath(folder)) await app.vault.createFolder(folder);
        const filePath = `${folder}/${seed.noteName}.md`;
        const noteContent = renderTheaterNote(seed);
        const file = await app.vault.create(filePath, noteContent);

        if (options.openNote) await app.workspace.getLeaf(false).openFile(file);
        return { file, created: true };
    }

    return {
        getTheaterFiles,
        getTheaterChoices,
        searchTheaters,
        resolveTheaterFile,
        formatTheaterLink,
        normalizeHistoryTheater,
        parseCompletionHistory,
        createOrUpdateTheaterNote
    };
};
