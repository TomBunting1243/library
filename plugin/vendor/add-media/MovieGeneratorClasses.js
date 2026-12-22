// Movie Add submits an existing selection without opening a second sheet.
// TV completion still uses the date phrase parser.
module.exports = (app, tp) => {

    async function writeExisting(existing, status, completion, details, ownedWrite, preserveExistingStatus) {
        const file = existing?.file;
        const scope = ownedWrite?.scopedExisting;
        if (!file || !ownedWrite || (scope !== undefined && scope?.file !== file)) {
            throw new Error("Movie Add: the selected note is unavailable.");
        }
        const movieTheaterUtils = tp.user.MovieTheaterUtils?.(app, tp);
        const movieReviewUtils = scope ? undefined : tp.user.MovieReviewUtils(app, tp);
        const library = tp.user.MovieLibraryUtils(app, tp, {movieTheaterUtils, movieReviewUtils});
        const finish = status === "Completed" ? completion : null;
        const payload = {
            status: preserveExistingStatus ? null : status,
            rating: finish ? finish.rating : null,
            dateCompleted: finish ? finish.date : null,
            viewingMode: finish?.viewingMode || null,
            theater: Array.isArray(finish?.theater) ? finish.theater : [],
            reviewText: finish?.reviewText || "",
            viewingNotes: finish?.viewingNotes || "",
            reviewLater: !!finish?.reviewLater,
            favorite: finish?.favorite === true,
            quickNote: details.quickNote || "",
            playlists: [...details.playlistLinks],
            notes: "", movie: null, omdb: null, queuePosition: null
        };
        return library.replaceExistingMovie(file, payload, {
            // The scoped transaction computes its position from verified note bytes.
            ...(!scope && {assignQueuePosition: (fm, target) =>
                preserveExistingStatus && !target ? null : library.assignQueuePosition(fm, target, null)}),
            ...ownedWrite, selectedTheater: completion?.selectedTheater
        });
    }

    function parseNaturalDate(text) {
        let lower = text.toLowerCase().trim();
        const today = new Date();

        const wordToNumber = {
            'zero': '0', 'one': '1', 'two': '2', 'three': '3', 'four': '4',
            'five': '5', 'six': '6', 'seven': '7', 'eight': '8', 'nine': '9',
            'ten': '10', 'eleven': '11', 'twelve': '12', 'thirteen': '13',
            'fourteen': '14', 'fifteen': '15', 'sixteen': '16', 'seventeen': '17',
            'eighteen': '18', 'nineteen': '19', 'twenty': '20', 'thirty': '30',
            'forty': '40', 'fifty': '50'
        };

        for (const [word, num] of Object.entries(wordToNumber)) {
            const regex = new RegExp(`\\b${word}\\b`, 'g');
            lower = lower.replace(regex, num);
        }

        lower = lower.replace(/\b(20|30|40|50)[-\s](\d)\b/g, (match, tens, ones) => {
            return (parseInt(tens) + parseInt(ones)).toString();
        });

        const daysOfWeek = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
        const currentDay = today.getDay();
        const monthNames = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'];
        const monthAbbr = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];

        if (lower === 'today') return new Date();
        if (lower === 'yesterday') {
            const d = new Date(); d.setDate(d.getDate() - 1); return d;
        }
        if (lower === 'tomorrow') {
            const d = new Date(); d.setDate(d.getDate() + 1); return d;
        }

        // A finish without a year means the most recent occurrence. Spanning
        // eight years also covers leap days on either side of a skipped century.
        const monthDay = lower.match(/^([a-z]+)\s+(\d{1,2})(?:\s+(\d{4}))?$/);
        if (monthDay) {
            const month = Math.max(monthNames.indexOf(monthDay[1]), monthAbbr.indexOf(monthDay[1]));
            if (month < 0) return null;
            const day = Number(monthDay[2]);
            const first = monthDay[3] ? Number(monthDay[3]) : today.getFullYear();
            const last = monthDay[3] ? first : first - 8;
            for (let year = first; year >= last; year--) {
                const date = new Date(year, month, day);
                if (date.getFullYear() !== year || date.getMonth() !== month || date.getDate() !== day) continue;
                if (monthDay[3] || date <= today) return date;
            }
            return null;
        }

        // Days of week
        for (let i = 0; i < daysOfWeek.length; i++) {
            if (lower === daysOfWeek[i] || lower === 'last ' + daysOfWeek[i]) {
                let diff = currentDay - i;
                if (diff <= 0) diff += 7;
                const d = new Date(); d.setDate(d.getDate() - diff); return d;
            }
        }

        // Relative offsets
        const daysAgoMatch = lower.match(/^(\d+)\s+days?\s+ago$/);
        if (daysAgoMatch) {
            const d = new Date(); d.setDate(d.getDate() - parseInt(daysAgoMatch[1])); return d;
        }
        const weeksAgoMatch = lower.match(/^(\d+)\s+weeks?\s+ago$/);
        if (weeksAgoMatch) {
            const d = new Date(); d.setDate(d.getDate() - (parseInt(weeksAgoMatch[1]) * 7)); return d;
        }

        return null;
    }

    return { parseNaturalDate, writeExisting };
};
