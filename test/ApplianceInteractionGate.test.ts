import { describe, expect, it, vi } from "vitest";
vi.mock("white-web-sdk");
import { WindowManager } from "../src/index";
import { installApplianceContentInputBarrier } from "../src/BoxManager";

describe("forced-maximized Appliance interaction target", () => {
    it("blocks content input before a later window capture focus handler, but lets navigation through", () => {
        const content = document.createElement("div");
        const navigation = document.createElement("button");
        document.body.append(content, navigation);
        const release = installApplianceContentInputBarrier(window, target => target === content);
        const focusHandler = vi.fn();
        window.addEventListener("touchstart", focusHandler, true);
        try {
            const event = new Event("touchstart", { bubbles: true, cancelable: true });
            content.dispatchEvent(event);
            expect(event.defaultPrevented).toBe(true);
            expect(focusHandler).not.toHaveBeenCalled();
            navigation.dispatchEvent(new Event("touchstart", { bubbles: true, cancelable: true }));
            expect(focusHandler).toHaveBeenCalledTimes(1);
            release();
            content.dispatchEvent(new Event("touchstart", { bubbles: true, cancelable: true }));
            expect(focusHandler).toHaveBeenCalledTimes(2);
        } finally {
            release();
            window.removeEventListener("touchstart", focusHandler, true);
            content.remove(); navigation.remove();
        }
    });

    const make = () => {
        const manager = Object.create(WindowManager.prototype) as any;
        const main = document.createElement("div");
        const old = document.createElement("div");
        Object.defineProperties(manager, {
            attributes: { value: { maximized: true, minimized: false, focus: "old", apps: { old: {}, next: {} } }, configurable: true },
            forceMaximized: { value: true },
            mainView: { value: { divElement: main }, configurable: true },
        });
        manager.appManager = { boxManager: { boxState: "maximized" }, pendingApplianceFocusViewId: "next", isApplianceFocusPending: true };
        manager.queryAll = () => [{ view: { divElement: old } }];
        const next = document.createElement("div");
        document.body.append(next);
        manager.queryOne = () => ({ isSetup: true, view: {divElement: next} });
        manager._appliancePlugin = { isViewRenderTransitioning: () => false, canInteractView: () => false };
        return { manager, main, old };
    };
    it("rejects content interactions on the old box during pending lazy focus, preserving navigation", () => {
        const { manager, old } = make();
        expect(manager.getApplianceInteractionViewId()).toBe("next");
        expect(manager.getApplianceRenderIntents().filter((x: any) => x.visible)).toEqual([{viewId:"next", visible:true}]);
        expect(manager.shouldBlockApplianceContentInput(old)).toBe(true);
        expect(manager.shouldBlockApplianceContentInput(document.createElement("button"))).toBe(false);
    });
    it("retains the committed Box during a cached or truly torn-down App hand-off", () => {
        const { manager } = make();
        manager.appManager.committedApplianceFocusViewId = "old";
        expect(manager.getApplianceRenderIntents().filter((v: any) => v.visible).map((v: any) => v.viewId)).toEqual(["old", "next"]);
        manager.queryOne = () => ({isSetup:false});
        expect(manager.getApplianceRenderIntents().filter((v: any) => v.visible).map((v: any) => v.viewId)).toEqual(["old"]);
        expect(manager.isApplianceInteractionBlocked()).toBe(true);
    });

    it("records eager focus synchronously even before Room focus attributes change", () => {
        const { manager } = make();
        manager.appManager.pendingApplianceFocusViewId = undefined;
        manager.appManager.isApplianceFocusPending = false;
        try {
            expect(manager.getApplianceInteractionViewId()).toBe("old");
            manager.beginApplianceWindowIntent("next");
            expect(manager.attributes.focus).toBe("old");
            expect(manager.getApplianceInteractionViewId()).toBe("next");
            expect(manager.isApplianceInteractionBlocked()).toBe(true);
            manager.attributes.focus = "next";
            manager.refreshApplianceRenderIntents();
            expect(manager.isApplianceInteractionBlocked()).toBe(false);
            manager.beginApplianceWindowIntent("mainView");
            expect(manager.getApplianceInteractionViewId()).toBe("mainView");
            expect(manager.isApplianceInteractionBlocked()).toBe(true);
        } finally { manager.clearApplianceWindowIntent(); }
    });
    it("targets main when minimized despite an old focus attribute, and waits for actual restoration", () => {
        const { manager, main } = make();
        manager.attributes.minimized = true;
        manager.appManager.boxManager.boxState = "minimized";
        manager.appManager.isApplianceFocusPending = false;
        manager._appliancePlugin.isViewRenderTransitioning = (id: string) => id === "mainView";
        expect(manager.getApplianceInteractionViewId()).toBe("mainView");
        expect(manager.shouldBlockApplianceContentInput(main)).toBe(true);
        manager._appliancePlugin.isViewRenderTransitioning = () => false;
        expect(manager.shouldBlockApplianceContentInput(main)).toBe(false);
    });
    it("uses the locally committed read-only Box for both render and interaction", () => {
        const { manager } = make();
        manager.appManager.pendingApplianceFocusViewId = undefined;
        manager.appManager.isApplianceFocusPending = false;
        manager.appManager.localApplianceFocusViewId = "next";
        for (const focus of [undefined, "deleted"]) {
            manager.attributes.focus = focus;
            expect(manager.getApplianceInteractionViewId()).toBe("next");
            expect(manager.getApplianceRenderIntents().filter((v: any) => v.visible))
                .toEqual([{ viewId: "next", visible: true }]);
        }
        manager.attributes.focus = "old";
        manager.appManager.localApplianceFocusViewId = undefined;
        expect(manager.getApplianceInteractionViewId()).toBe("old");
    });

    it("keeps mainView visible while focus changes on a minimized Box", async () => {
        const { manager } = make();
        manager.attributes.minimized = true;
        manager.appManager.pendingApplianceFocusViewId = undefined;
        manager.appManager.isApplianceFocusPending = false;
        manager.appManager.boxManager.boxState = "minimized";
        manager.beginApplianceWindowIntent("next");
        expect(manager.getApplianceRenderIntents().filter((v: any) => v.visible))
            .toEqual([{ viewId: "mainView", visible: true }]);
        expect(manager.getApplianceInteractionViewId()).toBe("mainView");
        expect(manager.isApplianceInteractionBlocked()).toBe(false);
    });
    it.each([undefined, "deleted"])("routes a readonly recovered Box with shared focus %s", focus => {
        const { manager } = make();
        const main = { copy: vi.fn() };
        const next = { copy: vi.fn() };
        Object.defineProperty(manager, "mainView", { value: main });
        manager.attributes.focus = focus;
        manager.appManager.pendingApplianceFocusViewId = undefined;
        manager.appManager.isApplianceFocusPending = false;
        manager.appManager.localApplianceFocusViewId = "next";
        manager.queryOne = () => ({ view: next });
        manager.copy();
        expect(next.copy).toHaveBeenCalledOnce();
        expect(main.copy).not.toHaveBeenCalled();
    });

    it("routes all toolbar commands to the main board while minimized", () => {
        const { manager } = make();
        const methods = { delete: vi.fn(), copy: vi.fn(), paste: vi.fn(), duplicate: vi.fn() };
        const hidden = { delete: vi.fn(), copy: vi.fn(), paste: vi.fn(), duplicate: vi.fn() };
        Object.defineProperty(manager, "mainView", { value: methods });
        manager.attributes.minimized = true;
        manager.appManager.boxManager.boxState = "minimized";
        manager.appManager.isApplianceFocusPending = false;
        manager.appManager.focusApp = { view: hidden };
        for (const command of ["delete", "copy", "paste", "duplicate"] as const) {
            manager[command]();
            expect(methods[command]).toHaveBeenCalledOnce();
            expect(hidden[command]).not.toHaveBeenCalled();
        }
    });

    it("does not fall back to another board if the target SDK View is absent", () => {
        const { manager } = make();
        const old = { copy: vi.fn() };
        manager.appManager.focusApp = { view: old };
        manager.appManager.isApplianceFocusPending = false;
        manager.queryOne = () => undefined;
        manager.copy();
        expect(old.copy).not.toHaveBeenCalled();
        manager._appliancePlugin = {};
        manager.copy();
        expect(old.copy).toHaveBeenCalledOnce();
    });
});
