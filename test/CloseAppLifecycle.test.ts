import { beforeAll, beforeEach, afterEach, it, expect, vi } from "vitest";
import { appRegister } from "../src/Register";
import { internalEmitter } from "../src/InternalEmitter";
import { Events } from "../src/constants";
import { AttributesDelegate } from "../src/AttributesDelegate";
import { isRoom, ScenePathType } from "white-web-sdk";
import { WindowManager } from "../src/index";
import { callbacks } from "../src/callback";
import type { PublicEvent } from "../src/callback";

vi.mock("white-web-sdk", async () => ({
    ...(await import("../__mocks__/white-web-sdk")),
    isRoom: vi.fn(() => false),
    ScenePathType: { None: "none", Dir: "dir" },
}));
vi.mock("../src/index", () => ({
    WindowManager: class {
        static extendClass = undefined;
    },
}));
vi.mock("../src/Utils/extendClass", () => ({ getExtendClass: (base: unknown) => base }));
let ProxyClass: any;
let ManagerClass: any;
beforeAll(async () => {
    (globalThis as any).CanvasRenderingContext2D = class {};
    ProxyClass = (await import("../src/App/AppProxy")).AppProxy;
    ManagerClass = (await import("../src/AppManager")).AppManager;
});
beforeEach(() => {
    vi.mocked(isRoom).mockReturnValue(false);
    WindowManager.container = document.createElement("div");
});
afterEach(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
    WindowManager.container = undefined;
    appRegister.appClasses.delete("ReviewApp");
    internalEmitter.clearListeners(`${"app-1"}${Events.WindowCreated}` as any);
});
const deferred = () => {
    let resolve!: (value?: any) => void;
    const promise = new Promise<any>(r => {
        resolve = r;
    });
    return { promise, resolve };
};
function fixture(setup = false, cached = false, lazy = true) {
    const manager = Object.create(ManagerClass.prototype);
    const attrs: any = {
        apps: { "app-1": { kind: "ReviewApp", options: { scenePath: "/deck" } } },
        "app-1": {},
        focus: "app-1",
    };
    const store = new AttributesDelegate({
        getAttributes: () => attrs,
        safeSetAttributes: (patch: any) => {
            if (manager.canOperate) Object.assign(attrs, patch);
        },
        safeUpdateAttributes: (keys: string[], value: any) => {
            if (manager.canOperate) attrs[keys[0]][keys[1]] = value;
        },
    } as any);
    vi.spyOn(store, "cleanAppAttributes");
    Object.assign(manager, {
        windowManger: {
            attributes: attrs,
            lazySetupInMaximizedMode: lazy,
            canOperate: true,
            resolveAppOptions: () => ({}),
            Logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
            focusApp: vi.fn().mockResolvedValue(true),
        },
        runtimeCache: new Map(cached ? [["app-1", { state: "ready", lastUsed: 1 }]] : []),
        lazyFocusGeneration: 0,
        settingUpApps: new Map(),
        appProxies: new Map(),
        appStatus: new Map(),
        pendingAppIds: new Map(),
        store,
        refresher: { remove: vi.fn() },
        viewManager: { destroyView: vi.fn() },
        displayer: { removeMagixEventListener: vi.fn() },
    });
    const proxy = Object.create(ProxyClass.prototype);
    Object.assign(proxy, {
        manager,
        id: "app-1",
        kind: "ReviewApp",
        params: { kind: "ReviewApp", lazySetup: lazy },
        status: "normal",
        setupSucceeded: setup,
        setupStarted: setup,
        setupRunGeneration: 0,
        setupCompletionSettled: false,
        resolveSetupCompletion: vi.fn(),
        appProxies: manager.appProxies,
        viewManager: manager.viewManager,
        store,
        boxManager: { closeBox: vi.fn(), createBox: vi.fn(), getBox: vi.fn() },
        appEmitter: { emit: vi.fn().mockResolvedValue(undefined), clearListeners: vi.fn() },
        boxSizeSynchronizer: { destroy: vi.fn() },
        _pageState: { destroy: vi.fn() },
    });
    manager.appProxies.set(proxy.id, proxy);
    return { manager, proxy };
}

it.each([false, true])("shared close publishes an intent after descriptor removal and before View disposal; proxy=%s", async proxyExists => {
    const { manager, proxy } = fixture(proxyExists, false);
    if (!proxyExists) manager.appProxies.clear();
    let descriptorDuringClose;
    let destroyedDuringIntent: boolean | undefined;
    const listener = vi.fn(({ appId }: { appId: string }) => {
        descriptorDuringClose = manager.attributes.apps[appId];
        destroyedDuringIntent = proxy.viewManager.destroyView.mock.calls.length > 0;
        // The close flow must not wait for a subscriber's asynchronous work.
        return new Promise<void>(() => undefined);
    });
    const off = callbacks.on("onAppStorageDelete", listener);
    try {
        await Promise.all([manager.closeApp("app-1"), manager.closeApp("app-1")]);
        expect(listener).toHaveBeenCalledTimes(1);
        expect(listener).toHaveBeenCalledWith({ appId: "app-1", isCurrent: expect.any(Function) });
        expect(descriptorDuringClose).toBeUndefined();
        expect(destroyedDuringIntent).toBe(false);
        expect(manager.attributes.apps["app-1"]).toBeUndefined();
    } finally {
        off();
    }
});

it.each([false, true])(
    "a local close owns teardown even if the descriptor observer runs during submission; restored=%s",
    async restored => {
        const { manager, proxy } = fixture(true);
        const descriptor = manager.attributes.apps["app-1"];
        const destroy = vi.spyOn(proxy, "destroy");
        const update = manager.store.context.safeUpdateAttributes;
        vi.spyOn(manager.store.context, "safeUpdateAttributes").mockImplementationOnce(
            (keys, value) => {
                update(keys, value);
                void manager.onAppDelete(manager.attributes.apps);
            }
        );
        const observed: Array<{ current: boolean | undefined; destroyCalls: number }> = [];
        const off = callbacks.on("onAppStorageDelete", ({ isCurrent }) => {
            observed.push({ current: isCurrent?.(), destroyCalls: destroy.mock.calls.length });
            if (restored) manager.attributes.apps["app-1"] = descriptor;
        });
        try {
            await manager.closeApp("app-1");
            expect(observed).toEqual([{ current: true, destroyCalls: 0 }]);
            if (restored) {
                expect(manager.appProxies.get("app-1")).toBe(proxy);
                expect(proxy.boxManager.closeBox).not.toHaveBeenCalled();
                expect(destroy).not.toHaveBeenCalled();
                expect(proxy.viewManager.destroyView).not.toHaveBeenCalled();
            } else {
                expect(destroy).toHaveBeenCalledOnce();
                expect(destroy).toHaveBeenCalledWith(true, false, false);
                expect(proxy.boxManager.closeBox).toHaveBeenCalledWith("app-1", false);
            }
        } finally {
            off();
        }
    }
);

