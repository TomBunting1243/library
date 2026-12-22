// Movie Add submits an existing selection without opening a second sheet.
// TV completion uses only the date and grade controls below.
module.exports = (app, tp) => {
    const modalUI = tp.user.mediaModalUIV2?.();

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

        // Month parsing
        for (let i = 0; i < monthNames.length; i++) {
            const pattern1 = new RegExp(`^${monthNames[i]}\\s+(\\d{1,2})$`);
            const pattern2 = new RegExp(`^${monthAbbr[i]}\\s+(\\d{1,2})$`);
            let match = lower.match(pattern1) || lower.match(pattern2);
            if (match) {
                const d = new Date(today.getFullYear(), i, parseInt(match[1]));
                if (d < today) d.setFullYear(today.getFullYear() + 1);
                return d;
            }
        }

        // "Dec 25 2025" logic
        for (let i = 0; i < monthNames.length; i++) {
            const pattern1 = new RegExp(`^${monthNames[i]}\\s+(\\d{1,2})\\s+(\\d{4})$`);
            const pattern2 = new RegExp(`^${monthAbbr[i]}\\s+(\\d{1,2})\\s+(\\d{4})$`);
            let match = lower.match(pattern1) || lower.match(pattern2);
            if (match) return new Date(parseInt(match[2]), i, parseInt(match[1]));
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

    function normalizeDateLikeValue(value, fallback = null) {
        if (value instanceof Date && !Number.isNaN(value.getTime())) {
            const year = value.getFullYear();
            const month = String(value.getMonth() + 1).padStart(2, "0");
            const day = String(value.getDate()).padStart(2, "0");
            return `${year}-${month}-${day}`;
        }

        const text = String(value || "").trim();
        if (!text) return fallback;

        const isoMatch = text.match(/^(\d{4})-(\d{2})-(\d{2})/);
        if (isoMatch) return `${isoMatch[1]}-${isoMatch[2]}-${isoMatch[3]}`;

        const parsed = new Date(text);
        if (Number.isNaN(parsed.getTime())) return fallback;
        const year = parsed.getFullYear();
        const month = String(parsed.getMonth() + 1).padStart(2, "0");
        const day = String(parsed.getDate()).padStart(2, "0");
        return `${year}-${month}-${day}`;
    }

    // Date & Rating Modal (full-width shared scaffold)
    class DatePickerModal extends tp.obsidian.Modal {
        constructor(app, title, defaultDate, options = {}) {
            super(app);
            this.modalEl?.classList.add("jack-interface-modal");
            this.contentEl?.classList.add("jack-interface");
            modalUI?.adoptModal?.(this.contentEl, { modal: this });
            this.title = title;
            this.defaultDate = normalizeDateLikeValue(defaultDate, tp.date.now("YYYY-MM-DD"));
            this.releaseDate = normalizeDateLikeValue(options.releaseDate, this.defaultDate);
            this.selectedDate = this.defaultDate;
            const allowedRatings = new Set(["A+", "A", "A-", "B+", "B", "B-", "C+", "C", "C-", "D", "F"]);
            const initialRating = String(options.initialRating || "").trim().toUpperCase();
            this.selectedRating = allowedRatings.has(initialRating) ? initialRating : null;
            this.result = null;
            this.submitLabel = options.submitLabel || "Select";
        }

        onOpen() {
            this.render();
        }

        createSection(parent, label) {
            const section = parent.createDiv({
                attr: {
                    style:
                        "display:flex; flex-direction:column; gap:8px; padding:14px; border:1px solid var(--background-modifier-border); border-radius:10px; background:var(--background-primary);"
                }
            });
            section.createEl("label", {
                text: label,
                attr: {
                    style:
                        "display:block; font-size:0.78em; font-weight:700; color:var(--text-muted); text-transform:uppercase; letter-spacing:0.08em;"
                }
            });
            return section;
        }

        styleTextInput(input) {
            input.style.width = "100%";
            input.style.padding = "10px 12px";
            input.style.fontSize = "0.92em";
            input.style.lineHeight = "1.35";
            input.style.minHeight = "44px";
            input.style.borderRadius = "8px";
            input.style.border = "1px solid var(--background-modifier-border)";
            input.style.background = "var(--background-primary)";
            input.style.color = "var(--text-normal)";
            input.style.outline = "none";
            input.style.transition = "border-color 0.18s ease, box-shadow 0.18s ease";

            if (input.tagName === "SELECT") {
                input.style.paddingTop = "0";
                input.style.paddingBottom = "0";
                input.style.paddingRight = "36px";
                input.style.height = "44px";
            }

            input.onfocus = () => {
                input.style.borderColor = "var(--interactive-accent)";
                input.style.boxShadow = "0 0 0 3px rgba(var(--interactive-accent-rgb), 0.18)";
            };
            input.onblur = () => {
                input.style.borderColor = "var(--background-modifier-border)";
                input.style.boxShadow = "none";
            };
            return input;
        }

        createDateChip(parent, options = {}) {
            const {
                label = "",
                active = false,
                compact = false,
                onClick = () => {}
            } = options;

            const button = parent.createEl("button", {
                text: label,
                attr: {
                    type: "button",
                    style: [
                        "border-radius:999px",
                        "border:1px solid var(--background-modifier-border)",
                        "cursor:pointer",
                        "font-weight:600",
                        "transition:all 0.18s ease",
                        "line-height:1",
                        compact
                            ? "padding:7px 10px; font-size:0.77em; min-height:30px;"
                            : "padding:9px 12px; font-size:0.8em; min-height:34px;",
                        active
                            ? "background:var(--interactive-accent); color:var(--text-on-accent); border-color:var(--interactive-accent); box-shadow:0 8px 20px rgba(var(--interactive-accent-rgb), 0.16);"
                            : "background:var(--background-primary); color:var(--text-muted);"
                    ].join("; ")
                }
            });
            button.onclick = onClick;
            return button;
        }

        parseISODate(value) {
            const normalized = String(value || "").trim();
            if (!normalized) return null;
            const match = normalized.match(/^(\d{4})-(\d{2})-(\d{2})$/);
            if (!match) return null;
            const parsed = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
            return Number.isNaN(parsed.getTime()) ? null : parsed;
        }

        formatISODate(date) {
            const year = date.getFullYear();
            const month = String(date.getMonth() + 1).padStart(2, "0");
            const day = String(date.getDate()).padStart(2, "0");
            return `${year}-${month}-${day}`;
        }

        syncDateControls(dateValue, controls = {}) {
            this.selectedDate = dateValue;
            if (controls.dateInput) controls.dateInput.value = dateValue;
            if (controls.nlInput) controls.nlInput.value = "";
            if (controls.previewEl) {
                controls.previewEl.textContent = "";
                controls.previewEl.style.cursor = "default";
                controls.previewEl.style.textDecoration = "none";
                controls.previewEl.style.color = "var(--text-muted)";
            }
        }

        adjustSelectedDateByDays(offsetDays, controls = {}) {
            const baseDate = this.parseISODate(this.selectedDate) || new Date();
            baseDate.setDate(baseDate.getDate() + offsetDays);
            this.syncDateControls(this.formatISODate(baseDate), controls);
        }

        render() {
            const { contentEl } = this;
            modalUI.applyModalScaffold(contentEl, { maxWidth: "760px", maxHeight: "84vh", padding: "16px 16px 14px" });

            modalUI.createHeader(contentEl, {
                title: this.title,
                description: "Capture the rating, completion date, and review text."
            });

            const scrollBody = contentEl.createDiv({
                attr: { style: "display:flex; flex-direction:column; gap:12px; min-height:0; max-height:calc(84vh - 150px); overflow-y:auto; padding-right:2px;" }
            });

            const ratingSection = this.createSection(scrollBody, "Rating");
            const ratingGrid = ratingSection.createDiv({
                attr: { style: "display:grid; grid-template-columns:repeat(auto-fit, minmax(64px, 1fr)); gap:8px;" }
            });
            ["A+", "A", "A-", "B+", "B", "B-", "C+", "C", "C-", "D", "F"].forEach((rating) => {
                const button = ratingGrid.createEl("button", {
                    text: rating,
                    attr: {
                        style:
                            "padding:12px 10px; font-size:0.92em; font-weight:600; border-radius:8px; border:1px solid var(--background-modifier-border); background:var(--background-primary); color:var(--text-normal); cursor:pointer; transition:all 0.18s ease; min-height:42px;"
                    }
                });
                const selected = this.selectedRating === rating;
                button.style.borderColor = selected ? "var(--interactive-accent)" : "var(--background-modifier-border)";
                button.style.background = selected ? "var(--interactive-accent)" : "var(--background-primary)";
                button.style.color = selected ? "var(--text-on-accent)" : "var(--text-normal)";
                button.onclick = () => {
                    this.selectedRating = rating;
                    this.render();
                };
            });

            const dateSection = this.createSection(scrollBody, "Date Completed");
            dateSection.style.gap = "12px";
            const dateGrid = dateSection.createDiv({
                attr: { style: "display:grid; grid-template-columns:repeat(auto-fit, minmax(220px, 1fr)); gap:10px; align-items:start;" }
            });

            const naturalLanguageWrap = dateGrid.createDiv({ attr: { style: "display:flex; flex-direction:column; gap:6px;" } });
            const nlInput = this.styleTextInput(naturalLanguageWrap.createEl("input", {
                type: "text",
                placeholder: "yesterday, 2 weeks ago, March 14..."
            }));
            const previewEl = naturalLanguageWrap.createDiv({
                attr: { style: "font-size:0.8em; color:var(--text-muted); min-height:18px;" }
            });

            const dateWrap = dateGrid.createDiv({ attr: { style: "display:flex; flex-direction:column; gap:6px;" } });
            const dateInput = this.styleTextInput(dateWrap.createEl("input", {
                type: "date",
                value: this.selectedDate
            }));
            dateInput.style.textAlign = "center";

            nlInput.oninput = (event) => {
                const parsed = parseNaturalDate(event.target.value);
                if (!event.target.value) {
                    previewEl.textContent = "";
                    previewEl.style.cursor = "default";
                    previewEl.style.textDecoration = "none";
                    return;
                }
                if (!parsed) {
                    previewEl.textContent = "Not recognized";
                    previewEl.style.cursor = "default";
                    previewEl.style.textDecoration = "none";
                    return;
                }
                previewEl.textContent = `Use ${parsed.toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric", year: "numeric" })}`;
                previewEl.style.color = "var(--interactive-accent)";
                previewEl.style.cursor = "pointer";
                previewEl.style.textDecoration = "underline";
            };

            previewEl.onclick = () => {
                const parsed = parseNaturalDate(nlInput.value);
                if (!parsed) return;
                this.syncDateControls(this.formatISODate(parsed), { nlInput, dateInput, previewEl });
            };

            dateInput.onchange = (event) => {
                this.selectedDate = String(event.target.value || this.selectedDate);
            };

            const controlsCard = dateSection.createDiv({
                attr: {
                    style:
                        "display:flex; flex-direction:column; gap:10px; padding-top:4px; border-top:1px solid rgba(var(--mono-rgb-100), 0.06);"
                }
            });
            const controlsHeader = controlsCard.createDiv({
                attr: { style: "display:flex; justify-content:center; align-items:center; gap:18px; flex-wrap:wrap;" }
            });
            controlsHeader.createDiv({
                text: "Quick Set",
                attr: {
                    style:
                        "font-size:0.72em; font-weight:700; color:var(--text-faint); text-transform:uppercase; letter-spacing:0.08em;"
                }
            });
            controlsHeader.createDiv({
                text: "Nudge",
                attr: {
                    style:
                        "font-size:0.72em; font-weight:700; color:var(--text-faint); text-transform:uppercase; letter-spacing:0.08em;"
                }
            });

            const controlsRow = controlsCard.createDiv({
                attr: {
                    style:
                        "display:flex; justify-content:center; align-items:flex-start; gap:12px; flex-wrap:wrap;"
                }
            });
            const quickRow = controlsRow.createDiv({
                attr: { style: "display:flex; gap:8px; flex-wrap:wrap; align-items:center; justify-content:center;" }
            });
            const adjustRow = controlsRow.createDiv({
                attr: {
                    style:
                        "display:flex; gap:6px; flex-wrap:wrap; align-items:center; justify-content:center; padding:4px; border:1px solid var(--background-modifier-border); border-radius:999px; background:var(--background-primary);"
                }
            });

            const todayIso = this.formatISODate(new Date());
            const yesterdayDate = new Date();
            yesterdayDate.setDate(yesterdayDate.getDate() - 1);
            const yesterdayIso = this.formatISODate(yesterdayDate);
            const releaseIso = this.parseISODate(this.releaseDate)
                ? this.formatISODate(this.parseISODate(this.releaseDate))
                : "";

            [
                {
                    label: "Today",
                    resolveDate: () => todayIso,
                    active: this.selectedDate === todayIso
                },
                {
                    label: "Yesterday",
                    resolveDate: () => yesterdayIso,
                    active: this.selectedDate === yesterdayIso
                },
                {
                    label: "Release Date",
                    resolveDate: () => {
                        const releaseDate = this.parseISODate(this.releaseDate);
                        if (releaseDate) return this.formatISODate(releaseDate);
                        return this.selectedDate;
                    },
                    active: !!releaseIso && this.selectedDate === releaseIso
                }
            ].forEach((quick) => {
                this.createDateChip(quickRow, {
                    label: quick.label,
                    active: quick.active,
                    onClick: () => {
                        this.syncDateControls(quick.resolveDate(), { nlInput, dateInput, previewEl });
                        this.render();
                    }
                });
            });

            [
                { label: "-7d", offset: -7 },
                { label: "-1d", offset: -1 },
                { label: "+1d", offset: 1 },
                { label: "+7d", offset: 7 }
            ].forEach((adjustment) => {
                this.createDateChip(adjustRow, {
                    label: adjustment.label,
                    compact: true,
                    onClick: () => {
                        this.adjustSelectedDateByDays(adjustment.offset, { nlInput, dateInput, previewEl });
                        this.render();
                    }
                });
            });

            const { leftEl, buttonWrap } = modalUI.createFooter(contentEl, {
                leftText: "Completion details will update the movie note immediately."
            });
            leftEl.style.maxWidth = "60%";
            leftEl.style.lineHeight = "1.35";

            const cancelButton = buttonWrap.createEl("button", { text: "Cancel" });
            const submitButton = buttonWrap.createEl("button", { text: this.submitLabel, cls: "mod-cta" });
            cancelButton.onclick = () => this.close();
            submitButton.onclick = () => this.submit();
        }

        submit() {
            if (!this.selectedRating) {
                new tp.obsidian.Notice("Please select a rating");
                return;
            }
            this.result = {date: this.selectedDate, rating: this.selectedRating};
            this.close();
        }
    }

    return { DatePickerModal, writeExisting };
};
