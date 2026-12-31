import { afterEach, expect, it, vi } from "vitest";
vi.mock("white-web-sdk", async () => ({ ...(await import("../__mocks__/white-web-sdk")), isRoom: () => false }));
vi.mock("../src/View/MainView", () => ({ MainViewProxy: class {} }));
import { AppManager, LazySetupWaitError } from "../src/AppManager";
import { SetupQueue } from "../src/Utils/SetupQueue";
import { WindowManager } from "../src/index";

const flush = async () => { for (let i = 0; i < 60; i++) await Promise.resolve(); };
const deferred = () => {
    let resolve!: () => void;
    const promise = new Promise<void>(done => { resolve = done; });
    return { resolve, promise };
};

function fixture(real = false) {
    vi.useFakeTimers();
    const attributes = { focus: undefined as string | undefined, apps: {}, minimized: false };
    const windowManger = { lazySetupInMaximizedMode: true, maxCachedAppsInMaximizedMode: 3,
        canOperate: true, attributes, Logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
        displayer: { callbacks: { on: vi.fn() }, createScenesCallback: vi.fn(), addMagixEventListener: vi.fn() },
    };
    const manager = real ? new AppManager(windowManger as any) as any : Object.create(AppManager.prototype);
    Object.assign(manager, {
        windowManger,
        appProxies: new Map(), runtimeCache: new Map(), settingUpApps: new Map(),
        setupTaskQueue: new SetupQueue(), setupStartedAt: new Map(), lruClock: 0,
        lazyFocusGeneration: 0, activityRevision: 0, lazyFocusQueue: Promise.resolve(),
        addSetupWaitTimeout: 20_000,
        focusCommitWatchdogTimeout: 30_000,
        boxManager: { getBox: vi.fn(), focusBox: vi.fn(), blurAllBox: vi.fn(), getFocusBox: vi.fn() },
    });
    manager.store = {
        get focus() { return attributes.focus ?? undefined; },
        setAppFocus: (id: string) => focus(id),
        cleanFocus: () => focus(undefined),
        updateAppState: vi.fn((id: string, key: string, value: unknown) => {
            const app = (attributes.apps as Record<string, { state?: Record<string, unknown> }>)[id];
            if (app) (app.state ??= {})[key] = value;
        }),
    };
    function focus(id: string | undefined) {
        attributes.focus = id;
        manager.handleFocusChange(id);
    }
    manager.windowManger.safeSetAttributes = ({ focus: id }: { focus: string }) => focus(id);
    function app(id: string, setup = Promise.resolve()) {
        (attributes.apps as Record<string, unknown>)[id] = {};
        const proxy = { kind: "Slide", isSetup: false, isDestroyed: false, canTeardown: true,
            teardown: vi.fn(), emitAppFocusEvent: vi.fn().mockResolvedValue(true),
            emitAppActivityEvent: vi.fn().mockResolvedValue(true),
            setViewFocusScenePath: vi.fn(),
            setScenePath: vi.fn(),
            ensureSetup: vi.fn(async () => { await setup; proxy.isSetup = true; }) };
        manager.appProxies.set(id, proxy);
        return proxy;
    }
    return { manager, attributes, focus, app };
}
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

it.each([undefined, "A"])("keeps pending focus when Storage setup repeats the unchanged focus %s", async previousId => {
    const f = fixture();
    const setup = deferred();
    if (previousId) f.app(previousId).isSetup = true;
    f.app("B", setup.promise);
    f.attributes.focus = previousId;
    f.manager._prevFocused = previousId;
    f.manager.activeLazyAppId = previousId;
    f.manager.boxManager.getBox = vi.fn(() => ({ zIndex: 1 }));
    f.manager.boxManager.getTopBox = vi.fn(() => ({ zIndex: 1 }));
    f.manager.boxManager.setZIndex = vi.fn();
    f.manager.boxManager.teleBoxManager = { makeBoxTop: vi.fn() };
    let settled = false;
    const focus = f.manager.requestFocusAndWait("B").then((result: boolean) => { settled = true; return result; });
    await flush();
    // Creating an App Storage can invalidate the Attributes autorun while
    // lazy setup deliberately leaves shared focus at the previous value.
    f.manager.handleFocusChange(previousId);
    await flush();
    expect(settled).toBe(false);
    setup.resolve();
    await flush();
    expect(await focus).toBe(true);
    expect(f.attributes.focus).toBe("B");
});

it("keeps focus and zIndex unchanged during setup, then commits one reserved level", async () => {
    const f = fixture();
    const setup = deferred();
    const previous = f.app("A");
    previous.isSetup = true;
    f.app("B", setup.promise);
    f.attributes.focus = "A";
    f.manager._prevFocused = "A";
    f.manager.activeLazyAppId = "A";
    const boxes: Record<string, { zIndex: number }> = {
        A: { zIndex: 315 }, B: { zIndex: 300 },
    };
    f.manager.boxManager.getBox = vi.fn((id: string) => boxes[id]);
    f.manager.boxManager.getTopBox = vi.fn((exclude?: string) =>
        Object.entries(boxes).filter(([id]) => id !== exclude)
            .sort((a, b) => b[1].zIndex - a[1].zIndex)[0]?.[1]);
    f.manager.boxManager.setZIndex = vi.fn((id: string, zIndex: number) => {
        boxes[id].zIndex = zIndex;
    });
    f.manager.boxManager.teleBoxManager = { makeBoxTop: vi.fn() };
    f.manager.windowManger.safeSetAttributes = vi.fn(({ focus }: { focus: string }) => {
        expect(f.manager.boxManager.focusBox).not.toHaveBeenCalledWith({ appId: "B" });
        f.focus(focus);
    });

    const focus = f.manager.requestFocusAndWait("B");
    await flush();
    expect(previous.emitAppFocusEvent).toHaveBeenCalledWith(false);
    expect(f.attributes.focus).toBe("A");
    expect(boxes.B.zIndex).toBe(300);
    expect(f.manager.boxManager.focusBox).not.toHaveBeenCalledWith({ appId: "B" });

    setup.resolve();
    await flush();
    expect(await focus).toBe(true);
    expect(f.attributes.focus).toBe("B");
    expect(boxes.B.zIndex).toBe(316);
    expect((f.attributes.apps as any).B.state.zIndex).toBe(316);
    expect(f.manager.boxManager.setZIndex).toHaveBeenCalledTimes(1);
});

it("returns true when the App focus notification fails but room and Box focus commit", async () => {
    const f = fixture();
    const previous = f.app("A");
    previous.isSetup = true;
    const target = f.app("B");
    target.emitAppFocusEvent.mockResolvedValue(false);
    f.attributes.focus = "A";
    f.manager._prevFocused = "A";
    f.manager.activeLazyAppId = "A";
    const boxes: Record<string, { zIndex: number }> = {
        A: { zIndex: 315 }, B: { zIndex: 300 },
    };
    f.manager.boxManager.getBox = vi.fn((id: string) => boxes[id]);
    f.manager.boxManager.getTopBox = vi.fn((exclude?: string) =>
        exclude === "B" ? boxes.A : boxes.B);
    f.manager.boxManager.setZIndex = vi.fn((id: string, zIndex: number) => {
        boxes[id].zIndex = zIndex;
    });
    f.manager.boxManager.teleBoxManager = { makeBoxTop: vi.fn() };

    const focus = f.manager.requestFocusAndWait("B");
    await flush();
    expect(await focus).toBe(true);
    expect(f.attributes.focus).toBe("B");
    expect(boxes.B.zIndex).toBe(316);
    expect(f.manager.boxManager.focusBox).toHaveBeenCalledWith({ appId: "B" });
    expect(f.manager.windowManger.Logger.error).toHaveBeenCalledWith(
        expect.stringContaining("app focus notification failed, appId: B")
    );
    expect(await f.manager.requestFocusAndWait("B")).toBe(true);
    expect(f.manager.boxManager.setZIndex).toHaveBeenCalledTimes(1);
});

it("commits a synchronized focus with a local zIndex only", async () => {
    const f = fixture();
    const previous = f.app("A");
    previous.isSetup = true;
    f.app("B");
    (f.attributes.apps as any).B.state = { zIndex: 90 };
    f.attributes.focus = "A";
    f.manager._prevFocused = "A";
    f.manager.activeLazyAppId = "A";
    const boxes: Record<string, { zIndex: number }> = {
        A: { zIndex: 315 }, B: { zIndex: 90 },
    };
    f.manager.boxManager.getBox = vi.fn((id: string) => boxes[id]);
    f.manager.boxManager.getTopBox = vi.fn((exclude?: string) =>
        exclude === "B" ? boxes.A : boxes.B);
    f.manager.boxManager.setZIndex = vi.fn((id: string, value: number) => {
        boxes[id].zIndex = value;
    });
    const makeBoxTop = vi.fn();
    f.manager.boxManager.teleBoxManager = { makeBoxTop };

    f.focus("B");
    await flush();

    expect(f.manager.activeLazyAppId).toBe("B");
    expect(boxes.B.zIndex).toBe(316);
    expect((f.attributes.apps as any).B.state.zIndex).toBe(90);
    expect(f.manager.store.updateAppState).not.toHaveBeenCalled();
    expect(makeBoxTop).toHaveBeenCalledWith(boxes.B, true);
});

it("does not raise or re-setup a stable focused App", async () => {
    const f = fixture();
    const app = f.app("A");
    app.isSetup = true;
    f.attributes.focus = "A";
    f.manager.activeLazyAppId = "A";
    const box = { id: "A", zIndex: 120 };
    f.manager.boxManager.getBox = vi.fn(() => box);
    f.manager.boxManager.setZIndex = vi.fn();
    f.manager.boxManager.teleBoxManager = { makeBoxTop: vi.fn() };

    expect(await f.manager.requestFocusAndWait("A")).toBe(true);
    f.manager.requestFocus("A");
    await flush();
    expect(app.ensureSetup).not.toHaveBeenCalled();
    expect(box.zIndex).toBe(120);
    expect(f.manager.store.updateAppState).not.toHaveBeenCalled();
});

it("publishes the initiating client's zIndex after asynchronous focus feedback", async () => {
    const f = fixture();
    f.app("B");
    const box = { id: "B", zIndex: 100 };
    f.manager.boxManager.getBox = vi.fn(() => box);
    f.manager.boxManager.getTopBox = vi.fn(() => undefined);
    f.manager.boxManager.setZIndex = vi.fn();
    f.manager.boxManager.teleBoxManager = { makeBoxTop: vi.fn() };
    f.manager.windowManger.safeSetAttributes = vi.fn(({ focus }: { focus: string }) => {
        setTimeout(() => f.focus(focus), 1);
    });

    const committed = f.manager.requestFocusAndWait("B");
    await flush();
    expect(f.attributes.focus).toBeUndefined();
    expect(f.manager.store.updateAppState).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    await flush();

    expect(await committed).toBe(true);
    expect(f.attributes.focus).toBe("B");
    expect((f.attributes.apps as any).B.state.zIndex).toBe(100);
    expect(f.manager.store.updateAppState).toHaveBeenCalledTimes(1);
});

it("commits only the latest local focus after a hung setup yields at 10s", async () => {
    const f = fixture();
    const firstSetup = deferred();
    const latestSetup = deferred();
    const previous = f.app("previous");
    previous.isSetup = true;
    const first = f.app("first", firstSetup.promise);
    const latest = f.app("latest", latestSetup.promise);
    f.attributes.focus = "previous";
    f.manager._prevFocused = "previous";
    f.manager.activeLazyAppId = "previous";
    const boxes: Record<string, { zIndex: number }> = {
        previous: { zIndex: 100 }, first: { zIndex: 99 }, latest: { zIndex: 98 },
    };
    f.manager.boxManager.getBox = vi.fn((id: string) => boxes[id]);
    f.manager.boxManager.getTopBox = vi.fn((exclude?: string) =>
        Object.entries(boxes).filter(([id]) => id !== exclude)
            .sort((a, b) => b[1].zIndex - a[1].zIndex)[0]?.[1]);
    f.manager.boxManager.setZIndex = vi.fn((id: string, zIndex: number) => {
        boxes[id].zIndex = zIndex;
    });
    f.manager.boxManager.teleBoxManager = { makeBoxTop: vi.fn() };

    const obsoleteFocus = f.manager.requestFocusAndWait("first");
    await flush();
    expect(first.ensureSetup).toHaveBeenCalledOnce();
    const latestFocus = f.manager.requestFocusAndWait("latest");
    expect(await obsoleteFocus).toBe(false);
    vi.advanceTimersByTime(10_000);
    await flush();
    expect(latest.ensureSetup).toHaveBeenCalledOnce();
    expect(f.attributes.focus).toBe("previous");
    expect(boxes.latest.zIndex).toBe(98);

    latestSetup.resolve();
    await flush();
    expect(await latestFocus).toBe(true);
    expect(f.attributes.focus).toBe("latest");
    expect(f.manager.activeLazyAppId).toBe("latest");
    expect(boxes.latest.zIndex).toBe(101);
    expect((f.attributes.apps as any).latest.state.zIndex).toBe(101);

    firstSetup.resolve();
    await flush();
    expect(f.attributes.focus).toBe("latest");
    expect(f.manager.activeLazyAppId).toBe("latest");
    expect(boxes.latest.zIndex).toBe(101);
    expect((f.attributes.apps as any).first.state).toBeUndefined();
    expect(f.manager.store.updateAppState).toHaveBeenCalledTimes(1);
    expect(first.setScenePath).not.toHaveBeenCalled();
});