it.each([false, true])(
    "protects a descriptor restored around storage intent delivery; during delivery=%s",
    async duringDelivery => {
        const { manager, proxy } = fixture(true);
        const restored = { kind: "RestoredApp" };
        vi.spyOn(manager.store.context, "safeUpdateAttributes").mockImplementationOnce(
            (keys, value) => {
                manager.attributes[keys[0]][keys[1]] = value;
                const restore = () => { manager.attributes.apps["app-1"] = restored; };
                queueMicrotask(duringDelivery ? () => queueMicrotask(restore) : restore);
            }
        );
        const deliveries: boolean[] = [];
        const removeNotes = vi.fn();
        const off = callbacks.on("onAppStorageDelete", ({ appId, isCurrent }) => {
            const allowed = isCurrent?.() ?? true;
            deliveries.push(allowed);
            if (allowed) removeNotes(appId);
        });
        try {
            await manager.closeApp("app-1");
            expect(deliveries).toEqual(duringDelivery ? [false] : []);
            expect(removeNotes).not.toHaveBeenCalled();
            expect(manager.attributes.apps["app-1"]).toBe(restored);
            expect(proxy.viewManager.destroyView).not.toHaveBeenCalled();

            await Promise.all([manager.closeApp("app-1"), manager.closeApp("app-1")]);
            expect(manager.attributes.apps["app-1"]).toBeUndefined();
            expect(deliveries).toEqual(duringDelivery ? [false, true] : [true]);
            expect(removeNotes).toHaveBeenCalledOnce();
            expect(removeNotes).toHaveBeenCalledWith("app-1");
        } finally {
            off();
        }
    }
);

it("invalidates the earlier storage intent when another listener restores and closes the App", async () => {
    const { manager } = fixture(true);
    let reopenedClose: Promise<void> | undefined;
    const once = callbacks.on("onAppStorageDelete", () => {
        once();
        manager.attributes.apps["app-1"] = { kind: "RestoredApp" };
        reopenedClose = manager.closeApp("app-1");
    });
    const intents: PublicEvent["onAppStorageDelete"][] = [];
    const allowed: boolean[] = [];
    const off = callbacks.on("onAppStorageDelete", event => {
        intents.push(event);
        allowed.push(event.isCurrent?.() ?? true);
    });
    try {
        const first = manager.closeApp("app-1");
        await first;
        expect(reopenedClose).toBeDefined();
        expect(reopenedClose).not.toBe(first);
        await reopenedClose;
        expect(allowed).toEqual([false, true]);
        expect(intents[0].isCurrent?.()).toBe(false);
        expect(manager.attributes.apps["app-1"]).toBeUndefined();
    } finally {
        once();
        off();
    }
});

it("still delivers storage intent when write access is lost after a confirmed descriptor removal", async () => {
    const { manager } = fixture(true);
    vi.spyOn(manager.store.context, "safeUpdateAttributes").mockImplementationOnce((keys, value) => {
        manager.attributes[keys[0]][keys[1]] = value;
        queueMicrotask(() => { manager.windowManger.canOperate = false; });
    });
    const delivered: boolean[] = [];
    const off = callbacks.on("onAppStorageDelete", ({ isCurrent }) => {
        delivered.push(isCurrent?.() ?? false);
    });
    try {
        await manager.closeApp("app-1");
        expect(manager.attributes.apps["app-1"]).toBeUndefined();
        expect(delivered).toEqual([true]);
    } finally {
        off();
    }
});

it.each([false, true])("an uncommitted read-only close preserves the App; proxy=%s", async proxyExists => {
    const { manager, proxy } = fixture(true, true);
    if (!proxyExists) manager.appProxies.clear();
    manager.pendingAppIds.set("app-1", Symbol());
    manager.windowManger.canOperate = false;
    const listener = vi.fn();
    const off = callbacks.on("onAppStorageDelete", listener);
    try {
        await expect(manager.closeApp("app-1")).rejects.toThrow("without room write access");
        expect(manager.attributes.apps["app-1"]).toBeDefined();
        expect(manager.pendingAppIds.has("app-1")).toBe(true);
        expect(proxy.viewManager.destroyView).not.toHaveBeenCalled();
        expect(listener).not.toHaveBeenCalled();
        manager.windowManger.canOperate = true;
        await manager.closeApp("app-1");
        expect(listener).toHaveBeenCalledOnce();
    } finally {
        off();
    }
});

it("a descriptor write skipped by the SDK does not close the mounted App", async () => {
    const { manager, proxy } = fixture(true);
    vi.spyOn(manager.store.context, "safeUpdateAttributes").mockImplementationOnce(() => {
        manager.windowManger.canOperate = false;
    });
    const listener = vi.fn();
    const off = callbacks.on("onAppStorageDelete", listener);
    try {
        await expect(manager.closeApp("app-1")).rejects.toThrow("App close was not submitted");
        expect(manager.attributes.apps["app-1"]).toBeDefined();
        expect(manager.attributes.focus).toBe("app-1");
        expect(manager.appProxies.get("app-1")).toBe(proxy);
        expect(proxy.viewManager.destroyView).not.toHaveBeenCalled();
        expect(listener).not.toHaveBeenCalled();
    } finally {
        off();
    }
});

