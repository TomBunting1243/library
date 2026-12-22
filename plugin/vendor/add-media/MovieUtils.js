// Catalog year identifies remakes even when the detail response has no precise date.
class MovieUtils {
    static catalogRelease(movie, selection = movie) {
        const value = String(movie?.release_date ?? "");
        const date = /^\d{4}-\d{2}-\d{2}$/u.test(value) && !Number.isNaN(Date.parse(value))
            && new Date(value).toISOString().slice(0, 10) === value ? value : "";
        const year = raw => /^\d{4}(?=-|$)/u.exec(String(raw ?? ""))?.[0];
        return {date, year: year(value) || year(selection?.release_date) || ""};
    }
}

module.exports = () => MovieUtils;
