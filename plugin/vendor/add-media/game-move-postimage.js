"use strict";

// Keep note bytes outside the changed properties. The caller owns publication and Undo.
module.exports = async function gameMovePostimage(tp, file, before, destination, position) {
    const { editMediaFrontmatter } = tp.user;
    return editMediaFrontmatter(before, fm => {
        const mirrors = tp.user.statusMirrors(fm, destination, "game");
        if (Object.hasOwn(fm, "Status") || !Object.hasOwn(fm, "status")) fm.Status = destination;
        Object.assign(fm, mirrors);

        // Only the scoped queue scan may allocate positions. Keep an existing valid one.
        if (destination !== "Backlog") delete fm["Backlog Position"];
        if (destination !== "Queue") delete fm["Queue Position"];
        else {
            if (position !== undefined) fm["Queue Position"] = position;
            const assigned = Number(fm["Queue Position"]);
            if (!Number.isFinite(assigned) || assigned <= 0) throw new Error("Library: check Queue Position before changing this game.");
        }
    });
};
