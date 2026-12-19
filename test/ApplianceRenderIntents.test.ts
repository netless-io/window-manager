import { describe, expect, it } from "vitest";
import { computeApplianceRenderIntents } from "../src/applianceRenderIntents";

describe("Appliance View visibility follows WindowManager state", () => {
    const apps = ["A", "B", "C"];
    const active = (force: boolean, maximized: boolean, minimized: boolean, focus?: string) =>
        computeApplianceRenderIntents(force, maximized, minimized, focus, apps)
            .filter(intent => intent.visible).map(intent => intent.viewId);

    it("suspends main and non-visible App Views when force maximized", () => {
        expect(active(true, true, false, "B")).toEqual(["B"]);
    });
    it("restores the main View on minimize even if focus lags", () => {
        expect(active(true, true, true, "B")).toEqual(["mainView"]);
    });
    it("treats missing and removed focus as main View", () => {
        expect(active(true, true, false)).toEqual(["mainView"]);
        expect(active(true, true, false, "closed")).toEqual(["mainView"]);
    });
    it("returns to all visible Views when force maximized is cleared", () => {
        expect(active(false, true, false, "B")).toEqual(["mainView", ...apps]);
        expect(active(true, false, false, "B")).toEqual(["mainView", ...apps]);
    });
});
