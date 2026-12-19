import { AppAttributes, Events, MIN_HEIGHT, MIN_WIDTH } from "./constants";
import { debounce } from "lodash";
import { TELE_BOX_STATE } from "@netless/telebox-insider";
import { WindowManager } from "./index";
import type { BoxEmitterType } from "./BoxEmitter";
import type { AddAppOptions, AppInitState } from "./index";
import type {
    TeleBoxManagerUpdateConfig,
    TeleBoxManagerCreateConfig,
    ReadonlyTeleBox,
    TeleBoxManagerConfig,
    TeleBoxColorScheme,
    TeleBoxRect,
    TeleBoxConfig,
    TeleBoxState,
    NotMinimizedBoxState,
} from "@netless/telebox-insider";
import type Emittery from "emittery";
import type { NetlessApp } from "./typings";
import type { View } from "white-web-sdk";
import type { CallbacksType } from "./callback";
import type { EmitterType } from "./InternalEmitter";
import type { AppBoxSizeSyncOptions } from "./App/AppBoxSizeSynchronizer";
import { getExtendClass, TeleBoxManager, TeleBoxCollector } from "./Utils/extendClass";

export { TELE_BOX_STATE };

export type CreateBoxParams = {
    appId: string;
    app: NetlessApp;
    view?: View;
    emitter?: Emittery;
    options?: AddAppOptions;
    canOperate?: boolean;
    smartPosition?: boolean;
    boxStatus?: TeleBoxState;
    forceTop?: boolean;
    forceNormal?: boolean;
    isDragContent?: boolean;
};

type AppId = { appId: string };

type MoveBoxParams = AppId & { x: number; y: number };

type ResizeBoxParams = AppId & { width: number; height: number; skipUpdate: boolean };

type SetBoxMinSizeParams = AppId & { minWidth: number; minHeight: number };

type SetBoxTitleParams = AppId & { title: string };

export type CreateTeleBoxManagerConfig = {
    collectorContainer?: HTMLElement;
    collectorStyles?: Partial<CSSStyleDeclaration>;
    prefersColorScheme?: TeleBoxColorScheme;
    useBoxesStatus?: boolean;
    forceMaximized?: boolean;
};

export type BoxManagerContext = {
    safeSetAttributes: (attributes: any) => void;
    getMainView: () => View;
    updateAppState: (appId: string, field: AppAttributes, value: any) => void;
    setBoxStatus: (appId: string, status?: TeleBoxState) => void;
    setLastNotMinimizedBoxStatus: (appId: string, status?: NotMinimizedBoxState) => void;
    emitter: EmitterType;
    boxEmitter: BoxEmitterType;
    callbacks: CallbacksType;
    canOperate: () => boolean;
    notifyContainerRectUpdate: (rect: TeleBoxRect) => void;
    scheduleAppBoxSizeSync: (appId?: string, options?: AppBoxSizeSyncOptions) => void;
    cleanFocus: () => void;
    setAppFocus: (appId: string) => void;
    requestAppFocus?: (appId: string) => void;
    requestAppClose?: (appId: string) => void;
    isLazySetup?: () => boolean;
    isForceMaximized?: () => boolean;
    shouldBlockApplianceContentInput?: (target: EventTarget | null) => boolean;
};

