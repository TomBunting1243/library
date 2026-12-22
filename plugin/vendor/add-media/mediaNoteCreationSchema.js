"use strict";

const DEFINITIONS = Object.freeze({
    tv: Object.freeze({
        type: "tv",
        schemaKey: "TV Schema Version"
    }),
    game: Object.freeze({
        type: "game",
        schemaKey: "Game Schema Version"
    })
});

function dateNow(tp) {
    if (tp?.date?.now) return tp.date.now("YYYY-MM-DD");
    const date = new Date();
    const pad = (value) => String(value).padStart(2, "0");
    return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

module.exports = (app, tp) => {
    async function ensure(file, domain) {
        const definition = DEFINITIONS[domain];
        if (!file || !definition) throw new Error(`Unsupported media-note schema domain: ${domain}`);

        await app.fileManager.processFrontMatter(file, (frontmatter) => {
            frontmatter.Type = definition.type;
            frontmatter[definition.schemaKey] = 1;
            if (frontmatter["Quick Note"] === undefined) frontmatter["Quick Note"] = "";
            if (!frontmatter["Date Added"]) frontmatter["Date Added"] = dateNow(tp);
            if (domain === "tv") frontmatter.Series = true;
            if (domain === "game") {
                if (frontmatter["Time Played"] === undefined) frontmatter["Time Played"] = 0;
                if (frontmatter["Owned Platforms"] === undefined) frontmatter["Owned Platforms"] = [];
                if (!frontmatter["Release Phase"]) {
                    const releaseDate = String(frontmatter["Release Date"] || "").slice(0, 10);
                    frontmatter["Release Phase"] = /^\d{4}-\d{2}-\d{2}$/u.test(releaseDate) && releaseDate <= dateNow(tp)
                        ? "Released"
                        : "Dated";
                }
            }
        });

        return file;
    }

    return {
        ensureTVSeries: (file) => ensure(file, "tv"),
        ensureGame: (file) => ensure(file, "game"),
        definitions: DEFINITIONS
    };
};