it("a committed close remains committed when write access is lost during the destroy hook", async () => {
    const { manager, proxy } = fixture(true);
    const started = deferred();
    const hook = deferred();
    proxy.appEmitter.emit.mockImplementationOnce(() => {
        started.resolve();
        return hook.promise;
    });
    const listener = vi.fn();
    const off = callbacks.on("onAppStorageDelete", listener);
    try {
        const closing = manager.closeApp("app-1");
        await started.promise;
        expect(manager.attributes.apps["app-1"]).toBeUndefined();
        expect(listener).toHaveBeenCalledOnce();
        manager.windowManger.canOperate = false;
        hook.resolve();
        await closing;
        expect(proxy.viewManager.destroyView).toHaveBeenCalledOnce();
    } finally {
        hook.resolve();
        off();
    }
});

async function closeWhileLosingWriteAccess(lazy: boolean) {
    const { manager, proxy } = fixture(true, false, lazy);
    manager.attributes.apps["app-2"] = { kind: "ReviewApp", state: { zIndex: 102 } };
    manager.attributes.apps["app-3"] = { kind: "ReviewApp", state: { zIndex: 101 } };
    const hookStarted = deferred();
    const hook = deferred();
    proxy.appEmitter.emit.mockImplementationOnce(() => {
        hookStarted.resolve();
        return hook.promise;
    });
    const closing = manager.closeApp("app-1");
    await hookStarted.promise;
    expect(manager.attributes.apps["app-1"]).toBeUndefined();
    manager.windowManger.canOperate = false;
    hook.resolve();
    await closing;
    expect(manager.attributes.focus).toBe("app-1");
    return manager;
}

it.each([true, false])("restores a committed close's focus when writable again; lazy=%s", async lazy => {
    const manager = await closeWhileLosingWriteAccess(lazy);
    const schedule = vi.spyOn(manager, "requestFocusAndWait").mockResolvedValue(false);
    manager.restoreCloseFocus();
    expect(manager.attributes.focus).toBe("app-1");
    manager.windowManger.canOperate = true;
    manager.restoreCloseFocus();
    if (lazy) {
        expect(schedule).toHaveBeenCalledOnce();
        expect(schedule).toHaveBeenCalledWith("app-2", expect.any(Function));
        expect(manager.attributes.focus).toBe("app-1");
        return;
    }
    expect(manager.attributes.focus).toBe("app-2");
    expect(manager.pendingCloseFocus).toBeUndefined();
});

it("recalculates the recovery target after another App closes", async () => {
    const manager = await closeWhileLosingWriteAccess(true);
    const schedule = vi.spyOn(manager, "requestFocusAndWait").mockResolvedValue(true);
    manager.windowManger.canOperate = true;
    await manager.closeApp("app-2");
    manager.restoreCloseFocus();
    expect(schedule).toHaveBeenCalledWith("app-3", expect.any(Function));
});

it("can retry a stale focus repair if the SDK write throws", async () => {
    const manager = await closeWhileLosingWriteAccess(false);
    manager.windowManger.canOperate = true;
    vi.spyOn(manager.store, "setAppFocus").mockImplementationOnce(() => {
        throw new Error("focus write refused");
    });
    manager.restoreCloseFocus();
    expect(manager.attributes.focus).toBe("app-1");
    manager.restoreCloseFocus();
    expect(manager.attributes.focus).toBe("app-2");
});

it.each(["first attempt", "first attempt and throw", "prompt retry"])(
    "preserves the App restored inside scene removal and allows a fresh close; restored during %s",
    async restoration => {
        const { manager, proxy } = fixture(true, false, false);
        const descriptor = manager.attributes.apps[proxy.id];
        vi.mocked(isRoom).mockReturnValue(true);
        manager.displayer.scenePathType = vi.fn(() => ScenePathType.Dir);
        const removeScenes = vi.fn();
        if (restoration === "prompt retry") {
            removeScenes.mockImplementationOnce(() => {
                throw new Error("scene removal failed before restoration");
            });
        }
        removeScenes.mockImplementationOnce(() => {
            manager.attributes.apps[proxy.id] = descriptor;
            if (restoration === "first attempt and throw") {
                throw new Error("scene removal failed after restoration");
            }
        });
        manager.displayer.removeScenes = removeScenes;
        const onStorageDelete = vi.fn();
        const off = callbacks.on("onAppStorageDelete", onStorageDelete);
        try {
            await manager.closeApp(proxy.id);
            manager.restoreCloseScenes();
            const attempts = restoration === "prompt retry" ? 2 : 1;
            expect(removeScenes).toHaveBeenCalledTimes(attempts);
            expect(manager.attributes.apps[proxy.id]).toBe(descriptor);
            expect(manager.appProxies.get(proxy.id)).toBe(proxy);
            expect(proxy.isDestroyed).toBe(false);
            expect(proxy.boxManager.closeBox).not.toHaveBeenCalled();
            expect(proxy.viewManager.destroyView).not.toHaveBeenCalled();

            await manager.closeApp(proxy.id);
            expect(removeScenes).toHaveBeenCalledTimes(attempts + 1);
            expect(onStorageDelete).toHaveBeenCalledTimes(2);
            expect(manager.attributes.apps[proxy.id]).toBeUndefined();
            expect(proxy.viewManager.destroyView).toHaveBeenCalledOnce();
        } finally {
            off();
        }
    }
);

it("retries a writable scene failure once without repeating the committed close or its focus handoff", async () => {
    const { manager, proxy } = fixture(true, false, false);
    manager.attributes.apps["app-2"] = { kind: "Successor" };
    vi.mocked(isRoom).mockReturnValue(true);
    manager.displayer.scenePathType = vi.fn(() => ScenePathType.Dir);
    let callsDuringRemoval = 0;
    const removeScenes = vi.fn().mockImplementationOnce(() => {
        // A synchronous writable signal during a scene attempt must not retry it reentrantly.
        manager.restoreCloseScenes();
        callsDuringRemoval = removeScenes.mock.calls.length;
        throw new Error("transient scene removal failure");
    });
    manager.displayer.removeScenes = removeScenes;
    const onStorageDelete = vi.fn();
    const off = callbacks.on("onAppStorageDelete", onStorageDelete);
    try {
        await manager.closeApp(proxy.id);
        manager.restoreCloseScenes();
        expect(callsDuringRemoval).toBe(1);
        expect(removeScenes.mock.calls).toEqual([["/deck", undefined], ["/deck", undefined]]);
        expect(onStorageDelete).toHaveBeenCalledOnce();
        expect(proxy.viewManager.destroyView).toHaveBeenCalledOnce();
        expect(manager.attributes.apps[proxy.id]).toBeUndefined();
        expect(manager.windowManger.focusApp).toHaveBeenCalledOnce();
        expect(manager.windowManger.focusApp).toHaveBeenCalledWith("app-2");
    } finally {
        off();
    }
});