it("raises a cached app once on focus without running setup again", async () => {
    const f = fixture();
    const previous = f.app("previous");
    previous.isSetup = true;
    const cached = f.app("cached");
    cached.isSetup = true;
    f.manager.runtimeCache.set("cached", { lastUsed: 1, state: "ready" });
    f.attributes.focus = "previous";
    f.manager._prevFocused = "previous";
    f.manager.activeLazyAppId = "previous";
    const boxes: Record<string, { zIndex: number }> = {
        previous: { zIndex: 101 }, cached: { zIndex: 100 },
    };
    f.manager.boxManager.getBox = vi.fn((id: string) => boxes[id]);
    f.manager.boxManager.getTopBox = vi.fn((exclude?: string) =>
        Object.entries(boxes).filter(([id]) => id !== exclude)
            .sort((a, b) => b[1].zIndex - a[1].zIndex)[0]?.[1]);
    f.manager.boxManager.setZIndex = vi.fn((id: string, zIndex: number) => {
        boxes[id].zIndex = zIndex;
    });
    f.manager.boxManager.teleBoxManager = { makeBoxTop: vi.fn() };

    expect(await f.manager.requestFocusAndWait("cached")).toBe(true);
    expect(cached.ensureSetup).not.toHaveBeenCalled();
    expect(boxes.cached.zIndex).toBe(102);
    expect((f.attributes.apps as any).cached.state.zIndex).toBe(102);
    expect(f.attributes.focus).toBe("cached");
});

it("keeps a target's higher setup zIndex when focus commits", async () => {
    const f = fixture();
    const previous = f.app("previous");
    previous.isSetup = true;
    f.app("target");
    (f.attributes.apps as any).target.state = { zIndex: 99 };
    f.attributes.focus = "previous";
    f.manager._prevFocused = "previous";
    f.manager.activeLazyAppId = "previous";
    const boxes: Record<string, { zIndex: number }> = {
        previous: { zIndex: 101 }, target: { zIndex: 103 },
    };
    f.manager.boxManager.getBox = vi.fn((id: string) => boxes[id]);
    f.manager.boxManager.getTopBox = vi.fn((exclude?: string) =>
        Object.entries(boxes).filter(([id]) => id !== exclude)
            .sort((a, b) => b[1].zIndex - a[1].zIndex)[0]?.[1]);
    f.manager.boxManager.setZIndex = vi.fn((id: string, zIndex: number) => {
        boxes[id].zIndex = zIndex;
    });
    f.manager.boxManager.teleBoxManager = { makeBoxTop: vi.fn() };

    expect(await f.manager.requestFocusAndWait("target")).toBe(true);
    expect(boxes.target.zIndex).toBe(103);
    expect((f.attributes.apps as any).target.state.zIndex).toBe(103);
    expect(f.manager.boxManager.setZIndex).not.toHaveBeenCalled();
});

it("does not let addApp attribute reconciliation replace a pending lazy focus", async () => {
    const f = fixture();
    const setup = deferred();
    const previous = f.app("A");
    previous.isSetup = true;
    const target = f.app("B", setup.promise);
    f.attributes.focus = "A";
    f.manager._prevFocused = "A";
    f.manager.activeLazyAppId = "A";
    f.manager.boxManager.boxSize = 2;
    f.manager.beforeAddApp = vi.fn().mockResolvedValue({ appId: "B", needFocus: true });
    f.manager.baseInsertApp = vi.fn().mockResolvedValue({ id: "B" });
    f.manager.afterAddApp = vi.fn();
    f.manager.waitForLazyAddedAppSetup = vi.fn().mockResolvedValue(undefined);

    expect(await f.manager.addApp({ kind: "Slide" }, false)).toBe("B");
    await flush();
    const generation = f.manager.lazyFocusGeneration;
    f.manager.focusByAttributes(f.attributes.apps);

    expect(f.manager.desiredLazyFocus?.focused).toBe("B");
    expect(f.manager.lazyFocusGeneration).toBe(generation);
    expect(f.attributes.focus).toBe("A");

    setup.resolve();
    await flush();
    expect(target.ensureSetup).toHaveBeenCalledOnce();
    expect(f.attributes.focus).toBe("B");
    expect(f.manager.activeLazyAppId).toBe("B");
});

it("addApp waits for the latest focus commit but returns an id when replaced", async () => {
    const f = fixture();
    const pending = deferred();
    f.app("B", pending.promise);
    f.app("C");
    const boxes: Record<string, { id: string; zIndex: number }> = {
        B: { id: "B", zIndex: 100 }, C: { id: "C", zIndex: 101 },
    };
    let focusedBox: string | undefined;
    f.manager.boxManager.getBox = vi.fn((id: string) => boxes[id]);
    f.manager.boxManager.getTopBox = vi.fn((exclude?: string) =>
        Object.values(boxes).filter(box => box.id !== exclude)
            .sort((a, b) => b.zIndex - a.zIndex)[0]);
    f.manager.boxManager.setZIndex = vi.fn((id: string, value: number) => { boxes[id].zIndex = value; });
    f.manager.boxManager.focusBox = vi.fn(({ appId }: { appId: string }) => { focusedBox = appId; });
    f.manager.boxManager.boxIsFocus = vi.fn((id: string) => focusedBox === id);
    f.manager.boxManager.teleBoxManager = { makeBoxTop: vi.fn() };
    f.manager.beforeAddApp = vi.fn()
        .mockResolvedValueOnce({ appId: "B", needFocus: true })
        .mockResolvedValueOnce({ appId: "C", needFocus: true });
    f.manager.baseInsertApp = vi.fn()
        .mockResolvedValueOnce({ id: "B" })
        .mockResolvedValueOnce({ id: "C" });
    f.manager.afterAddApp = vi.fn();

    let firstSettled = false;
    const first = f.manager.addApp({ kind: "Slide" }, false).then((id: string) => {
        firstSettled = true;
        return id;
    });
    await flush();
    expect(firstSettled).toBe(false);
    expect(f.attributes.focus).toBeUndefined();

    const second = f.manager.addApp({ kind: "Slide" }, false);
    await flush();
    expect(await first).toBe("B");
    expect(f.attributes.focus).toBeUndefined();
    pending.resolve();
    await flush();
    expect(await second).toBe("C");
    expect(f.attributes.focus).toBe("C");
    expect(focusedBox).toBe("C");
});

it("addApp returns an id after setup fails if room and Box focus commit", async () => {
    const f = fixture();
    const previous = f.app("A");
    previous.isSetup = true;
    const app = f.app("B");
    app.ensureSetup = vi.fn().mockRejectedValue(new Error("setup failed"));
    f.attributes.focus = "A";
    f.manager._prevFocused = "A";
    f.manager.activeLazyAppId = "A";
    const boxes = { A: { id: "A", zIndex: 101 }, B: { id: "B", zIndex: 100 } };
    let focusedBox: string | undefined = "A";
    f.manager.boxManager.getBox = vi.fn((id: "A" | "B") => boxes[id]);
    f.manager.boxManager.getTopBox = vi.fn((exclude?: string) =>
        exclude === "B" ? boxes.A : boxes.B);
    f.manager.boxManager.setZIndex = vi.fn((id: "A" | "B", value: number) => { boxes[id].zIndex = value; });
    f.manager.boxManager.focusBox = vi.fn(({ appId }: { appId: string }) => { focusedBox = appId; });
    f.manager.boxManager.boxIsFocus = vi.fn((id: string) => focusedBox === id);
    f.manager.boxManager.teleBoxManager = { makeBoxTop: vi.fn() };
    f.manager.beforeAddApp = vi.fn().mockResolvedValue({ appId: "B", needFocus: true });
    f.manager.baseInsertApp = vi.fn().mockResolvedValue({ id: "B" });
    f.manager.afterAddApp = vi.fn();

    expect(await f.manager.addApp({ kind: "Slide" }, false)).toBe("B");
    expect(f.attributes.focus).toBe("B");
    expect(focusedBox).toBe("B");
    expect(boxes.B.zIndex).toBe(102);
});

it("addApp returns undefined when room focus cannot be written", async () => {
    const f = fixture();
    f.app("B");
    f.manager.boxManager.getBox = vi.fn(() => ({ id: "B", zIndex: 100 }));
    f.manager.windowManger.safeSetAttributes = vi.fn(() => { throw new Error("write failed"); });
    f.manager.beforeAddApp = vi.fn().mockResolvedValue({ appId: "B", needFocus: true });
    f.manager.baseInsertApp = vi.fn().mockResolvedValue({ id: "B" });
    f.manager.afterAddApp = vi.fn();

    expect(await f.manager.addApp({ kind: "Slide" }, false)).toBeUndefined();
    expect(f.attributes.focus).toBeUndefined();
    expect(f.manager.boxManager.focusBox).not.toHaveBeenCalledWith({ appId: "B" });
});

it("starts only the latest addApp when the earlier setup exceeds 10s", async () => {
    const f = fixture();
    const running = deferred();
    const a = f.app("A", running.promise);
    const b = f.app("B");
    const c = f.app("C");
    f.attributes.focus = "A";
    f.manager._prevFocused = "A";
    f.manager.boxManager.boxSize = 3;
    const setupA = f.manager.enqueueAppSetup("A");
    await flush();
    expect(a.ensureSetup).toHaveBeenCalledOnce();
    f.manager.beforeAddApp = vi.fn()
        .mockResolvedValueOnce({ appId: "B", needFocus: true })
        .mockResolvedValueOnce({ appId: "C", needFocus: true });
    f.manager.baseInsertApp = vi.fn()
        .mockResolvedValueOnce({ id: "B" })
        .mockResolvedValueOnce({ id: "C" });
    f.manager.afterAddApp = vi.fn();
    f.manager.waitForLazyAddedAppSetup = vi.fn().mockResolvedValue(undefined);

    expect(await f.manager.addApp({ kind: "Slide" }, false)).toBe("B");
    expect(await f.manager.addApp({ kind: "Slide" }, false)).toBe("C");
    vi.advanceTimersByTime(10_001);
    await flush();
    expect(b.ensureSetup).not.toHaveBeenCalled();
    expect(c.ensureSetup).toHaveBeenCalledOnce();
    expect(f.attributes.focus).toBe("C");

    running.resolve();
    await setupA;
    await flush();
    expect(b.ensureSetup).not.toHaveBeenCalled();
    expect(c.ensureSetup).toHaveBeenCalledOnce();
    expect(f.attributes.focus).toBe("C");
});

it("lets addApp proceed after an older physical setup yields", async () => {
    const f = fixture();
    const running = deferred();
    f.app("A", running.promise);
    const b = f.app("B");
    f.app("C");
    f.attributes.focus = "A";
    f.manager._prevFocused = "A";
    const setupA = f.manager.enqueueAppSetup("A");
    await flush();
    f.focus("C");
    vi.advanceTimersByTime(10_000);
    await flush();
    expect(f.manager.setupStartedAt.has("A")).toBe(true);

    f.manager.beforeAddApp = vi.fn().mockResolvedValue({ appId: "B", needFocus: true });
    f.manager.baseInsertApp = vi.fn().mockResolvedValue({ id: "B" });
    f.manager.afterAddApp = vi.fn();
    f.manager.waitForLazyAddedAppSetup = vi.fn().mockResolvedValue(undefined);
    expect(await f.manager.addApp({ kind: "Slide" }, false)).toBe("B");
    vi.advanceTimersByTime(10_001);
    await flush();
    expect(b.ensureSetup).toHaveBeenCalledOnce();

    running.resolve();
    await setupA;
    await flush();
    expect(b.ensureSetup).toHaveBeenCalledOnce();
    expect(f.attributes.focus).toBe("B");
});

it("preserves the first box's initial zIndex when there is no previous box", async () => {
    const f = fixture();
    f.app("B");
    const box = { zIndex: 300 };
    f.manager.boxManager.getBox = vi.fn((id: string) => id === "B" ? box : undefined);
    f.manager.boxManager.getTopBox = vi.fn(() => undefined);
    f.manager.boxManager.setZIndex = vi.fn((_: string, zIndex: number) => {
        box.zIndex = zIndex;
    });
    f.manager.boxManager.teleBoxManager = { makeBoxTop: vi.fn() };

    const focus = f.manager.requestFocusAndWait("B");
    await flush();

    expect(await focus).toBe(true);
    expect(f.attributes.focus).toBe("B");
    expect(box.zIndex).toBe(300);
    expect(f.manager.boxManager.setZIndex).not.toHaveBeenCalled();
});

it("does not raise the first box when its focus arrives from attributes", async () => {
    const f = fixture();
    f.app("B");
    const box = { zIndex: 300 };
    f.manager.boxManager.getBox = vi.fn((id: string) => id === "B" ? box : undefined);
    f.manager.boxManager.getTopBox = vi.fn(() => undefined);
    f.manager.boxManager.setZIndex = vi.fn();
    f.manager.boxManager.teleBoxManager = { makeBoxTop: vi.fn() };

    f.focus("B");
    await flush();

    expect(f.manager.activeLazyAppId).toBe("B");
    expect(f.manager.boxManager.setZIndex).not.toHaveBeenCalled();
});

it("reuses the same reserved zIndex when a pending target is replaced", async () => {
    const f = fixture();
    const blocked = deferred();
    const previous = f.app("A");
    previous.isSetup = true;
    f.app("B", blocked.promise);
    f.app("C");
    f.attributes.focus = "A";
    f.manager._prevFocused = "A";
    f.manager.activeLazyAppId = "A";
    const boxes: Record<string, { zIndex: number }> = {
        A: { zIndex: 315 }, B: { zIndex: 300 }, C: { zIndex: 299 },
    };
    f.manager.boxManager.getBox = vi.fn((id: string) => boxes[id]);
    f.manager.boxManager.setZIndex = vi.fn((id: string, zIndex: number) => {
        boxes[id].zIndex = zIndex;
    });
    f.manager.boxManager.teleBoxManager = { makeBoxTop: vi.fn() };

    const first = f.manager.requestFocusAndWait("B");
    await flush();
    const second = f.manager.requestFocusAndWait("C");
    expect(await first).toBe(false);
    expect(f.attributes.focus).toBe("A");
    expect(boxes.B.zIndex).toBe(300);
    expect(boxes.C.zIndex).toBe(299);

    blocked.resolve();
    await flush();
    expect(await second).toBe(true);
    expect(f.attributes.focus).toBe("C");
    expect(boxes.B.zIndex).toBe(300);
    expect(boxes.C.zIndex).toBe(316);
    expect(f.manager.boxManager.setZIndex).toHaveBeenCalledTimes(1);
});