export const createBoxManager = (
    manager: WindowManager,
    callbacks: CallbacksType,
    emitter: EmitterType,
    boxEmitter: BoxEmitterType,
    options: CreateTeleBoxManagerConfig
) => {
    const BoxManagerClass = getExtendClass(BoxManager, WindowManager.extendClass);
    return new BoxManagerClass(
        {
            safeSetAttributes: (attributes: any) => manager.safeSetAttributes(attributes),
            getMainView: () => manager.mainView,
            updateAppState: (...args) => manager.appManager?.store.updateAppState(...args),
            setBoxStatus: (id: string, boxStatus?: TeleBoxState) =>
                manager.appManager?.store.setBoxStatus(id, boxStatus),
            setLastNotMinimizedBoxStatus: (
                id: string,
                lastNotMinimizedBoxStatus?: NotMinimizedBoxState
            ) =>
                manager.appManager?.store.setLastNotMinimizedBoxStatus(
                    id,
                    lastNotMinimizedBoxStatus
                ),
            canOperate: () => manager.canOperate,
            notifyContainerRectUpdate: (rect: TeleBoxRect) =>
                manager.appManager?.notifyContainerRectUpdate(rect),
            scheduleAppBoxSizeSync: (appId?: string, syncOptions?: AppBoxSizeSyncOptions) =>
                manager.appManager?.scheduleAppBoxSizeSync(appId, syncOptions),
            cleanFocus: () => manager.appManager?.requestMainViewFocus(),
            setAppFocus: (appId: string) => manager.appManager?.store.setAppFocus(appId, true),
            requestAppFocus: (appId: string) => manager.appManager?.requestFocusFromTeleBox(appId),
            shouldBlockApplianceContentInput: target =>
                manager.shouldBlockApplianceContentInput(target),
            requestAppClose: (appId: string) => {
                void manager.closeApp(appId).catch(error => {
                    manager.Logger?.error(
                        `[WindowManager] TeleBox close failed, appId: ${appId}, error: ${error}`
                    );
                });
            },
            isLazySetup: () => manager.lazySetupInMaximizedMode,
            isForceMaximized: () => manager.forceMaximized,
            callbacks,
            emitter,
            boxEmitter,
        },
        options
    );
};

/** Install before TeleBox registers its own window capture focus handlers. */
export function installApplianceContentInputBarrier(
    host: Window,
    shouldBlock: (target: EventTarget | null) => boolean
): () => void {
    const types = ["pointerdown", "mousedown", "touchstart", "click"];
    const onInput = (event: Event) => {
        if (!shouldBlock(event.target)) return;
        event.preventDefault();
        event.stopImmediatePropagation();
    };
    for (const type of types)
        host.addEventListener(type, onInput, { capture: true, passive: false });
    return () => {
        for (const type of types) host.removeEventListener(type, onInput, true);
    };
}

export class BoxManager {
    static readonly kind = "BoxManager";
    public teleBoxManager: TeleBoxManager;
    private programmaticFocusDepth = 0;
    private releaseContentInputBarrier?: () => void;