it("does not remove the scene a second time if the SDK threw after already removing it", async () => {
    const { manager } = fixture(true, false, false);
    vi.mocked(isRoom).mockReturnValue(true);
    const scenePathType = vi.fn((): ScenePathType => ScenePathType.Dir);
    manager.displayer.scenePathType = scenePathType;
    manager.displayer.removeScenes = vi.fn(() => {
        scenePathType.mockReturnValue(ScenePathType.None);
        throw new Error("scene observer failed after removal");
    });

    await manager.closeApp("app-1");
    manager.restoreCloseScenes();

    expect(scenePathType).toHaveBeenCalledTimes(2);
    expect(manager.displayer.removeScenes).toHaveBeenCalledOnce();
    expect(manager.appProxies.has("app-1")).toBe(false);
});

it.each(["unclaimed", "restored", "reused", "different room"])(
    "retains a repeated scene failure for writable recovery only in the original unclaimed directory; %s",
    async ownership => {
        const { manager, proxy } = fixture(true, false, false);
        vi.mocked(isRoom).mockReturnValue(true);
        const room = manager.displayer;
        room.scenePathType = vi.fn(() => ScenePathType.Dir);
        const rejectRemoval = () => {
            throw new Error("scene removal failed");
        };
        room.removeScenes = vi.fn()
            .mockImplementationOnce(rejectRemoval)
            .mockImplementationOnce(rejectRemoval);
        await manager.closeApp(proxy.id);
        expect(room.removeScenes).toHaveBeenCalledTimes(2);

        manager.windowManger.canOperate = false;
        manager.restoreCloseScenes();
        if (ownership === "restored") manager.attributes.apps[proxy.id] = { kind: "RestoredApp" };
        if (ownership === "reused") {
            manager.attributes.apps.replacement = {
                kind: "Replacement",
                options: { scenePath: "/deck/page1" },
            };
        }
        if (ownership === "different room") manager.displayer = { ...room, removeScenes: vi.fn() };
        manager.windowManger.canOperate = true;
        manager.restoreCloseScenes();
        manager.restoreCloseScenes();

        expect(room.removeScenes).toHaveBeenCalledTimes(ownership === "unclaimed" ? 3 : 2);
        if (ownership === "different room") {
            expect(manager.displayer.removeScenes).not.toHaveBeenCalled();
        }
    }
);

it.each(["unclaimed", "restored", "reused"])(
    "retries a deferred scene removal on write recovery only if still unclaimed; scene=%s",
    async ownership => {
        const { manager } = fixture(true, false, false);
        vi.mocked(isRoom).mockReturnValue(true);
        manager.displayer.scenePathType = vi.fn(() => ScenePathType.Dir);
        manager.displayer.removeScenes = vi.fn();
        const off = callbacks.on("onAppStorageDelete", () => {
            manager.windowManger.canOperate = false;
        });
        try {
            await manager.closeApp("app-1");
            expect(manager.attributes.apps["app-1"]).toBeUndefined();
            expect(manager.displayer.removeScenes).not.toHaveBeenCalled();
            if (ownership === "restored")
                manager.attributes.apps["app-1"] = { kind: "RestoredApp", options: { scenePath: "/other" } };
            if (ownership === "reused")
                manager.attributes.apps.replacement = { kind: "Replacement", options: { scenePath: "/deck/page1" } };
            manager.windowManger.canOperate = true;
            manager.restoreCloseScenes();
            manager.restoreCloseScenes();
            if (ownership === "unclaimed") {
                expect(manager.displayer.removeScenes).toHaveBeenCalledOnce();
                expect(manager.displayer.removeScenes).toHaveBeenCalledWith("/deck", undefined);
            } else {
                expect(manager.displayer.removeScenes).not.toHaveBeenCalled();
            }
        } finally {
            off();
        }
    }
);

it("clears stale focus when the remaining Apps were closed elsewhere", async () => {
    const manager = await closeWhileLosingWriteAccess(false);
    delete manager.attributes.apps["app-2"];
    delete manager.attributes.apps["app-3"];
    manager.windowManger.canOperate = true;
    manager.restoreCloseFocus();
    expect(manager.attributes.focus).toBeUndefined();
});

it.each(["room focus", "pending App", "main view", "restored descriptor"])(
    "stale close recovery respects newer %s",
    async next => {
        const manager = await closeWhileLosingWriteAccess(true);
        if (next === "room focus") {
            manager.attributes.focus = "app-3";
        } else if (next === "restored descriptor") {
            manager.attributes.apps["app-1"] = { kind: "RestoredApp" };
        } else {
            manager.lazyFocusGeneration = 1;
            manager.desiredLazyFocus = {
                focused: next === "pending App" ? "app-3" : undefined,
                generation: 1,
            };
        }
        const focus = manager.attributes.focus;
        const publish = vi.spyOn(manager.store, "setAppFocus");
        manager.windowManger.canOperate = true;
        manager.restoreCloseFocus();
        expect(manager.attributes.focus).toBe(focus);
        expect(publish).not.toHaveBeenCalled();
        expect(manager.pendingCloseFocus).toBeUndefined();
    }
);

it("destroying the Room cancels all deferred close focus recovery", async () => {
    const manager = await closeWhileLosingWriteAccess(true);
    manager.attributesUpdateCallback = { cancel: vi.fn() };
    manager.displayer.callbacks = { off: vi.fn() };
    manager.appListeners = { removeListeners: vi.fn() };
    manager.setupTaskQueue = { clear: vi.fn() };
    manager.sideEffectManager = { flushAll: vi.fn() };
    manager.destroy();
    manager.windowManger.canOperate = true;
    manager.restoreCloseFocus();
    expect(manager.attributes.focus).toBe("app-1");
    expect(manager.pendingCloseFocus).toBeUndefined();
});

