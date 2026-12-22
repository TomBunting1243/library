const GAME_PATH = "Library/Video Games";
const COLLECTIONS_PATH = `${GAME_PATH}/Collections`;
const NON_GAME_FOLDERS = ["Dashboards", "Platforms", "Playlists", "Resources"]
    .map((folder) => `${GAME_PATH}/${folder}/`);
const DASHBOARD_TOOLBAR = "Video Games";

function getFrontmatter(app, file) {
    return app.metadataCache.getFileCache(file)?.frontmatter || {};
}

function isGameLibraryDashboard(app, file) {
    if (!file || file.extension !== "md") return false;
    if (!file.path.startsWith(`${GAME_PATH}/`)) return false;
    if (file.path.includes(".bak-")) return false;
    if (file.path.startsWith(`${GAME_PATH}/Dashboards/`)) return true;

    const frontmatter = getFrontmatter(app, file);
    const toolbar = String(frontmatter.notetoolbar || frontmatter.noteToolbar || "").trim();

    return file.basename === "Video Games" || toolbar === DASHBOARD_TOOLBAR;
}

function isGameLibraryNote(app, file, options = {}) {
    const {
        includeDashboard = false,
        includeCollections = false,
        includeUntitled = false
    } = options;

    if (!file || file.extension !== "md") return false;
    if (!file.path.startsWith(`${GAME_PATH}/`)) return false;
    if (!includeCollections && file.path.startsWith(`${COLLECTIONS_PATH}/`)) return false;
    if (NON_GAME_FOLDERS.some((prefix) => file.path.startsWith(prefix))) return false;
    if (!includeUntitled && file.basename.startsWith("Untitled")) return false;
    if (!includeDashboard && isGameLibraryDashboard(app, file)) return false;

    return true;
}

function getGameLibraryFiles(app, options = {}) {
    return app.vault.getMarkdownFiles().filter((file) => isGameLibraryNote(app, file, options));
}

const api = {
    getGameLibraryFiles,
    isGameLibraryDashboard,
    isGameLibraryNote
};

function gameLibraryUtils(app) {
    return {
        getGameLibraryFiles: (options) => getGameLibraryFiles(app, options),
        isGameLibraryDashboard: (file) => isGameLibraryDashboard(app, file),
        isGameLibraryNote: (file, options) => isGameLibraryNote(app, file, options)
    };
}

Object.assign(gameLibraryUtils, api);

module.exports = gameLibraryUtils;
