module.exports = (app, tp) => {
    const ADD_REVIEW_BUTTON_PATTERN = /```meta-bind-button\nlabel: Add Review[\s\S]*?```\n?/;
    const HISTORY_SECTION_REGEX = /\n### (?:Completion History|Rewatches)[\s\S]*$/;
    const REVIEW_LATER_TASK_PATTERN = /^- \[ \] Add Review of \[\[[^\n]+\]\] 📅 \d{4}-\d{2}-\d{2}\s*$/gm;
    const REVIEW_LATER_TASK_LINE_PATTERN = /^- \[ \] Add Review of \[\[[^\n]+\]\] 📅 \d{4}-\d{2}-\d{2}\s*$/m;

    function normalizeTextBlock(value) {
        return String(value ?? "")
            .replace(/\r\n/g, "\n")
            .trim();
    }



    function buildMovieReviewSection(bodyText = "") {
        const normalizedBody = normalizeTextBlock(bodyText);
        return normalizedBody ? `## Review\n\n${normalizedBody}\n` : "## Review\n";
    }

    /** Lines that were controls in the legacy section shape, never prose. */
    function isLegacyReviewControl(line) {
        const trimmed = line.trim();
        return /^`(?:INPUT|VIEW)\[.*\]`$/.test(trimmed)
            || trimmed === "**Overall Rating**"
            || trimmed === "**Date Completed**";
    }

    function movieDisplayName(file, title = "") {
        const frontmatter = file ? app.metadataCache.getFileCache(file)?.frontmatter || {} : {};
        return String(title || frontmatter.Title || file?.basename || "Movie")
            .replace(/\s+\(\d{4}\)$/, "")
            .trim();
    }

    function buildReviewLaterTask(file, options = {}) {
        const dueDate = String(options.dueDate || tp.date.now("YYYY-MM-DD")).trim();
        const target = String(file?.path || options.path || "")
            .replace(/\.md$/, "")
            .trim();
        if (!target) return "";
        return `- [ ] Add Review of [[${target}|${movieDisplayName(file, options.title)}]] 📅 ${dueDate}`;
    }

    function setReviewLaterTask(content, file, options = {}) {
        const ensuredContent = ensureMovieReviewSection(content);
        if (options.enabled !== true && options.enabled !== false) return ensuredContent;
        const withoutExisting = ensuredContent
            .replace(REVIEW_LATER_TASK_PATTERN, "")
            .replace(/\n{3,}/g, "\n\n");
        if (!options.enabled) return withoutExisting;

        const task = buildReviewLaterTask(file, options);
        if (!task) return withoutExisting;
        const range = extractReviewSectionRange(withoutExisting);
        if (!range) return withoutExisting;
        return `${withoutExisting.slice(0, range.start)}${injectReviewLaterTask(range.slice, task)}${withoutExisting.slice(range.end)}`;
    }

    function injectReviewLaterTask(reviewSection, task) {
        if (!task) return reviewSection;
        const ratingInput = /(`INPUT\[inlineSelect\([^\n]+:Rating\]`)\n/;
        if (ratingInput.test(reviewSection)) return reviewSection.replace(ratingInput, `$1\n\n${task}\n`);
        // Prose-only section: the task follows the prose, before any completion history.
        const history = reviewSection.match(HISTORY_SECTION_REGEX);
        const head = history ? reviewSection.slice(0, history.index) : reviewSection;
        const tail = history ? reviewSection.slice(history.index) : "";
        return `${head.trimEnd()}\n\n${task}\n${tail ? `\n${tail.trim()}\n` : ""}`;
    }

    function sanitizeMigratedReviewBody(value) {
        return normalizeTextBlock(value)
            .replace(/<!-- REVIEW-BODY-START -->/g, "")
            .replace(/<!-- REVIEW-BODY-END -->/g, "")
            .split("\n")
            .filter((line) =>
                !/^####\s+\d{4}-\d{2}-\d{2}$/.test(line.trim()) &&
                !/^\*\*(Source|Viewing Notes|Viewing-Notes|Notes):\*\*/.test(line.trim()) &&
                line.trim() !== "***"
            )
            .join("\n")
            .trim();
    }

    function extractReviewSectionRange(content) {
        const reviewMatch = String(content || "").match(/^## Review\b/m);
        if (!reviewMatch || reviewMatch.index == null) return null;

        const start = reviewMatch.index;
        const remainder = content.slice(start + 1);
        const nextSectionOffset = remainder.search(/\n## /);
        const end = nextSectionOffset === -1 ? content.length : start + 1 + nextSectionOffset;
        return { start, end, slice: content.slice(start, end) };
    }

    function extractReviewBody(reviewSlice) {
        const candidates = [];
        const markerMatch = reviewSlice.match(/<!-- REVIEW-BODY-START -->\s*([\s\S]*?)\s*<!-- REVIEW-BODY-END -->/);
        if (markerMatch) candidates.push(markerMatch[1]);

        const prefaceMatch = reviewSlice.match(/## Review\s*\n+([\s\S]*?)\n\*\*Overall Rating\*\*/);
        if (prefaceMatch) candidates.push(prefaceMatch[1]);

        const legacyNotesMatch = reviewSlice.match(/\n### Notes\s*\n([\s\S]*)$/);
        if (legacyNotesMatch) candidates.push(legacyNotesMatch[1]);



        const history = reviewSlice.match(HISTORY_SECTION_REGEX);
        const plain = (history ? reviewSlice.slice(0, history.index) : reviewSlice)
            .replace(/^## Review\b.*\n?/, "")
            .replace(/```meta-bind-button\n[\s\S]*?```\n?/g, "")
            .replace(REVIEW_LATER_TASK_PATTERN, "")
            .split("\n")
            .filter((line) => !isLegacyReviewControl(line))
            .join("\n");
        candidates.push(plain);

        for (const candidate of candidates) {
            const cleaned = sanitizeMigratedReviewBody(candidate);
            if (cleaned) return cleaned;
        }

        return "";
    }

    function extractCompletionHistoryTail(reviewSlice) {
        const historyMatch = reviewSlice.match(HISTORY_SECTION_REGEX);
        return historyMatch ? historyMatch[0].trim() : "";
    }

    function rebuildReviewSection(bodyText = "", historyTail = "") {
        const normalizedBody = normalizeTextBlock(bodyText);
        const sectionParts = [buildMovieReviewSection(normalizedBody).trimEnd()];
        if (historyTail) sectionParts.push(historyTail.trim());
        return `${sectionParts.join("\n\n")}\n`;
    }

    function insertSectionAfterHeading(content, heading, sectionText) {
        const headingRegex = new RegExp(`^## ${heading}\\b.*$`, "m");
        const headingMatch = content.match(headingRegex);
        if (!headingMatch || headingMatch.index == null) return null;

        const headingStart = headingMatch.index;
        const afterHeadingStart = headingStart + headingMatch[0].length;
        const remainder = content.slice(afterHeadingStart);
        const nextSectionOffset = remainder.search(/\n## /);
        const insertAt = nextSectionOffset === -1
            ? content.length
            : afterHeadingStart + nextSectionOffset;

        return `${content.slice(0, insertAt).trimEnd()}\n\n${sectionText.trimEnd()}\n${content.slice(insertAt)}`;
    }

    function extractTopLevelSection(content, heading) {
        const headingRegex = new RegExp(`^## ${heading}\\b.*$`, "m");
        const headingMatch = content.match(headingRegex);
        if (!headingMatch || headingMatch.index == null) return null;

        const start = headingMatch.index;
        const remainder = content.slice(start + headingMatch[0].length);
        const nextSectionOffset = remainder.search(/\n## /);
        const end = nextSectionOffset === -1
            ? content.length
            : start + headingMatch[0].length + nextSectionOffset;
        return { start, end, slice: content.slice(start, end) };
    }

    function moveNotesBelowFirstReview(content) {
        const notesSection = extractTopLevelSection(content, "Notes");
        if (!notesSection || !ADD_REVIEW_BUTTON_PATTERN.test(notesSection.slice)) return null;

        const notesBody = normalizeTextBlock(
            notesSection.slice
                .replace(/^## Notes\b.*\n?/m, "")
                .replace(ADD_REVIEW_BUTTON_PATTERN, "")
        );
        const before = content.slice(0, notesSection.start).trimEnd();
        const after = content.slice(notesSection.end).replace(/^\n+/, "");
        const sections = [before, buildMovieReviewSection().trimEnd()];
        if (notesBody) sections.push(`## Notes\n\n${notesBody}`);
        if (after) sections.push(after);
        return `${sections.filter(Boolean).join("\n\n").trimEnd()}\n`;
    }

    function ensureMovieReviewSection(content) {
        let nextContent = String(content || "");
        nextContent = nextContent
            .replace(/^## Movie Review\b/gm, "## Review")
            .replace(/Viewing Notes:/g, "Viewing-Notes:")
            .replace(/\{Viewing Notes\}/g, "{Viewing-Notes}");

        if (!nextContent.includes("## Review")) {
            const contentWithNotesBelowReview = moveNotesBelowFirstReview(nextContent);
            if (contentWithNotesBelowReview) {
                nextContent = contentWithNotesBelowReview;
            } else if (ADD_REVIEW_BUTTON_PATTERN.test(nextContent)) {
                nextContent = nextContent.replace(ADD_REVIEW_BUTTON_PATTERN, `${buildMovieReviewSection()}\n`);
            } else {
                const reviewSection = `\n${buildMovieReviewSection()}`;

                const notesHeading = /^## Notes\s*$/m.exec(nextContent);
                const contentWithReviewAfterNotes = notesHeading
                    ? `${nextContent.slice(0, notesHeading.index)}${buildMovieReviewSection().trimEnd()}\n\n${nextContent.slice(notesHeading.index)}`
                    : /^## Quick note\s*$/m.test(nextContent) ? insertSectionAfterHeading(nextContent, "Quick note", buildMovieReviewSection()) : insertSectionAfterHeading(
                    nextContent,
                    "Notes",
                    buildMovieReviewSection()
                );
                if (contentWithReviewAfterNotes) {
                    nextContent = contentWithReviewAfterNotes;
                } else if (nextContent.includes("## Details")) {
                    nextContent = nextContent.replace("## Details", `${reviewSection}## Details`);
                } else if (nextContent.includes("## Credits")) {
                    nextContent = nextContent.replace("## Credits", `${reviewSection}## Credits`);
                } else {
                    nextContent = `${nextContent.trimEnd()}\n\n${buildMovieReviewSection()}`;
                }
            }
        }

        const range = extractReviewSectionRange(nextContent);
        if (!range) return nextContent;

        const existingTask = range.slice.match(REVIEW_LATER_TASK_LINE_PATTERN)?.[0] || "";
        const rebuilt = injectReviewLaterTask(rebuildReviewSection(
            extractReviewBody(range.slice),
            extractCompletionHistoryTail(range.slice)
        ), existingTask);
        return `${nextContent.slice(0, range.start)}${rebuilt}${nextContent.slice(range.end)}`;
    }

    function formatViewingSource(_viewingMode, theater) {
        const first = Array.isArray(theater) ? theater[0] : theater;
        return typeof first === "string" ? first : "";
    }

    function buildReviewNotesEntry(options = {}) {
        const reviewText = normalizeTextBlock(options.reviewText);
        return reviewText;
    }

    function appendToMovieReviewNotes(content, entryText) {
        const normalizedEntry = normalizeTextBlock(entryText);
        const ensuredContent = ensureMovieReviewSection(content);
        const range = extractReviewSectionRange(ensuredContent);
        if (!range) return ensuredContent;

        const rebuilt = rebuildReviewSection(
            normalizedEntry,
            extractCompletionHistoryTail(range.slice)
        );
        return `${ensuredContent.slice(0, range.start)}${rebuilt}${ensuredContent.slice(range.end)}`;
    }

    function combineHistoryNotes(options = {}) {
        const reviewText = normalizeTextBlock(options.reviewText);
        const viewingNotes = normalizeTextBlock(options.viewingNotes);
        if (reviewText && viewingNotes) {
            return `Viewing: ${viewingNotes}. Review: ${reviewText}`;
        }
        return reviewText || viewingNotes || "";
    }

    function getReviewBody(content) {
        const ensuredContent = ensureMovieReviewSection(content);
        const range = extractReviewSectionRange(ensuredContent);
        if (!range) return "";
        return extractReviewBody(range.slice);
    }

    return {
        buildMovieReviewSection,
        ensureMovieReviewSection,
        buildReviewNotesEntry,
        appendToMovieReviewNotes,
        combineHistoryNotes,
        formatViewingSource,
        getReviewBody,
        buildReviewLaterTask,
        setReviewLaterTask
    };
};