    constructor(
        private context: BoxManagerContext,
        private createTeleBoxManagerConfig?: CreateTeleBoxManagerConfig
    ) {
        const { emitter, callbacks, boxEmitter } = context;
        this.teleBoxManager = this.setupBoxManager(createTeleBoxManagerConfig);

        // 使用 _xxx$.reaction 订阅修改的值, 不管有没有 skipUpdate, 修改值都会触发回调
        this.teleBoxManager._state$.reaction(state => {
            callbacks.emit("boxStateChange", state);
            emitter.emit("boxStateChange", state);
        });

        this.teleBoxManager._darkMode$.reaction(darkMode => {
            callbacks.emit("darkModeChange", darkMode);
        });
        this.teleBoxManager._prefersColorScheme$.reaction(colorScheme => {
            callbacks.emit("prefersColorSchemeChange", colorScheme);
        });

        // ppt 在最小化后刷新恢复正常大小，拿不到正确的宽高，需要手动触发一下窗口的 resize
        this.teleBoxManager._minimized$.reaction(minimized => {
            if (!minimized) {
                setTimeout(() => {
                    const offset = 0.001 * (Math.random() > 0.5 ? 1 : -1);
                    this.teleBoxManager.boxes.forEach(box => {
                        box.resize(box.intrinsicWidth + offset, box.intrinsicHeight + offset, true);
                    });
                }, 400);
            }
        });

        // events.on 的值则会根据 skipUpdate 来决定是否触发回调
        this.teleBoxManager.events.on("minimized", minimized => {
            this.context.safeSetAttributes({ minimized });
            if (minimized) {
                this.context.cleanFocus();
                this.blurAllBox();
            } else {
                const topBox = this.getTopBox();
                if (topBox) {
                    if (this.context.isLazySetup?.()) {
                        this.context.requestAppFocus?.(topBox.id);
                    } else {
                        this.context.setAppFocus(topBox.id);
                        this.focusBox({ appId: topBox.id }, false);
                    }
                }
            }
        });
        this.teleBoxManager.events.on("maximized", maximized => {
            if (!maximized && this.context.isForceMaximized?.()) {
                this.teleBoxManager.setMaximized(true, true);
                this.context.safeSetAttributes({ maximized: true });
                return;
            }
            this.context.safeSetAttributes({ maximized });
        });
        this.teleBoxManager.events.on("removed", boxes => {
            boxes.forEach(box => {
                boxEmitter.emit("close", { appId: box.id });
            });
        });
        this.teleBoxManager.events.on(
            "intrinsic_move",
            debounce((box: ReadonlyTeleBox): void => {
                boxEmitter.emit("move", { appId: box.id, x: box.intrinsicX, y: box.intrinsicY });
            }, 50)
        );
        this.teleBoxManager.events.on(
            "intrinsic_resize",
            debounce((box: ReadonlyTeleBox): void => {
                boxEmitter.emit("resize", {
                    appId: box.id,
                    width: box.intrinsicWidth,
                    height: box.intrinsicHeight,
                });
            }, 200)
        );
        this.teleBoxManager.events.on("visual_resize", (box: ReadonlyTeleBox): void => {
            this.context.scheduleAppBoxSizeSync(box.id);
        });
        this.teleBoxManager.events.on("focused", box => {
            if (box) {
                if (!this.createTeleBoxManagerConfig?.useBoxesStatus && this.maximized) {
                    this.context.scheduleAppBoxSizeSync(box.id, { forceRefresh: true });
                }
                if (this.canOperate) {
                    boxEmitter.emit("focus", {
                        appId: box.id,
                        source: this.programmaticFocusDepth > 0 ? "programmatic" : "telebox",
                    });
                } else if (!this.context.isLazySetup?.()) {
                    this.teleBoxManager.blurBox(box.id);
                }
            }
        });
        this.teleBoxManager.events.on("blurred", box => {
            if (box) {
                if (this.canOperate) {
                    boxEmitter.emit("blurred", { appId: box.id });
                }
            }
        });
        this.teleBoxManager.events.on("z_index", box => {
            this.context.updateAppState(box.id, AppAttributes.ZIndex, box.zIndex);
        });
        this.teleBoxManager.events.on(
            "box_status",
            (box: { id: string; boxStatus?: TeleBoxState }) => {
                this.context.scheduleAppBoxSizeSync(box.id);
                if (this.canOperate) {
                    this.context.setBoxStatus(box.id, box.boxStatus);
                }
            }
        );
        this.teleBoxManager.events.on(
            "last_not_minimized_box_status",
            (box: { id: string; boxStatus?: NotMinimizedBoxState }) => {
                if (this.canOperate) {
                    this.context.setLastNotMinimizedBoxStatus(box.id, box.boxStatus);
                }
            }
        );
        emitter.on("playgroundSizeChange", () => this.updateManagerRect());
        emitter.on("updateManagerRect", () => this.updateManagerRect());
    }

    private get mainView() {
        return this.context.getMainView();
    }

    private get canOperate() {
        return this.context.canOperate();
    }

    public get boxState() {
        return this.teleBoxManager.state;
    }

    public get maximized() {
        return this.teleBoxManager.maximized;
    }

    public get minimized() {
        return this.teleBoxManager.minimized;
    }

    public get darkMode() {
        return this.teleBoxManager.darkMode;
    }

    public get prefersColorScheme(): TeleBoxColorScheme {
        return this.teleBoxManager.prefersColorScheme;
    }

    public get boxSize() {
        return this.teleBoxManager.boxes.length;
    }