it("coalesces repeated requests for the same pending target", async () => {
    const f = fixture();
    const blocked = deferred();
    const previous = f.app("A");
    previous.isSetup = true;
    const target = f.app("B", blocked.promise);
    f.attributes.focus = "A";
    f.manager._prevFocused = "A";

    f.manager.requestFocus("B");
    await flush();
    f.manager.requestFocus("B");
    expect(f.manager.lazyFocusGeneration).toBe(1);
    expect(target.ensureSetup).toHaveBeenCalledOnce();
    expect(f.attributes.focus).toBe("A");

    blocked.resolve();
    await flush();
    expect(f.attributes.focus).toBe("B");
});

it("skips a stable TeleBox focus request but lets the active box replace a pending target", async () => {
    const f = fixture();
    const blocked = deferred();
    const previous = f.app("A");
    previous.isSetup = true;
    f.app("B", blocked.promise);
    f.attributes.focus = "A";
    f.manager._prevFocused = "A";
    f.manager.activeLazyAppId = "A";
    f.manager.boxManager.boxIsFocus = vi.fn((appId: string) => appId === "A");

    f.manager.requestFocusFromTeleBox("A");
    expect(f.manager.lazyFocusGeneration).toBe(0);
    expect(f.manager.desiredLazyFocus).toBeUndefined();

    f.manager.requestFocus("B");
    await flush();
    expect(f.manager.pendingLazyFocusAppId).toBe("B");
    f.manager.requestFocusFromTeleBox("A");
    await flush();
    expect(f.manager.desiredLazyFocus.focused).toBe("A");
    expect(f.manager.lazyFocusGeneration).toBe(2);
    expect(f.attributes.focus).toBe("A");

    blocked.resolve();
    await flush();
    expect(f.attributes.focus).toBe("A");
});

it("keeps the pending focus and zIndex locked after the API watchdog expires", async () => {
    const f = fixture();
    const blocked = deferred();
    const previous = f.app("A");
    previous.isSetup = true;
    f.app("B", blocked.promise);
    f.attributes.focus = "A";
    f.manager._prevFocused = "A";
    f.manager.activeLazyAppId = "A";
    const boxes: Record<string, { zIndex: number }> = {
        A: { zIndex: 315 }, B: { zIndex: 300 },
    };
    f.manager.boxManager.getBox = vi.fn((id: string) => boxes[id]);
    f.manager.boxManager.setZIndex = vi.fn((id: string, zIndex: number) => {
        boxes[id].zIndex = zIndex;
    });
    f.manager.boxManager.teleBoxManager = { makeBoxTop: vi.fn() };

    const focus = f.manager.requestFocusAndWait("B");
    await flush();
    vi.advanceTimersByTime(30_000);
    await flush();
    expect(await focus).toBe(false);
    expect(f.attributes.focus).toBe("A");
    expect(boxes.B.zIndex).toBe(300);
    expect(f.manager.pendingLazyZIndex).toEqual({ appId: "B", base: 315 });

    blocked.resolve();
    await flush();
    expect(f.attributes.focus).toBe("B");
    expect(boxes.B.zIndex).toBe(316);
});

it("keeps the created Box focused when its setup fails", async () => {
    const f = fixture();
    let rejectSetup!: (error: Error) => void;
    const setup = new Promise<void>((_, reject) => { rejectSetup = reject; });
    const previous = f.app("A");
    previous.isSetup = true;
    f.app("B", setup);
    f.attributes.focus = "A";
    f.manager._prevFocused = "A";
    f.manager.activeLazyAppId = "A";
    const boxes: Record<string, { zIndex: number }> = {
        A: { zIndex: 315 }, B: { zIndex: 300 },
    };
    f.manager.boxManager.getBox = vi.fn((id: string) => boxes[id]);
    f.manager.boxManager.setZIndex = vi.fn((id: string, zIndex: number) => {
        boxes[id].zIndex = zIndex;
    });
    f.manager.boxManager.teleBoxManager = { makeBoxTop: vi.fn() };
    f.manager.windowManger.safeSetAttributes = vi.fn(({ focus }: { focus: string }) => {
        expect(f.manager.boxManager.focusBox).not.toHaveBeenCalledWith({ appId: "B" });
        f.focus(focus);
    });

    const focus = f.manager.requestFocusAndWait("B");
    await flush();
    rejectSetup(new Error("setup failed"));
    await flush();

    expect(await focus).toBe(true);
    expect(previous.emitAppFocusEvent.mock.calls.map(([focused]: [boolean]) => focused))
        .toEqual([false]);
    expect(f.attributes.focus).toBe("B");
    expect(f.manager.boxManager.focusBox).toHaveBeenCalledWith({ appId: "B" });
    expect(f.manager.boxManager.setZIndex).toHaveBeenCalledWith("B", 316);
    expect((f.attributes.apps as any).B.state.zIndex).toBe(316);
    expect(f.manager.appProxies.get("B").isSetup).toBe(false);
    expect(f.manager.failedSetupFocusAppId).toBe("B");
    expect(f.manager.windowManger.Logger.error).toHaveBeenCalledWith(
        expect.stringContaining("lazy setup failed for B: Error: setup failed")
    );
});

it("reports a setup timeout as a warning and commits the same focus state", async () => {
    const f = fixture();
    const previous = f.app("A");
    previous.isSetup = true;
    f.attributes.focus = "A";
    f.manager._prevFocused = "A";
    f.manager.activeLazyAppId = "A";
    const timeout = new Error("setup timed out");
    timeout.name = "AppSetupTimeoutError";
    const app = f.app("B");
    app.ensureSetup = vi.fn().mockRejectedValue(timeout);
    const boxes = { A: { id: "A", zIndex: 101 }, B: { id: "B", zIndex: 100 } };
    f.manager.boxManager.getBox = vi.fn((id: "A" | "B") => boxes[id]);
    f.manager.boxManager.getTopBox = vi.fn(() => boxes.A);
    f.manager.boxManager.setZIndex = vi.fn((id: "A" | "B", zIndex: number) => {
        boxes[id].zIndex = zIndex;
    });
    f.manager.boxManager.teleBoxManager = { makeBoxTop: vi.fn() };

    expect(await f.manager.requestFocusAndWait("B")).toBe(true);
    expect(f.attributes.focus).toBe("B");
    expect(f.manager.boxManager.focusBox).toHaveBeenCalledWith({ appId: "B" });
    expect(boxes.B.zIndex).toBe(102);
    expect(app.isSetup).toBe(false);
    expect(f.manager.windowManger.Logger.warn).toHaveBeenCalledWith(
        expect.stringContaining("lazy setup failed for B: AppSetupTimeoutError: setup timed out")
    );
    expect(f.manager.windowManger.Logger.error).not.toHaveBeenCalled();
});

it("waits for room focus feedback after a failed setup before returning true", async () => {
    const f = fixture();
    let rejectSetup!: (error: Error) => void;
    f.app("B", new Promise<void>((_, reject) => { rejectSetup = reject; }));
    const box = { id: "B", zIndex: 100 };
    f.manager.boxManager.getBox = vi.fn(() => box);
    f.manager.boxManager.getTopBox = vi.fn(() => undefined);
    f.manager.boxManager.setZIndex = vi.fn((_: string, value: number) => { box.zIndex = value; });
    f.manager.boxManager.teleBoxManager = { makeBoxTop: vi.fn() };
    f.manager.windowManger.safeSetAttributes = vi.fn(({ focus }: { focus: string }) => {
        setTimeout(() => f.focus(focus), 1);
    });

    const focus = f.manager.requestFocusAndWait("B");
    await flush();
    rejectSetup(new Error("setup failed"));
    await flush();
    expect(f.attributes.focus).toBeUndefined();
    expect(f.manager.boxManager.focusBox).not.toHaveBeenCalledWith({ appId: "B" });
    let settled = false;
    void focus.then(() => { settled = true; });
    await flush();
    expect(settled).toBe(false);

    vi.advanceTimersByTime(1);
    await flush();
    expect(await focus).toBe(true);
    expect(f.attributes.focus).toBe("B");
    expect(f.manager.boxManager.focusBox).toHaveBeenCalledWith({ appId: "B" });
});

it("returns false when a failed setup cannot write room focus", async () => {
    const f = fixture();
    let rejectSetup!: (error: Error) => void;
    const previous = f.app("A");
    previous.isSetup = true;
    f.app("B", new Promise<void>((_, reject) => { rejectSetup = reject; }));
    f.attributes.focus = "A";
    f.manager._prevFocused = "A";
    f.manager.activeLazyAppId = "A";
    const boxes: Record<string, { id: string; zIndex: number }> = {
        A: { id: "A", zIndex: 101 }, B: { id: "B", zIndex: 100 },
    };
    f.manager.boxManager.getBox = vi.fn((id: string) => boxes[id]);
    f.manager.boxManager.getTopBox = vi.fn((exclude?: string) =>
        exclude === "B" ? boxes.A : boxes.B);
    f.manager.boxManager.setZIndex = vi.fn((id: string, value: number) => {
        boxes[id].zIndex = value;
    });
    const makeBoxTop = vi.fn((box: { id: string; zIndex: number }) => {
        box.zIndex = Math.max(box.zIndex, boxes.A.zIndex, boxes.B.zIndex) + 1;
    });
    f.manager.boxManager.teleBoxManager = { makeBoxTop };
    f.manager.windowManger.safeSetAttributes = vi.fn(() => {
        throw new Error("room focus write failed");
    });

    const focus = f.manager.requestFocusAndWait("B");
    await flush();
    rejectSetup(new Error("setup failed"));
    await flush();

    expect(await focus).toBe(false);
    expect(f.attributes.focus).toBe("A");
    expect(f.manager.activeLazyAppId).toBe("A");
    expect(boxes.A.zIndex).toBeGreaterThan(boxes.B.zIndex);
    expect(f.manager.boxManager.focusBox).toHaveBeenLastCalledWith({ appId: "A" });
    expect(f.manager.windowManger.Logger.error).toHaveBeenCalledWith(
        expect.stringContaining("lazy focus failed for B: Error: room focus write failed")
    );
});

it("does not replay an old zIndex when focusing the failed Box", async () => {
    const f = fixture();
    let rejectSetup!: (error: Error) => void;
    const setup = new Promise<void>((_, reject) => { rejectSetup = reject; });
    const previous = f.app("A");
    previous.isSetup = true;
    previous.flushPendingZIndex = vi.fn();
    f.app("B", setup);
    f.attributes.focus = "A";
    f.manager._prevFocused = "A";
    f.manager.activeLazyAppId = "A";
    f.manager.boxManager.getBox = vi.fn((id: string) => ({ id, zIndex: id === "A" ? 315 : 300 }));
    f.manager.boxManager.getTopBox = vi.fn(() => ({ id: "A", zIndex: 315 }));
    f.manager.boxManager.setZIndex = vi.fn();
    f.manager.boxManager.teleBoxManager = { makeBoxTop: vi.fn() };

    const focus = f.manager.requestFocusAndWait("B");
    await flush();
    rejectSetup(new Error("setup failed"));
    await flush();

    expect(await focus).toBe(true);
    expect(previous.flushPendingZIndex).not.toHaveBeenCalled();
    expect(f.manager.boxManager.focusBox).toHaveBeenCalledWith({ appId: "B" });
    expect(f.attributes.focus).toBe("B");
});

it("keeps a failed Box focused without retrying setup on this page", async () => {
    const f = fixture();
    const box = { id: "B", zIndex: 100 };
    const app = f.app("B");
    app.ensureSetup = vi.fn().mockRejectedValueOnce(new Error("setup failed"))
        .mockImplementation(async () => { app.isSetup = true; });
    f.manager.boxManager.getBox = vi.fn(() => box);
    f.manager.boxManager.getTopBox = vi.fn(() => undefined);
    f.manager.boxManager.setZIndex = vi.fn((_: string, zIndex: number) => { box.zIndex = zIndex; });
    f.manager.boxManager.teleBoxManager = { makeBoxTop: vi.fn() };

    const firstFocus = f.manager.requestFocusAndWait("B");
    await flush();
    expect(f.manager.activeLazyAppId).toBe("B");
    expect(await firstFocus).toBe(true);
    expect(f.attributes.focus).toBe("B");
    expect(app.isSetup).toBe(false);
    f.manager.refreshLazyActivity(); await flush();
    expect(app.ensureSetup).toHaveBeenCalledTimes(1);

    expect(await f.manager.requestFocusAndWait("B")).toBe(true);
    expect(app.ensureSetup).toHaveBeenCalledTimes(1);
    expect(app.isSetup).toBe(false);
});

it("does not focus a failed setup after a newer target replaces it", async () => {
    const f = fixture();
    let rejectSetup!: (error: Error) => void;
    f.app("B", new Promise<void>((_, reject) => { rejectSetup = reject; }));
    const latest = f.app("C");
    const boxes = { B: { id: "B", zIndex: 100 }, C: { id: "C", zIndex: 101 } };
    f.manager.boxManager.getBox = vi.fn((id: "B" | "C") => boxes[id]);
    f.manager.boxManager.getTopBox = vi.fn(() => boxes.C);
    f.manager.boxManager.setZIndex = vi.fn();
    f.manager.boxManager.teleBoxManager = { makeBoxTop: vi.fn() };

    const oldFocus = f.manager.requestFocusAndWait("B"); await flush();
    const newFocus = f.manager.requestFocusAndWait("C");
    rejectSetup(new Error("setup failed")); await flush();

    expect(await oldFocus).toBe(false);
    expect(await newFocus).toBe(true);
    expect(latest.ensureSetup).toHaveBeenCalledOnce();
    expect(f.attributes.focus).toBe("C");
    expect(f.manager.boxManager.focusBox).not.toHaveBeenCalledWith({ appId: "B" });
});

it("recovers the highest Box during forceMaximized initialization", async () => {
    const f = fixture();
    const app = f.app("B");
    const box = { id: "B", zIndex: 101 };
    f.manager.windowManger.forceMaximized = true;
    f.manager.initialFocusRecoveryPending = true;
    f.manager.initialFocusRecoveryAppIds = new Set(["B"]);
    f.manager.boxManager.boxSize = 1;
    f.manager.boxManager.getTopBox = vi.fn(() => box);
    f.manager.boxManager.getBox = vi.fn(() => box);
    f.manager.boxManager.setZIndex = vi.fn();
    f.manager.boxManager.teleBoxManager = { makeBoxTop: vi.fn() };

    f.manager.focusByAttributes(f.attributes.apps); await flush();

    expect(f.attributes.focus).toBe("B");
    expect(app.ensureSetup).toHaveBeenCalledOnce();
    expect(f.manager.boxManager.focusBox).toHaveBeenCalledWith({ appId: "B" });
});