it("an old AppProxy cannot close a restored descriptor after it is destroyed", async () => {
    const { manager, proxy } = fixture(true);
    await manager.closeApp("app-1");
    expect(proxy.isDestroyed).toBe(true);
    const descriptor = { kind: "Replacement" };
    const replacement = { destroy: vi.fn().mockResolvedValue(undefined) };
    manager.attributes.apps["app-1"] = descriptor;
    manager.appProxies.set("app-1", replacement);
    const listener = vi.fn();
    const off = callbacks.on("onAppStorageDelete", listener);
    try {
        await proxy.destroy(true, true, false);
        await proxy.close();
        expect(manager.attributes.apps["app-1"]).toBe(descriptor);
        expect(manager.appProxies.get("app-1")).toBe(replacement);
        expect(replacement.destroy).not.toHaveBeenCalled();
        expect(listener).not.toHaveBeenCalled();
    } finally {
        off();
    }
});

it("a restored lazy descriptor has a fresh close operation even without an AppProxy", async () => {
    const { manager } = fixture();
    manager.appProxies.clear();
    const descriptor = manager.attributes.apps["app-1"];
    const listener = vi.fn();
    const off = callbacks.on("onAppStorageDelete", listener);
    try {
        await Promise.all([manager.closeApp("app-1"), manager.closeApp("app-1")]);
        expect(listener).toHaveBeenCalledTimes(1);
        expect(manager.attributes.apps["app-1"]).toBeUndefined();

        manager.attributes.apps["app-1"] = descriptor;
        await Promise.all([manager.closeApp("app-1"), manager.closeApp("app-1")]);
        expect(listener).toHaveBeenCalledTimes(2);
        expect(listener).toHaveBeenLastCalledWith({
            appId: "app-1", isCurrent: expect.any(Function),
        });
        expect(manager.attributes.apps["app-1"]).toBeUndefined();
    } finally {
        off();
    }
});

it("local-only disposal and closing an unknown App publish no storage deletion intent", async () => {
    const { manager } = fixture(true, true);
    const listener = vi.fn();
    const off = callbacks.on("onAppStorageDelete", listener);
    try {
        manager.windowManger.canOperate = false;
        await manager.closeApp("app-1", false);
        await manager.closeApp("unknown");
        expect(listener).not.toHaveBeenCalled();
        expect(manager.attributes.apps["app-1"]).toBeDefined();
    } finally {
        off();
    }
});

it.each([
    [true, true, true],
    [true, false, true],
    [false, false, true],
    [true, false, false],
    [false, false, false],
])("stable close cleanup: setup=%s cached=%s lazy=%s", async (setup, cached, lazy) => {
    const { manager, proxy } = fixture(setup, cached, lazy);
    proxy.kind = "Slide";
    manager.activeLazyAppId = "app-1";
    const ensureSetup = vi.spyOn(proxy, "ensureSetup");
    await manager.closeApp("app-1");
    expect(ensureSetup).not.toHaveBeenCalled();
    expect(manager.runtimeCache.has("app-1")).toBe(false);
    expect(manager.appProxies.has("app-1")).toBe(false);
    expect(manager.activeLazyAppId).toBeUndefined();
    expect(proxy.appEmitter.emit).toHaveBeenCalledWith("destroy", { error: undefined });
    expect(proxy.viewManager.destroyView).toHaveBeenCalledWith("app-1");
    expect(proxy.store.cleanAppAttributes).toHaveBeenCalledWith("app-1", false);
    expect(manager.attributes.apps["app-1"]).toBeUndefined();
    expect(manager.attributes.focus).toBeUndefined();
});

it.each([true, false])(
    "closing a focused app chooses the highest remaining Box, cached=%s",
    async cached => {
        const { manager, proxy } = fixture(true, true);
        manager.runtimeCache.set("app-2", { state: cached ? "ready" : "evicted", lastUsed: 2 });
        manager.attributes.apps["app-2"] = { kind: "ReviewApp", state: { zIndex: 102 } };
        manager.attributes.apps["app-3"] = { kind: "ReviewApp", state: { zIndex: 101 } };
        manager.appProxies.set("app-2", { isDestroyed: false });
        manager.appProxies.set("app-3", { isDestroyed: false });
        manager.boxManager = {
            getBox: vi.fn((id: string) => ({ "app-2": { zIndex: 102 }, "app-3": { zIndex: 101 } })[id]),
            boxIsFocus: vi.fn(() => false),
        };
        const handoff = deferred();
        const handoffStarted = deferred();
        const focusApp = vi.spyOn(manager, "requestFocusAndWait").mockImplementation(() => {
            handoffStarted.resolve();
            return handoff.promise;
        });
        let closed = false;
        const closing = manager.closeApp("app-1").then(() => { closed = true; });
        await handoffStarted.promise;

        expect(proxy.store.cleanAppAttributes).toHaveBeenCalledWith("app-1", true);
        expect(manager.attributes.focus).toBe("app-1");
        expect(focusApp).toHaveBeenCalledOnce();
        expect(focusApp).toHaveBeenCalledWith("app-2", expect.any(Function));
        expect(closed).toBe(false);
        handoff.resolve(true);
        await closing;
        expect(closed).toBe(true);
    }
);

it("closing another app preserves an existing valid focus", async () => {
    const { manager } = fixture(true, false);
    manager.attributes.apps["app-2"] = { kind: "ReviewApp", state: { zIndex: 102 } };
    manager.attributes.focus = "app-2";
    manager.appProxies.set("app-2", { isDestroyed: false });
    const requestFocus = vi.spyOn(manager, "requestFocus").mockImplementation(() => undefined);

    await manager.closeApp("app-1");

    expect(manager.attributes.focus).toBe("app-2");
    expect(requestFocus).not.toHaveBeenCalled();
});

