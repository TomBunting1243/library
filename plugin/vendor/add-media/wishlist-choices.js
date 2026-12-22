"use strict";

const { displayStatus } = require("../../src/display-format.ts");

// Refresh only the destination controls. A draft keeps its original destination
// until the user chooses another one, even when the setting changes on disk.
module.exports = function wishlistChoices(host, medium, read, toast) {
    const destinations = [...read()];
    let manual;
    function chips(form, parent, selected, choose, input) {
        let group;
        const render = () => {
            const focused = group?.contains(input.ownerDocument.activeElement);
            group?.remove();
            const choices = destinations.map(value => ({ value, label: displayStatus(value, medium) }));
            group = form.chips(parent, choices, selected(), choose).el;
            group.setAttribute("aria-label", "Add to");
            if (input.disabled) group.querySelectorAll("button").forEach(button => { button.disabled = true; });
            if (focused) (group.querySelector('[aria-checked="true"]') || input).focus({preventScroll: true});
        };
        manual = {input, render, selected};
        render();
    }
    function attach(sheet) {
        if (!host?.watchWishlist || !sheet?.onClose) return;
        const release = host.watchWishlist(() => {
            if (sheet.retired || !sheet.modalEl?.isConnected) return;
            destinations.splice(0, destinations.length, ...read());
            sheet.picker?.refreshFooter?.();
            if (manual?.input.isConnected) manual.render();
            const value = manual?.input.isConnected ? manual.selected() : sheet.destination;
            try { host.checkDestination(value); }
            catch (error) { toast(error.message); }
        });
        const close = sheet.onClose.bind(sheet);
        sheet.onClose = () => { release(); manual = undefined; close(); };
    }
    return {destinations, chips, attach, back() { manual = undefined; }};
};