it.each([true, false])(
    "recovers an initial focus pointing to a deleted App; writable=%s",
    async writable => {
        const f = fixture();
        const app = f.app("B");
        const box = { id: "B", zIndex: 101 };
        f.attributes.focus = "deleted";
        f.manager.windowManger.forceMaximized = true;
        f.manager.windowManger.canOperate = writable;
        f.manager.initialFocusRecoveryPending = true;
        f.manager.initialFocusRecoverySource = "deleted";
        f.manager.initialFocusRecoveryAppIds = new Set(["B"]);
        f.manager.boxManager.boxSize = 1;
        f.manager.boxManager.getTopBox = vi.fn(() => box);
        f.manager.boxManager.getBox = vi.fn(() => box);
        f.manager.boxManager.setZIndex = vi.fn();
        f.manager.boxManager.teleBoxManager = { makeBoxTop: vi.fn() };

        // Initial autoruns may reconcile activity/focus before all Boxes exist.
        f.manager.refreshLazyActivity();
        f.manager.handleFocusChange("deleted");
        await flush();
        f.manager.focusByAttributes(f.attributes.apps);
        await flush();

        expect(app.ensureSetup).toHaveBeenCalledTimes(1);
        expect(f.attributes.focus).toBe(writable ? "B" : "deleted");
        expect(f.manager.boxManager.focusBox).toHaveBeenCalledWith({ appId: "B" });
        expect(f.manager.localApplianceFocusViewId).toBe(writable ? undefined : "B");
        Object.assign(f.attributes, {maximized: true});
        Object.assign(f.manager.windowManger, {appManager: f.manager});
        const wm = f.manager.windowManger;
        expect(WindowManager.prototype.getApplianceInteractionViewId.call(wm)).toBe("B");
        expect(WindowManager.prototype.getApplianceRenderIntents.call(wm).filter(v => v.visible))
            .toEqual([{viewId: "B", visible: true}]);
    }
);

it("does not recover a stale initial focus after the room focus changes", async () => {
    const f = fixture();
    f.app("B");
    f.attributes.focus = "other-deleted";
    f.manager.windowManger.forceMaximized = true;
    f.manager.initialFocusRecoveryPending = true;
    f.manager.initialFocusRecoverySource = "deleted";
    f.manager.initialFocusRecoveryAppIds = new Set(["B"]);
    f.manager.boxManager.boxSize = 1;
    f.manager.boxManager.getTopBox = vi.fn(() => ({ id: "B", zIndex: 101 }));

    f.manager.focusByAttributes(f.attributes.apps);
    await flush();

    expect(f.attributes.focus).toBe("other-deleted");
    expect(f.manager.boxManager.focusBox).not.toHaveBeenCalled();
});

it.each([true, false])(
    "close handoff waits for destruction, then focuses the remaining Box; cached=%s",
    async cached => {
        const f = fixture();
        const closing = deferred();
        const setup = deferred();
        const previous = f.app("A");
        previous.isSetup = true;
        const next = f.app("B", setup.promise);
        next.isSetup = cached;
        if (cached) f.manager.runtimeCache.set("B", { state: "ready", lastUsed: 1 });
        f.attributes.focus = "A";
        f.manager._prevFocused = "A";
        f.manager.activeLazyAppId = "A";
        const boxes: Record<string, { zIndex: number }> = {
            A: { zIndex: 101 }, B: { zIndex: 100 },
        };
        f.manager.boxManager.getBox = vi.fn((id: string) => boxes[id]);
        f.manager.boxManager.getTopBox = vi.fn((exclude?: string) =>
            Object.entries(boxes).filter(([id]) => id !== exclude)
                .sort((a, b) => b[1].zIndex - a[1].zIndex)[0]?.[1]);
        f.manager.boxManager.setZIndex = vi.fn((id: string, zIndex: number) => {
            boxes[id].zIndex = zIndex;
        });
        f.manager.boxManager.boxIsFocus = vi.fn(() => false);
        f.manager.boxManager.teleBoxManager = { makeBoxTop: vi.fn() };

        const close = f.manager.captureAppClose("A");
        f.manager.trackAppClose("A", closing.promise);
        previous.isDestroyed = true;
        f.manager.notifyAppDestroyed("A");
        delete (f.attributes.apps as Record<string, unknown>).A;
        f.manager.appProxies.delete("A");
        const handoff = f.manager.finishAppClose("A", close);
        await flush();
        expect(f.attributes.focus).toBe("A");
        expect(next.ensureSetup).not.toHaveBeenCalled();

        closing.resolve();
        await flush();
        if (!cached) {
            expect(next.ensureSetup).toHaveBeenCalledTimes(1);
            expect(f.attributes.focus).toBe("A");
            setup.resolve();
            await flush();
        } else {
            expect(next.ensureSetup).not.toHaveBeenCalled();
        }
        expect(f.attributes.focus).toBe("B");
        expect(f.manager.boxManager.focusBox).toHaveBeenCalledWith({ appId: "B" });
        expect(boxes.B.zIndex).toBeGreaterThan(101);
        await handoff;
    }
);

it("abandons an in-flight close handoff if the source descriptor is restored", async () => {
    const f = fixture();
    const setup = deferred();
    const next = f.app("B", setup.promise);
    f.attributes.focus = "A";
    f.manager._prevFocused = "A";
    f.manager.boxManager.getBox = vi.fn(() => ({ zIndex: 100 }));
    const close = f.manager.captureAppClose("A");
    const handoff = f.manager.finishAppClose("A", close, () => !f.attributes.apps["A"]);
    await flush();
    expect(next.ensureSetup).toHaveBeenCalledOnce();

    f.app("A");
    setup.resolve();
    await handoff;
    expect(f.attributes.focus).toBe("A");
    expect(f.manager.boxManager.focusBox).not.toHaveBeenCalled();
    expect(f.manager.pendingFocusCommit).toBeUndefined();
});

async function startCloseHandoffWithHeldSetup(loseWriteAccess = true) {
    const f = fixture(true);
    const setup = deferred();
    const apps = f.attributes.apps as Record<string, unknown>;
    apps.A = {};
    f.attributes.focus = "A";
    f.manager._prevFocused = "A";
    const next = f.app("B", setup.promise);
    f.manager.boxManager.getBox.mockReturnValue({ id: "B", zIndex: 100 });
    f.manager.boxManager.getTopBox = vi.fn(() => ({ id: "B", zIndex: 100 }));
    f.manager.boxManager.setZIndex = vi.fn();
    f.manager.boxManager.boxIsFocus = vi.fn(() => false);
    f.manager.boxManager.setReadonly = vi.fn();
    f.manager.boxManager.teleBoxManager = { makeBoxTop: vi.fn() };
    f.manager.store.cleanAppAttributes = (id: string) => {
        delete apps[id];
        return true;
    };
    Object.assign(next, { emitAppIsWritableChange: vi.fn() });
    const closing = f.manager.closeApp("A");
    await flush();
    expect(apps.A).toBeUndefined();
    expect(next.ensureSetup).toHaveBeenCalledOnce();
    const setWritable = (writable: boolean) => {
        f.manager.windowManger.canOperate = writable;
        f.manager.displayerWritableListener(!writable);
    };
    if (loseWriteAccess) setWritable(false);
    return { ...f, setup, apps, closing, setWritable, next };
}

it.each(["timeout", "new focus", "restored App"])(
    "a writable close watchdog cannot publish the unready successor after %s",
    async next => {
        const f = await startCloseHandoffWithHeldSetup(false);
        vi.advanceTimersByTime(30_001);
        await f.closing;
        expect(f.attributes.focus).toBe("A");
        expect(f.next.isSetup).toBe(false);
        expect(f.manager.boxManager.focusBox).not.toHaveBeenCalled();
        expect(f.manager.pendingCloseFocus).toBeUndefined();

        if (next === "new focus") {
            Object.assign(f.app("C"), { isSetup: true });
            f.manager.boxManager.getBox.mockImplementation((id: string) => ({ id, zIndex: 100 }));
            f.focus("C");
        } else if (next === "restored App") {
            f.apps.A = { kind: "Restored" };
        }
        f.setup.resolve();
        await flush();
        expect(f.attributes.focus).toBe(next === "new focus" ? "C" : "A");
        expect(f.manager.boxManager.focusBox).not.toHaveBeenCalledWith({ appId: "B" });
    }
);

it("resumes a read-only close watchdog through lazy setup after recovering write access", async () => {
    const f = await startCloseHandoffWithHeldSetup();
    vi.advanceTimersByTime(30_001);
    await f.closing;
    f.setWritable(true);
    await flush();
    expect(f.attributes.focus).toBe("A");
    expect(f.next.isSetup).toBe(false);
    expect(f.manager.boxManager.focusBox).not.toHaveBeenCalled();
    f.setup.resolve();
    await flush();
    expect(f.attributes.focus).toBe("B");
    expect(f.manager.boxManager.focusBox).toHaveBeenCalledWith({ appId: "B" });
});

it.each([true, false])(
    "retains close focus recovery until the page is visible; hidden when write access returns=%s",
    async hiddenAtRecovery => {
        const f = await startCloseHandoffWithHeldSetup();
        if (hiddenAtRecovery) {
            f.setup.resolve();
            await f.closing;
        } else {
            vi.advanceTimersByTime(30_001);
            await f.closing;
        }
        const visibility = vi.spyOn(document, "visibilityState", "get")
            .mockReturnValue(hiddenAtRecovery ? "hidden" : "visible");
        f.setWritable(true);
        await flush();
        if (!hiddenAtRecovery) {
            visibility.mockReturnValue("hidden");
            f.manager.refreshLazyActivity();
            f.setup.resolve();
            await flush();
        }
        expect(f.attributes.focus).toBe("A");
        expect(f.manager.pendingCloseFocus?.appId).toBe("A");
        expect(f.manager.boxManager.focusBox).not.toHaveBeenCalledWith({ appId: "B" });
        visibility.mockReturnValue("visible");
        f.manager.refreshLazyActivity();
        await flush();
        expect(f.attributes.focus).toBe("B");
        expect(f.manager.boxManager.focusBox).toHaveBeenCalledWith({ appId: "B" });
        expect(f.manager.pendingCloseFocus).toBeUndefined();
    }
);

it.each(["new focus", "restored App"])(
    "cancels a writable recovery still waiting for setup after a %s",
    async next => {
        const f = await startCloseHandoffWithHeldSetup();
        vi.advanceTimersByTime(30_001);
        await f.closing;
        f.setWritable(true);
        await flush();
        if (next === "new focus") {
            Object.assign(f.app("C"), { isSetup: true });
            f.focus("C");
        } else {
            f.apps.A = { kind: "Restored" };
        }
        f.setup.resolve();
        await flush();
        expect(f.attributes.focus).toBe(next === "new focus" ? "C" : "A");
        expect(f.manager.boxManager.focusBox).not.toHaveBeenCalledWith({ appId: "B" });
        expect(f.manager.pendingCloseFocus).toBeUndefined();
    }
);

it.each(["setup", "watchdog", "writable feedback"])(
    "recovers the close handoff interrupted by loss of write access via %s",
    async transition => {
        const f = await startCloseHandoffWithHeldSetup();
        if (transition === "writable feedback") {
            const settle = f.manager.settlePendingFocusCommit.bind(f.manager);
            vi.spyOn(f.manager, "settlePendingFocusCommit").mockImplementation((...args: any[]) => {
                settle(...args);
                if (args[0] === "B" && args[1] === false) f.setWritable(true);
            });
        }
        if (transition === "watchdog") vi.advanceTimersByTime(30_001);
        f.setup.resolve();
        let closed = false;
        void f.closing.then(() => { closed = true; });
        await flush();
        expect(closed).toBe(true);
        if (transition !== "writable feedback") {
            expect(f.attributes.focus).toBe("A");
            expect(f.manager.pendingCloseFocus?.appId).toBe("A");
            f.setWritable(true);
        }
        await flush();
        expect(f.attributes.focus).toBe("B");
        expect(f.manager.boxManager.focusBox).toHaveBeenCalledWith({ appId: "B" });
        expect(f.manager.pendingCloseFocus).toBeUndefined();
    }
);

it.each(["new focus", "restored App", "destroyed Room"])(
    "does not recover an interrupted close over a %s",
    async next => {
        const f = await startCloseHandoffWithHeldSetup();
        f.setup.resolve();
        await flush();
        expect(f.manager.pendingCloseFocus?.appId).toBe("A");
        if (next === "new focus") {
            Object.assign(f.app("C"), {
                isSetup: true,
                emitAppIsWritableChange: vi.fn(),
            });
            f.focus("C");
        } else if (next === "restored App") {
            f.apps.A = { kind: "Restored" };
        } else {
            f.manager.displayer.callbacks.off = vi.fn();
            f.manager.appProxies.clear();
            f.manager.appListeners = { removeListeners: vi.fn() };
            f.manager.sideEffectManager = { flushAll: vi.fn() };
            f.manager.destroy();
            const newRoom = fixture();
            newRoom.focus("B");
            f.setWritable(true);
            expect(newRoom.attributes.focus).toBe("B");
        }
        const expectedFocus = next === "new focus" ? "C" : "A";
        f.setWritable(true);
        await f.closing;
        await flush();
        expect(f.attributes.focus).toBe(expectedFocus);
        expect(f.manager.boxManager.focusBox).not.toHaveBeenCalledWith({ appId: "B" });
        expect(f.manager.pendingCloseFocus).toBeUndefined();
    }
);