it("closing only a pending app cancels it without changing the current focus", async () => {
    const { manager } = fixture(true, false);
    manager.attributes.apps["app-2"] = { kind: "ReviewApp", state: { zIndex: 102 } };
    manager.attributes.focus = "app-2";
    manager.appProxies.set("app-2", { isDestroyed: false });
    manager.lazyFocusGeneration = 1;
    manager.desiredLazyFocus = { focused: "app-1", generation: 1 };
    manager.pendingLazyFocusAppId = "app-1";
    const focusApp = vi.spyOn(manager, "requestFocusAndWait").mockResolvedValue(true);

    await manager.closeApp("app-1");

    expect(manager.attributes.focus).toBe("app-2");
    expect(manager.desiredLazyFocus).toBeUndefined();
    expect(manager.pendingLazyFocusAppId).toBeUndefined();
    expect(focusApp).not.toHaveBeenCalled();
});

it.each([undefined, "removed-app"])(
    "closing a pending app selects a successor when the current focus is %s",
    async current => {
        const { manager } = fixture(true, false);
        manager.attributes.apps["app-2"] = { kind: "ReviewApp", state: { zIndex: 102 } };
        manager.attributes.focus = current;
        manager.appProxies.set("app-2", { isDestroyed: false });
        manager.lazyFocusGeneration = 1;
        manager.desiredLazyFocus = { focused: "app-1", generation: 1 };
        const focusApp = vi.spyOn(manager, "requestFocusAndWait").mockResolvedValue(true);

        await manager.closeApp("app-1");

        expect(focusApp).toHaveBeenCalledOnce();
        expect(focusApp).toHaveBeenCalledWith("app-2", expect.any(Function));
    }
);

it("closing a pending handoff target selects another successor", async () => {
    const { manager } = fixture(true, false);
    manager.attributes.apps["app-2"] = { kind: "ReviewApp", state: { zIndex: 102 } };
    manager.attributes.apps["app-3"] = { kind: "ReviewApp", state: { zIndex: 101 } };
    manager.appProxies.set("app-3", { isDestroyed: false });
    const firstHandoff = deferred();
    const handoffStarted = deferred();
    const focusApp = vi.spyOn(manager, "requestFocusAndWait")
        .mockImplementationOnce(() => {
            handoffStarted.resolve();
            return firstHandoff.promise;
        })
        .mockResolvedValue(true);

    const closingFocused = manager.closeApp("app-1");
    await handoffStarted.promise;
    expect(focusApp).toHaveBeenCalledWith("app-2", expect.any(Function));
    manager.lazyFocusGeneration = 1;
    manager.desiredLazyFocus = { focused: "app-2", generation: 1 };

    await manager.closeApp("app-2");
    expect(focusApp).toHaveBeenCalledWith("app-3", expect.any(Function));
    firstHandoff.resolve(false);
    await closingFocused;
});

it("does not replace an empty focus when closing a non-focused app", async () => {
    const { manager } = fixture(true, false);
    manager.attributes.apps["app-2"] = { kind: "ReviewApp", state: { zIndex: 102 } };
    manager.attributes.focus = null;
    manager.appProxies.set("app-2", { isDestroyed: false });
    await manager.closeApp("app-1");

    expect(manager.windowManger.focusApp).not.toHaveBeenCalled();
    expect(manager.attributes.focus).toBeNull();
});

it.each([undefined, "app-3"])(
    "a newer focus intent takes precedence over close handoff: %s",
    async focused => {
        const { manager, proxy } = fixture(true, false);
        manager.attributes.apps["app-2"] = { kind: "ReviewApp", state: { zIndex: 102 } };
        manager.attributes.apps["app-3"] = { kind: "ReviewApp", state: { zIndex: 101 } };
        manager.appProxies.set("app-2", { isDestroyed: false });
        manager.appProxies.set("app-3", { isDestroyed: false });
        const gate = deferred();
        proxy.appEmitter.emit.mockReturnValue(gate.promise);
        const focusApp = vi.spyOn(manager, "requestFocusAndWait").mockResolvedValue(true);

        const closing = manager.closeApp("app-1");
        for (let i = 0; i < 10; i++) await Promise.resolve();
        manager.lazyFocusGeneration = 1;
        manager.desiredLazyFocus = { focused, generation: 1 };
        gate.resolve();
        await closing;

        expect(focusApp).not.toHaveBeenCalled();
    }
);

it("addApp does not create a proxy after close during attribute preparation", async () => {
    const { manager } = fixture();
    manager.appProxies.clear();
    manager.beforeAddApp = vi.fn(async () => {
        await manager.closeApp("app-1");
        return { appId: "app-1", needFocus: true };
    });
    manager.baseInsertApp = vi.fn();
    manager.afterAddApp = vi.fn();
    expect(await manager.addApp({ kind: "ReviewApp" }, false)).toBeUndefined();
    expect(manager.baseInsertApp).not.toHaveBeenCalled();
    expect(manager.afterAddApp).not.toHaveBeenCalled();
    expect(manager.appStatus.has("app-1")).toBe(false);
});

it("both close calls wait for the same runtime destruction", async () => {
    const { manager, proxy } = fixture(true, true);
    const gate = deferred();
    proxy.appEmitter.emit.mockReturnValue(gate.promise);
    let firstDone = false;
    const first = manager.closeApp("app-1").then(() => {
        firstDone = true;
    });
    for (let i = 0; i < 10; i++) await Promise.resolve();
    let secondDone = false;
    const second = manager.closeApp("app-1").then(() => {
        secondDone = true;
    });
    for (let i = 0; i < 10; i++) await Promise.resolve();
    expect(firstDone).toBe(false);
    expect(secondDone).toBe(false);
    expect(proxy.viewManager.destroyView).not.toHaveBeenCalled();
    gate.resolve();
    await Promise.all([first, second]);
    expect(proxy.appEmitter.emit).toHaveBeenCalledOnce();
    expect(proxy.viewManager.destroyView).toHaveBeenCalledOnce();
});