    public createBox(params: CreateBoxParams): void {
        if (!this.teleBoxManager) return;
        let { minwidth = MIN_WIDTH, minheight = MIN_HEIGHT } = params.app.config ?? {};
        const { width, height } = params.app.config ?? {};
        const title = params.options?.title || params.appId;
        const rect = this.teleBoxManager.containerRect;

        if (minwidth > 1) {
            minwidth = minwidth / rect.width;
        }

        if (minheight > 1) {
            minheight = minheight / rect.height;
        }

        const lazyTop =
            this.context.isLazySetup?.() && !this.createTeleBoxManagerConfig?.useBoxesStatus
                ? this.teleBoxManager.topBox
                : undefined;
        const createBoxConfig: TeleBoxManagerCreateConfig = {
            title,
            minWidth: minwidth,
            minHeight: minheight,
            width,
            height,
            id: params.appId,
            boxStatus: params.boxStatus,
            forceTop: params.forceTop,
            forceNormal: params.forceNormal,
            isDragContent: params.isDragContent,
            ...(lazyTop ? { zIndex: Math.max(1, lazyTop.zIndex - 1) } : {}),
        };
        this.teleBoxManager.create(createBoxConfig, params.smartPosition);
        this.context.emitter.emit(`${params.appId}${Events.WindowCreated}` as any);
    }

    public setBoxInitState(appId: string): void {
        const box = this.teleBoxManager.queryOne({ id: appId });
        if (box) {
            if (box.state === TELE_BOX_STATE.Maximized) {
                this.context.boxEmitter.emit("resize", {
                    appId: appId,
                    x: box.x,
                    y: box.y,
                    width: box.intrinsicWidth,
                    height: box.intrinsicHeight,
                });
            }
        }
    }
    public setBoxesStatus(status?: Record<string, TeleBoxState>): void {
        const map = new Map(Object.entries(status ?? {}));
        this.teleBoxManager.setBoxesStatus(map, true);
        this.context.scheduleAppBoxSizeSync();
        this.context.callbacks.emit("onBoxesStatusChange", map);
        this.context.emitter.emit("boxesStatusChange", map);
    }

    // public setBoxStatus(appId: string, status?: TeleBoxState, skipUpdate = false): void {
    //     this.teleBoxManager.update(appId, { boxStatus: status }, true);
    // }

    public setLastNotMinimizedBoxesStatus(status?: Record<string, NotMinimizedBoxState>): void {
        const map = new Map(Object.entries(status ?? {}));
        this.teleBoxManager.setLastNotMinimizedBoxesStatus(map, true);
        this.context.callbacks.emit("onLastNotMinimizedBoxesStatusChange", map);
        this.context.emitter.emit("lastNotMinimizedBoxesStatusChange", map);
    }

    // public setLastNotMinimizedBoxStatus(appId: string, status?: NotMinimizedBoxState): void {
    //     this.teleBoxManager.update(appId, { lastNotMinimizedBoxStatus: status }, true);
    // }

    public setupBoxManager(
        createTeleBoxManagerConfig?: CreateTeleBoxManagerConfig
    ): TeleBoxManager {
        const root = WindowManager.wrapper ? WindowManager.wrapper : document.body;
        this.releaseContentInputBarrier?.();
        this.releaseContentInputBarrier = installApplianceContentInputBarrier(
            root.ownerDocument.defaultView || window,
            target => !!this.context.shouldBlockApplianceContentInput?.(target)
        );
        const rect = root.getBoundingClientRect();
        const initManagerState: TeleBoxManagerConfig = {
            root: root,
            containerRect: {
                x: 0,
                y: 0,
                width: rect.width,
                height: rect.height,
            },
            fence: false,
            prefersColorScheme: createTeleBoxManagerConfig?.prefersColorScheme,
            useBoxesStatus: createTeleBoxManagerConfig?.useBoxesStatus || false,
            ...(createTeleBoxManagerConfig?.forceMaximized != null
                ? { forceMaximized: createTeleBoxManagerConfig.forceMaximized }
                : {}),
        };

        const TeleBoxManagerClass = getExtendClass(TeleBoxManager, WindowManager.extendClass);
        const manager = new TeleBoxManagerClass(initManagerState);
        manager.setLazyFocusRequestHandler((appId: string) => {
            if (!this.context.isLazySetup?.() || !this.canOperate) return false;
            this.context.requestAppFocus?.(appId);
            return true;
        });
        (
            manager as TeleBoxManager & {
                setCloseRequestHandler?: (handler: (appId: string) => boolean) => void;
            }
        ).setCloseRequestHandler?.((appId: string) => {
            if (!this.canOperate || !this.context.requestAppClose) return false;
            this.context.requestAppClose(appId);
            return true;
        });
        if (this.teleBoxManager) {
            this.teleBoxManager.destroy();
        }
        this.teleBoxManager = manager;
        const container = createTeleBoxManagerConfig?.collectorContainer || WindowManager.wrapper;
        if (container) {
            this.setCollectorContainer(container);
        }
        return manager;
    }