it("recovers the highest Box locally on a read-only client", async () => {
    const f = fixture();
    const lower = f.app("A");
    const app = f.app("B");
    const boxes = {
        A: { id: "A", zIndex: 200 },
        B: { id: "B", zIndex: 101 },
    };
    f.manager.windowManger.forceMaximized = true;
    f.manager.windowManger.canOperate = false;
    f.manager.initialFocusRecoveryPending = true;
    f.manager.initialFocusRecoveryAppIds = new Set(["A", "B"]);
    (f.attributes.apps as any).A.state = { zIndex: 99 };
    (f.attributes.apps as any).B.state = { zIndex: 101 };
    f.manager.boxManager.boxSize = 2;
    f.manager.boxManager.getTopBox = vi.fn(() => boxes.A);
    f.manager.boxManager.getBox = vi.fn((id: "A" | "B") => boxes[id]);
    f.manager.boxManager.setZIndex = vi.fn();
    f.manager.boxManager.teleBoxManager = { makeBoxTop: vi.fn() };

    f.manager.focusByAttributes(f.attributes.apps); await flush();

    expect(f.attributes.focus).toBeUndefined();
    expect(app.ensureSetup).toHaveBeenCalledOnce();
    expect(lower.ensureSetup).not.toHaveBeenCalled();
    expect(f.manager.boxManager.focusBox).toHaveBeenCalledWith({ appId: "B" });
    expect(f.manager.store.updateAppState).not.toHaveBeenCalled();
    expect(f.manager.isLazyFocusCommitted("B")).toBe(true);
    expect(f.manager.isLazyResourceFocused("B")).toBe(true);
    expect(f.manager.localApplianceFocusViewId).toBe("B");
    Object.assign(f.attributes, {maximized: true});
    const wm = Object.assign(f.manager.windowManger, {appManager: f.manager});
    expect(WindowManager.prototype.getApplianceInteractionViewId.call(wm)).toBe("B");
    expect(WindowManager.prototype.getApplianceRenderIntents.call(wm).filter(v => v.visible))
        .toEqual([{viewId: "B", visible: true}]);
    f.manager.refreshLazyActivity(); await flush();
    expect(app.ensureSetup).toHaveBeenCalledOnce();
    expect(f.manager.localApplianceFocusViewId).toBe("B");
    f.attributes.minimized = true;
    expect(f.manager.localApplianceFocusViewId).toBeUndefined();
    f.attributes.minimized = false;
    f.focus("A"); await flush();
    expect(f.manager.localApplianceFocusViewId).toBeUndefined();
});

it("keeps a read-only recovered Box focused after setup failure", async () => {
    const f = fixture();
    const app = f.app("B");
    app.ensureSetup = vi.fn().mockRejectedValue(new Error("setup failed"));
    const box = { id: "B", zIndex: 101 };
    f.manager.windowManger.forceMaximized = true;
    f.manager.windowManger.canOperate = false;
    f.manager.initialFocusRecoveryPending = true;
    f.manager.initialFocusRecoveryAppIds = new Set(["B"]);
    (f.attributes as any).focus = null;
    f.manager.boxManager.boxSize = 1;
    f.manager.boxManager.getTopBox = vi.fn(() => box);
    f.manager.boxManager.getBox = vi.fn(() => box);
    f.manager.boxManager.setZIndex = vi.fn();
    f.manager.boxManager.teleBoxManager = { makeBoxTop: vi.fn() };

    f.manager.focusByAttributes(f.attributes.apps); await flush();

    expect(f.attributes.focus).toBeNull();
    expect(app.isSetup).toBe(false);
    expect(f.manager.boxManager.focusBox).toHaveBeenCalledWith({ appId: "B" });
    f.manager.refreshLazyActivity(); await flush();
    expect(app.ensureSetup).toHaveBeenCalledTimes(1);
    expect(f.manager.activeLazyAppId).toBe("B");
    expect(f.manager.isLazyFocusCommitted("B")).toBe(true);
    expect(f.manager.isLazyResourceFocused("B")).toBe(false);
});

it("does not infer focus from top zIndex outside forceMaximized initialization", async () => {
    const f = fixture();
    const app = f.app("B");
    f.manager.initialFocusRecoveryPending = true;
    f.manager.initialFocusRecoveryAppIds = new Set(["B"]);
    f.manager.boxManager.boxSize = 1;
    f.manager.boxManager.getTopBox = vi.fn(() => ({ id: "B", zIndex: 101 }));

    f.manager.focusByAttributes(f.attributes.apps); await flush();

    expect(f.attributes.focus).toBeUndefined();
    expect(app.ensureSetup).not.toHaveBeenCalled();
});

it("the sole focus request yields a direct setup at its original 10s deadline", async () => {
    const f = fixture(); const a = deferred(); f.app("A", a.promise); const e = f.app("E");
    const setup = f.manager.enqueueAppSetup("A"); await flush();
    vi.advanceTimersByTime(6_000); f.focus("E"); await flush();
    vi.advanceTimersByTime(3_999); await flush(); expect(e.ensureSetup).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1); await flush(); expect(e.ensureSetup).toHaveBeenCalledOnce();
    expect(f.manager.activeLazyAppId).toBe("E");
    a.resolve(); await setup; await flush(); expect(f.manager.activeLazyAppId).toBe("E");
});

it("keeps the latest setup active while earlier yielded work finishes late", async () => {
    const f = fixture(); const aSetup = deferred(); const eSetup = deferred();
    const a = f.app("A", aSetup.promise); const e = f.app("E", eSetup.promise);
    f.focus("A"); await flush();
    expect(a.ensureSetup).toHaveBeenCalledOnce();
    f.focus("E"); await flush();

    vi.advanceTimersByTime(9_999); await flush();
    expect(e.ensureSetup).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1); await flush();
    expect(e.ensureSetup).toHaveBeenCalledOnce();
    expect(f.manager.setupStartedAt.has("A")).toBe(true);
    expect(f.manager.setupStartedAt.has("E")).toBe(true);

    eSetup.resolve(); await flush();
    expect(f.manager.activeLazyAppId).toBe("E");
    aSetup.resolve(); await flush();
    expect(f.manager.activeLazyAppId).toBe("E");
});

it("skips every queued old setup before yielding to the latest focus", async () => {
    const f = fixture(); const a = deferred();
    f.app("A", a.promise);
    const b = f.app("B"); const e = f.app("E");
    const running = f.manager.enqueueAppSetup("A"); await flush();
    const queued = f.manager.enqueueAppSetup("B").catch(() => undefined);
    expect(f.manager.setupTaskQueue.size).toBe(1);
    f.focus("E"); await queued; await flush();
    expect(f.manager.setupTaskQueue.size).toBe(0);

    vi.advanceTimersByTime(10_000); await flush();
    expect(b.ensureSetup).not.toHaveBeenCalled();
    expect(e.ensureSetup).toHaveBeenCalledOnce();
    a.resolve(); await running;
});

it("an added App waits on the same latest pending slot and is not set up after replacement", async () => {
    const f = fixture();
    const a = deferred();
    f.app("A", a.promise);
    const b = f.app("B");
    b.waitForSetup = vi.fn(() => new Promise<void>(() => undefined));
    const e = f.app("E");
    f.focus("A"); await flush();
    f.focus("B");
    const waiting = f.manager.waitForLazyAddedAppSetup("B", b);
    f.focus("E");
    await expect(waiting).rejects.toMatchObject({ reason: "superseded" });
    vi.advanceTimersByTime(10_000); await flush();
    expect(b.ensureSetup).not.toHaveBeenCalled();
    expect(e.ensureSetup).toHaveBeenCalledOnce();
    a.resolve(); await flush();
});

it("waits for a failed added App to commit room and Box focus before resolving", async () => {
    const f = fixture();
    let rejectSetup!: (error: Error) => void;
    const app = f.app("B", new Promise<void>((_, reject) => { rejectSetup = reject; }));
    const box = { id: "B", zIndex: 100 };
    let focusedBox: string | undefined;
    f.manager.boxManager.getBox = vi.fn(() => box);
    f.manager.boxManager.getTopBox = vi.fn(() => undefined);
    f.manager.boxManager.setZIndex = vi.fn((_: string, value: number) => { box.zIndex = value; });
    f.manager.boxManager.focusBox = vi.fn(({ appId }: { appId: string }) => { focusedBox = appId; });
    f.manager.boxManager.boxIsFocus = vi.fn((appId: string) => focusedBox === appId);
    f.manager.boxManager.teleBoxManager = { makeBoxTop: vi.fn() };
    f.manager.windowManger.safeSetAttributes = vi.fn(({ focus }: { focus: string }) => {
        setTimeout(() => f.focus(focus), 1);
    });

    f.manager.requestFocus("B");
    const waiting = f.manager.waitForLazyAddedAppSetup("B", app);
    await flush();
    rejectSetup(new Error("setup failed"));
    await flush();
    let settled = false;
    void waiting.then(() => { settled = true; });
    expect(settled).toBe(false);
    expect(f.attributes.focus).toBeUndefined();
    expect(focusedBox).toBeUndefined();

    vi.advanceTimersByTime(1);
    await flush();
    await expect(waiting).resolves.toBeUndefined();
    expect(f.attributes.focus).toBe("B");
    expect(focusedBox).toBe("B");
    expect(app.isSetup).toBe(false);
});

it("publishes only the final pending App scene after setup and focus", async () => {
    const f = fixture();
    const aSetup = deferred();
    const a = f.app("A", aSetup.promise);
    const b = f.app("B");
    f.focus("A"); await flush();
    f.focus("B"); await flush();
    expect(a.setScenePath).not.toHaveBeenCalled();
    expect(b.setScenePath).not.toHaveBeenCalled();

    aSetup.resolve(); await flush();
    expect(a.setScenePath).not.toHaveBeenCalled();
    expect(a.setViewFocusScenePath).not.toHaveBeenCalled();
    expect(b.setViewFocusScenePath).toHaveBeenCalledOnce();
    expect(b.setScenePath).toHaveBeenCalledOnce();
    expect(f.manager.activeLazyAppId).toBe("B");
});

it("publishes the scene of a warm App without setting it up again", async () => {
    const f = fixture();
    const b = f.app("B");
    b.isSetup = true;
    f.focus("B"); await flush();
    expect(b.ensureSetup).not.toHaveBeenCalled();
    expect(b.setViewFocusScenePath).toHaveBeenCalledOnce();
    expect(b.setScenePath).toHaveBeenCalledOnce();
});

it("does not republish the unchanged focused scene when another App is removed", async () => {
    const f = fixture();
    const b = f.app("B");
    f.app("removed");
    b.isSetup = true;
    f.focus("B");
    await flush();
    expect(b.setScenePath).toHaveBeenCalledOnce();
    b.setScenePath.mockClear();
    b.setViewFocusScenePath.mockClear();

    // A remote close changes the descriptors while the surviving App remains
    // focused. Re-publishing here can arrive after that App's later deletion.
    delete (f.attributes.apps as Record<string, unknown>).removed;
    f.manager.appProxies.delete("removed");
    f.manager.boxManager.boxSize = 1;
    f.manager.boxManager.getBox.mockReturnValue({ zIndex: 1 });
    f.manager.focusByAttributes(f.attributes.apps);
    await flush();

    expect(b.setViewFocusScenePath).toHaveBeenCalledOnce();
    expect(b.setScenePath).not.toHaveBeenCalled();
    expect(f.manager.activeLazyAppId).toBe("B");
    expect(f.attributes.focus).toBe("B");
});

it("does not focus a stale App if scene publication is superseded", async () => {
    const f = fixture();
    const b = f.app("B");
    const c = f.app("C");
    b.isSetup = true;
    b.setScenePath.mockImplementation(() => f.focus("C"));
    f.focus("B"); await flush();
    expect(f.manager.boxManager.focusBox).not.toHaveBeenCalledWith({ appId: "B" });
    expect(f.manager.activeLazyAppId).toBe("C");
    expect(c.setScenePath).toHaveBeenCalledOnce();
});

it("bounds an added App wait while physical setups are still pending", async () => {
    const f = fixture();
    const a = deferred(); const bSetup = deferred(); const bReady = deferred();
    f.app("A", a.promise);
    const b = f.app("B", bSetup.promise);
    b.waitForSetup = vi.fn(() => bReady.promise);
    f.focus("A"); await flush();
    f.focus("B");
    const waiting = f.manager.waitForLazyAddedAppSetup("B", b);
    const outcome = waiting.catch((error: unknown) => error);
    vi.advanceTimersByTime(9_999); await flush();
    expect(b.ensureSetup).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1); await flush();
    expect(b.ensureSetup).toHaveBeenCalledOnce();
    vi.advanceTimersByTime(9_999); await flush();
    vi.advanceTimersByTime(1); await flush();
    expect(await outcome).toBeInstanceOf(LazySetupWaitError);
    expect(f.manager.windowManger.Logger.error).toHaveBeenCalledWith(
        expect.stringContaining("lazy add setup wait timeout")
    );
    a.resolve(); bSetup.resolve(); bReady.resolve(); await flush();
});

it("direct setup completion wakes the sole pending target before the deadline", async () => {
    const f = fixture(); const a = deferred(); f.app("A", a.promise); const e = f.app("E");
    const setup = f.manager.enqueueAppSetup("A"); f.focus("E"); await flush();
    vi.advanceTimersByTime(2_000); a.resolve(); await setup; await flush();
    expect(e.ensureSetup).toHaveBeenCalledOnce();
    expect(f.manager.windowManger.Logger.warn).not.toHaveBeenCalled();
});

it("arbitrates a direct setup that starts after the focus intent was taken", async () => {
    const f = fixture(); const a = deferred(); f.app("A", a.promise); const e = f.app("E");
    f.focus("E"); // active intent, its async run has not enqueued E yet
    const setup = f.manager.enqueueAppSetup("A"); await flush();
    vi.advanceTimersByTime(9_999); await flush(); expect(e.ensureSetup).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1); await flush(); expect(e.ensureSetup).toHaveBeenCalledOnce();
    a.resolve(); await setup;
});

