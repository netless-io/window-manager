import Emittery from "emittery";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

let WindowManager: typeof import("../src")["WindowManager"];
let UnifiedPageControlTracker: typeof import("../src/UnifiedPageControl")["UnifiedPageControlTracker"];
let executeAppPageCommand: typeof import("../src/UnifiedPageControl")["executeAppPageCommand"];
let normalizePageScaleRange: typeof import("../src/UnifiedPageControl")["normalizePageScaleRange"];

beforeAll(async () => {
    (globalThis as any).CanvasRenderingContext2D = class CanvasRenderingContext2D {};
    WindowManager = (await import("../src")).WindowManager;
    const unifiedPageControl = await import("../src/UnifiedPageControl");
    UnifiedPageControlTracker = unifiedPageControl.UnifiedPageControlTracker;
    executeAppPageCommand = unifiedPageControl.executeAppPageCommand;
    normalizePageScaleRange = unifiedPageControl.normalizePageScaleRange;
});

const createManager = () => {
    const manager = Object.create(WindowManager.prototype) as any;
    manager.emitter = new Emittery();
    manager._unifiedPageControl = new UnifiedPageControlTracker();
    manager.queryAll = () => [];
    manager.queryOne = () => undefined;
    manager.onMainViewScenePathChangeHandler = () => undefined;
    return manager;
};

const registerAppKind = (kind: string) => {
    const registered = (WindowManager as any).registered;
    const previous = registered.get(kind);
    registered.set(kind, {});
    return () => {
        if (previous) registered.set(kind, previous);
        else registered.delete(kind);
    };
};

const flushEvents = () => new Promise(resolve => setTimeout(resolve, 0));

afterEach(() => {
    vi.useRealTimers();
});

