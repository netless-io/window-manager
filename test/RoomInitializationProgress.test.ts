import { beforeAll, describe, expect, it, vi } from "vitest";
import { reportInitialization } from "../src/Utils/initialization";

vi.mock("../src/Utils/initialization", () => ({ reportInitialization: vi.fn() }));
vi.mock("../src/index", () => ({ WindowManager: class {} }));
let Context: typeof import("../src/App/AppContext")["AppContext"];
beforeAll(async () => {
    (globalThis as any).CanvasRenderingContext2D = class {};
    Context = (await import("../src/App/AppContext")).AppContext;
});
function fixture({ initial = true, lazy = false, focused = true, local = false, generation = 1 } = {}) {
    const context = Object.create(Context.prototype) as any;
    Object.assign(context, {
        appId: "slide-1", isAddApp: local,
        appProxy: { kind: "Slide", initializationGeneration: generation, isDestroyed: false, setContentPageState: vi.fn() },
        manager: { displayer: {}, initializationAppIds: new Set(initial ? ["slide-1"] : []),
            initializationSnapshotId: "snapshot-1", initializationFocus: focused ? "slide-1" : "other", lazySetupEnabled: lazy },
    });
    return context;
}
describe("Slide initialization source events", () => {
    it.each([
        [{}, "initial-restore"], [{ lazy: true, focused: false }, "user-focus"],
        [{ initial: false, local: true }, "local-add"], [{ initial: false }, "remote-add"],
        [{ generation: 2 }, "rebuild"],
    ])("keeps setup provenance %j", (options, cause) => {
        vi.mocked(reportInitialization).mockClear();
        const context = fixture(options as any);
        context.dispatchAppEvent("roomInitializationProgress", { status: "success", appGeneration: context.initializationGeneration,
            sourceEpochMs: 1790000000000, sourceMonoMs: 12.25 });
        expect(reportInitialization).toHaveBeenCalledWith(context.manager.displayer, "slideInit", "success", "slide",
            expect.objectContaining({ appId: "slide-1", setupCause: cause, initialSnapshotId: "snapshot-1", sourceMonoMs: 12.25 }));
    });
    it("forwards terminal Slide failure with source timing and identity", () => {
        vi.mocked(reportInitialization).mockClear();
        const context = fixture({ generation: 2 });
        context.dispatchAppEvent("roomInitializationProgress", {status:"error",appGeneration:2,sourceEpochMs:1790000000000,sourceMonoMs:99.5});
        expect(reportInitialization).toHaveBeenCalledWith(context.manager.displayer,"slideInit","error","slide",
            expect.objectContaining({reasonCode:"SlideInitFailed",appId:"slide-1",appGeneration:2,sourceMonoMs:99.5}));
    });
    it("ignores old controllers, disposed Apps and ordinary page changes", () => {
        vi.mocked(reportInitialization).mockClear();
        const context = fixture({ generation: 2 });
        const value = { status: "success", appGeneration: 1, sourceEpochMs: 1, sourceMonoMs: 2 };
        context.dispatchAppEvent("roomInitializationProgress", value);
        context.appProxy.isDestroyed = true;
        context.dispatchAppEvent("roomInitializationProgress", { ...value, appGeneration: 2 });
        context.dispatchAppEvent("pageStateChange", { page: 3 });
        expect(reportInitialization).not.toHaveBeenCalled();
        expect(context.appProxy.setContentPageState).toHaveBeenCalledWith({ page: 3 });
    });
});