it("concurrent close calls share the successor focus wait", async () => {
    const { manager } = fixture(true, true);
    manager.attributes.apps["app-2"] = { kind: "ReviewApp", state: { zIndex: 102 } };
    manager.appProxies.set("app-2", { isDestroyed: false });
    const gate = deferred();
    const handoffStarted = deferred();
    const focusApp = vi.spyOn(manager, "requestFocusAndWait").mockImplementation(() => {
        handoffStarted.resolve();
        return gate.promise;
    });

    const first = manager.closeApp("app-1");
    const second = manager.closeApp("app-1");
    expect(second).toBe(first);
    await handoffStarted.promise;
    expect(focusApp).toHaveBeenCalledOnce();
    gate.resolve(true);
    await Promise.all([first, second]);
});

it("closes a restored descriptor independently while the first close waits for focus", async () => {
    const { manager } = fixture(true);
    manager.attributes.apps["app-2"] = { kind: "ReviewApp" };
    const firstHandoff = deferred();
    const secondHandoff = deferred();
    const firstStarted = deferred();
    const secondStarted = deferred();
    const focusApp = vi.spyOn(manager, "requestFocusAndWait")
        .mockImplementationOnce(() => {
            firstStarted.resolve();
            return firstHandoff.promise;
        })
        .mockImplementationOnce(() => {
            secondStarted.resolve();
            return secondHandoff.promise;
        });
    const listener = vi.fn();
    const off = callbacks.on("onAppStorageDelete", listener);
    try {
        const first = manager.closeApp("app-1");
        await firstStarted.promise;
        manager.attributes.apps["app-1"] = { kind: "RestoredApp" };
        expect(focusApp.mock.calls[0][1]()).toBe(false);
        const second = manager.closeApp("app-1");
        expect(second).not.toBe(first);
        expect(manager.closeApp("app-1")).toBe(second);
        await secondStarted.promise;
        firstHandoff.resolve(false);
        await first;
        expect(manager.closeApp("app-1")).toBe(second);
        expect(focusApp.mock.calls[1][1]()).toBe(true);
        secondHandoff.resolve(true);
        await second;
        expect(manager.attributes.apps["app-1"]).toBeUndefined();
        expect(listener.mock.calls.map(([event]) => event.appId)).toEqual(["app-1", "app-1"]);
    } finally {
        off();
    }
});

it("an old destroy hook completing leaves the restored App's runtime and focus alone", async () => {
    const { manager, proxy } = fixture(true);
    const hook = deferred();
    const started = deferred();
    proxy.appEmitter.emit.mockImplementationOnce(() => {
        started.resolve();
        return hook.promise;
    });
    manager.attributes.apps["app-2"] = { kind: "ReviewApp" };
    const focusApp = vi.spyOn(manager, "requestFocusAndWait");
    const closing = manager.closeApp("app-1");
    await started.promise;
    const replacement = { isDestroyed: false };
    manager.attributes.apps["app-1"] = { kind: "RestoredApp" };
    manager.appProxies.set("app-1", replacement);
    hook.resolve();
    await closing;
    expect(manager.appProxies.get("app-1")).toBe(replacement);
    expect(proxy.viewManager.destroyView).not.toHaveBeenCalled();
    expect(proxy.boxManager.closeBox).not.toHaveBeenCalled();
    expect(focusApp).not.toHaveBeenCalled();
});

it("a Box removal enters the close flow without removing the Box twice", async () => {
    const { manager, proxy } = fixture(true, true);
    await manager.closeApp("app-1", true, true);

    expect(proxy.boxManager.closeBox).not.toHaveBeenCalled();
    expect(manager.attributes.apps["app-1"]).toBeUndefined();
    expect(proxy.appEmitter.emit).toHaveBeenCalledWith("destroy", { error: undefined });
});

it.each([true, false])("late app factory cannot create a box after close; lazy=%s", async lazy => {
    const { manager, proxy } = fixture(false, false, lazy);
    const factory = deferred();
    appRegister.appClasses.set("ReviewApp", () => factory.promise);
    const inserting = proxy.baseInsertApp(true);
    const rejected = expect(inserting).rejects.toThrow("destroyed before setup");
    await manager.closeApp("app-1");
    expect(proxy.boxManager.createBox).not.toHaveBeenCalled();
    factory.resolve({ kind: "ReviewApp", setup: vi.fn() });
    await rejected;
    expect(proxy.isDestroyed).toBe(true);
    expect(manager.appProxies.has("app-1")).toBe(false);
    expect(proxy.boxManager.createBox).not.toHaveBeenCalled();
});

it("close removes synchronized attributes/scenes even before a proxy exists", async () => {
    const { manager, proxy } = fixture();
    manager.appProxies.clear();
    manager.pendingAppIds.set("app-1", Symbol());
    vi.mocked(isRoom).mockReturnValue(true);
    manager.displayer.scenePathType = vi.fn(() => ScenePathType.Dir);
    manager.displayer.removeScenes = vi.fn();
    await manager.closeApp("app-1");
    expect(proxy.store.cleanAppAttributes).toHaveBeenCalledWith("app-1", false);
    expect(manager.pendingAppIds.has("app-1")).toBe(false);
    expect(manager.displayer.removeScenes).toHaveBeenCalledWith("/deck", undefined);
    expect(manager.attributes.apps["app-1"]).toBeUndefined();
});

it("rejected registration hook still delivers and awaits runtime destroy", async () => {
    const { manager, proxy } = fixture(true, true);
    vi.spyOn(appRegister, "notifyApp").mockRejectedValueOnce(new Error("customer destroy hook"));
    const gate = deferred();
    proxy.appEmitter.emit.mockReturnValue(gate.promise);
    const closing = manager.closeApp("app-1");
    for (let i = 0; i < 10; i++) await Promise.resolve();
    expect(proxy.appEmitter.emit).toHaveBeenCalledWith("destroy", { error: undefined });
    expect(proxy.viewManager.destroyView).not.toHaveBeenCalled();
    gate.resolve();
    await closing;
    expect(proxy.appEmitter.clearListeners).toHaveBeenCalled();
    expect(proxy.viewManager.destroyView).toHaveBeenCalled();
});