describe("unified page control", () => {
    it("validates optional relative page scale bounds without adding defaults", () => {
        expect(normalizePageScaleRange(undefined)).toBeUndefined();
        expect(normalizePageScaleRange({ minScale: 0.25 })).toEqual({ minScale: 0.25 });
        expect(normalizePageScaleRange({ maxScale: 8 })).toEqual({ maxScale: 8 });
        expect(() => normalizePageScaleRange({ minScale: 0 })).toThrow("minScale");
        expect(() => normalizePageScaleRange({ maxScale: Number.POSITIVE_INFINITY })).toThrow(
            "maxScale"
        );
        expect(() => normalizePageScaleRange({ minScale: 2, maxScale: 1 })).toThrow(
            "must not exceed"
        );
    });

    it("supports target and the deprecated appId alias, then falls back to mainView", () => {
        const manager = createManager();
        Object.defineProperty(manager, "focused", {
            configurable: true,
            value: "Slide-focused",
        });

        expect(manager.resolveUnifiedPageTarget({ target: "Slide-explicit" })).toBe(
            "Slide-explicit"
        );
        expect(manager.resolveUnifiedPageTarget({})).toBe("Slide-focused");
        Object.defineProperty(manager, "focused", { configurable: true, value: undefined });
        expect(manager.resolveUnifiedPageTarget({})).toBe("mainView");
        expect(manager.resolveUnifiedPageTarget({ target: "" })).toBeUndefined();
        expect(manager.resolveUnifiedPageTarget({ appId: "Slide-legacy" })).toBe("Slide-legacy");
        expect(
            manager.resolveUnifiedPageTarget({
                target: "Slide-explicit",
                appId: "Slide-legacy",
            })
        ).toBeUndefined();
    });

    it("rejects command-only fields from getPageState", async () => {
        const manager = createManager();

        await expect(manager.getPageState({ page: 1 } as any)).rejects.toThrow(
            "invalid page state options"
        );
    });

    it("routes setEditorMode to the explicit or focused Quill app", async () => {
        const manager = createManager();
        const createQuill = () => ({
            kind: "Quill",
            isSetup: true,
            isWritable: true,
            view: {},
            appResult: { viewport: { setInputMode: vi.fn(() => true) } },
        });
        const focused = createQuill();
        const explicit = createQuill();
        manager.queryOne = (id: string) => ({ focused, explicit }[id]);
        Object.defineProperty(manager, "focused", { value: "focused" });
        const onPageChange = vi.fn();
        manager.emitter.on("unifiedPageStateChange", onPageChange);

        await expect(
            manager.dispatchDocsEvent("setEditorMode", { target: "explicit", mode: "annotation" })
        ).resolves.toEqual({ accepted: true });
        expect(explicit.appResult.viewport.setInputMode).toHaveBeenCalledWith("annotation");
        expect(focused.appResult.viewport.setInputMode).not.toHaveBeenCalled();

        await expect(manager.dispatchDocsEvent("setEditorMode", { mode: "editor" })).resolves.toEqual({
            accepted: true,
        });
        expect(focused.appResult.viewport.setInputMode).toHaveBeenCalledWith("edit");
        expect(onPageChange).not.toHaveBeenCalled();
    });

    it("validates setEditorMode and reports unavailable or unsupported Quill targets", async () => {
        const manager = createManager();
        const setInputMode = vi.fn(() => true);
        const ready = {
            kind: "Quill",
            isSetup: true,
            isWritable: true,
            view: {},
            appResult: { viewport: { setInputMode } },
        };
        const apps: Record<string, unknown> = {
            readonly: { ...ready, isWritable: false },
            legacy: { ...ready, view: undefined },
            oldRuntime: { ...ready, appResult: {} },
            destroyed: { ...ready, isDestroyed: true },
            other: { kind: "Slide" },
        };
        manager.queryOne = (id: string) => apps[id];
        Object.defineProperty(manager, "focused", { value: undefined });
        Object.defineProperty(manager, "apps", { value: { lazy: { kind: "Quill" } } });

        for (const [options, reason] of [
            [{}, "invalidOptions"],
            [{ mode: "edit" }, "invalidOptions"],
            [{ mode: "annotation" }, "eventNotSupported"],
            [{ target: "other", mode: "annotation" }, "eventNotSupported"],
            [{ target: "oldRuntime", mode: "editor" }, "eventNotSupported"],
            [{ target: "missing", mode: "annotation" }, "targetNotFound"],
            [{ target: "lazy", mode: "annotation" }, "stateUnavailable"],
            [{ target: "destroyed", mode: "annotation" }, "stateUnavailable"],
            [{ target: "readonly", mode: "annotation" }, "notWritable"],
            [{ target: "legacy", mode: "annotation" }, "eventNotSupported"],
        ]) {
            await expect(manager.dispatchDocsEvent("setEditorMode", options)).resolves.toMatchObject({
                accepted: false,
                reason,
            });
        }
        expect(setInputMode).not.toHaveBeenCalled();
        await expect(
            manager.dispatchDocsEvent("setEditorMode", { target: "legacy", mode: "editor" })
        ).resolves.toEqual({ accepted: true });
        expect(setInputMode).toHaveBeenCalledWith("edit");
    });

    it("preserves Quill empty-document rejection and accepts returning to editing", async () => {
        const manager = createManager();
        let hasText = false;
        const setInputMode = vi.fn((mode: string) => mode === "edit" || hasText);
        const app = {
            kind: "Quill", isSetup: true, isWritable: true, view: {},
            appResult: { viewport: { setInputMode } },
        };
        manager.queryOne = id => id === "focused" ? app : undefined;
        Object.defineProperty(manager, "focused", { value: "focused" });
        const onPageChange = vi.fn();
        manager.emitter.on("unifiedPageStateChange", onPageChange);
        await expect(manager.dispatchDocsEvent("setEditorMode", { mode: "annotation" }))
            .resolves.toMatchObject({ accepted: false, reason: "commandFailed" });
        await expect(manager.dispatchDocsEvent("setEditorMode", { mode: "editor" }))
            .resolves.toEqual({ accepted: true });
        hasText = true;
        await expect(manager.dispatchDocsEvent("setEditorMode", { mode: "annotation" }))
            .resolves.toEqual({ accepted: true });
        expect(setInputMode.mock.calls.map(args => args[0])).toEqual(["annotation", "edit", "annotation"]);
        expect(onPageChange).not.toHaveBeenCalled();
    });

    it("reuses the existing DocsViewer controls in dispatchDocsEvent", async () => {
        const restore = registerAppKind("DocsViewer");
        const manager = createManager();
        const footer = document.createElement("div");
        const next = document.createElement("button");
        next.className = "btn-page-next";
        const input = document.createElement("input");
        input.className = "page-number-input";
        footer.append(next, input);
        const nextClick = vi.fn();
        const inputChange = vi.fn();
        next.addEventListener("click", nextClick);
        input.addEventListener("change", inputChange);
        const app: any = {
            id: "DocsViewer-existing",
            kind: "DocsViewer",
            appEmitter: new Emittery(),
            box: { $footer: footer },
            pageState: { index: 0, length: 1 },
            getContentPageState: () => ({ index: 0, length: 3 }),
            view: { focusSceneIndex: 0, focusScenePath: "/DocsViewer/1" },
            getFullScenePath: () => "/DocsViewer/1",
        };
        manager.queryOne = () => app;
        Object.defineProperty(manager, "canOperate", { value: true });

        try {
            await expect(
                manager.dispatchDocsEvent("nextPage", { target: app.id })
            ).resolves.toEqual({ accepted: true });
            expect(nextClick).toHaveBeenCalledOnce();
            await expect(
                manager.dispatchDocsEvent("jumpToPage", { target: app.id, page: 3 })
            ).resolves.toEqual({ accepted: true });
            expect(input.value).toBe("3");
            expect(inputChange).toHaveBeenCalledOnce();
            await expect(
                manager.dispatchDocsEvent("scalePage", { target: app.id, scale: 2 })
            ).resolves.toEqual({
                accepted: false,
                reason: "eventNotSupported",
                message: "DocsViewer does not support scalePage",
            });
            await expect(manager.getPageState({ target: app.id })).resolves.toEqual({
                target: "DocsViewer",
                appId: app.id,
                page: 1,
                pageCount: 3,
            });
        } finally {
            restore();
        }
    });

    it("uses DocsViewer content pages instead of its single whiteboard scene", async () => {
        const restore = registerAppKind("DocsViewer");
        const manager = createManager();
        const footer = document.createElement("div");
        const next = document.createElement("button");
        next.className = "btn-page-next";
        footer.append(next);
        const nextClick = vi.fn();
        next.addEventListener("click", nextClick);
        const app: any = {
            id: "DocsViewer-static-images",
            kind: "DocsViewer",
            appEmitter: new Emittery(),
            box: { $footer: footer },
            pageState: { index: 0, length: 1 },
            getContentPageState: () => ({ index: 0, length: 2 }),
            view: { focusSceneIndex: 0, focusScenePath: "/DocsViewer/1" },
            getFullScenePath: () => "/DocsViewer/1",
        };
        manager.queryOne = () => app;
        Object.defineProperty(manager, "canOperate", { value: true });

        try {
            await expect(manager.getPageState({ target: app.id })).resolves.toEqual({
                target: "DocsViewer",
                appId: app.id,
                page: 1,
                pageCount: 2,
            });
            await expect(
                manager.dispatchDocsEvent("nextPage", { target: app.id })
            ).resolves.toEqual({ accepted: true });
            expect(nextClick).toHaveBeenCalledOnce();
        } finally {
            restore();
        }
    });

    it("accepts DocsViewer content page two even when its View remains on scene zero", async () => {
        const restore = registerAppKind("DocsViewer");
        const manager = createManager();
        const footer = document.createElement("div");
        const previous = document.createElement("button");
        previous.className = "btn-page-back";
        footer.append(previous);
        const previousClick = vi.fn();
        previous.addEventListener("click", previousClick);
        const app: any = {
            id: "DocsViewer-scrolled",
            kind: "DocsViewer",
            appEmitter: new Emittery(),
            box: { $footer: footer },
            pageState: { index: 0, length: 1 },
            getContentPageState: () => ({ index: 1, length: 2 }),
            view: { focusSceneIndex: 0, focusScenePath: "/DocsViewer/1" },
            getFullScenePath: () => "/DocsViewer/1",
        };
        manager.queryOne = () => app;
        Object.defineProperty(manager, "canOperate", { value: true });

        try {
            await expect(manager.getPageState({ target: app.id })).resolves.toMatchObject({
                page: 2,
                pageCount: 2,
            });
            await expect(
                manager.dispatchDocsEvent("prevPage", { target: app.id })
            ).resolves.toEqual({ accepted: true });
            expect(previousClick).toHaveBeenCalledOnce();
        } finally {
            restore();
        }
    });

    it("rejects DocsViewer commands when its runtime was torn down", async () => {
        const restore = registerAppKind("DocsViewer");
        const manager = createManager();
        const footer = document.createElement("div");
        const next = document.createElement("button");
        next.className = "btn-page-next";
        footer.append(next);
        const app: any = {
            id: "DocsViewer-suspended",
            kind: "DocsViewer",
            isSetup: false,
            isDestroyed: false,
            appEmitter: new Emittery(),
            box: { $footer: footer },
            pageState: { index: 0, length: 1 },
            getContentPageState: () => ({ index: 0, length: 2 }),
        };
        manager.queryOne = () => app;
        Object.defineProperty(manager, "canOperate", { value: true });

        try {
            await expect(manager.getPageState({ target: app.id })).rejects.toThrow(
                "page state unavailable"
            );
            await expect(
                manager.dispatchDocsEvent("nextPage", { target: app.id })
            ).resolves.toMatchObject({ accepted: false, reason: "stateUnavailable" });
        } finally {
            restore();
        }
    });

    it("requires a real DocsViewer control and applies page bounds to step aliases", async () => {
        const restore = registerAppKind("DocsViewer");
        const manager = createManager();
        const footer = document.createElement("div");
        const app: any = {
            id: "DocsViewer-controls",
            kind: "DocsViewer",
            isSetup: true,
            isDestroyed: false,
            appEmitter: new Emittery(),
            box: { $footer: footer },
            pageState: { index: 0, length: 1 },
            getContentPageState: () => ({ index: 0, length: 2 }),
        };
        manager.queryOne = () => app;
        Object.defineProperty(manager, "canOperate", { value: true });

        try {
            await expect(
                manager.dispatchDocsEvent("nextPage", { target: app.id })
            ).resolves.toMatchObject({ accepted: false, reason: "stateUnavailable" });
            await expect(
                manager.dispatchDocsEvent("prevStep", { target: app.id })
            ).resolves.toMatchObject({ accepted: false, reason: "outOfRange" });
        } finally {
            restore();
        }
    });

    it("rejects DocsViewer scalePage before requiring page state or controls", async () => {
        const restore = registerAppKind("DocsViewer");
        const manager = createManager();
        manager.queryOne = () => ({ id: "DocsViewer-loading", kind: "DocsViewer" });
        Object.defineProperty(manager, "canOperate", { value: false });

        try {
            await expect(
                manager.dispatchDocsEvent("scalePage", {
                    target: "DocsViewer-loading",
                    scale: 2,
                })
            ).resolves.toEqual({
                accepted: false,
                reason: "eventNotSupported",
                message: "DocsViewer does not support scalePage",
            });
        } finally {
            restore();
        }
    });

    it("scales mainView through moveCamera and reports the actual relative scale", async () => {
        const manager = createManager();
        const listener = vi.fn();
        let relativeScale = 1;
        manager.appManager = {
            mainViewProxy: {
                view: { focusSceneIndex: 0, focusScenePath: "/1" },
                toLocalScale: (scale: number) => scale * 2,
                getRelativeScale: () => relativeScale,
            },
            sceneState: { scenes: [{ name: "1" }] },
        };
        manager._pageState = { toObject: () => ({ index: 0, length: 1 }) };
        Object.defineProperty(manager, "canOperate", { value: true });
        manager.moveCamera = vi.fn(({ scale }: { scale: number }) => {
            relativeScale = scale / 2;
        });
        manager.emitter.on("unifiedPageStateChange", listener);

        await expect(
            manager.dispatchDocsEvent("scalePage", { target: "mainView", scale: 1.5 })
        ).resolves.toEqual({ accepted: true });
        expect(manager.moveCamera).toHaveBeenCalledWith({
            scale: 3,
            animationMode: "immediately",
        });
        expect(listener).not.toHaveBeenCalled();

        await manager.emitter.emit("cameraStateChange", {} as any);
        expect(listener).toHaveBeenCalledWith({
            target: "mainView",
            page: 1,
            pageCount: 1,
            scale: 1.5,
            status: "success",
            changeType: "scale",
            mainView: 1,
        });
        await expect(manager.getPageState({ target: "mainView" })).resolves.toMatchObject({
            scale: 1.5,
        });
    });

    it("does not clamp Slide scale and applies only configured business bounds", async () => {
        const restore = registerAppKind("Slide");
        const manager = createManager();
        const listener = vi.fn();
        let actualScale = 1;
        let scaleListener: ((scale: number) => void) | undefined;
        const scaleView = vi.fn((scale: number) => {
            actualScale = scale;
            scaleListener?.(scale);
        });
        const app: any = {
            id: "Slide-scale",
            kind: "Slide",
            appEmitter: new Emittery(),
            box: {},
            view: { focusScenePath: "/Slide/1" },
            appResult: {
                position: () => [1, 2],
                controller: () => ({ ready: true }),
                slide: () => ({
                    isLoading: false,
                    isAnimating: false,
                    slideState: { currentSlideIndex: 1 },
                    on: vi.fn(),
                    off: vi.fn(),
                }),
                getViewScale: () => actualScale,
                onScaleChanged: (callback: (scale: number) => void) => {
                    scaleListener = callback;
                    return () => (scaleListener = undefined);
                },
                scaleView,
            },
        };
        manager.queryOne = () => app;
        Object.defineProperty(manager, "canOperate", { value: true });
        manager.emitter.on("unifiedPageStateChange", listener);

        try {
            await expect(
                manager.dispatchDocsEvent("scalePage", { target: app.id, scale: 5 })
            ).resolves.toEqual({ accepted: true });
            expect(scaleView).toHaveBeenCalledWith(5);
            expect(listener).toHaveBeenCalledWith({
                target: "Slide",
                appId: app.id,
                page: 1,
                pageCount: 2,
                scale: 5,
                status: "success",
                changeType: "scale",
            });

            manager._pageScaleRange = { minScale: 0.5, maxScale: 2 };
            await expect(
                manager.dispatchDocsEvent("scalePage", { target: app.id, scale: 3 })
            ).resolves.toMatchObject({ accepted: false });
            expect(scaleView).toHaveBeenCalledTimes(1);
        } finally {
            restore();
        }
    });

    it("observes mainView state without dispatching a command first", async () => {
        const manager = createManager();
        const listener = vi.fn();
        manager.ensureUnifiedPageStateListeners();
        manager.emitter.on("unifiedPageStateChange", listener);
        manager.appManager = {
            mainViewProxy: { view: { focusSceneIndex: 1, focusScenePath: "/2" } },
            sceneState: { scenes: [{ name: "1" }, { name: "2" }, { name: "3" }] },
        };

        await manager.emitter.emit("pageStateChange", { index: 1, length: 3 });

        expect(listener).toHaveBeenCalledWith({
            target: "mainView",
            page: 2,
            pageCount: 3,
            status: "success",
            mainView: 2,
        });
    });

    it("reads live mainView state without suppressing the next source event", async () => {
        const manager = createManager();
        const listener = vi.fn();
        manager.appManager = {
            mainViewProxy: { view: { focusSceneIndex: 1, focusScenePath: "/2" } },
            sceneState: { scenes: [{ name: "1" }, { name: "2" }] },
        };
        manager._pageState = { toObject: () => ({ index: 1, length: 2 }) };
        manager.ensureUnifiedPageStateListeners();
        manager.emitter.on("unifiedPageStateChange", listener);

        await expect(manager.getPageState({ target: "mainView" })).resolves.toEqual({
            target: "mainView",
            page: 2,
            pageCount: 2,
        });
        await manager.emitter.emit("pageStateChange", { index: 1, length: 2 });

        expect(listener).toHaveBeenCalledOnce();
    });

    it("rejects a mainView jump to the current page", async () => {
        const manager = createManager();
        manager.appManager = {
            mainViewProxy: { view: { focusSceneIndex: 0, focusScenePath: "/1" } },
            sceneState: { scenes: [{ name: "1" }, { name: "2" }] },
        };
        manager._pageState = { toObject: () => ({ index: 0, length: 2 }) };
        Object.defineProperty(manager, "canOperate", { value: true });
        manager.jumpPage = vi.fn();

        await expect(
            manager.dispatchDocsEvent("jumpToPage", { target: "mainView", page: 1 })
        ).resolves.toMatchObject({ accepted: false });
        expect(manager.jumpPage).not.toHaveBeenCalled();
    });

    it("accepts a mainView command before its asynchronous page change completes", async () => {
        const manager = createManager();
        let resolveCommand!: (value: boolean) => void;
        manager.appManager = {
            mainViewProxy: { view: { focusSceneIndex: 0, focusScenePath: "/1" } },
            sceneState: { scenes: [{ name: "1" }, { name: "2" }] },
        };
        manager._pageState = { toObject: () => ({ index: 0, length: 2 }) };
        Object.defineProperty(manager, "canOperate", { value: true });
        manager.nextPage = vi.fn(
            () => new Promise<boolean>(resolve => (resolveCommand = resolve))
        );

        await expect(
            manager.dispatchDocsEvent("nextPage", { target: "mainView" })
        ).resolves.toEqual({ accepted: true });
        expect(manager.nextPage).toHaveBeenCalledOnce();
        resolveCommand(true);
    });

    it("validates mainView boundaries, writability, and 1-based jump pages", async () => {
        const firstPage = createManager();
        firstPage.appManager = {
            mainViewProxy: { view: { focusSceneIndex: 0, focusScenePath: "/1" } },
            sceneState: { scenes: [{ name: "1" }, { name: "2" }, { name: "3" }] },
        };
        firstPage._pageState = { toObject: () => ({ index: 0, length: 3 }) };
        Object.defineProperty(firstPage, "canOperate", { value: true });
        firstPage.prevPage = vi.fn();
        firstPage.jumpPage = vi.fn(() => Promise.resolve(true));

        await expect(
            firstPage.dispatchDocsEvent("prevPage", { target: "mainView" })
        ).resolves.toMatchObject({ accepted: false });
        expect(firstPage.prevPage).not.toHaveBeenCalled();
        await expect(
            firstPage.dispatchDocsEvent("jumpToPage", { target: "mainView", page: 3 })
        ).resolves.toEqual({ accepted: true });
        expect(firstPage.jumpPage).toHaveBeenCalledWith(2);

        const readonly = createManager();
        readonly.appManager = firstPage.appManager;
        readonly._pageState = firstPage._pageState;
        Object.defineProperty(readonly, "canOperate", { value: false });
        readonly.nextPage = vi.fn();
        await expect(
            readonly.dispatchDocsEvent("nextPage", { target: "mainView" })
        ).resolves.toMatchObject({ accepted: false });
        expect(readonly.nextPage).not.toHaveBeenCalled();
    });

    it("reports a mainView pageCount change", async () => {
        vi.useFakeTimers();
        const manager = createManager();
        const listener = vi.fn();
        const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
        manager._roomLogger = logger;
        manager.appManager = {
            mainViewProxy: { view: { focusSceneIndex: 0, focusScenePath: "/1" } },
            sceneState: { scenes: [{ name: "1" }, { name: "2" }] },
        };
        manager.ensureUnifiedPageStateListeners();
        manager.emitter.on("unifiedPageStateChange", listener);

        await manager.emitter.emit("pageStateChange", { index: 0, length: 1 });
        await manager.emitter.emit("pageStateChange", { index: 0, length: 2 });
        await manager.emitter.emit("pageStateChange", { index: 0, length: 2 });

        expect(listener).toHaveBeenLastCalledWith({
            target: "mainView",
            page: 1,
            pageCount: 2,
            status: "success",
            mainView: 1,
        });
        expect(logger.info).not.toHaveBeenCalled();
        vi.advanceTimersByTime(300);
        expect(logger.info).toHaveBeenCalledOnce();
        expect(logger.info).toHaveBeenLastCalledWith(
            `[WindowManager]: unifiedPageStateChange success ${JSON.stringify({
                target: "mainView",
                page: 1,
                pageCount: 2,
                status: "success",
                mainView: 1,
            })}`
        );
    });

    it("keeps mainView addPage append and after-current semantics", async () => {
        const manager = createManager();
        const putScenes = vi.fn();
        Object.defineProperty(manager, "displayer", { value: { putScenes } });
        manager.appManager = {};
        Object.defineProperty(manager, "mainViewSceneIndex", { value: 1 });

        await manager.addPage();
        await manager.addPage({ after: true, scene: { name: "inserted" } });

        expect(putScenes).toHaveBeenNthCalledWith(1, "/", [{}]);
        expect(putScenes).toHaveBeenNthCalledWith(2, "/", [{ name: "inserted" }], 2);
    });

    it("installs the Slide render listener after delayed app setup", async () => {
        const manager = createManager();
        const slide = { on: vi.fn(), off: vi.fn() };
        const app: any = {
            id: "Slide-delayed",
            kind: "Slide",
            appEmitter: new Emittery(),
            appResult: undefined,
        };
        manager.queryOne = () => app;
        manager.ensureUnifiedPageStateListeners();
        manager.ensureUnifiedAppObserver(app.id, "Slide");

        app.appResult = { slide: () => slide };
        await manager.emitter.emit("onAppSetup", app.id);

        expect(slide.on).toHaveBeenCalledWith("renderEnd", expect.any(Function));
        expect(slide.on).toHaveBeenCalledTimes(1);
    });

    it("reinstalls the Slide observer after reconnect rebuilds AppProxy", async () => {
        const manager = createManager();
        const appId = "Slide-reconnected";
        const oldSlide = { on: vi.fn(), off: vi.fn() };
        let app: any = {
            id: appId,
            kind: "Slide",
            appEmitter: new Emittery(),
            appResult: { slide: () => oldSlide },
        };
        manager.queryOne = () => app;
        manager.ensureUnifiedPageStateListeners();
        manager.ensureUnifiedAppObserver(appId, "Slide");

        await app.appEmitter.emit("destroy", {});
        const newSlide = { on: vi.fn(), off: vi.fn() };
        app = {
            id: appId,
            kind: "Slide",
            appEmitter: new Emittery(),
            appResult: { slide: () => newSlide },
        };
        await manager.emitter.emit("onAppSetup", appId);

        expect(oldSlide.off).toHaveBeenCalledWith("renderEnd", expect.any(Function));
        expect(newSlide.on).toHaveBeenCalledWith("renderEnd", expect.any(Function));
    });

    it("reports renderEnd mismatch and later scenePath agreement", async () => {
        const manager = createManager();
        const listener = vi.fn();
        let renderEnd!: (page: number) => void;
        const app: any = {
            id: "Slide-render-first",
            kind: "Slide",
            appEmitter: new Emittery(),
            view: { focusSceneIndex: 0, focusScenePath: "/Slide/1" },
            appResult: {
                position: () => [2, 3],
                slide: () => ({
                    on: (event: string, callback: (page: number) => void) => {
                        if (event === "renderEnd") renderEnd = callback;
                    },
                    off: vi.fn(),
                }),
            },
        };
        manager.queryOne = () => app;
        manager.ensureUnifiedPageStateListeners();
        manager.ensureUnifiedAppObserver(app.id, "Slide");
        manager.emitter.on("unifiedPageStateChange", listener);

        renderEnd(2);
        await flushEvents();
        expect(listener).toHaveBeenLastCalledWith({
            target: "Slide",
            appId: app.id,
            page: 2,
            pageCount: 3,
            status: "pending",
            view: 1,
            slide: 2,
        });

        app.view.focusSceneIndex = 1;
        app.view.focusScenePath = "/Slide/2";
        await manager.emitter.emit("onAppScenePathChange", { appId: app.id, view: app.view });
        await flushEvents();

        expect(listener).toHaveBeenLastCalledWith({
            target: "Slide",
            appId: app.id,
            page: 2,
            pageCount: 3,
            status: "success",
            view: 2,
            slide: 2,
        });
        expect(listener).toHaveBeenCalledTimes(2);
    });

    it("reports scenePath mismatch and later renderEnd agreement", async () => {
        const manager = createManager();
        const listener = vi.fn();
        let renderEnd!: (page: number) => void;
        const slide = {
            isLoading: false,
            slideState: { currentSlideIndex: 1 },
            on: (event: string, callback: (page: number) => void) => {
                if (event === "renderEnd") renderEnd = callback;
            },
            off: vi.fn(),
        };
        const app: any = {
            id: "Slide-scene-first",
            kind: "Slide",
            appEmitter: new Emittery(),
            view: { focusSceneIndex: 1, focusScenePath: "/Slide/2" },
            appResult: {
                position: () => [2, 3],
                controller: () => ({ ready: true }),
                slide: () => slide,
            },
        };
        manager.queryOne = () => app;
        manager.ensureUnifiedPageStateListeners();
        manager.ensureUnifiedAppObserver(app.id, "Slide");
        manager.emitter.on("unifiedPageStateChange", listener);

        await manager.emitter.emit("onAppScenePathChange", { appId: app.id, view: app.view });
        await flushEvents();
        expect(listener).toHaveBeenLastCalledWith({
            target: "Slide",
            appId: app.id,
            page: 1,
            pageCount: 3,
            status: "pending",
            view: 2,
            slide: 1,
        });

        renderEnd(2);
        await flushEvents();
        expect(listener).toHaveBeenLastCalledWith({
            target: "Slide",
            appId: app.id,
            page: 2,
            pageCount: 3,
            status: "success",
            view: 2,
            slide: 2,
        });
    });

    it("initializes Slide render state when a late-ready scenePath event arrives", async () => {
        const manager = createManager();
        const listener = vi.fn();
        let ready = false;
        const slide = {
            isLoading: true,
            slideState: { currentSlideIndex: 1 },
            on: vi.fn(),
            off: vi.fn(),
        };
        const app: any = {
            id: "Slide-late-ready",
            kind: "Slide",
            appEmitter: new Emittery(),
            view: { focusSceneIndex: 0, focusScenePath: "/Slide/1" },
            appResult: {
                position: () => [1, 2],
                controller: () => ({ ready }),
                slide: () => slide,
            },
        };
        manager.queryOne = () => app;
        manager.ensureUnifiedPageStateListeners();
        manager.ensureUnifiedAppObserver(app.id, "Slide");
        manager.emitter.on("unifiedPageStateChange", listener);

        await manager.emitter.emit("onAppScenePathChange", { appId: app.id, view: app.view });
        await flushEvents();
        expect(listener).not.toHaveBeenCalled();

        ready = true;
        slide.isLoading = false;
        await manager.emitter.emit("onAppScenePathChange", { appId: app.id, view: app.view });
        await flushEvents();
        expect(listener).toHaveBeenCalledWith({
            target: "Slide",
            appId: app.id,
            page: 1,
            pageCount: 2,
            status: "success",
            view: 1,
            slide: 1,
        });
    });

    it("reads live Slide position even when rendering is not confirmed", async () => {
        const manager = createManager();
        const app: any = {
            id: "Slide-unconfirmed",
            kind: "Slide",
            appEmitter: new Emittery(),
            view: { focusSceneIndex: 0, focusScenePath: "/Slide/1" },
            appResult: {
                position: () => [2, 3],
                controller: () => ({ ready: false }),
                slide: () => ({ isLoading: true, on: vi.fn(), off: vi.fn() }),
            },
        };
        manager.queryOne = () => app;

        await expect(manager.getPageState({ target: app.id })).resolves.toEqual({
            target: "Slide",
            appId: app.id,
            page: 2,
            pageCount: 3,
        });
    });

    it("rejects Slide step commands at deck boundaries", async () => {
        const restore = registerAppKind("Slide");
        try {
            for (const scenario of [
                { event: "prevStep" as const, page: 1, method: "hasPrevStep" },
                { event: "nextStep" as const, page: 2, method: "hasNextStep" },
            ]) {
                const manager = createManager();
                const command = vi.fn(() => true);
                const hasStep = vi.fn(() => false);
                const slide: any = {
                    isLoading: false,
                    isAnimating: false,
                    slideState: { currentSlideIndex: scenario.page },
                    on: vi.fn(),
                    off: vi.fn(),
                    [scenario.method]: hasStep,
                };
                const app: any = {
                    id: `Slide-boundary-${scenario.event}`,
                    kind: "Slide",
                    appEmitter: new Emittery(),
                    box: {},
                    view: { focusScenePath: `/Slide/${scenario.page}` },
                    appResult: {
                        position: () => [scenario.page, 2],
                        controller: () => ({ ready: true }),
                        slide: () => slide,
                        [scenario.event]: command,
                    },
                };
                manager.queryOne = () => app;
                Object.defineProperty(manager, "canOperate", { value: true });

                await expect(
                    manager.dispatchDocsEvent(scenario.event, { target: app.id })
                ).resolves.toMatchObject({ accepted: false });
                expect(hasStep).toHaveBeenCalledOnce();
                expect(command).not.toHaveBeenCalled();
            }
        } finally {
            restore();
        }
    });

    it.each(["prevStep", "nextStep", "prevPage", "nextPage", "jumpToPage", "scalePage"] as const)(
        "dispatches Slide %s while isAnimating remains true and still rejects loading",
        async event => {
            const restore = registerAppKind("Slide");
            const manager = createManager();
            const command = vi.fn(() => true);
            const slide = {
                isLoading: false,
                isAnimating: true,
                slideState: { currentSlideIndex: 2 },
                hasPrevStep: () => true,
                hasNextStep: () => true,
                on: vi.fn(),
                off: vi.fn(),
            };
            const app: any = {
                id: "Slide-animating",
                kind: "Slide",
                appEmitter: new Emittery(),
                box: {},
                view: { focusScenePath: "/Slide/2" },
                appResult: {
                    position: () => [2, 3],
                    controller: () => ({ ready: true }),
                    slide: () => slide,
                    [event === "scalePage" ? "scaleView" : event]: command,
                },
            };
            manager.queryOne = () => app;
            Object.defineProperty(manager, "canOperate", { value: true });
            const options = {
                target: app.id,
                ...(event === "jumpToPage" ? { page: 3 } : {}),
                ...(event === "scalePage" ? { scale: 1.5 } : {}),
            };

            try {
                await expect(manager.dispatchDocsEvent(event, options)).resolves.toEqual({
                    accepted: true,
                });
                expect(command).toHaveBeenCalledOnce();
                expect(slide.isAnimating).toBe(true);

                slide.isLoading = true;
                await expect(manager.dispatchDocsEvent(event, options)).resolves.toMatchObject({
                    accepted: false,
                    reason: "stateUnavailable",
                });
                expect(command).toHaveBeenCalledOnce();
            } finally {
                restore();
            }
        }
    );

    it("accepts an in-page Slide step without creating command state", async () => {
        const restore = registerAppKind("Slide");
        const manager = createManager();
        const nextStep = vi.fn(() => true);
        const slide = {
            isLoading: false,
            isAnimating: false,
            slideState: { currentSlideIndex: 1 },
            hasNextStep: () => true,
            on: vi.fn(),
            off: vi.fn(),
        };
        const app: any = {
            id: "Slide-step",
            kind: "Slide",
            appEmitter: new Emittery(),
            box: {},
            view: { focusScenePath: "/Slide/1" },
            appResult: {
                position: () => [1, 2],
                controller: () => ({ ready: true }),
                slide: () => slide,
                nextStep,
            },
        };
        manager.queryOne = () => app;
        Object.defineProperty(manager, "canOperate", { value: true });

        try {
            await expect(
                manager.dispatchDocsEvent("nextStep", { target: app.id })
            ).resolves.toEqual({ accepted: true });
            expect(nextStep).toHaveBeenCalledOnce();
            expect(slide.on).toHaveBeenCalledTimes(1);
            expect(slide.on).toHaveBeenCalledWith("renderEnd", expect.any(Function));
        } finally {
            restore();
        }
    });

    it("passes a 1-based jump page to Slide", async () => {
        const restore = registerAppKind("Slide");
        const manager = createManager();
        const jumpToPage = vi.fn(() => true);
        const app: any = {
            id: "custom-slide-id",
            kind: "Slide",
            appEmitter: new Emittery(),
            box: {},
            view: { focusScenePath: "/Slide/1" },
            appResult: {
                position: () => [1, 3],
                controller: () => ({ ready: true }),
                slide: () => ({
                    isLoading: false,
                    isAnimating: false,
                    slideState: { currentSlideIndex: 1 },
                    on: vi.fn(),
                    off: vi.fn(),
                }),
                jumpToPage,
            },
        };
        manager.queryOne = () => app;
        Object.defineProperty(manager, "canOperate", { value: true });

        try {
            await expect(
                manager.dispatchDocsEvent("jumpToPage", { target: app.id, page: 3 })
            ).resolves.toEqual({ accepted: true });
            expect(jumpToPage).toHaveBeenCalledWith(3);
        } finally {
            restore();
        }
    });

    it("routes an omitted target to the focused Slide and rejects an unknown target", async () => {
        const restore = registerAppKind("Slide");
        const manager = createManager();
        const nextPage = vi.fn(() => true);
        const app: any = {
            id: "focused-slide",
            kind: "Slide",
            appEmitter: new Emittery(),
            box: {},
            view: { focusScenePath: "/Slide/1" },
            appResult: {
                position: () => [1, 2],
                controller: () => ({ ready: true }),
                slide: () => ({
                    isLoading: false,
                    isAnimating: false,
                    slideState: { currentSlideIndex: 1 },
                    on: vi.fn(),
                    off: vi.fn(),
                }),
                nextPage,
            },
        };
        Object.defineProperty(manager, "focused", { value: app.id });
        manager.queryOne = (appId: string) => (appId === app.id ? app : undefined);
        Object.defineProperty(manager, "canOperate", { value: true });

        try {
            await expect(manager.dispatchDocsEvent("nextPage")).resolves.toEqual({ accepted: true });
            expect(nextPage).toHaveBeenCalledOnce();
            await expect(
                manager.dispatchDocsEvent("nextPage", { target: "missing-app" })
            ).resolves.toMatchObject({ accepted: false });
            expect(nextPage).toHaveBeenCalledOnce();
        } finally {
            restore();
        }
    });

    it("supports Slide page commands and rejects an app before setup", async () => {
        const restore = registerAppKind("Slide");
        const manager = createManager();
        const prevPage = vi.fn(() => true);
        const nextPage = vi.fn(() => true);
        const app: any = {
            id: "Slide-pages",
            kind: "Slide",
            appEmitter: new Emittery(),
            box: {},
            view: { focusScenePath: "/Slide/2" },
            appResult: {
                position: () => [2, 3],
                controller: () => ({ ready: true }),
                slide: () => ({
                    isLoading: false,
                    isAnimating: false,
                    slideState: { currentSlideIndex: 2 },
                    on: vi.fn(),
                    off: vi.fn(),
                }),
                prevPage,
                nextPage,
            },
        };
        manager.queryOne = () => app;
        Object.defineProperty(manager, "canOperate", { value: true });

        try {
            await expect(
                manager.dispatchDocsEvent("prevPage", { target: app.id })
            ).resolves.toEqual({ accepted: true });
            await expect(
                manager.dispatchDocsEvent("nextPage", { target: app.id })
            ).resolves.toEqual({ accepted: true });
            expect(prevPage).toHaveBeenCalledOnce();
            expect(nextPage).toHaveBeenCalledOnce();

            app.appResult = undefined;
            await expect(
                manager.dispatchDocsEvent("nextPage", { target: app.id })
            ).resolves.toMatchObject({ accepted: false });
            expect(nextPage).toHaveBeenCalledOnce();
        } finally {
            restore();
        }
    });

    it("does not infer a supported App kind from the appId prefix", async () => {
        const restore = registerAppKind("Slide");
        const manager = createManager();
        const nextPage = vi.fn(() => true);
        const app: any = {
            id: "Slide-not-a-slide",
            kind: "MediaPlayer",
            appEmitter: new Emittery(),
            box: {},
            appResult: { nextPage },
        };
        manager.queryOne = () => app;
        Object.defineProperty(manager, "canOperate", { value: true });

        try {
            await expect(
                manager.dispatchDocsEvent("nextPage", { target: app.id })
            ).resolves.toMatchObject({ accepted: false });
            await expect(manager.getPageState({ target: app.id })).rejects.toThrow(
                "page state unavailable"
            );
            expect(nextPage).not.toHaveBeenCalled();
        } finally {
            restore();
        }
    });

    it("uses Presentation controller state for query and callback", async () => {
        vi.useFakeTimers();
        const manager = createManager();
        const listener = vi.fn();
        const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
        manager._roomLogger = logger;
        let controllerState = { index: 1, length: 3 };
        let scenePath = "/Presentation/2";
        const app: any = {
            id: "Presentation-state",
            kind: "Presentation",
            appEmitter: new Emittery(),
            box: {},
            view: { focusScenePath: scenePath },
            getFullScenePath: () => scenePath,
            appResult: { pageState: () => controllerState },
        };
        manager.queryOne = () => app;
        manager.emitter.on("unifiedPageStateChange", listener);
        manager.ensureUnifiedAppObserver(app.id, "Presentation");

        await expect(manager.getPageState({ target: app.id })).resolves.toEqual({
            target: "Presentation",
            appId: app.id,
            page: 2,
            pageCount: 3,
        });

        controllerState = { index: 2, length: 3 };
        scenePath = "/Presentation/3";
        app.view.focusScenePath = scenePath;
        await app.appEmitter.emit("pageStateChange", { index: 0, length: 1 });
        await app.appEmitter.emit("pageStateChange", { index: 0, length: 1 });

        expect(listener).toHaveBeenCalledWith({
            target: "Presentation",
            appId: app.id,
            page: 3,
            pageCount: 3,
            status: "success",
            presentation: 3,
        });
        expect(logger.info).not.toHaveBeenCalled();
        vi.advanceTimersByTime(300);
        expect(logger.info).toHaveBeenCalledOnce();
        expect(logger.info).toHaveBeenCalledWith(
            `[WindowManager]: unifiedPageStateChange success ${JSON.stringify({
                target: "Presentation",
                appId: app.id,
                page: 3,
                pageCount: 3,
                status: "success",
                presentation: 3,
            })}`
        );
    });

    it("reports Presentation camera scale relative to its live origin scale", async () => {
        const restore = registerAppKind("Presentation");
        const manager = createManager();
        const listener = vi.fn();
        let cameraUpdated: (() => void) | undefined;
        const view: any = {
            focusScenePath: "/Presentation/1",
            camera: { scale: 2 },
            callbacks: {
                on: (event: string, callback: () => void) => {
                    if (event === "onCameraUpdated") cameraUpdated = callback;
                },
                off: vi.fn(),
            },
        };
        const moveCamera = vi.fn(({ scale }: { scale: number }) => {
            view.camera.scale = scale;
            cameraUpdated?.();
        });
        const app: any = {
            id: "Presentation-scale",
            kind: "Presentation",
            appEmitter: new Emittery(),
            box: {},
            view,
            getFullScenePath: () => "/Presentation/1",
            appResult: {
                pageState: () => ({ index: 0, length: 2 }),
                getOriginScale: () => 2,
                moveCamera,
            },
        };
        manager.queryOne = () => app;
        Object.defineProperty(manager, "canOperate", { value: true });
        manager.emitter.on("unifiedPageStateChange", listener);

        try {
            await expect(
                manager.dispatchDocsEvent("scalePage", { target: app.id, scale: 1.75 })
            ).resolves.toEqual({ accepted: true });
            expect(moveCamera).toHaveBeenCalledWith({
                centerX: 0,
                centerY: 0,
                scale: 3.5,
                animationMode: "immediately",
            });
            expect(listener).toHaveBeenCalledWith({
                target: "Presentation",
                appId: app.id,
                page: 1,
                pageCount: 2,
                scale: 1.75,
                status: "success",
                changeType: "scale",
            });
            await expect(manager.getPageState({ target: app.id })).resolves.toMatchObject({
                scale: 1.75,
            });
        } finally {
            restore();
        }
    });

    it("leaves Presentation page transitions to the page observer", async () => {
        const manager = createManager();
        const listener = vi.fn();
        let controllerState = { index: 0, length: 2 };
        let scenePath = "/Presentation/1";
        const view: any = {
            focusScenePath: scenePath,
            camera: { scale: 1 },
            callbacks: { on: vi.fn(), off: vi.fn() },
        };
        const app: any = {
            id: "Presentation-page-camera",
            kind: "Presentation",
            appEmitter: new Emittery(),
            box: {},
            view,
            getFullScenePath: () => scenePath,
            appResult: {
                pageState: () => controllerState,
                getOriginScale: () => 1,
            },
        };
        manager.queryOne = () => app;
        manager.emitter.on("unifiedPageStateChange", listener);

        manager.tryEmitUnifiedAppState(app.id, app.kind);
        await Promise.resolve();
        listener.mockClear();

        controllerState = { index: 1, length: 2 };
        scenePath = "/Presentation/2";
        view.focusScenePath = scenePath;
        view.camera.scale = 1;
        manager.tryEmitUnifiedAppScaleState(app.id, app.kind);
        view.camera.scale = 2;
        manager.tryEmitUnifiedAppScaleState(app.id, app.kind);

        expect(listener).not.toHaveBeenCalled();

        manager.tryEmitUnifiedAppState(app.id, app.kind);
        await Promise.resolve();
        expect(listener).toHaveBeenCalledOnce();
        expect(listener).toHaveBeenCalledWith({
            target: "Presentation",
            appId: app.id,
            page: 2,
            pageCount: 2,
            scale: 2,
            status: "success",
            presentation: 2,
        });
    });

    it("rejects Presentation commands until controller and View agree", async () => {
        const restore = registerAppKind("Presentation");
        const manager = createManager();
        const nextPage = vi.fn(() => true);
        const app: any = {
            id: "Presentation-unconfirmed",
            kind: "Presentation",
            appEmitter: new Emittery(),
            box: {},
            view: { focusScenePath: "/Presentation/1" },
            getFullScenePath: () => "/Presentation/2",
            appResult: {
                pageState: () => ({ index: 1, length: 3 }),
                nextPage,
            },
        };
        manager.queryOne = () => app;
        Object.defineProperty(manager, "canOperate", { value: true });

        try {
            await expect(
                manager.dispatchDocsEvent("nextPage", { target: app.id })
            ).resolves.toMatchObject({ accepted: false });
            expect(nextPage).not.toHaveBeenCalled();
        } finally {
            restore();
        }
    });

    it("does not map Presentation step commands to page commands in the unified API", async () => {
        const restore = registerAppKind("Presentation");
        const manager = createManager();
        const nextPage = vi.fn(() => true);
        const app: any = {
            id: "Presentation-no-step",
            kind: "Presentation",
            appEmitter: new Emittery(),
            box: {},
            view: { focusScenePath: "/Presentation/1" },
            getFullScenePath: () => "/Presentation/1",
            appResult: {
                pageState: () => ({ index: 0, length: 2 }),
                nextPage,
            },
        };
        manager.queryOne = () => app;
        Object.defineProperty(manager, "canOperate", { value: true });

        try {
            await expect(
                manager.dispatchDocsEvent("nextStep", { target: app.id })
            ).resolves.toMatchObject({ accepted: false });
            expect(nextPage).not.toHaveBeenCalled();
        } finally {
            restore();
        }
    });

    it("reports an asynchronous app command rejection", async () => {
        const restore = registerAppKind("Slide");
        const manager = createManager();
        const failure = vi.fn();
        const app: any = {
            id: "Slide-async-failure",
            kind: "Slide",
            appEmitter: new Emittery(),
            box: {},
            view: { focusScenePath: "/Slide/1" },
            appResult: {
                position: () => [1, 2],
                controller: () => ({ ready: true }),
                slide: () => ({
                    isLoading: false,
                    isAnimating: false,
                    slideState: { currentSlideIndex: 1 },
                    on: vi.fn(),
                    off: vi.fn(),
                }),
                nextPage: () => Promise.resolve(false),
            },
        };
        manager.queryOne = () => app;
        Object.defineProperty(manager, "canOperate", { value: true });
        manager.emitter.on("unifiedPageStateChange", failure);

        try {
            await expect(
                manager.dispatchDocsEvent("nextPage", { target: app.id })
            ).resolves.toEqual({ accepted: true });
            await flushEvents();
            expect(failure).toHaveBeenCalledWith({
                status: "failure",
                target: "Slide",
                appId: app.id,
                event: "nextPage",
                page: 2,
                pageCount: 2,
                reason: "commandFailed",
                message: undefined,
            });
        } finally {
            restore();
        }
    });

    it("observes Presentation async failure only in the unified API", async () => {
        const restore = registerAppKind("Presentation");
        const manager = createManager();
        const failure = vi.fn();
        const nextPage = vi.fn(() => true);
        const nextPageAsync = vi.fn(() => Promise.reject(new Error("scene path rejected")));
        const app: any = {
            id: "Presentation-async-failure",
            kind: "Presentation",
            appEmitter: new Emittery(),
            box: {},
            view: { focusScenePath: "/Presentation/1" },
            getFullScenePath: () => "/Presentation/1",
            appResult: {
                pageState: () => ({ index: 0, length: 2 }),
                nextPage,
                nextPageAsync,
            },
        };
        manager.queryOne = () => app;
        Object.defineProperty(manager, "canOperate", { value: true });
        manager.emitter.on("unifiedPageStateChange", failure);

        try {
            await expect(
                manager.dispatchDocsEvent("nextPage", { target: app.id })
            ).resolves.toEqual({ accepted: true });
            await flushEvents();
            expect(nextPageAsync).toHaveBeenCalledOnce();
            expect(nextPage).not.toHaveBeenCalled();
            expect(failure).toHaveBeenCalledWith({
                status: "failure",
                target: "Presentation",
                appId: app.id,
                event: "nextPage",
                page: 2,
                pageCount: 2,
                reason: "commandFailed",
                message: "Error: scene path rejected",
            });

            await expect(
                manager.dispatchDocsEvent("nextPage", { appId: app.id })
            ).resolves.toEqual({ accepted: true });
            expect(nextPage).not.toHaveBeenCalled();
            expect(nextPageAsync).toHaveBeenCalledTimes(2);
        } finally {
            restore();
        }
    });

    it("does not lock consecutive accepted page commands behind completion", async () => {
        const restore = registerAppKind("Presentation");
        const manager = createManager();
        const resolvers: Array<(value: boolean) => void> = [];
        const nextPageAsync = vi.fn(
            () => new Promise<boolean>(resolve => resolvers.push(resolve))
        );
        const app: any = {
            id: "Presentation-consecutive",
            kind: "Presentation",
            appEmitter: new Emittery(),
            box: {},
            view: { focusScenePath: "/Presentation/1" },
            getFullScenePath: () => "/Presentation/1",
            appResult: {
                pageState: () => ({ index: 0, length: 2 }),
                nextPage: () => true,
                nextPageAsync,
            },
        };
        manager.queryOne = () => app;
        Object.defineProperty(manager, "canOperate", { value: true });

        try {
            await expect(
                manager.dispatchDocsEvent("nextPage", { target: app.id })
            ).resolves.toEqual({ accepted: true });
            await expect(
                manager.dispatchDocsEvent("nextPage", { target: app.id })
            ).resolves.toEqual({ accepted: true });
            expect(nextPageAsync).toHaveBeenCalledTimes(2);
            resolvers.forEach(resolve => resolve(true));
        } finally {
            restore();
        }
    });

    it("accepts the deprecated appId option in the unified dispatchDocsEvent", async () => {
        const manager = createManager();
        const nextPage = vi.fn(() => true);
        const app: any = {
            id: "Presentation-legacy",
            kind: "Presentation",
            appEmitter: new Emittery(),
            box: {},
            view: { focusScenePath: "/Presentation/1" },
            getFullScenePath: () => "/Presentation/1",
            appResult: {
                pageState: () => ({ index: 0, length: 2 }),
                nextPage,
            },
        };
        manager.queryOne = () => app;
        Object.defineProperty(manager, "canOperate", { value: true });
        const restore = registerAppKind("Presentation");

        try {
            await expect(
                manager.dispatchDocsEvent("nextPage", { appId: app.id })
            ).resolves.toEqual({ accepted: true });
            expect(nextPage).toHaveBeenCalledOnce();
        } finally {
            restore();
        }
    });

    it("converts Presentation jump from 1-based page to 0-based index", () => {
        const jumpPage = vi.fn(() => true);

        expect(executeAppPageCommand("Presentation", { jumpPage } as any, "jumpToPage", 3)).toBe(
            true
        );
        expect(jumpPage).toHaveBeenCalledWith(2);
    });

    it("prefers the completion-aware Presentation jump in the unified API", async () => {
        const jumpPage = vi.fn(() => true);
        const jumpPageAsync = vi.fn(() => Promise.resolve(true));

        await expect(
            executeAppPageCommand(
                "Presentation",
                { jumpPage, jumpPageAsync } as any,
                "jumpToPage",
                3,
                true
            )
        ).resolves.toBe(true);
        expect(jumpPageAsync).toHaveBeenCalledWith(2);
        expect(jumpPage).not.toHaveBeenCalled();
    });

    it("releases per-app observers when the app is destroyed", async () => {
        const manager = createManager();
        const appEmitter = new Emittery();
        const app: any = {
            id: "Presentation-cleanup",
            kind: "Presentation",
            appEmitter,
            appResult: { pageState: () => ({ index: 0, length: 1 }) },
        };
        manager.queryOne = () => app;
        manager.ensureUnifiedAppObserver(app.id, app.kind);

        expect(manager._unifiedPageControl.hasAppObserver(app.id)).toBe(true);
        await appEmitter.emit("destroy", {});
        expect(manager._unifiedPageControl.hasAppObserver(app.id)).toBe(false);
    });

    it("rejects calls after destroy without reinstalling listeners", async () => {
        const manager = createManager();
        manager._destroyed = true;

        await expect(manager.dispatchDocsEvent("nextPage")).resolves.toMatchObject({ accepted: false });
        await expect(manager.getPageState()).rejects.toThrow("window manager was destroyed");
        expect(manager._unifiedPageControl.isListenersInstalled).toBe(false);
    });

    it("deduplicates simple observed state and always exposes Slide source events", () => {
        const tracker = new UnifiedPageControlTracker();
        const mainState = { target: "mainView" as const, page: 1, pageCount: 2 };

        expect(tracker.emitObservedState("target:mainView", mainState)).toBe(true);
        expect(tracker.emitObservedState("target:mainView", mainState)).toBe(false);
        expect(tracker.emitObservedState("app:Slide-1", { ...mainState, target: "Slide" }, true)).toBe(
            true
        );
    });

    it("deduplicates success and error logs independently from source events", () => {
        const tracker = new UnifiedPageControlTracker();
        const key = "app:Slide-log";
        const state = { target: "Slide" as const, appId: "Slide-log", page: 1, pageCount: 2 };

        expect(tracker.shouldLogSuccessState(key, state)).toBe(true);
        expect(tracker.shouldLogSuccessState(key, state)).toBe(false);
        expect(tracker.shouldLogSuccessState(key, { ...state, pageCount: 3 })).toBe(true);
        expect(tracker.shouldLogError(key, "render failed")).toBe(true);
        expect(tracker.shouldLogError(key, "render failed")).toBe(false);

        tracker.clearState(key);
        expect(tracker.shouldLogSuccessState(key, state)).toBe(true);
        expect(tracker.shouldLogError(key, "render failed")).toBe(true);
    });

    it("debounces success logs independently by target and cancels them on destroy", () => {
        vi.useFakeTimers();
        const tracker = new UnifiedPageControlTracker();
        const firstSlideLog = vi.fn();
        const finalSlideLog = vi.fn();
        const presentationLog = vi.fn();
        const cancelledLog = vi.fn();

        tracker.debounceSuccessLog("app:Slide-1", firstSlideLog, 300);
        tracker.debounceSuccessLog("app:Presentation-1", presentationLog, 300);
        vi.advanceTimersByTime(200);
        tracker.debounceSuccessLog("app:Slide-1", finalSlideLog, 300);

        vi.advanceTimersByTime(100);
        expect(presentationLog).toHaveBeenCalledOnce();
        expect(firstSlideLog).not.toHaveBeenCalled();
        expect(finalSlideLog).not.toHaveBeenCalled();

        vi.advanceTimersByTime(200);
        expect(finalSlideLog).toHaveBeenCalledOnce();

        tracker.debounceSuccessLog("app:cancelled", cancelledLog, 300);
        tracker.destroy();
        vi.advanceTimersByTime(300);
        expect(cancelledLog).not.toHaveBeenCalled();
    });

    it("logs only changed success states and terminal failures", async () => {
        vi.useFakeTimers();
        const manager = createManager();
        const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
        const listener = vi.fn();
        manager._roomLogger = logger;
        manager.emitter.on("unifiedPageStateChange", listener);
        const slideSuccess = {
            target: "Slide" as const,
            appId: "Slide-log",
            page: 2,
            pageCount: 3,
            status: "success" as const,
            view: 2,
            slide: 2,
        };

        manager.emitUnifiedPageStateChange({
            ...slideSuccess,
            status: "pending",
            view: 1,
        });
        manager.emitUnifiedPageStateChange(slideSuccess);
        manager.emitUnifiedPageStateChange(slideSuccess);
        manager.emitUnifiedPageStateChange({ ...slideSuccess, page: 3, view: 3, slide: 3 });
        manager.emitUnifiedPageStateChange({
            ...slideSuccess,
            status: "failure",
            event: "nextPage",
            reason: "commandFailed",
        });
        manager.emitUnifiedPageStateChange({
            ...slideSuccess,
            status: "failure",
            event: "nextPage",
            reason: "commandFailed",
            message: "Error: scene path rejected",
        });
        await Promise.resolve();
        expect(logger.info).not.toHaveBeenCalled();
        expect(logger.warn).toHaveBeenCalledTimes(1);
        expect(logger.error).toHaveBeenCalledTimes(1);
        expect(listener).toHaveBeenCalledTimes(6);

        vi.advanceTimersByTime(299);
        expect(logger.info).not.toHaveBeenCalled();
        vi.advanceTimersByTime(1);
        expect(logger.info).toHaveBeenCalledOnce();
        expect(logger.info).toHaveBeenCalledWith(
            `[WindowManager]: unifiedPageStateChange success ${JSON.stringify({
                ...slideSuccess,
                page: 3,
                view: 3,
                slide: 3,
            })}`
        );
    });

    it("does not consume success log deduplication before the room logger is available", () => {
        vi.useFakeTimers();
        const manager = createManager();
        const state = {
            target: "mainView" as const,
            page: 1,
            pageCount: 1,
            status: "success" as const,
            mainView: 1,
        };

        manager.emitUnifiedPageStateChange(state);
        const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
        manager._roomLogger = logger;
        manager.emitUnifiedPageStateChange(state);

        expect(logger.info).not.toHaveBeenCalled();
        vi.advanceTimersByTime(300);
        expect(logger.info).toHaveBeenCalledOnce();
    });

    it("captures synchronous unified command exceptions with the room logger", async () => {
        const restore = registerAppKind("Presentation");
        const manager = createManager();
        const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
        const app: any = {
            id: "Presentation-throw",
            kind: "Presentation",
            appEmitter: new Emittery(),
            box: {},
            view: { focusScenePath: "/Presentation/1" },
            getFullScenePath: () => "/Presentation/1",
            appResult: {
                pageState: () => ({ index: 0, length: 2 }),
                nextPageAsync: () => {
                    throw new Error("controller threw");
                },
            },
        };
        manager._roomLogger = logger;
        manager.queryOne = () => app;
        Object.defineProperty(manager, "canOperate", { value: true });

        try {
            await expect(
                manager.dispatchDocsEvent("nextPage", { target: app.id })
            ).resolves.toMatchObject({ accepted: false });
            await expect(
                manager.dispatchDocsEvent("nextPage", { target: app.id })
            ).resolves.toMatchObject({ accepted: false });
            expect(logger.error).toHaveBeenCalledOnce();
            expect(logger.error.mock.calls[0][0]).toContain(
                "[WindowManager]: unified page control exception, stage=dispatchDocsEvent"
            );
            expect(logger.error.mock.calls[0][0]).toContain("controller threw");
        } finally {
            restore();
        }
    });

    it("captures repeated page-state reader exceptions without log spam", async () => {
        const manager = createManager();
        const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
        const app: any = {
            id: "Presentation-read-throw",
            kind: "Presentation",
            appEmitter: new Emittery(),
            appResult: {
                pageState: () => {
                    throw new Error("page state unavailable");
                },
            },
        };
        manager._roomLogger = logger;
        manager.queryOne = () => app;

        await expect(manager.getPageState({ target: app.id })).rejects.toThrow(
            "page state unavailable or not confirmed"
        );
        await expect(manager.getPageState({ target: app.id })).rejects.toThrow(
            "page state unavailable or not confirmed"
        );

        expect(logger.error).toHaveBeenCalledOnce();
        expect(logger.error.mock.calls[0][0]).toContain("stage=readPageState");
        expect(logger.error.mock.calls[0][0]).toContain("page state unavailable");
    });
});