    public setCollectorContainer(container: HTMLElement) {
        const TeleBoxCollectorClass = getExtendClass(TeleBoxCollector, WindowManager.extendClass);
        const collector = new TeleBoxCollectorClass({
            styles: this.createTeleBoxManagerConfig?.collectorStyles,
        }).mount(container);
        this.teleBoxManager.setCollector(collector);
    }

    public getBox(appId: string): ReadonlyTeleBox | undefined {
        return this.teleBoxManager.queryOne({ id: appId });
    }

    public closeBox(appId: string, skipUpdate = false): ReadonlyTeleBox | undefined {
        return this.teleBoxManager.remove(appId, skipUpdate);
    }

    public boxIsFocus(appId: string): boolean | undefined {
        const box = this.getBox(appId);
        return box?.focus;
    }

    public getFocusBox(): ReadonlyTeleBox | undefined {
        const boxes = this.teleBoxManager.query({ focus: true });
        return boxes[0];
    }

    public getTopBox(excludeAppId?: string): ReadonlyTeleBox | undefined {
        if (!excludeAppId) return this.teleBoxManager.topBox;
        return this.teleBoxManager
            .query()
            .filter(box => box.id !== excludeAppId)
            .reduce<ReadonlyTeleBox | undefined>(
                (top, box) => (!top || box.zIndex > top.zIndex ? box : top),
                undefined
            );
    }

    public updateBoxState(state?: AppInitState): void {
        if (!state) return;
        const box = this.getBox(state.id);
        if (box) {
            this.teleBoxManager.update(
                box.id,
                {
                    x: state.x,
                    y: state.y,
                    width: state.width || 0.5,
                    height: state.height || 0.5,
                    zIndex: this.context.isLazySetup?.() ? undefined : state.zIndex,
                    boxStatus: state.boxStatus,
                    lastNotMinimizedBoxStatus: state.lastNotMinimizedBoxStatus,
                    forceTop: state.forceTop,
                    forceNormal: state.forceNormal,
                    isDragContent: state.isDragContent,
                },
                true
            );
            setTimeout(() => {
                if (state.focus && !this.context.isLazySetup?.()) {
                    this.teleBoxManager.focusBox(box.id, true);
                }
                if (state.maximized != null) {
                    this.setMaximized(Boolean(state.maximized));
                }
                if (state.minimized != null) {
                    this.setMinimized(Boolean(state.minimized));
                }
                this.context.scheduleAppBoxSizeSync(box.id);
            }, 50);
            if (!state.boxStatus) {
                this.context.callbacks.emit("boxStateChange", this.teleBoxManager.state);
            }
        }
    }

    public updateManagerRect(): void {
        const rect = this.mainView.divElement?.getBoundingClientRect();
        if (rect && rect.width > 0 && rect.height > 0) {
            const containerRect = { x: 0, y: 0, width: rect.width, height: rect.height };
            this.teleBoxManager.setContainerRect(containerRect);
            this.context.notifyContainerRectUpdate(this.teleBoxManager.containerRect);
            this.context.scheduleAppBoxSizeSync();
        }
    }

