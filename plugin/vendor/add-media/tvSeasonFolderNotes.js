function tvSeasonFolderNotes(appInstance) {
    const app = appInstance;

    function normalizePath(value) {
        return String(value || "")
            .replace(/\\/g, "/")
            .replace(/^\/+|\/+$/g, "")
            .replace(/\/{2,}/g, "/");
    }

    function discoverSeasonStem(seriesFolderPath) {
        const folder = app.vault.getAbstractFileByPath(normalizePath(seriesFolderPath));
        if (!folder?.children) return "";
        const stems = new Map();
        for (const child of folder.children) {
            const candidate = child.extension === "md" ? child.basename : child.name;
            const match = String(candidate || "").match(/^(.*?)\s\(Season\s+\d+\)$/iu);
            if (!match) continue;
            const stem = match[1].trim();
            stems.set(stem, (stems.get(stem) || 0) + 1);
        }
        return [...stems.entries()]
            .sort((left, right) => right[1] - left[1] || left[0].localeCompare(right[0]))[0]?.[0] || "";
    }

    function resolveSeasonFileName(seriesFolderPath, preferredTitle, seasonNumber) {
        const number = Number(seasonNumber);
        if (!Number.isFinite(number) || number <= 0) throw new Error("A positive season number is required.");
        const discoveredStem = discoverSeasonStem(seriesFolderPath);
        const fallbackStem = String(preferredTitle || "")
            .replace(/\s*\(\d{4}\)\s*$/u, "")
            .trim();
        const stem = discoveredStem || fallbackStem;
        if (!stem) throw new Error("A season title stem is required.");
        return `${stem} (Season ${number})`;
    }

    return { resolveSeasonFileName };
}

module.exports = tvSeasonFolderNotes;