it("mainView is a real latest target during minimize and does not setup skipped apps", async () => {
    const f = fixture(true); const a = deferred(); f.app("A", a.promise); const e = f.app("E");
    f.manager.boxManager.minimized = false;
    f.manager.boxManager.setMinimized = (min: boolean) => { f.manager.boxManager.minimized = min; };
    f.focus("A"); await flush(); f.focus("E");
    f.attributes.minimized = true; f.manager.onMinimized(true); f.manager.requestMainViewFocus();
    // Track completion independently from immediate Attribute blur.
    f.manager.activeLazyAppId = "A";
    await flush(); vi.advanceTimersByTime(9_999); await flush();
    expect(f.manager.activeLazyAppId).toBe("A");
    vi.advanceTimersByTime(1); await flush(); await f.manager.lazyFocusQueue;
    expect(f.manager.desiredLazyFocus).toMatchObject({ focused: undefined });
    expect(f.manager.activeLazyAppId).toBeUndefined();
    expect(e.ensureSetup).not.toHaveBeenCalled();
    expect(f.attributes.focus).toBeUndefined();
    a.resolve(); await flush(); expect(f.attributes.focus).toBeUndefined();
});

it("mainView completes immediately when direct setup finishes while hidden", async () => {
    const f = fixture(); const a = deferred(); f.app("A", a.promise);
    const setup = f.manager.enqueueAppSetup("A");
    f.focus("A"); await flush();
    vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
    f.focus(undefined); f.manager.activeLazyAppId = "A";
    a.resolve(); await setup; await flush();
    expect(f.manager.activeLazyAppId).toBeUndefined();
});

it("mainView does not collide with an app whose id is the string undefined", async () => {
    const f = fixture(); const a = deferred(); f.app("undefined", a.promise);
    f.focus("undefined"); await flush(); f.focus(undefined);
    vi.advanceTimersByTime(10_000); await flush(); await f.manager.lazyFocusQueue;
    expect(f.manager.setupTaskQueue.current).toBeUndefined();
    expect(f.manager.desiredLazyFocus.focused).toBeUndefined();
    a.resolve(); await flush();
});

it("a newer app replaces mainView pending but stays suspended until restore", async () => {
    const f = fixture(); const a = deferred(); f.app("A", a.promise); const e = f.app("E");
    f.focus("A"); await flush(); f.attributes.minimized = true;
    f.focus(undefined); f.focus("E");
    vi.advanceTimersByTime(12_000); await flush(); expect(e.ensureSetup).not.toHaveBeenCalled();
    f.attributes.minimized = false; f.manager.refreshLazyActivity(); await flush();
    expect(e.ensureSetup).toHaveBeenCalledOnce(); expect(f.manager.activeLazyAppId).toBe("E");
    a.resolve(); await flush();
});

it("logs conflicting historical boxesStatus once without changing it or unblocking setup", async () => {
    const f = fixture(); const e = f.app("E"); f.manager.useBoxesStatus = false;
    (f.attributes as any).boxesStatus = { E: "minimized" };
    f.focus("E"); f.manager.refreshLazyActivity(); await flush();
    vi.advanceTimersByTime(20_000); await flush();
    expect(e.ensureSetup).not.toHaveBeenCalled();
    expect(f.manager.windowManger.Logger.error).toHaveBeenCalledOnce();
    expect(f.manager.windowManger.Logger.error).toHaveBeenCalledWith(expect.stringContaining("appId: E"));
    expect((f.attributes as any).boxesStatus.E).toBe("minimized");
    // Only an external state change, not the diagnostic, can open the gate.
    (f.attributes as any).boxesStatus.E = "maximized"; f.manager.refreshLazyActivity(); await flush();
    expect(e.ensureSetup).toHaveBeenCalledOnce();
});

it("restores local box state before activity notification and awaits activation completion", async () => {
    const f = fixture(true); const a = f.app("A"); const release = deferred();
    a.isSetup = true; f.attributes.focus = "A"; f.manager._prevFocused = "A";
    f.manager.boxManager.minimized = true;
    f.manager.boxManager.setMinimized = vi.fn((min: boolean) => { f.manager.boxManager.minimized = min; });
    a.emitAppActivityEvent.mockImplementation(async () => {
        expect(f.manager.boxManager.minimized).toBe(false);
        await release.promise;
        return true;
    });
    f.manager.onMinimized(false);
    let done = false;
    const focusing = f.manager.requestFocusAndWait("A").then((result: boolean) => { done = true; return result; });
    await flush(); expect(done).toBe(false);
    release.resolve(); await flush(); await expect(focusing).resolves.toBe(true);
});

it("mainView request supersedes an uncommitted TeleBox intent even if Attribute focus was already undefined", async () => {
    const f = fixture(); const a = deferred(); const proxy = f.app("A", a.promise);
    f.manager.handleBoxFocus({ appId: "A", source: "telebox" }); await flush();
    expect(proxy.ensureSetup).toHaveBeenCalledOnce(); expect(f.attributes.focus).toBeUndefined();
    f.attributes.minimized = true; f.manager.requestMainViewFocus();
    expect(f.manager.desiredLazyFocus.focused).toBeUndefined();
    vi.advanceTimersByTime(10_000); await flush();
    await f.manager.lazyFocusQueue;
    a.resolve(); await flush(); expect(f.attributes.focus).toBeUndefined();
});

it("does not commit a TeleBox target removed during cache eviction", async () => {
    const f = fixture(); const b = f.app("B"); const eviction = deferred();
    f.manager.evictBeforeSetup = vi.fn(() => eviction.promise);
    const write = vi.spyOn(f.manager.windowManger, "safeSetAttributes");
    f.manager.handleBoxFocus({ appId: "B", source: "telebox" });
    await flush();
    expect(f.manager.evictBeforeSetup).toHaveBeenCalledWith("B", expect.any(Function));

    delete (f.attributes.apps as Record<string, unknown>).B;
    eviction.resolve(); await flush();
    expect(b.ensureSetup).not.toHaveBeenCalled();
    expect(write).not.toHaveBeenCalledWith({ focus: "B" });
    expect(f.attributes.focus).toBeUndefined();
});

it("a new minimize during release prevents a stale successful focus commit", async () => {
    const f = fixture(); const a = f.app("A"); const release = deferred(); a.isSetup = true;
    a.emitAppActivityEvent.mockImplementation(async () => { await release.promise; return true; });
    const focusing = f.manager.requestFocusAndWait("A"); await flush();
    f.attributes.minimized = true; f.manager.refreshLazyActivity();
    release.resolve(); await flush(); await expect(focusing).resolves.toBe(false);
    expect(f.manager.boxManager.focusBox).not.toHaveBeenCalled();
});

it("uses one pending slot for synchronized, API and TeleBox requests", async () => {
    const f = fixture(); const a = deferred(); f.app("A", a.promise);
    const b = f.app("B"); const c = f.app("C"); const e = f.app("E");
    f.focus("A"); await flush();
    const api = f.manager.requestFocusAndWait("B");
    f.focus("C");
    f.manager.handleBoxFocus({ appId: "E", source: "telebox" });
    await expect(api).resolves.toBe(false); await flush();
    expect(b.ensureSetup).not.toHaveBeenCalled(); expect(c.ensureSetup).not.toHaveBeenCalled();
    expect(e.ensureSetup).not.toHaveBeenCalled();
    vi.advanceTimersByTime(10_000); await flush();
    expect(e.ensureSetup).toHaveBeenCalledOnce(); expect(f.manager.activeLazyAppId).toBe("E");
    expect(f.manager.settingUpApps.has("A")).toBe(true);
    a.resolve(); await flush(); expect(f.manager.activeLazyAppId).toBe("E");
    expect(f.manager.windowManger.Logger.warn).toHaveBeenCalledWith(expect.stringContaining("setup yielded"));
});

it("waits for the remaining age after minimizing, preserving synchronized pending", async () => {
    const f = fixture(); const a = deferred(); f.app("A", a.promise); const e = f.app("E");
    f.focus("A"); await flush();
    f.attributes.minimized = true; f.manager.refreshLazyActivity();
    f.focus("E"); await flush();
    vi.advanceTimersByTime(6_000); f.attributes.minimized = false; f.manager.refreshLazyActivity();
    await flush(); expect(e.ensureSetup).not.toHaveBeenCalled();
    vi.advanceTimersByTime(3_999); await flush(); expect(e.ensureSetup).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1); await flush(); expect(e.ensureSetup).toHaveBeenCalledOnce();
    a.resolve(); await flush();
});

it("retains the latest focus while hidden even with an idle setup queue", async () => {
    const f = fixture(); const e = f.app("E");
    vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
    f.focus("E"); vi.advanceTimersByTime(12_000); await flush();
    expect(e.ensureSetup).not.toHaveBeenCalled();
    vi.spyOn(document, "visibilityState", "get").mockReturnValue("visible");
    f.manager.refreshLazyActivity(); await flush();
    expect(e.ensureSetup).toHaveBeenCalledOnce(); expect(f.manager.activeLazyAppId).toBe("E");
});

it("reattaches the original A setup after yielding A then focusing back", async () => {
    const f = fixture(); const a = deferred(); const proxy = f.app("A", a.promise); f.app("E");
    f.focus("A"); await flush(); f.focus("E");
    vi.advanceTimersByTime(10_000); await flush();
    f.focus("A"); await flush(); expect(proxy.ensureSetup).toHaveBeenCalledOnce();
    a.resolve(); await flush(); expect(f.manager.activeLazyAppId).toBe("A");
    expect(proxy.ensureSetup).toHaveBeenCalledOnce();
});

it("a focus event completing after a newer synchronized focus cannot commit the old app", async () => {
    const f = fixture(); const releasing = deferred(); const a = f.app("A"); const e = f.app("E");
    a.isSetup = true; e.isSetup = true;
    a.emitAppFocusEvent.mockImplementation((focused: boolean) => focused ? releasing.promise.then(() => true) : Promise.resolve(true));
    f.focus("A"); await flush(); f.focus("E"); releasing.resolve(); await flush();
    expect(f.manager.boxManager.focusBox).not.toHaveBeenCalledWith({ appId: "A" });
    expect(f.manager.activeLazyAppId).toBe("E");
});

it("same focus resumes after unminimize without a new Attribute focus event", async () => {
    const f = fixture(); const a = f.app("A"); f.focus("A"); await flush();
    f.attributes.minimized = true; f.manager.refreshLazyActivity(); await flush();
    f.attributes.minimized = false; f.manager.refreshLazyActivity(); await flush();
    expect(a.ensureSetup).toHaveBeenCalledOnce();
    expect(a.emitAppActivityEvent.mock.calls.length).toBeGreaterThan(2);
    expect(f.manager.activeLazyAppId).toBe("A");
});

it("does not lose A blur when intermediate intents are replaced during A release", async () => {
    const f = fixture(); const releasing = deferred(); const a = f.app("A");
    a.isSetup = true;
    a.emitAppFocusEvent.mockImplementation((focused: boolean) => focused ? releasing.promise.then(() => true) : Promise.resolve(true));
    const b = f.app("B"); f.app("C"); f.app("E");
    f.focus("A"); await flush();
    f.focus("B"); f.focus("C"); f.focus("E"); await flush();
    expect(a.emitAppFocusEvent).toHaveBeenCalledWith(false);
    expect(b.ensureSetup).not.toHaveBeenCalled();
    releasing.resolve(); await flush();
    expect(f.manager.activeLazyAppId).toBe("E");
});

it("waits for a started minimized teardown before rebuilding the same target", async () => {
    const f = fixture(); const a = f.app("A");
    a.kind = "Presentation";
    const teardown = deferred();
    a.teardown.mockImplementation(async () => { await teardown.promise; a.isSetup = false; });
    f.focus("A"); await flush();
    f.attributes.minimized = true; f.manager.minimizedRevision = 1;
    f.manager.refreshLazyActivity();
    f.manager.minimizedCleanup = f.manager.teardownAllRuntimeCaches(); await flush();
    expect(a.teardown).toHaveBeenCalledOnce();
    f.attributes.minimized = false; f.manager.minimizedRevision = 2;
    f.manager.refreshLazyActivity(); await flush();
    expect(a.ensureSetup).toHaveBeenCalledOnce();
    teardown.resolve(); await flush();
    expect(a.ensureSetup).toHaveBeenCalledTimes(2);
    expect(f.manager.activeLazyAppId).toBe("A");
    expect(f.manager.runtimeCache.get("A").state).toBe("ready");
});

it("explicit synchronized no-focus while minimized replaces pending and never restores old A", async () => {
    const f = fixture(); f.attributes.minimized = true; const a = f.app("A");
    f.focus("A"); f.focus(undefined); await flush();
    f.attributes.minimized = false; f.manager.refreshLazyActivity(); await flush();
    expect(a.ensureSetup).not.toHaveBeenCalled(); expect(f.attributes.focus).toBeUndefined();
});

it("late failed setup cannot delete the cache of a recreated same-id proxy", async () => {
    const f = fixture();
    let reject!: (error: Error) => void;
    const original = f.app("A", new Promise<void>((_, fail) => { reject = fail; }));
    const setup = f.manager.enqueueAppSetup("A"); await flush();
    original.isDestroyed = true; f.manager.notifyAppDestroyed("A");
    const replacement = f.app("A"); replacement.isSetup = true;
    f.manager.touchRuntime("A");
    reject(new Error("old attempt failed"));
    await expect(setup).rejects.toThrow("old attempt failed");
    expect(f.manager.runtimeCache.get("A").state).toBe("ready");
    expect(f.manager.appProxies.get("A")).toBe(replacement);
});

it("releases a destroyed app's physical setup blocker before setting up the next addApp", async () => {
    const f = fixture();
    const running = deferred();
    const old = f.app("A", running.promise);
    const next = f.app("B");
    const setup = f.manager.enqueueAppSetup("A");
    await flush();
    expect(old.ensureSetup).toHaveBeenCalledOnce();

    old.isDestroyed = true;
    f.manager.appProxies.delete("A");
    delete (f.attributes.apps as Record<string, unknown>).A;
    f.manager.notifyAppDestroyed("A");
    f.manager.beforeAddApp = vi.fn().mockResolvedValue({ appId: "B", needFocus: true });
    f.manager.baseInsertApp = vi.fn().mockResolvedValue({ id: "B" });
    f.manager.afterAddApp = vi.fn();
    f.manager.waitForLazyAddedAppSetup = vi.fn().mockResolvedValue(undefined);
    expect(await f.manager.addApp({ kind: "Slide" }, false)).toBe("B");
    expect(f.manager.setupStartedAt.has("A")).toBe(true);
    expect(next.ensureSetup).not.toHaveBeenCalled();

    running.resolve();
    await setup;
    await flush();
    expect(f.manager.setupStartedAt.has("A")).toBe(false);
    expect(next.ensureSetup).toHaveBeenCalledOnce();
    expect(f.attributes.focus).toBe("B");
});