it.each(["close", "remote-delete", "manager-destroy"])(
    "queued creation checks cancellation: %s",
    async reason => {
        vi.useFakeTimers();
        const { manager } = fixture();
        manager.appProxies.clear();
        manager.requestFocus = vi.fn();
        manager.requestFocusAndWait = vi.fn().mockResolvedValue(true);
        manager.attributes.apps["app-2"] = { kind: "ReviewApp", createdAt: 2 };
        manager.attributes["app-2"] = {};
        const tasks: Array<() => Promise<unknown>> = [];
        manager.appCreateQueue = { push: (task: () => Promise<unknown>) => tasks.push(task) };
        manager.notifyAppsChange = vi.fn();
        manager.focusByAttributes = vi.fn();
        manager.baseInsertApp = vi.fn().mockResolvedValue(undefined);
        await manager._attributesUpdateCallback(manager.attributes.apps);
        expect(tasks).toHaveLength(2);
        if (reason === "close") await manager.closeApp("app-1");
        if (reason === "remote-delete") delete manager.attributes.apps["app-1"];
        if (reason === "manager-destroy") manager.destroyed = true;
        for (const task of tasks) await task();
        expect(manager.baseInsertApp.mock.calls.map((args: any[]) => args[1])).toEqual(
            reason === "manager-destroy" ? [] : ["app-2"]
        );
    }
);

it("local-only close cancels pending creation without deleting shared data", async () => {
    const { manager, proxy } = fixture();
    manager.appProxies.clear();
    manager.pendingAppIds.set("app-1", Symbol());
    await manager.closeApp("app-1", false);
    expect(manager.pendingAppIds.has("app-1")).toBe(false);
    expect(proxy.store.cleanAppAttributes).not.toHaveBeenCalled();
    expect(manager.attributes.apps["app-1"]).toBeDefined();
    expect(manager.attributes.focus).toBe("app-1");
    await manager.closeApp("unknown");
    expect(proxy.store.cleanAppAttributes).not.toHaveBeenCalled();
});

it("a queued task for the closed descriptor cannot consume the restored App's creation", async () => {
    const { manager } = fixture();
    manager.appProxies.clear();
    const tasks: Array<() => Promise<unknown>> = [];
    manager.appCreateQueue = { push: (task: () => Promise<unknown>) => tasks.push(task) };
    manager.notifyAppsChange = vi.fn();
    manager.focusByAttributes = vi.fn();
    manager.baseInsertApp = vi.fn().mockResolvedValue(undefined);
    await manager._attributesUpdateCallback(manager.attributes.apps);
    await manager.closeApp("app-1");
    manager.attributes.apps["app-1"] = { kind: "RestoredApp" };
    manager.attributes["app-1"] = {};
    await manager._attributesUpdateCallback(manager.attributes.apps);
    expect(tasks).toHaveLength(2);
    await tasks[0]();
    expect(manager.baseInsertApp).not.toHaveBeenCalled();
    await tasks[1]();
    expect(manager.baseInsertApp).toHaveBeenCalledOnce();
    expect(manager.baseInsertApp).toHaveBeenCalledWith(
        expect.objectContaining({ kind: "RestoredApp" }),
        "app-1",
        false
    );
});

it.each([true, false])(
    "late WindowCreated cannot attach a destroyed proxy; lazy=%s",
    async lazy => {
        const { manager, proxy } = fixture(false, false, lazy);
        appRegister.appClasses.set("ReviewApp", async () => ({
            kind: "ReviewApp",
            setup: vi.fn(),
        }));
        const attach = vi.spyOn(proxy, "attachSetupScope").mockImplementation(() => undefined);
        const focus = vi.spyOn(proxy, "setViewFocusScenePath").mockImplementation(() => undefined);
        manager.enqueueEagerSetup = vi.fn();
        await proxy.baseInsertApp(true);
        expect(proxy.boxManager.createBox).toHaveBeenCalledOnce();
        await manager.closeApp("app-1");
        await internalEmitter.emit(`app-1${Events.WindowCreated}` as any);
        expect(attach).not.toHaveBeenCalled();
        expect(focus).not.toHaveBeenCalled();
        expect(manager.enqueueEagerSetup).not.toHaveBeenCalled();
        expect(proxy.deferredSetup).toBeUndefined();
    }
);

it("eager hand-off timer does not enqueue setup after close", async () => {
    vi.useFakeTimers();
    const { manager, proxy } = fixture(false, false, false);
    appRegister.appClasses.set("ReviewApp", async () => ({ kind: "ReviewApp", setup: vi.fn() }));
    vi.spyOn(proxy, "attachSetupScope").mockImplementation(() => undefined);
    vi.spyOn(proxy, "setViewFocusScenePath").mockImplementation(() => undefined);
    manager.enqueueEagerSetup = vi.fn();
    await proxy.baseInsertApp(true);
    await internalEmitter.emit(`app-1${Events.WindowCreated}` as any);
    expect(proxy.deferredSetup).toBeDefined();
    await manager.closeApp("app-1");
    vi.runAllTimers();
    expect(manager.enqueueEagerSetup).not.toHaveBeenCalled();
});

it("reentrant destroy shares the published completion promise", async () => {
    const { proxy } = fixture(true, true);
    let reentrant: Promise<void> | undefined;
    proxy.boxSizeSynchronizer.destroy.mockImplementation(() => {
        reentrant = proxy.destroy(true, false, false);
    });
    const closing = proxy.destroy(true, false, false);
    expect(reentrant).toBe(closing);
    await closing;
    expect(proxy.destroy(true, false, false)).toBe(closing);
    expect(proxy.boxSizeSynchronizer.destroy).toHaveBeenCalledOnce();
    expect(proxy.appEmitter.emit).toHaveBeenCalledOnce();
});

it("runtime destroy rejection still cleans the cache, view, box and attributes", async () => {
    const { manager, proxy } = fixture(true, true);
    proxy.appEmitter.emit.mockRejectedValueOnce(new Error("runtime destroy failure"));
    await manager.closeApp("app-1");
    expect(manager.runtimeCache.has("app-1")).toBe(false);
    expect(manager.appProxies.has("app-1")).toBe(false);
    expect(proxy.viewManager.destroyView).toHaveBeenCalledOnce();
    expect(proxy.boxManager.closeBox).toHaveBeenCalledOnce();
    expect(proxy.appEmitter.clearListeners).toHaveBeenCalledOnce();
    expect(manager.attributes.apps["app-1"]).toBeUndefined();
});