    public moveBox({ appId, x, y }: MoveBoxParams): void {
        this.teleBoxManager.update(appId, { x, y }, true);
    }

    public focusBox({ appId }: AppId, skipUpdate = true): void {
        // TeleBox uses eventemitter3, so its Focused event is emitted
        // synchronously inside focusBox(). The depth marker therefore covers
        // the complete event callback without leaking into later UI actions.
        this.programmaticFocusDepth += 1;
        try {
            this.teleBoxManager.focusBoxCommitted(appId, skipUpdate);
        } finally {
            this.programmaticFocusDepth -= 1;
        }
    }

    public resizeBox({ appId, width, height, skipUpdate }: ResizeBoxParams): void {
        this.teleBoxManager.update(appId, { width, height }, skipUpdate);
        this.context.scheduleAppBoxSizeSync(appId);
    }

    public setBoxMinSize(params: SetBoxMinSizeParams): void {
        this.teleBoxManager.update(
            params.appId,
            {
                minWidth: params.minWidth,
                minHeight: params.minHeight,
            },
            true
        );
        this.context.scheduleAppBoxSizeSync(params.appId);
    }

    public setBoxTitle(params: SetBoxTitleParams): void {
        this.teleBoxManager.update(params.appId, { title: params.title }, true);
    }

    public blurAllBox(): void {
        this.teleBoxManager.blurAll();
    }

    public updateAll(config: TeleBoxManagerUpdateConfig): void {
        this.teleBoxManager.updateAll(config);
    }

    public setMaximized(maximized: boolean, skipUpdate = true): void {
        if (!maximized && (this.teleBoxManager as any).forceMaximized) {
            return;
        }
        if (maximized !== this.maximized) {
            this.teleBoxManager.setMaximized(maximized, skipUpdate);
            this.context.scheduleAppBoxSizeSync();
        }
    }

    public setForceMaximized(forceMaximized: boolean): void {
        const manager = this.teleBoxManager as any;
        if (typeof manager.setForceMaximized === "function") {
            manager.setForceMaximized(forceMaximized, true);
        }
    }

    public setUseBoxesStatus(useBoxesStatus: boolean): void {
        this.createTeleBoxManagerConfig = {
            ...this.createTeleBoxManagerConfig,
            useBoxesStatus,
        };
        this.teleBoxManager.setUseBoxesStatus(useBoxesStatus);
        this.context.scheduleAppBoxSizeSync();
    }

    public setMinimized(minimized: boolean, skipUpdate = true) {
        if (!minimized && (this.teleBoxManager as any).forceMaximized && !this.maximized) {
            return;
        }
        this.teleBoxManager.setMinimized(minimized, skipUpdate);
        this.context.scheduleAppBoxSizeSync();
    }

    public focusTopBox(): void {
        const boxes = this.teleBoxManager.query();
        if (boxes.length >= 1) {
            const box = this.getTopBox();
            if (box) {
                if (this.context.isLazySetup?.()) this.context.requestAppFocus?.(box.id);
                else this.focusBox({ appId: box.id }, false);
            }
        }
    }

    public updateBox(id: string, payload: TeleBoxConfig, skipUpdate = true): void {
        this.teleBoxManager.update(id, payload, skipUpdate);
        this.context.scheduleAppBoxSizeSync(id);
    }

    public setReadonly(readonly: boolean) {
        this.teleBoxManager.setReadonly(readonly);
    }

    public setPrefersColorScheme(colorScheme: TeleBoxColorScheme) {
        this.teleBoxManager.setPrefersColorScheme(colorScheme);
    }

    public setZIndex(id: string, zIndex: number, skipUpdate = true) {
        if (this.context.isLazySetup?.() && zIndex <= (this.getBox(id)?.zIndex ?? -Infinity)) {
            return;
        }
        this.teleBoxManager.update(id, { zIndex }, skipUpdate);
    }

    public destroy() {
        this.releaseContentInputBarrier?.();
        this.releaseContentInputBarrier = undefined;
        this.teleBoxManager.destroy();
    }
}