it("destroying an unstarted target removes only its pending setup", async () => {
    const f = fixture(); const a = deferred();
    f.app("A", a.promise);
    const b = f.app("B"); const e = f.app("E");
    b.waitForSetup = vi.fn(() => new Promise<void>(() => undefined));
    f.focus("A"); await flush();
    f.focus("B");
    const waiting = f.manager.waitForLazyAddedAppSetup("B", b);
    f.manager.notifyAppDestroyed("B");
    await expect(waiting).rejects.toMatchObject({ reason: "destroyed" });
    expect(f.manager.desiredLazyFocus).toBeUndefined();
    f.focus("E");
    vi.advanceTimersByTime(10_000); await flush();
    expect(b.ensureSetup).not.toHaveBeenCalled();
    expect(e.ensureSetup).toHaveBeenCalledOnce();
    a.resolve(); await flush();
});

it("releases a hung renderer eviction without removing the live runtime", async () => {
    const f = fixture();
    const proxy = f.app("A");
    proxy.isSetup = true;
    f.manager.runtimeCache.set("A", {state: "ready", lastUsed: 1});
    f.manager.windowManger._appliancePlugin = {forceTeardown: vi.fn(() => new Promise(() => {}))};
    const pending = f.manager.teardownRuntime("A");
    await flush();
    expect(f.manager.runtimeCache.get("A").state).toBe("tearing-down");
    vi.advanceTimersByTime(20_000);
    await pending;
    expect(f.manager.runtimeCache.get("A").state).toBe("pinned");
    expect(proxy.teardown).not.toHaveBeenCalled();
    const next = vi.fn();
    await f.manager.setupTaskQueue.push("setup:next", () => 0, next);
    expect(next).toHaveBeenCalledOnce();

    // A successful later focus restores cache eligibility. A subsequent
    // eviction can reclaim the renderer without tearing down Slide runtime.
    f.manager.windowManger._appliancePlugin.forceTeardown.mockResolvedValue(true);
    f.manager.windowManger._appliancePlugin.reSetup = vi.fn().mockResolvedValue(true);
    Object.assign(proxy, {view: {divElement: document.createElement("div")}});
    f.manager.windowManger.maxCachedAppsInMaximizedMode = 1;
    f.manager.boxManager.getBox = vi.fn((id: string) => ({ id, zIndex: 1 }));
    f.manager.boxManager.getTopBox = vi.fn(() => ({ zIndex: 1 }));
    f.manager.boxManager.setZIndex = vi.fn();
    f.manager.boxManager.teleBoxManager = { makeBoxTop: vi.fn() };
    f.focus("A");
    await flush();
    expect(f.manager.runtimeCache.get("A")?.state).toBe("ready");
    const other = f.app("B");
    f.focus("B");
    await flush();
    expect(other.isSetup).toBe(true);
    expect(f.manager.runtimeCache.has("A")).toBe(false);
    expect(proxy.teardown).not.toHaveBeenCalled();
});

it("settles a failed or hung renderer restore without blocking the queue forever", async () => {
    const f = fixture();
    f.manager.windowManger._appliancePlugin = {reSetup: vi.fn(() => new Promise(() => {}))};
    const restore = f.manager.awaitApplianceLifecycle("reSetup", "mainView");
    await flush();
    vi.advanceTimersByTime(179_999);
    let settled = false;
    void restore.then(() => { settled = true; });
    await flush();
    expect(settled).toBe(false);
    vi.advanceTimersByTime(1);
    expect(await restore).toBe(false);
    f.manager.windowManger._appliancePlugin.reSetup.mockRejectedValueOnce(new Error("failed"));
    expect(await f.manager.awaitApplianceLifecycle("reSetup", "mainView")).toBe(false);
    f.manager.windowManger._appliancePlugin.reSetup.mockResolvedValueOnce(true);
    expect(await f.manager.awaitApplianceLifecycle("reSetup", "mainView")).toBe(true);
});

it("restores cache bookkeeping when a renderer teardown is superseded", async () => {
    const f = fixture();
    const a = f.app("A");
    a.isSetup = true;
    const entry = {state: "ready", lastUsed: 1};
    f.manager.runtimeCache.set("A", entry);
    let finish!: (ok: boolean) => void;
    f.manager.windowManger._appliancePlugin = {
        forceTeardown: () => new Promise<boolean>(resolve => { finish = resolve; }),
    };
    const release = f.manager.teardownRuntime("A");
    await flush();
    expect(entry.state).toBe("tearing-down");
    f.manager.windowManger.lazySetupInMaximizedMode = false;
    finish(true);
    await release;
    expect(entry.state).toBe("ready");
    expect(a.teardown).not.toHaveBeenCalled();
});

it("clears the main View restore barrier after the plugin watchdog settles", async () => {
    const f = fixture(true);
    f.attributes.minimized = true;
    Object.assign(f.attributes, {maximized: true});
    Object.assign(f.manager.windowManger, {
        forceMaximized: true, lazySetupInMaximizedMode: false,
        _appliancePlugin: {reSetup: () => new Promise(() => {})},
    });
    f.manager.boxManager.minimized = true;
    f.manager.refreshLazyActivity = vi.fn();
    f.manager.onMinimized(true);
    await flush();
    expect(f.manager.isApplianceFocusPending).toBe(true);
    vi.advanceTimersByTime(180_000);
    await flush();
    expect(f.manager.isApplianceFocusPending).toBe(false);
});

it("does not restore an already active main renderer", async () => {
    const f = fixture(true);
    f.attributes.minimized = true;
    Object.assign(f.attributes, {maximized: true});
    const reSetup = vi.fn().mockResolvedValue(true);
    Object.assign(f.manager.windowManger, {
        forceMaximized: true, lazySetupInMaximizedMode: false,
        _appliancePlugin: {reSetup, isViewRenderTransitioning: () => false},
    });
    f.manager.boxManager.minimized = true;
    f.manager.refreshLazyActivity = vi.fn();
    f.manager.onMinimized(true);
    await flush();
    expect(reSetup).not.toHaveBeenCalled();
    expect(f.manager.isApplianceFocusPending).toBe(false);
});

it("ignores delayed eager focus and blur events after a newer Box focus", () => {
    const f = fixture();
    f.app("A");
    f.app("B");
    Object.assign(f.manager.windowManger, {
        forceMaximized: true, lazySetupInMaximizedMode: false,
        _appliancePlugin: {isViewRenderTransitioning: () => true},
    });
    f.attributes.focus = "B";
    f.manager.boxManager.getFocusBox = vi.fn(() => ({id: "B"}));
    f.manager.handleBoxFocus({appId: "A", source: "programmatic"});
    f.manager.handleBoxBlurred({appId: "B"});
    expect(f.attributes.focus).toBe("B");
    f.manager.boxManager.getFocusBox = vi.fn(() => ({id: "A"}));
    f.manager.handleBoxBlurred({appId: "B"});
    expect(f.attributes.focus).toBe("B");
    f.manager.handleBoxFocus({appId: "A", source: "programmatic"});
    expect(f.attributes.focus).toBe("A");
});

it("preserves an eager target blurred during renderer recovery", () => {
    const f = fixture();
    f.app("A");
    Object.assign(f.manager.windowManger, {
        forceMaximized: true, lazySetupInMaximizedMode: false,
        _appliancePlugin: {isViewRenderTransitioning: () => true},
        isApplianceInteractionBlocked: () => true,
    });
    f.attributes.focus = "A";
    f.manager.handleBoxBlurred({appId: "A"});
    expect(f.attributes.focus).toBe("A");
    expect(f.manager.boxManager.focusBox).toHaveBeenCalledWith({appId: "A"});
    f.attributes.minimized = true;
    f.manager.handleBoxBlurred({appId: "A"});
    expect(f.attributes.focus).toBeUndefined();
});

it.each(["closed", "replaced", "unminimized"] as const)(
    "isolates an invalid minimized eviction (%s) from later cache entries",
    async invalidation => {
        const f = fixture(true);
        const a = f.app("A");
        const b = f.app("B");
        Object.assign(a, { kind: "Presentation", isSetup: true });
        Object.assign(b, { kind: "Presentation", isSetup: true });
        f.manager.runtimeCache.set("A", { state: "ready", lastUsed: 1 });
        f.manager.runtimeCache.set("B", { state: "ready", lastUsed: 2 });
        f.manager.activeLazyAppId = "B";
        f.attributes.minimized = true;
        let finish!: (ok: boolean) => void;
        const release = vi.fn((id: string) => id === "A"
            ? new Promise<boolean>(resolve => { finish = resolve; })
            : Promise.resolve(true));
        f.manager.windowManger._appliancePlugin = { forceTeardown: release };
        f.manager.boxManager.minimized = true;
        f.manager.boxManager.setMinimized = vi.fn();
        f.manager.refreshLazyActivity = vi.fn();
        f.manager.onMinimized(true);
        await flush();
        expect(release).toHaveBeenCalledWith("A");
        let replacement: unknown;
        if (invalidation === "closed") {
            f.manager.notifyAppDestroyed("A");
            f.manager.appProxies.delete("A");
        } else if (invalidation === "replaced") {
            const proxy = f.app("A");
            Object.assign(proxy, {kind: "Presentation", isSetup: true});
            replacement = {state: "ready", lastUsed: 3};
            f.manager.runtimeCache.set("A", replacement);
        } else {
            f.attributes.minimized = false;
            f.manager.onMinimized(false);
        }
        finish(true);
        await f.manager.minimizedCleanup;
        await flush();
        expect(a.teardown).not.toHaveBeenCalled();
        if (invalidation === "unminimized") {
            expect(release.mock.calls).toEqual([["A"]]);
            expect(b.teardown).not.toHaveBeenCalled();
            expect(f.manager.runtimeCache.get("A")?.state).toBe("ready");
        } else {
            expect(release.mock.calls).toEqual([["A"], ["B"]]);
            expect(b.teardown).toHaveBeenCalledOnce();
            expect(f.manager.runtimeCache.has("B")).toBe(false);
            expect(f.manager.activeLazyAppId).toBeUndefined();
            expect(f.manager.runtimeCache.get("A")).toBe(replacement);
        }
    }
);

it("reconsiders the previous batch's returned entry after minimize, restore, then minimize", async () => {
    const f = fixture(true);
    const a = f.app("A");
    const b = f.app("B");
    Object.assign(a, {kind: "Presentation", isSetup: true});
    Object.assign(b, {kind: "Presentation", isSetup: true});
    f.manager.runtimeCache.set("A", {state: "ready", lastUsed: 1});
    f.manager.runtimeCache.set("B", {state: "ready", lastUsed: 2});
    f.manager.activeLazyAppId = "B";
    f.attributes.focus = "B";
    f.manager.boxManager.minimized = false;
    f.manager.boxManager.setMinimized = vi.fn((value: boolean) => {
        f.manager.boxManager.minimized = value;
    });
    f.manager.refreshLazyActivity = vi.fn();
    let finish!: (ok: boolean) => void;
    const release = vi.fn().mockImplementationOnce(() => new Promise<boolean>(r => { finish = r; }))
        .mockResolvedValue(true);
    f.manager.windowManger._appliancePlugin = {forceTeardown: release};

    f.attributes.minimized = true;
    f.manager.onMinimized(true);
    await flush();
    expect(f.manager.runtimeCache.get("A")?.state).toBe("tearing-down");
    f.attributes.minimized = false;
    f.manager.onMinimized(false);
    f.attributes.minimized = true;
    f.manager.onMinimized(true);
    expect(release.mock.calls).toEqual([["A"]]);
    finish(true);
    await f.manager.minimizedCleanup;
    await flush();
    expect(release.mock.calls).toEqual([["A"], ["A"], ["B"]]);
    expect(a.teardown).toHaveBeenCalledOnce();
    expect(b.teardown).toHaveBeenCalledOnce();
    expect(f.manager.runtimeCache.size).toBe(0);
    expect(f.manager.activeLazyAppId).toBeUndefined();
});

it.each([undefined, "A"])(
    "releases a setup completing after minimize with stored focus %s",
    async storedFocus => {
        const f = fixture(true);
        const setup = deferred();
        const a = f.app("A", setup.promise);
        Object.assign(a, {kind: "Presentation"});
        f.attributes.focus = storedFocus;
        f.manager.boxManager.minimized = false;
        f.manager.boxManager.setMinimized = vi.fn((value: boolean) => {
            f.manager.boxManager.minimized = value;
        });
        f.manager.refreshLazyActivity = vi.fn();
        f.manager.windowManger._appliancePlugin = {forceTeardown: vi.fn().mockResolvedValue(true)};
        const pending = f.manager.enqueueAppSetup("A");
        await flush();
        expect(a.ensureSetup).toHaveBeenCalledOnce();
        f.attributes.minimized = true;
        f.manager.onMinimized(true);
        setup.resolve();
        await pending;
        await f.manager.setupTaskQueue.whenIdle();
        expect(a.teardown).toHaveBeenCalledOnce();
        expect(f.manager.runtimeCache.size).toBe(0);
    }
);

it("reconciles the latest eager focus after a deferred restore selects the old top Box", async () => {
    const f = fixture(true);
    Object.assign(f.attributes, {maximized: true, minimized: true, focus: "B"});
    f.app("P").isSetup = true;
    f.app("B").isSetup = true;
    f.manager.windowManger.lazySetupInMaximizedMode = false;
    f.manager.windowManger.forceMaximized = true;
    f.manager.windowManger._appliancePlugin = {isViewRenderTransitioning: () => false};
    f.manager.windowManger.getApplianceInteractionViewId = () => f.attributes.minimized ? "mainView" : f.attributes.focus;
    let minimized = true;
    let focused = "P";
    f.manager.boxManager = {
        get minimized() { return minimized; },
        get boxState() { return minimized ? "minimized" : "maximized"; },
        setMinimized: vi.fn((value: boolean) => {
            minimized = value;
            if (!value) focused = "P"; // TeleBox automatically selects its top Box.
        }),
        getBox: vi.fn((id: string) => ({id})),
        getFocusBox: vi.fn(() => ({id: focused})),
        focusBox: vi.fn(({appId}: {appId: string}) => { focused = appId; }),
        blurAllBox: vi.fn(),
    };
    f.attributes.minimized = false;
    f.manager.onMinimized(false);
    vi.runOnlyPendingTimers();
    await flush();
    expect(focused).toBe("B");
    expect(f.attributes.focus).toBe("B");
    focused = "P";
    f.manager.refreshLazyActivity();
    expect(focused).toBe("B");
});

it("ignores a deferred eager minimize once the synchronized state has restored", async () => {
    const f = fixture(true);
    Object.assign(f.attributes, {maximized: true, minimized: false});
    f.manager.windowManger.lazySetupInMaximizedMode = false;
    f.manager.windowManger.forceMaximized = true;
    f.manager.boxManager.minimized = false;
    f.manager.boxManager.setMinimized = vi.fn();
    f.attributes.minimized = true;
    f.manager.onMinimized(true);
    f.attributes.minimized = false;
    f.manager.onMinimized(false);
    vi.runOnlyPendingTimers();
    await flush();
    expect(f.manager.boxManager.setMinimized).not.toHaveBeenCalledWith(true);
});

it("applies the shared force policy before a synchronized normal state", () => {
    const f = fixture(true);
    Object.assign(f.attributes, {maximized: false, minimized: false, forceMaximized: undefined});
    let localForce = true;
    f.manager.windowManger.lazySetupInMaximizedMode = false;
    Object.defineProperty(f.manager.windowManger, "forceMaximized", {get: () => localForce});
    f.manager.windowManger.applyForceMaximized = vi.fn((force: boolean) => { localForce = force; });
    f.manager.boxManager.setMaximized = vi.fn();
    f.manager.refreshLazyActivity = vi.fn();
    const write = vi.spyOn(f.manager.windowManger, "safeSetAttributes");
    f.manager.handleObservedMaximized();
    expect(f.manager.windowManger.applyForceMaximized).toHaveBeenCalledWith(false);
    expect(f.manager.boxManager.setMaximized).toHaveBeenCalledWith(false);
    expect(write).not.toHaveBeenCalled();
    Object.assign(f.attributes, {forceMaximized: true});
    f.manager.handleObservedMaximized();
    expect(f.manager.windowManger.applyForceMaximized).toHaveBeenCalledWith(true);
    expect(f.manager.boxManager.setMaximized).toHaveBeenCalledWith(true);
    expect(write).toHaveBeenCalledWith({maximized: true});
});

it("stops an obsolete eviction when the cached candidate becomes the latest focus", async () => {
    const f = fixture(true);
    const a = f.app("A");
    const b = f.app("B");
    const c = f.app("C");
    Object.assign(a, {kind: "Presentation", isSetup: true});
    Object.assign(b, {kind: "Presentation"});
    Object.assign(c, {kind: "Presentation", isSetup: true});
    f.manager.runtimeCache.set("C", {state: "ready", lastUsed: 1});
    f.manager.runtimeCache.set("A", {state: "ready", lastUsed: 2});
    f.attributes.focus = "A";
    f.manager._prevFocused = "A";
    f.manager.activeLazyAppId = "A";
    f.manager.windowManger.forceMaximized = true;
    f.manager.windowManger.maxCachedAppsInMaximizedMode = 2;
    f.manager.windowManger.getApplianceInteractionViewId = () =>
        f.manager.pendingApplianceFocusViewId ?? f.attributes.focus;
    f.manager.boxManager.getBox = vi.fn(() => ({zIndex: 1}));
    f.manager.boxManager.getTopBox = vi.fn(() => ({zIndex: 1}));
    f.manager.boxManager.setZIndex = vi.fn();
    f.manager.boxManager.teleBoxManager = {makeBoxTop: vi.fn()};
    const release = deferred();
    const forceTeardown = vi.fn(async () => { await release.promise; return true; });
    f.manager.windowManger._appliancePlugin = {forceTeardown};

    const obsolete = f.manager.requestFocusAndWait("B");
    await flush();
    expect(forceTeardown.mock.calls).toEqual([["C"]]);
    expect(f.manager.runtimeCache.get("C")?.state).toBe("tearing-down");
    const latest = f.manager.requestFocusAndWait("C");
    expect(await obsolete).toBe(false);
    release.resolve();
    await flush();
    expect(forceTeardown.mock.calls).toEqual([["C"]]);
    expect(await latest).toBe(true);
    expect(f.attributes.focus).toBe("C");
    expect(f.manager.activeLazyAppId).toBe("C");
    expect(f.manager.runtimeCache.get("C")?.state).toBe("ready");
    expect(f.manager.boxManager.focusBox).toHaveBeenCalledWith({appId: "C"});
    expect(c.teardown).not.toHaveBeenCalled();
    expect(b.ensureSetup).not.toHaveBeenCalled();
    expect(f.manager.pendingApplianceFocusViewId).toBeUndefined();
});

it.each([false, true])("preserves replacement setup when an old single teardown fails=%s", async fail => {
    const f = fixture(true);
    const old = f.app("C");
    Object.assign(old, {kind: "Presentation", isSetup: true});
    f.manager.runtimeCache.set("C", {state: "ready", lastUsed: 1});
    const release = deferred();
    old.teardown.mockImplementation(async () => {
        await release.promise;
        if (fail) throw new Error("old teardown failed");
    });
    const disposing = f.manager.teardownRuntime("C");
    await flush();
    expect(old.teardown).toHaveBeenCalledOnce();
    old.isDestroyed = true;
    f.manager.notifyAppDestroyed("C");
    const setup = deferred();
    const replacement = f.app("C", setup.promise);
    replacement.ensureSetup.mockImplementationOnce(async () => {
        await setup.promise;
        throw new Error("replacement setup failed");
    });
    const first = f.manager.enqueueAppSetup("C");
    const result = first.catch((error: Error) => error.message);
    release.resolve();
    await disposing;
    await flush();
    expect(f.manager.settingUpApps.get("C")).toBe(first);
    expect(f.manager.runtimeCache.get("C")?.state).toBe("setting-up");
    const joined = f.manager.enqueueAppSetup("C");
    expect(joined).toBe(first);
    expect(f.manager.setupTaskQueue.size).toBe(0);
    setup.resolve();
    expect(await result).toBe("replacement setup failed");
    await f.manager.setupTaskQueue.whenIdle();
    expect(replacement.ensureSetup).toHaveBeenCalledOnce();
    expect(f.manager.settingUpApps.size).toBe(0);
});

it("keeps a newer setup promise for the same proxy while a single teardown finishes", async () => {
    const f = fixture(true);
    const app = f.app("C");
    Object.assign(app, {kind: "Presentation", isSetup: true});
    f.manager.runtimeCache.set("C", {state: "ready", lastUsed: 1});
    const release = deferred();
    app.teardown.mockImplementation(async () => {
        await release.promise;
        app.isSetup = false;
    });
    const disposing = f.manager.teardownRuntime("C");
    await flush();
    const setup = deferred();
    app.ensureSetup.mockImplementation(async () => { await setup.promise; app.isSetup = true; });
    const first = f.manager.enqueueAppSetup("C");
    release.resolve();
    await disposing;
    await flush();
    expect(f.manager.enqueueAppSetup("C")).toBe(first);
    setup.resolve();
    await first;
    expect(app.ensureSetup).toHaveBeenCalledOnce();
    expect(f.manager.runtimeCache.get("C")?.state).toBe("ready");
});

it("keeps a queued setup through completion of a minimized teardown batch", async () => {
    const f = fixture(true);
    const app = f.app("C");
    Object.assign(app, {kind: "Presentation", isSetup: true});
    f.manager.runtimeCache.set("C", {state: "ready", lastUsed: 1});
    f.attributes.minimized = true;
    const release = deferred();
    app.teardown.mockImplementation(async () => { await release.promise; app.isSetup = false; });
    const batch = f.manager.teardownAllRuntimeCaches();
    await flush();
    expect(app.teardown).toHaveBeenCalledOnce();
    const first = f.manager.enqueueAppSetup("C");
    release.resolve();
    await batch;
    expect(f.manager.settingUpApps.get("C")).toBe(first);
    expect(f.manager.enqueueAppSetup("C")).toBe(first);
    f.attributes.minimized = false;
    f.manager.setupTaskQueue.resume();
    await first;
    expect(app.ensureSetup).toHaveBeenCalledOnce();
});

it.each([false, true])("preserves a setup queued before minimized cleanup (release failure=%s)", async fail => {
    const f = fixture(true);
    const app = f.app("C");
    Object.assign(app, {kind: "Presentation", isSetup: true});
    f.manager.runtimeCache.set("C", {state: "ready", lastUsed: 1});
    f.attributes.minimized = true;
    app.teardown.mockImplementation(async () => {
        app.isSetup = false;
        if (fail) throw new Error("partial teardown failure");
    });
    app.ensureSetup.mockImplementationOnce(async () => { throw new Error("first setup failure"); });
    const first = f.manager.enqueueAppSetup("C");
    expect(f.manager.setupTaskQueue.size).toBe(1);
    await f.manager.teardownAllRuntimeCaches();
    expect(f.manager.settingUpApps.get("C")).toBe(first);
    const second = f.manager.enqueueAppSetup("C");
    expect(second).toBe(first);
    expect(f.manager.setupTaskQueue.size).toBe(1);
    f.attributes.minimized = false;
    f.manager.setupTaskQueue.resume();
    const results = await Promise.allSettled([first, second]);
    expect(results.map(result => result.status)).toEqual(["rejected", "rejected"]);
    expect(app.ensureSetup).toHaveBeenCalledOnce();
    expect(f.manager.settingUpApps.size).toBe(0);
});

it("clears an already-ready setup and preserves an immediate replacement after cancellation", async () => {
    const f = fixture(true);
    const app = f.app("C");
    app.isSetup = true;
    await f.manager.enqueueAppSetup("C");
    expect(f.manager.settingUpApps.size).toBe(0);
    f.attributes.minimized = true;
    const first = f.manager.enqueueAppSetup("C");
    f.manager.cancelQueuedSetup("C");
    const second = f.manager.enqueueAppSetup("C");
    expect(second).not.toBe(first);
    await first.catch(() => undefined);
    expect(f.manager.settingUpApps.get("C")).toBe(second);
    f.attributes.minimized = false;
    f.manager.setupTaskQueue.resume();
    await second;
    expect(app.ensureSetup).not.toHaveBeenCalled();
    expect(f.manager.settingUpApps.size).toBe(0);
});

it.each(["local", "remote"])("settles lazy add and focus on %s forceMaximized exit without canceling setup", async source => {
    const f = fixture(true);
    const setup = deferred();
    const app = f.app("B", setup.promise);
    Object.assign(app, {id: "B", kind: "Presentation"});
    f.manager.beforeAddApp = vi.fn().mockResolvedValue({appId: "B", needFocus: true});
    f.manager.baseInsertApp = vi.fn().mockResolvedValue(app);
    f.manager.afterAddApp = vi.fn();
    f.manager.boxManager.getBox = vi.fn(() => ({zIndex: 1}));
    const wm = f.manager.windowManger;
    Object.assign(wm, {
        _forceMaximized: true, _lazySetupInMaximizedMode: true,
        _requestedUseBoxesStatus: false, appManager: f.manager, useBoxesStatus: false,
        boxManager: {setForceMaximized: vi.fn()}, setEffectiveUseBoxesStatus: vi.fn(),
        refreshApplianceRenderIntents: vi.fn(), applyForceMaximized: WindowManager.prototype.applyForceMaximized,
        safeSetAttributes: vi.fn((attrs: {forceMaximized?: boolean; focus?: string}) => {
            if ("focus" in attrs) f.focus(attrs.focus);
            if ("forceMaximized" in attrs) Object.assign(f.attributes, {forceMaximized: attrs.forceMaximized});
        }),
    });
    Object.defineProperty(wm, "lazySetupInMaximizedMode", {get: () => wm._lazySetupInMaximizedMode});
    Object.defineProperty(wm, "forceMaximized", {get: () => wm._forceMaximized});
    const added = f.manager.addApp({kind: "Presentation"}, false);
    await flush();
    expect(app.ensureSetup).toHaveBeenCalledOnce();
    const focus = f.manager.requestFocusAndWait("B");
    await flush();
    expect(f.manager.pendingAddSetupWaiter).toBeDefined();
    expect(f.manager.pendingFocusCommit).toBeDefined();
    const pendingSetup = f.manager.settingUpApps.get("B");
    if (source === "local") WindowManager.prototype.setForceMaximized.call(wm, false);
    else wm.applyForceMaximized(false);
    await flush();
    expect(f.manager.pendingAddSetupWaiter).toBeUndefined();
    expect(f.manager.pendingFocusCommit).toBeUndefined();
    expect(await added).toBeUndefined();
    expect(await focus).toBe(false);
    expect(f.manager.settingUpApps.get("B")).toBe(pendingSetup);
    expect(f.manager.enqueueAppSetup("B")).toBe(pendingSetup);
    setup.resolve();
    await pendingSetup;
    await flush();
    expect(app.isSetup).toBe(true);
    expect(app.ensureSetup).toHaveBeenCalledOnce();
    vi.advanceTimersByTime(31_000);
    await flush();
    expect(wm.Logger.error).not.toHaveBeenCalledWith(expect.stringContaining("lazy add setup wait timeout"));
    expect(wm.Logger.warn).not.toHaveBeenCalledWith(expect.stringContaining("focus commit timeout"));
});

it("does not register a lazy add waiter after the policy has already switched", async () => {
    const f = fixture(true);
    const app = f.app("B");
    f.manager.windowManger.lazySetupInMaximizedMode = false;
    await expect(f.manager.waitForLazyAddedAppSetup("B", app)).rejects.toMatchObject({reason: "failed"});
    expect(f.manager.pendingAddSetupWaiter).toBeUndefined();
});
