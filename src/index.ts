import { reportInitialization } from "./Utils/initialization";
import pRetry from "p-retry";
import { applyDynamicMountParams } from "./Utils/dynamicConfig";
import { DEFAULT_APP_SETUP_MAX_RETRIES, normalizeAppSetupMaxRetries } from "./Utils/appSetupRetry";
import { AppManager } from "./AppManager";
import { DEFAULT_MAX_CACHED_APPS_IN_MAXIMIZED_MODE } from "./AppManager";
import { appRegister, preloadBuiltinApps } from "./Register";
import { callbacks } from "./callback";
import { checkVersion, createInvisiblePlugin, setupWrapper } from "./Helper";
import { ContainerResizeObserver } from "./ContainerResizeObserver";
import { createBoxManager } from "./BoxManager";
import { CursorManager } from "./Cursor";
import {
    ATTRIBUTES_LOG_DEBOUNCE_TIME,
    DEFAULT_CONTAINER_RATIO,
    Events,
    INIT_DIR,
    ROOT_DIR,
    UNIFIED_PAGE_STATE_LOG_DEBOUNCE_TIME,
} from "./constants";
import { internalEmitter } from "./InternalEmitter";
import { Fields } from "./AttributesDelegate";
import { initDb } from "./Register/storage";
import {
    AnimationMode,
    InvisiblePlugin,
    isPlayer,
    isRoom,
    reaction,
    RoomPhase,
    ViewMode,
} from "white-web-sdk";
import { isEqual, isNull, isObject, omit, isNumber } from "lodash";
import { ArgusLog, createManagedRoomLogger, createReplayLogger, log } from "./Utils/log";
import { PageStateImpl } from "./PageState";
import { ReconnectRefresher } from "./ReconnectRefresher";
import { replaceRoomFunction } from "./Utils/RoomHacker";
import { BuiltinApps, setupBuiltin } from "./BuiltinApps";
import type { BuiltinAppOptions } from "./BuiltinApps";
import "video.js/dist/video-js.css";
import "./style.css";
import "@netless/telebox-insider/dist/style.css";
import {
    addEmitterOnceListener,
    ensureValidScenePath,
    entireScenes,
    isValidScenePath,
    putScenes,
    wait,
} from "./Utils/Common";
import type { BoxManager } from "./BoxManager";
import type { TELE_BOX_STATE } from "./BoxManager";
import * as Errors from "./Utils/error";
import type { Apps, Position } from "./AttributesDelegate";
import type {
    Displayer,
    SceneDefinition,
    View,
    Room,
    InvisiblePluginContext,
    Camera,
    CameraBound,
    Point,
    Rectangle,
    CameraState,
    Player,
    ImageInformation,
    SceneState,
    Logger,
    Size,
} from "white-web-sdk";
import type { AppListeners } from "./AppListener";
import type { ApplianceIcons, NetlessApp, RegisterParams } from "./typings";
import type {
    NotMinimizedBoxState,
    TeleBoxColorScheme,
    TeleBoxState,
} from "@netless/telebox-insider";
import type { AppProxy } from "./App";
import type { PublicEvent } from "./callback";
export type {
    DocsEvent,
    DocsEventTarget,
    DocsEventOptions,
    DispatchDocsEventFailureReason,
    DispatchDocsEventResult,
    PageScaleRange,
    PageStateOptions,
    UnifiedPageState,
    UnifiedPageStateFailure,
    UnifiedPageStateObservation,
    UnifiedPageStateChange,
} from "./UnifiedPageControl";
export type { AppLogger, AppLoggerOptions } from "./Utils/log";
import {
    executeAppPageCommand,
    normalizePageScaleRange,
    UnifiedPageControlTracker,
} from "./UnifiedPageControl";
import type {
    DocsEvent,
    DocsEventOptions,
    DocsEventTarget,
    DispatchDocsEventFailureReason,
    DispatchDocsEventResult,
    PageScaleRange,
    PageStateOptions,
    PresentationPageController,
    SlidePageController,
    UnifiedPageState,
    UnifiedPageStateChange,
} from "./UnifiedPageControl";
import type Emittery from "emittery";
import type { PageController, AddPageParams, PageState } from "./Page";
import { boxEmitter } from "./BoxEmitter";
import { IframeBridge } from "./View/IframeBridge";
import type { ExtendPluginInstance } from "./ExtendPluginManager";
import { ExtendPluginManager } from "./ExtendPluginManager";
import { getExtendClass } from "./Utils/extendClass";
import type { ExtendClass } from "./Utils/extendClass";
import { resolveAppOptions as mergeAppOptions } from "./Utils/resolveAppOptions";
import {
    isSameOriginSize,
    isValidCamera,
    isValidSize,
    normalizeOriginSize,
} from "./View/MainViewCameraTransform";

export * from "./utils/extendClass";

export type WindowMangerAttributes = {
    modelValue?: string;
    boxState: TELE_BOX_STATE;
    maximized?: boolean;
    minimized?: boolean;
    forceMaximized?: boolean;
    [key: string]: any;
};

export type apps = {
    [key: string]: NetlessApp;
};

export type AddAppOptions = {
    scenePath?: string;
    title?: string;
    scenes?: SceneDefinition[];
};

export type setAppOptions = AddAppOptions & { appOptions?: any };

const SlideAppKind = "Slide" as const;
const PresentationAppKind = BuiltinApps.Presentation as "Presentation";
const DocsViewerAppKind = BuiltinApps.DocsViewer as "DocsViewer";

const MAX_CACHED_APPS_SANE_LIMIT = 10;

export function normalizeMaxCachedAppsInMaximizedMode(
    value: number | undefined,
    lazyRequested: boolean,
    warn: (message: string) => void
): number {
    if (!lazyRequested || value === undefined) {
        return DEFAULT_MAX_CACHED_APPS_IN_MAXIMIZED_MODE;
    }
    if (!Number.isFinite(value) || !Number.isInteger(value) || value < 1) {
        warn(
            `[WindowManager] invalid maxCachedAppsInMaximizedMode ${value}; falling back to ${DEFAULT_MAX_CACHED_APPS_IN_MAXIMIZED_MODE}`
        );
        return DEFAULT_MAX_CACHED_APPS_IN_MAXIMIZED_MODE;
    }
    if (value > MAX_CACHED_APPS_SANE_LIMIT) {
        warn(
            `[WindowManager] maxCachedAppsInMaximizedMode=${value} keeps many app runtimes alive and may cause memory pressure on low-end devices`
        );
    }
    return value;
}

export type AddAppParams<TAttributes = any> = {
    kind: string;
    // app 地址(本地 app 不需要传)
    src?: string;
    // 窗口配置
    options?: AddAppOptions;
    // 初始化 attributes
    attributes?: TAttributes;
    // 强制置顶，仅在 useBoxesStatus=true 时生效
    forceTop?: boolean;
    // 强制正常窗口，仅在 useBoxesStatus=true 时生效
    forceNormal?: boolean;
    // 是否可以在内容区域拖动
    isDragContent?: boolean;
};

export type BaseInsertParams = {
    kind: string;
    // app 地址(本地 app 不需要传)
    src?: string;
    // 窗口配置
    options?: AddAppOptions;
    // 初始化 attributes
    attributes?: any;
    isDynamicPPT?: boolean;
    // 强制置顶
    forceTop?: boolean;
    // 强制正常窗口
    forceNormal?: boolean;
    // 是否可以在内容区域拖动
    isDragContent?: boolean;
    /** Internal: create the shell and defer app.setup until focus. */
    lazySetup?: boolean;
};

export type AppSyncAttributes = {
    kind: string;
    src?: string;
    options: any;
    state?: any;
    isDynamicPPT?: boolean;
    fullPath?: string;
    createdAt?: number;
    // 强制置顶
    forceTop?: boolean;
    // 强制正常窗口
    forceNormal?: boolean;
    // 是否可以在内容区域拖动
    isDragContent?: boolean;
};

export type AppInitState = {
    id: string;
    x?: number;
    y?: number;
    width?: number;
    height?: number;
    focus?: boolean;
    maximized?: boolean;
    minimized?: boolean;
    sceneIndex?: number;
    /** 所有box的基本状态 */
    boxState?: TeleBoxState; // 兼容旧版 telebox
    zIndex?: number;
    /** 扩展版本,单个box的状态 */
    boxStatus?: TeleBoxState;
    /** 上次非最小化窗口状态 */
    lastNotMinimizedBoxStatus?: NotMinimizedBoxState;
    // 强制置顶
    forceTop?: boolean;
    // 强制正常窗口
    forceNormal?: boolean;
    // 是否可以在内容区域拖动
    isDragContent?: boolean;
};

export type CursorMovePayload = { uid: string; state?: "leave"; position: Position };

export type CursorOptions = {
    /**
     * If `"custom"`, it will render the pencil / eraser cursor as a circle and shapes cursor as a cross.
     *
     * @default "default"
     */
    style?: "default" | "custom";
};

export type MountParams = {
    room: Room | Player;
    container?: HTMLElement;
    /** mainView 原始尺寸；可写端 mount 时可重建并同步已有的 origin camera contract。 */
    originSize?: Size;
    /** 白板高宽比例, 默认为 9 / 16 */
    containerSizeRatio?: number;
    /** @deprecated 显示 PS 透明背景，默认 true */
    chessboard?: boolean;
    collectorContainer?: HTMLElement;
    collectorStyles?: Partial<CSSStyleDeclaration>;
    overwriteStyles?: string;
    cursor?: boolean;
    cursorOptions?: CursorOptions;
    debug?: boolean;
    disableCameraTransform?: boolean;
    prefersColorScheme?: TeleBoxColorScheme;
    applianceIcons?: ApplianceIcons;
    fullscreen?: boolean;
    polling?: boolean;
    /** 是否支持 appliance plugin */
    supportAppliancePlugin?: boolean;
    /** 是否使用 boxesStatus 状态管理窗口 */
    useBoxesStatus?: boolean;
    /** Only setup the focused app while the room is force-maximized. Local only. */
    lazySetupInMaximizedMode?: boolean;
    /**
     * Retries waiting for a pending App setup in lazy mode. Defaults to 3;
     * 0 waits only the initial 10s. Subsequent waits double: 20s, 40s, 80s.
     * Keeps the same setup Promise; does not create overlapping runtimes.
     * Local only; accepts integers 0–17 (browser timer range). Eager mode
     * retains its diagnostic-only 10s watchdog. Explicit setup errors fail
     * immediately. Does not change Appliance View or resource retry limits.
     */
    appSetupMaxRetries?: number;
    /**
     * Target number of LRU entries in lazy mode, including the focused app.
     * Defaults to `4`. This is a soft limit: apps without `teardown()` remain
     * tracked and alive, and can push the cache beyond this value. Evicted
     * Slide runtimes also stay initialized and own freeze/release through focus.
     * This does not limit total live runtimes or setup concurrency.
     * Local only; only effective while `lazySetupInMaximizedMode` is enabled.
     */
    maxCachedAppsInMaximizedMode?: number;
    /** Writable mounts override the room policy; omit to inherit its current value. */
    forceMaximized?: boolean;
    /** Local Presentation options applied before restoring apps. Not synchronized. */
    builtinAppOptions?: BuiltinAppOptions;
    /** Optional business range for scale relative to the fitted page size. */
    pageScaleRange?: PageScaleRange;
};

type MountStaticState = {
    displayer: Displayer | undefined;
    wrapper: HTMLElement | undefined;
    sizer: HTMLElement | undefined;
    playground: HTMLElement | undefined;
    container: HTMLElement | undefined;
    debug: boolean;
    containerSizeRatio: number;
    supportAppliancePlugin: boolean | undefined;
    params: MountParams | undefined;
    extendClass: ExtendClass | undefined;
};

type EffectiveWindowMode = {
    useBoxesStatus: boolean;
    requestedForceMaximized?: boolean;
    forceMaximized: boolean;
    lazySetupInMaximizedMode: boolean;
};

type DiagnosticColorChannels = {
    raw: string;
    r?: number;
    g?: number;
    b?: number;
    a?: number;
};

type DiagnosticRect = {
    x: number;
    y: number;
    width: number;
    height: number;
    top: number;
    right: number;
    bottom: number;
    left: number;
};

export const reconnectRefresher = new ReconnectRefresher({ emitter: internalEmitter });
export class WindowManager
    extends InvisiblePlugin<WindowMangerAttributes, any>
    implements PageController
{
    public static readonly kind = "WindowManager";
    public static displayer: Displayer;
    public static wrapper?: HTMLElement;
    public static sizer?: HTMLElement;
    public static playground?: HTMLElement;
    public static container?: HTMLElement;
    public static debug = false;
    public static containerSizeRatio = DEFAULT_CONTAINER_RATIO;
    public static supportAppliancePlugin?: boolean;
    private static isCreated = false;
    private static isMounting = false;
    private static _resolve = (_manager: WindowManager) => void 0;

    public version = __APP_VERSION__;
    public dependencies = __APP_DEPENDENCIES__;

    public appListeners?: AppListeners;

    public readonly?: boolean;
    public emitter: Emittery<PublicEvent> = callbacks;
    private _unifiedPageControl = new UnifiedPageControlTracker();
    public appManager?: AppManager;
    public cursorManager?: CursorManager;
    public viewMode = ViewMode.Broadcaster;
    public isReplay = isPlayer(this.displayer);
    private _pageState?: PageStateImpl;
    private _fullscreen?: boolean;
    private _lazySetupInMaximizedMode = false;
    private _forceMaximized = false;
    private _useBoxesStatus = false;
    private _requestedUseBoxesStatus = false;
    private _maxCachedAppsInMaximizedMode = DEFAULT_MAX_CACHED_APPS_IN_MAXIMIZED_MODE;
    private _appSetupMaxRetries = DEFAULT_APP_SETUP_MAX_RETRIES;
    private _pageScaleRange?: Readonly<PageScaleRange>;
    private _destroyed = false;
    private _cursorUIDs: string[] = [];
    private _cursorUIDsStyleDOM?: HTMLStyleElement;
    public _appliancePlugin?: any;

    public builtinAppOptions?: BuiltinAppOptions;

    private _originSize?: Readonly<Size>;
    private legacyCameraCommitTimer = 0;

    private boxManager?: BoxManager;
    private static params?: MountParams;
    static extendClass?: ExtendClass;

    private containerResizeObserver?: ContainerResizeObserver;
    public containerSizeRatio = WindowManager.containerSizeRatio;

    private extendPluginManager?: ExtendPluginManager;

    private _roomLogger?: Logger;
    private static replayLogger?: Logger;

    public attributesDeboundceLog?: ArgusLog;

    get Logger(): Logger | undefined {
        if (this._roomLogger) return this._roomLogger;
        if (!this.isReplay) return undefined;
        return (WindowManager.replayLogger ??= createReplayLogger());
    }

    public get lazySetupInMaximizedMode(): boolean {
        return this._lazySetupInMaximizedMode;
    }

    public get maxCachedAppsInMaximizedMode(): number {
        return this._maxCachedAppsInMaximizedMode;
    }

    public get appSetupMaxRetries(): number {
        return this._appSetupMaxRetries;
    }

    public get forceMaximized(): boolean {
        return this._forceMaximized;
    }

    public get useBoxesStatus(): boolean {
        return this._useBoxesStatus;
    }

    public get originSize(): Readonly<Size> | undefined {
        return this._originSize;
    }

    constructor(context: InvisiblePluginContext) {
        super(context);
        WindowManager.displayer = context.displayer;
        (window as any).NETLESS_DEPS = __APP_DEPENDENCIES__;
        this.emitter.on("mainViewScenePathChange", this.onMainViewScenePathChangeHandler);
    }

    public static onCreate(manager: WindowManager) {
        WindowManager._resolve(manager);
    }

    private static resolveEffectiveWindowMode(
        params: MountParams,
        attributes: Pick<WindowMangerAttributes, "forceMaximized" | "minimized" | "maximized">,
        canOperate: boolean
    ): EffectiveWindowMode {
        const requestedForceMaximized =
            canOperate && params.forceMaximized !== undefined ? params.forceMaximized : undefined;
        const availableForceMaximized =
            requestedForceMaximized ?? attributes.forceMaximized === true;
        const currentBoxState =
            requestedForceMaximized === true
                ? "maximized"
                : attributes.minimized
                ? "minimized"
                : attributes.maximized
                ? "maximized"
                : "normal";
        const lazySetupInMaximizedMode = Boolean(
            params.lazySetupInMaximizedMode &&
                availableForceMaximized &&
                currentBoxState !== "normal"
        );
        const inheritedForceMaximized =
            attributes.forceMaximized === true && requestedForceMaximized !== false;
        const useBoxesStatus = Boolean(
            params.useBoxesStatus && !lazySetupInMaximizedMode && !inheritedForceMaximized
        );
        const effectiveRequest =
            useBoxesStatus && requestedForceMaximized === true
                ? undefined
                : requestedForceMaximized;

        return {
            useBoxesStatus,
            requestedForceMaximized: effectiveRequest,
            forceMaximized: Boolean(!useBoxesStatus && availableForceMaximized),
            lazySetupInMaximizedMode,
        };
    }

    public static async mount(
        params: MountParams,
        extendClass?: ExtendClass
    ): Promise<WindowManager> {
        const dynamicLocalOverrides: string[] = [];
        params = applyDynamicMountParams(params, isRoom(params.room), path =>
            dynamicLocalOverrides.push(path)
        );
        const appSetupMaxRetries = normalizeAppSetupMaxRetries(params.appSetupMaxRetries);
        const originSize = normalizeOriginSize(params.originSize);
        const pageScaleRange = normalizePageScaleRange(params.pageScaleRange);
        if (
            originSize &&
            params.containerSizeRatio !== undefined &&
            (!Number.isFinite(params.containerSizeRatio) || params.containerSizeRatio <= 0)
        ) {
            throw new Error(
                `[WindowManager]: containerSizeRatio must be a finite positive number in originSize mode, but got ${params.containerSizeRatio}`
            );
        }
        const room = params.room;
        const containerSizeRatio = params.containerSizeRatio;
        const debug = params.debug;
        const cursor = params.cursor;
        const previousStaticState = this.captureMountStaticState();
        checkVersion();
        if (WindowManager.isCreated || WindowManager.isMounting) {
            throw new Error("[WindowManager]: Already created cannot be created again");
        }
        WindowManager.isMounting = true;
        let manager: WindowManager | undefined = undefined;
        let shouldRollback = false;
        let mountCommitted = false;
        let previousDisableSerialization: boolean | undefined;
        let didChangeDisableSerialization = false;
        let previousForceMaximized: boolean | undefined;
        let previousMaximized: boolean | undefined;
        let didWriteForceMaximized = false;
        let didWriteMaximized = false;

        try {
            if (isRoom(room)) {
                if (room.phase !== RoomPhase.Connected) {
                    throw new Error("[WindowManager]: Room only Connected can be mount");
                }
                manager = await this.initManager(room);
            } else {
                await pRetry(
                    async count => {
                        manager = room.getInvisiblePlugin(WindowManager.kind) as WindowManager;
                        if (!manager) {
                            log(`manager is empty. retrying ${count}`);
                            throw new Error();
                        }
                    },
                    // 1s, 2s, 4s, 5s, 5s, 5s, 5s, 5s, 5s
                    { retries: 10, maxTimeout: 5000 } as any
                );
            }

            if (!manager) {
                throw new Error("[WindowManager]: create manager failed");
            }
            shouldRollback = true;
            manager._pageScaleRange = pageScaleRange;
            await manager.ensureAttributes();
            previousForceMaximized = manager.attributes?.forceMaximized;
            previousMaximized = manager.attributes?.maximized;
            const effectiveWindowMode = this.resolveEffectiveWindowMode(
                params,
                manager.attributes,
                manager.canOperate
            );
            manager._useBoxesStatus = effectiveWindowMode.useBoxesStatus;
            manager._requestedUseBoxesStatus = Boolean(params.useBoxesStatus);
            manager._forceMaximized = effectiveWindowMode.forceMaximized;
            manager._lazySetupInMaximizedMode = effectiveWindowMode.lazySetupInMaximizedMode;
            manager._appSetupMaxRetries = appSetupMaxRetries;
            const requestedForceMaximized = effectiveWindowMode.requestedForceMaximized;
            if (requestedForceMaximized !== undefined) {
                if (previousForceMaximized !== requestedForceMaximized) {
                    manager.safeSetAttributes({
                        forceMaximized: requestedForceMaximized ? true : undefined,
                        ...(requestedForceMaximized ? { maximized: true } : {}),
                    });
                    didWriteForceMaximized = true;
                    didWriteMaximized = requestedForceMaximized && previousMaximized !== true;
                } else if (requestedForceMaximized && previousMaximized !== true) {
                    manager.safeSetAttributes({ maximized: true });
                    didWriteMaximized = true;
                }
            }
            manager._maxCachedAppsInMaximizedMode = normalizeMaxCachedAppsInMaximizedMode(
                params.maxCachedAppsInMaximizedMode,
                Boolean(params.lazySetupInMaximizedMode),
                message => manager?._roomLogger?.warn(message)
            );
            // The mount value is only an initialization candidate. Runtime state is
            // always re-read from attributes after the initialization decision.
            manager._originSize = manager.resolveOriginSize(undefined);
            if (
                !originSize &&
                manager.originSize &&
                params.containerSizeRatio !== undefined &&
                (!Number.isFinite(params.containerSizeRatio) || params.containerSizeRatio <= 0)
            ) {
                throw new Error(
                    `[WindowManager]: containerSizeRatio must be a finite positive number in originSize mode, but got ${params.containerSizeRatio}`
                );
            }
            manager.ensureOriginCameraCompatibility(originSize);
            manager._originSize = manager.resolveOriginSize(undefined);

            WindowManager.container = params.container;
            WindowManager.supportAppliancePlugin = params.supportAppliancePlugin;
            WindowManager.params = params;
            WindowManager.extendClass = extendClass;
            WindowManager.displayer = params.room;

            if (isRoom(room)) {
                const writableRoom = room as Room;
                if (writableRoom.isWritable) {
                    // redo undo 需要设置这个属性
                    previousDisableSerialization = writableRoom.disableSerialization;
                    writableRoom.disableSerialization = false;
                    didChangeDisableSerialization = true;
                }
                manager._roomLogger = createManagedRoomLogger(
                    (writableRoom as unknown as { logger: Logger }).logger
                );
                if (dynamicLocalOverrides.length) {
                    manager._roomLogger.info(
                        `[dynamicConfig] ${JSON.stringify({
                            consumer: "windowManager",
                            localOverrides: dynamicLocalOverrides,
                        })}`
                    );
                }
                manager.attributesDeboundceLog = new ArgusLog(
                    manager._roomLogger,
                    "attributes",
                    ATTRIBUTES_LOG_DEBOUNCE_TIME
                );
                if (WindowManager.registered.size > 0) {
                    manager._roomLogger.info(
                        `[WindowManager] registered apps: ${JSON.stringify(
                            Array.from(WindowManager.registered.keys())
                        )}`
                    );
                }
            }
            if (
                manager._useBoxesStatus &&
                (params.forceMaximized === true || previousForceMaximized === true)
            ) {
                manager._roomLogger?.warn(
                    "[WindowManager] forceMaximized is ignored while useBoxesStatus is enabled"
                );
            } else if (params.forceMaximized && !manager.canOperate) {
                manager._roomLogger?.warn(
                    "[WindowManager] forceMaximized requires writable room access; request ignored"
                );
            }
            if (params.lazySetupInMaximizedMode && !manager._lazySetupInMaximizedMode) {
                manager._roomLogger?.warn(
                    "[WindowManager] lazySetupInMaximizedMode requires attributes.forceMaximized=true and a minimized or maximized room; falling back to eager setup"
                );
            }
            if (
                params.lazySetupInMaximizedMode &&
                params.useBoxesStatus &&
                !manager._useBoxesStatus
            ) {
                manager._roomLogger?.warn(
                    "[WindowManager] useBoxesStatus is ignored while lazySetupInMaximizedMode is enabled"
                );
            } else if (
                params.useBoxesStatus &&
                !manager._useBoxesStatus &&
                previousForceMaximized === true
            ) {
                manager._roomLogger?.warn(
                    "[WindowManager] useBoxesStatus is ignored while forceMaximized room policy is enabled"
                );
            }
            manager._roomLogger?.info(
                `[WindowManager] mount duplicate check passed: isCreated=${WindowManager.isCreated}`
            );
            this.debug = Boolean(debug);
            if (manager._roomLogger) {
                manager._roomLogger.info(
                    `[WindowManager] Already insert room version: ${manager.version}`
                );
            } else {
                log("Already insert room", manager);
            }

            manager.builtinAppOptions = params.builtinAppOptions;
            if (manager.originSize) {
                WindowManager.containerSizeRatio = containerSizeRatio ?? DEFAULT_CONTAINER_RATIO;
            } else if (containerSizeRatio) {
                WindowManager.containerSizeRatio = containerSizeRatio;
            }

            const AppManagerClass = getExtendClass(AppManager, WindowManager.extendClass);
            const CursorManagerClass = getExtendClass(CursorManager, WindowManager.extendClass);

            manager._fullscreen = params.fullscreen;
            manager.appManager = new AppManagerClass(manager);
            manager.appManager.polling = params.polling || false;
            manager.startOriginSizeSync();
            manager._pageState = new PageStateImpl(manager.appManager);
            manager.cursorManager = new CursorManagerClass(
                manager.appManager,
                Boolean(cursor),
                params.cursorOptions,
                params.applianceIcons
            );
            manager.ensureUnifiedPageStateListeners();

            manager.extendPluginManager = new ExtendPluginManager({
                internalEmitter: internalEmitter,
                windowManager: manager,
            });

            if (manager.originSize) {
                manager.containerSizeRatio = containerSizeRatio ?? DEFAULT_CONTAINER_RATIO;
            } else if (containerSizeRatio) {
                manager.containerSizeRatio = containerSizeRatio;
            }

            if (params.container) {
                manager.bindContainer(params.container);
            }
            if (manager._forceMaximized && manager.canOperate) {
                if (manager.attributes?.maximized !== true) {
                    manager.safeSetAttributes({ maximized: true });
                    didWriteMaximized = true;
                }
                manager.setMaximized(true);
            }

            if (
                manager._roomLogger &&
                manager.attributes.registered &&
                Object.keys(manager.attributes.registered).length > 0
            ) {
                manager._roomLogger.info(
                    `[WindowManager] attributes registered apps: ${JSON.stringify(
                        Array.from(Object.keys(manager.attributes.registered))
                    )}`
                );
            }
            replaceRoomFunction(room, manager);
            internalEmitter.emit("onCreated");
            try {
                manager._roomLogger?.info("[WindowManager] indexedDB open start");
                await initDb(() => {
                    manager?._roomLogger?.warn("[WindowManager] indexedDB open blocked");
                });
                manager._roomLogger?.info("[WindowManager] indexedDB open success");
            } catch (error) {
                manager._roomLogger?.warn(
                    `[WindowManager] indexedDB open failed: ${error.message}`
                );
                console.warn("[WindowManager]: indexedDB open failed");
                console.log(error);
            }
            reportInitialization(room, "windowManagerMount", "success");
            WindowManager.isCreated = true;
            mountCommitted = true;
            WindowManager.isMounting = false;
            return manager;
        } catch (error) {
            reportInitialization(room, "windowManagerMount", "error", "windowManager", { reasonCode: "MountFailed" });
            if (shouldRollback && manager && !mountCommitted) {
                if (manager.canOperate) {
                    if (didWriteForceMaximized) {
                        manager.safeSetAttributes({ forceMaximized: previousForceMaximized });
                    }
                    if (didWriteMaximized && manager.attributes?.maximized === true) {
                        manager.boxManager?.setMaximized(Boolean(previousMaximized), false);
                    }
                }
                this.rollbackFailedMount(manager, previousStaticState);
                if (didChangeDisableSerialization && isRoom(room)) {
                    (room as Room).disableSerialization = previousDisableSerialization as boolean;
                }
            } else if (!mountCommitted) {
                this.restoreMountStaticState(previousStaticState);
            }
            WindowManager.isMounting = false;
            throw error;
        }
    }

    private static captureMountStaticState(): MountStaticState {
        return {
            displayer: WindowManager.displayer,
            wrapper: WindowManager.wrapper,
            sizer: WindowManager.sizer,
            playground: WindowManager.playground,
            container: WindowManager.container,
            debug: WindowManager.debug,
            containerSizeRatio: WindowManager.containerSizeRatio,
            supportAppliancePlugin: WindowManager.supportAppliancePlugin,
            params: WindowManager.params,
            extendClass: WindowManager.extendClass,
        };
    }

    private static restoreMountStaticState(state: MountStaticState): void {
        WindowManager.displayer = state.displayer as Displayer;
        WindowManager.wrapper = state.wrapper;
        WindowManager.sizer = state.sizer;
        WindowManager.playground = state.playground;
        WindowManager.container = state.container;
        WindowManager.debug = state.debug;
        WindowManager.containerSizeRatio = state.containerSizeRatio;
        WindowManager.supportAppliancePlugin = state.supportAppliancePlugin;
        WindowManager.params = state.params;
        WindowManager.extendClass = state.extendClass;
    }

    private static rollbackFailedMount(
        manager: WindowManager,
        previousStaticState: MountStaticState
    ): void {
        const cleanup = (resource: string, callback: (() => void) | undefined): void => {
            if (!callback) return;
            try {
                callback();
            } catch (error) {
                console.warn(
                    `[WindowManager]: failed to clean ${resource} after mount error`,
                    error
                );
            }
        };
        cleanup("attributes logger", () => manager.attributesDeboundceLog?.destroy());
        cleanup("container resize observer", () => manager.containerResizeObserver?.disconnect());
        cleanup("app manager", () => manager.appManager?.destroy());
        cleanup("cursor manager", () => manager.cursorManager?.destroy());
        cleanup("extend plugin manager", () => manager.extendPluginManager?.destroy());
        cleanup("iframe bridge", () => manager._iframeBridge?.destroy());
        cleanup("unified page control", () => manager._unifiedPageControl.destroy());
        manager.attributesDeboundceLog = undefined;
        manager.containerResizeObserver = undefined;
        manager.appManager = undefined;
        manager.cursorManager = undefined;
        manager.extendPluginManager = undefined;
        manager.boxManager = undefined;
        manager._pageState = undefined;
        manager._iframeBridge = undefined;
        manager._roomLogger = undefined;
        manager._originSize = undefined;
        manager._pageScaleRange = undefined;
        manager._fullscreen = undefined;
        manager._lazySetupInMaximizedMode = false;
        manager._forceMaximized = false;
        manager._useBoxesStatus = false;
        manager._requestedUseBoxesStatus = false;
        manager._maxCachedAppsInMaximizedMode = DEFAULT_MAX_CACHED_APPS_IN_MAXIMIZED_MODE;
        manager._appSetupMaxRetries = DEFAULT_APP_SETUP_MAX_RETRIES;
        manager.builtinAppOptions = undefined;
        manager.containerSizeRatio = previousStaticState.containerSizeRatio;
        manager._unifiedPageControl = new UnifiedPageControlTracker();
        if (
            WindowManager.playground &&
            WindowManager.playground !== previousStaticState.playground
        ) {
            cleanup("playground", () =>
                WindowManager.playground?.parentNode?.removeChild(WindowManager.playground)
            );
        }
        WindowManager._resolve = (_manager: WindowManager) => void 0;
        this.restoreMountStaticState(previousStaticState);
    }

    public onMainViewScenePathChangeHandler = (scenePath: string) => {
        const mainViewElement = this.mainView.divElement;
        this.logMainViewVisibilityDiagnostics("onMainViewScenePathChange", scenePath, mainViewElement);
        if (mainViewElement) {
            const backgroundImage = mainViewElement.querySelector(".background img");
            if (backgroundImage) {
                const backgroundImageRect = backgroundImage?.getBoundingClientRect();
                const backgroundImageCSS = window.getComputedStyle(backgroundImage);
                const backgroundImageVisible =
                    backgroundImageRect?.width > 0 &&
                    backgroundImageRect?.height > 0 &&
                    backgroundImageCSS.display !== "none";
                const camera = this.mainView.camera;
                console.log(
                    "[window-manager] backgroundImageVisible:" +
                        backgroundImageVisible +
                        " camera:" +
                        JSON.stringify(camera)
                );
                return;
            }
            console.log(
                "[window-manager] onMainViewScenePathChange scenePath:" +
                    scenePath +
                    " backgroundImageVisible is not found"
            );
            return;
        }
        console.log(
            "[window-manager] onMainViewScenePathChange scenePath:" +
                scenePath +
                " mainViewElement is not found"
        );
    };

    public logMainViewVisibilityDiagnostics(
        tag: string,
        scenePath?: string,
        mainViewElement?: HTMLDivElement | null
    ): void {
        const element = mainViewElement ?? this.mainView?.divElement;
        const label = scenePath ? `${tag}:${scenePath}` : tag;
        const payload = this.collectMainViewVisibilityDiagnostics(element, scenePath);
        this.emitMainViewVisibilityDiagnostic(label, payload.summary);
        if (payload.details) {
            this.emitMainViewVisibilityDiagnostic(`${label}:details`, payload.details);
        }
    }

    private emitMainViewVisibilityDiagnostic(tag: string, payload: unknown): void {
        const content = `[window-manager][visibility][${tag}] ${JSON.stringify(payload)}`;
        // console.log(content);
        this._roomLogger?.info(content);
    }

    private collectMainViewVisibilityDiagnostics(
        mainViewElement: HTMLDivElement | null | undefined,
        scenePath?: string
    ): {
        summary: Record<string, any>;
        details: Record<string, any> | null;
    } {
        const element = mainViewElement ?? null;
        const backgroundImage = element?.querySelector(".background img") as HTMLImageElement | null;
        const elementDiagnostic = element ? this.collectElementDiagnostic(element) : null;
        const chainDiagnostics = element ? this.collectElementChainDiagnostics(element) : [];
        const elementRect = element?.getBoundingClientRect?.() ?? null;
        const centerPoint = elementRect
            ? {
                  x: elementRect.left + elementRect.width / 2,
                  y: elementRect.top + elementRect.height / 2,
              }
            : undefined;
        const topElement =
            centerPoint &&
            Number.isFinite(centerPoint.x) &&
            Number.isFinite(centerPoint.y)
                ? document.elementFromPoint(centerPoint.x, centerPoint.y)
                : null;
        const overlayStack =
            centerPoint &&
            Number.isFinite(centerPoint.x) &&
            Number.isFinite(centerPoint.y) &&
            document.elementsFromPoint
                ? document
                      .elementsFromPoint(centerPoint.x, centerPoint.y)
                      .slice(0, 10)
                      .map(item => this.describeElement(item))
                      .filter((item): item is string => item !== null)
                : [];
        const topElementDiagnostic = topElement ? this.collectElementDiagnostic(topElement) : null;
        const backgroundImageDiagnostic = backgroundImage
            ? this.collectImageDiagnostic(backgroundImage)
            : null;
        const blockers: string[] = [];
        const warnings: string[] = [];
        const suspiciousAncestors: Array<Record<string, any>> = [];
        const mainViewBlockers: string[] = [];
        const mainViewWarnings: string[] = [];

        if (!element) {
            blockers.push("mainViewElement.missing");
        }

        if (document.hidden || document.visibilityState === "hidden") {
            blockers.push("document.hidden");
        }

        if (elementDiagnostic) {
            this.appendRenderImpactIssues(
                "mainViewElement",
                elementDiagnostic,
                mainViewBlockers,
                mainViewWarnings
            );
            blockers.push(...mainViewBlockers);
            warnings.push(...mainViewWarnings);
        }

        chainDiagnostics.slice(1).forEach((diagnostic, index) => {
            const ancestorBlockers: string[] = [];
            const ancestorWarnings: string[] = [];
            this.appendRenderImpactIssues(
                `ancestor[${index + 1}]`,
                diagnostic,
                ancestorBlockers,
                ancestorWarnings
            );
            if (ancestorBlockers.length > 0 || ancestorWarnings.length > 0) {
                blockers.push(...ancestorBlockers);
                warnings.push(...ancestorWarnings);
                suspiciousAncestors.push(this.pickRenderRelevantFields(diagnostic));
            }
        });

        let backgroundImageStatus: Record<string, any> | null = null;
        const backgroundImageBlockers: string[] = [];
        const backgroundImageWarnings: string[] = [];
        if (backgroundImageDiagnostic) {
            backgroundImageStatus = this.pickBackgroundImageStatus(backgroundImageDiagnostic);
            this.appendRenderImpactIssues(
                "backgroundImage",
                backgroundImageDiagnostic,
                backgroundImageBlockers,
                backgroundImageWarnings
            );
            blockers.push(...backgroundImageBlockers);
            warnings.push(...backgroundImageWarnings);
            if (backgroundImageDiagnostic.complete === false) {
                warnings.push("backgroundImage.loading");
            } else if (backgroundImageDiagnostic.naturalWidth === 0) {
                warnings.push("backgroundImage.empty");
            }
        }

        let topElementSummary: Record<string, any> | null = null;
        if (topElementDiagnostic) {
            const coveredByOutsideElement = Boolean(
                element && topElement && topElement !== element && !element.contains(topElement)
            );
            topElementSummary = {
                node: topElementDiagnostic.node,
                coveredByOutsideElement,
            };
            if (coveredByOutsideElement) {
                warnings.push(`center.coveredBy:${topElementDiagnostic.node}`);
            }
        }

        const summary: Record<string, any> = {
            scenePath: scenePath || null,
            timestamp: new Date().toISOString(),
            status:
                blockers.length > 0
                    ? "blocked"
                    : warnings.length > 0
                      ? "uncertain"
                      : "likely-renderable",
            canRender: blockers.length === 0,
            blockers,
            warnings,
        };
        if (
            backgroundImageStatus &&
            backgroundImageDiagnostic &&
            (backgroundImageDiagnostic.complete === false ||
                backgroundImageDiagnostic.naturalWidth === 0)
        ) {
            summary.backgroundImage = backgroundImageStatus;
        }
        if (topElementSummary?.coveredByOutsideElement) {
            summary.coveringElement = topElementSummary.node;
        }

        const shouldEmitDetails =
            blockers.length > 0 ||
            warnings.some(
                warning =>
                    warning !== "backgroundImage.loading" &&
                    warning !== "backgroundImage.empty"
            );
        const details: Record<string, any> = {};
        if ((mainViewBlockers.length > 0 || mainViewWarnings.length > 0) && elementDiagnostic) {
            details.mainViewElement = this.pickRenderRelevantFields(elementDiagnostic);
        }
        if (
            suspiciousAncestors.length > 0
        ) {
            details.suspiciousAncestors = suspiciousAncestors;
        }
        if (
            backgroundImageDiagnostic &&
            (backgroundImageBlockers.length > 0 ||
                backgroundImageWarnings.length > 0 ||
                backgroundImageDiagnostic.complete === false ||
                backgroundImageDiagnostic.naturalWidth === 0)
        ) {
            details.backgroundImage = {
                ...this.pickRenderRelevantFields(backgroundImageDiagnostic),
                loadState: backgroundImageStatus,
            };
        }
        if (topElementSummary?.coveredByOutsideElement && topElementDiagnostic) {
            details.topElementAtCenter = {
                ...this.pickRenderRelevantFields(topElementDiagnostic),
                overlayStack,
            };
        }

        return {
            summary,
            details: shouldEmitDetails && Object.keys(details).length > 0 ? details : null,
        };
    }

    private collectElementChainDiagnostics(element: Element): Array<Record<string, any>> {
        const chain: Array<Record<string, any>> = [];
        let current: Element | null = element;
        while (current) {
            const diagnostic = this.collectElementDiagnostic(current);
            if (diagnostic) {
                chain.push(diagnostic);
            }
            current = current.parentElement;
        }
        return chain;
    }

    private collectImageDiagnostic(image: HTMLImageElement): Record<string, any> {
        const diagnostic = this.collectElementDiagnostic(image);
        return {
            ...diagnostic,
            currentSrc: image.currentSrc,
            src: image.getAttribute("src"),
            complete: image.complete,
            naturalWidth: image.naturalWidth,
            naturalHeight: image.naturalHeight,
        };
    }

    private appendRenderImpactIssues(
        label: string,
        diagnostic: Record<string, any>,
        blockers: string[],
        warnings: string[]
    ): void {
        const opacity = Number.parseFloat(diagnostic.opacity || "1");
        if (diagnostic.hiddenAttribute) {
            blockers.push(`${label}.hiddenAttribute`);
        }
        if (diagnostic.display === "none") {
            blockers.push(`${label}.display:none`);
        }
        if (diagnostic.visibility === "hidden" || diagnostic.visibility === "collapse") {
            blockers.push(`${label}.visibility:${diagnostic.visibility}`);
        }
        if (Number.isFinite(opacity) && opacity <= 0.01) {
            blockers.push(`${label}.opacity:${diagnostic.opacity}`);
        }
        if (diagnostic.contentVisibility === "hidden") {
            blockers.push(`${label}.contentVisibility:hidden`);
        }
        if (diagnostic.transform !== "none") {
            warnings.push(`${label}.transform`);
        }
        if (diagnostic.filter !== "none") {
            warnings.push(`${label}.filter`);
        }
        if (diagnostic.backdropFilter !== "none") {
            warnings.push(`${label}.backdropFilter`);
        }
        if (diagnostic.clipPath !== "none") {
            warnings.push(`${label}.clipPath`);
        }
        if (diagnostic.maskImage !== "none") {
            warnings.push(`${label}.maskImage`);
        }
        if (diagnostic.mixBlendMode !== "normal") {
            warnings.push(`${label}.mixBlendMode:${diagnostic.mixBlendMode}`);
        }
    }

    private pickRenderRelevantFields(diagnostic: Record<string, any>): Record<string, any> {
        const result: Record<string, any> = {
            node: diagnostic.node,
            display: diagnostic.display,
            visibility: diagnostic.visibility,
            opacity: diagnostic.opacity,
            hiddenAttribute: diagnostic.hiddenAttribute,
            contentVisibility: diagnostic.contentVisibility,
            backgroundColor: diagnostic.backgroundColor,
            backgroundAlpha: diagnostic.backgroundColorChannels?.a ?? null,
            color: diagnostic.color,
            colorAlpha: diagnostic.colorChannels?.a ?? null,
            textFillColor: diagnostic.textFillColor,
            textFillAlpha: diagnostic.textFillColorChannels?.a ?? null,
        };
        if (diagnostic.transform !== "none") {
            result.transform = diagnostic.transform;
        }
        if (diagnostic.filter !== "none") {
            result.filter = diagnostic.filter;
        }
        if (diagnostic.backdropFilter !== "none") {
            result.backdropFilter = diagnostic.backdropFilter;
        }
        if (diagnostic.mixBlendMode !== "normal") {
            result.mixBlendMode = diagnostic.mixBlendMode;
        }
        if (diagnostic.clipPath !== "none") {
            result.clipPath = diagnostic.clipPath;
        }
        if (diagnostic.maskImage !== "none") {
            result.maskImage = diagnostic.maskImage;
        }
        if (diagnostic.overflow !== "visible") {
            result.overflow = diagnostic.overflow;
        }
        if (diagnostic.zIndex !== "auto") {
            result.zIndex = diagnostic.zIndex;
        }
        return result;
    }

    private pickBackgroundImageStatus(diagnostic: Record<string, any>): Record<string, any> {
        return {
            found: true,
            complete: diagnostic.complete,
            currentSrc: diagnostic.currentSrc || diagnostic.src || "",
            naturalWidth: diagnostic.naturalWidth,
            naturalHeight: diagnostic.naturalHeight,
        };
    }

    private collectElementDiagnostic(element: Element | null): Record<string, any> | null {
        if (!element) {
            return null;
        }
        const style = window.getComputedStyle(element);
        const htmlElement = element as HTMLElement;
        return {
            node: this.describeElement(element),
            isConnected: element.isConnected,
            hiddenAttribute: htmlElement.hidden,
            ariaHidden: htmlElement.getAttribute("aria-hidden"),
            opacity: style.opacity,
            alpha: style.opacity,
            display: style.display,
            visibility: style.visibility,
            backgroundColor: style.backgroundColor,
            backgroundColorChannels: this.parseColorChannels(style.backgroundColor),
            color: style.color,
            colorChannels: this.parseColorChannels(style.color),
            textFillColor: style.getPropertyValue("-webkit-text-fill-color"),
            textFillColorChannels: this.parseColorChannels(
                style.getPropertyValue("-webkit-text-fill-color")
            ),
            filter: style.filter,
            backdropFilter: style.getPropertyValue("backdrop-filter"),
            mixBlendMode: style.mixBlendMode,
            transform: style.transform,
            contentVisibility: style.getPropertyValue("content-visibility"),
            clipPath: style.clipPath,
            maskImage:
                style.getPropertyValue("mask-image") ||
                style.getPropertyValue("-webkit-mask-image"),
            overflow: style.overflow,
            zIndex: style.zIndex,
        };
    }

    private describeElement(element: Element | null): string | null {
        if (!element) {
            return null;
        }
        const tagName = element.tagName.toLowerCase();
        const id = element.id ? `#${element.id}` : "";
        const className =
            typeof (element as HTMLElement).className === "string" &&
            (element as HTMLElement).className.trim()
                ? `.${(element as HTMLElement).className.trim().replace(/\s+/g, ".")}`
                : "";
        return `${tagName}${id}${className}`;
    }

    private serializeRect(rect?: DOMRect | null): DiagnosticRect | null {
        if (!rect) {
            return null;
        }
        return {
            x: rect.x,
            y: rect.y,
            width: rect.width,
            height: rect.height,
            top: rect.top,
            right: rect.right,
            bottom: rect.bottom,
            left: rect.left,
        };
    }

    private parseColorChannels(value?: string | null): DiagnosticColorChannels {
        const raw = value?.trim() || "";
        if (!raw) {
            return { raw };
        }
        if (raw === "transparent") {
            return { raw, r: 0, g: 0, b: 0, a: 0 };
        }
        const matches = raw.match(/^rgba?\((.+)\)$/i);
        if (!matches) {
            return { raw };
        }
        const parts = matches[1].split(",").map(part => part.trim());
        const [r, g, b, a] = parts.map(part => Number(part));
        return {
            raw,
            r: Number.isFinite(r) ? r : undefined,
            g: Number.isFinite(g) ? g : undefined,
            b: Number.isFinite(b) ? b : undefined,
            a: Number.isFinite(a) ? a : raw.startsWith("rgb(") ? 1 : undefined,
        };
    }

    private static initManager(room: Room): Promise<WindowManager | undefined> {
        return createInvisiblePlugin(room);
    }

    private static initContainer(
        manager: WindowManager,
        container: HTMLElement,
        params: {
            chessboard?: boolean;
            overwriteStyles?: string;
            fullscreen?: boolean;
            useBoxesStatus?: boolean;
        }
    ) {
        const { chessboard, overwriteStyles, fullscreen, useBoxesStatus } = params;
        if (!WindowManager.container) {
            WindowManager.container = container;
        }
        const { playground, wrapper, sizer, mainViewElement } = setupWrapper(
            container,
            Boolean(useBoxesStatus)
        );
        WindowManager.playground = playground;
        if (chessboard) {
            sizer.classList.add("netless-window-manager-chess-sizer");
        }
        if (fullscreen) {
            sizer.classList.add("netless-window-manager-fullscreen");
        }
        if (overwriteStyles) {
            const style = document.createElement("style");
            style.textContent = overwriteStyles;
            playground.appendChild(style);
        }
        manager.containerResizeObserver = ContainerResizeObserver.create(
            playground,
            sizer,
            wrapper,
            internalEmitter,
            manager.Logger,
            () => {
                const mainView = manager.appManager?.mainViewProxy.view;
                return {
                    mainViewElement: mainView?.divElement || undefined,
                    mainViewSize: mainView?.size,
                    teleBoxContainerRect: manager.boxManager?.teleBoxManager.containerRect,
                    mainViewDidRelease: Boolean((mainView as any)?.didRelease),
                    containerSizeRatio: manager.containerSizeRatio,
                };
            }
        );
        WindowManager.wrapper = wrapper;
        WindowManager.sizer = sizer;
        return mainViewElement;
    }

    public static get registered() {
        return appRegister.registered;
    }

    public bindContainer(container: HTMLElement) {
        if (isRoom(this.displayer) && this.room.phase !== RoomPhase.Connected) {
            throw new Errors.BindContainerRoomPhaseInvalidError();
        }
        if (WindowManager.isCreated && WindowManager.container) {
            if (WindowManager.container.firstChild) {
                container.appendChild(WindowManager.container.firstChild);
            }
        } else {
            if (WindowManager.params) {
                const params = WindowManager.params;
                const mainViewElement = WindowManager.initContainer(this, container, {
                    ...params,
                    useBoxesStatus: this.useBoxesStatus,
                });
                if (this.boxManager) {
                    this.boxManager.destroy();
                }
                const boxManager = createBoxManager(this, callbacks, internalEmitter, boxEmitter, {
                    collectorContainer: params.collectorContainer,
                    collectorStyles: params.collectorStyles,
                    prefersColorScheme: params.prefersColorScheme,
                    useBoxesStatus: this.useBoxesStatus,
                    forceMaximized: this.forceMaximized,
                });
                this.boxManager = boxManager;
                if (this.appManager) {
                    this.appManager.useBoxesStatus = this.useBoxesStatus;
                    this.appManager.setBoxManager(boxManager);
                }
                this.bindMainView(mainViewElement, params.disableCameraTransform);
                this.logMainViewVisibilityDiagnostics("bindContainer.afterBindMainView");
                if (WindowManager.wrapper) {
                    this.cursorManager?.setupWrapper(WindowManager.wrapper);
                }
            }
        }
        internalEmitter.emit("updateManagerRect");
        this.appManager?.refresh();
        this.appManager?.resetMaximized();
        if (this.forceMaximized && this.canOperate) {
            this.setMaximized(true);
        }
        this.appManager?.resetMinimized();
        this.appManager?.displayerWritableListener(!this.room.isWritable);
        WindowManager.container = container;
        this.containerResizeObserver?.logCurrentState("bindContainer");
        this.extendPluginManager?.refreshContainer(container);
    }

    public bindCollectorContainer(container: HTMLElement) {
        if (WindowManager.isCreated && this.boxManager) {
            this.boxManager.setCollectorContainer(container);
        } else {
            if (WindowManager.params) {
                WindowManager.params.collectorContainer = container;
            }
        }
    }

    /**
     * Load App JavaScript only; never creates instances or calls setup.
     * No Apps are selected implicitly. Omit kinds or pass [] to skip.
     * Select Slide / Presentation / MediaPlayer / DocsViewer explicitly.
     * Slide must first be registered by the host.
     */
    public static preloadApps(kinds?: readonly string[]): Promise<void> {
        return preloadBuiltinApps(kinds);
    }

    /** 注册插件 */
    public static register(params: RegisterParams<any, any, any>): Promise<void> {
        return appRegister.register(params);
    }

    /**
     * 注销插件
     */
    public static unregister(kind: string) {
        return appRegister.unregister(kind);
    }

    public resolveAppOptions(
        kind: string,
        registeredOptions?: any | (() => any)
    ): any | (() => any) {
        const override =
            kind === BuiltinApps.Presentation ? this.builtinAppOptions?.Presentation : undefined;
        return mergeAppOptions(registeredOptions, override);
    }

    /**
     * 创建一个 app 至白板
     */
    public async addApp<T = any>(params: AddAppParams<T>): Promise<string | undefined> {
        if (this.appManager) {
            // 移除根目录时需要做一些异步的释放操作 addApp 需要等待释放完成才可以继续添加
            if (this.appManager.rootDirRemoving) {
                return new Promise((resolve, reject) => {
                    internalEmitter.once("rootDirRemoved").then(async () => {
                        try {
                            const appId = await this.addAppAfterRootReady(params);
                            resolve(appId);
                        } catch (error) {
                            reject(error.message);
                        }
                    });
                });
            } else {
                return this.addAppAfterRootReady(params);
            }
        } else {
            throw new Errors.AppManagerNotInitError();
        }
    }

    private async addAppAfterRootReady<T = any>(
        params: AddAppParams<T>
    ): Promise<string | undefined> {
        const lazy = this.lazySetupInMaximizedMode;
        let appId: string | undefined;
        try {
            appId = await this._addApp(params);
        } catch (error) {
            this.Logger?.error(
                `[WindowManager] addApp creation failed, kind: ${params.kind}, error: ${error}`
            );
            return;
        }
        if (!appId) return;
        if (this.attributes.minimized || this.boxManager?.minimized) {
            this.Logger?.warn(`[WindowManager] addApp created while minimized, appId: ${appId}`);
            return appId;
        }
        if (lazy) return appId;
        const app = this.queryOne(appId);
        if (!app) return;
        const appManager = this.appManager;
        if (!appManager) return;
        try {
            try {
                if (typeof (app as any).ensureSetup === "function") {
                    await appManager.enqueueAppSetup(appId);
                } else {
                    await app.waitForSetup();
                }
            } catch (error) {
                this.Logger?.error(
                    `[WindowManager] added App setup failed, appId: ${appId}, error: ${error}`
                );
            }
            if (appManager.store.focus !== appId || this.boxManager?.boxIsFocus(appId) !== true) {
                return;
            }
            return appId;
        } catch (error) {
            this.Logger?.error(
                `[WindowManager] addApp focus not committed, appId: ${appId}, error: ${error}`
            );
            return;
        }
    }

    private async _addApp<T = any>(params: AddAppParams<T>): Promise<string | undefined> {
        if (this.appManager) {
            if (!params.kind || typeof params.kind !== "string") {
                throw new Errors.ParamsInvalidError();
            }
            if (params.src && typeof params.src === "string") {
                appRegister.register({ kind: params.kind, src: params.src });
            }
            const appImpl = await appRegister.appClasses.get(params.kind)?.();
            if (appImpl && appImpl.config?.singleton) {
                if (this.appManager.appProxies.has(params.kind)) {
                    throw new Errors.AppCreateError();
                }
            }
            const isDynamicPPT = this.setupScenePath(params, this.appManager);
            if (isDynamicPPT === undefined) {
                return;
            }
            if (params?.options?.scenePath) {
                params.options.scenePath = ensureValidScenePath(params.options.scenePath);
            }
            const appId = await this.appManager.addApp(params, Boolean(isDynamicPPT));
            return appId;
        } else {
            throw new Errors.AppManagerNotInitError();
        }
    }

    private setupScenePath(params: AddAppParams, appManager: AppManager): boolean | undefined {
        let isDynamicPPT = false;
        if (params.options) {
            const { scenePath, scenes } = params.options;
            if (scenePath) {
                if (!isValidScenePath(scenePath)) {
                    throw new Errors.InvalidScenePath();
                }
                const apps = Object.keys(this.apps || {});
                for (const appId of apps) {
                    const appScenePath = appManager.store.getAppScenePath(appId);
                    if (appScenePath && appScenePath === scenePath) {
                        console.warn(`[WindowManager]: ScenePath "${scenePath}" already opened`);
                        if (this.boxManager) {
                            const topBox = this.boxManager.getTopBox();
                            if (topBox) {
                                if (this.lazySetupInMaximizedMode) {
                                    appManager.requestFocus(appId);
                                } else {
                                    this.boxManager.setZIndex(appId, topBox.zIndex + 1, false);
                                    this.boxManager.focusBox({ appId }, false);
                                }
                            }
                        }
                        return;
                    }
                }
            }
            if (scenePath && scenes && scenes.length > 0) {
                if (this.isDynamicPPT(scenes)) {
                    isDynamicPPT = true;
                    if (!entireScenes(this.displayer)[scenePath]) {
                        putScenes(this.room, scenePath, scenes);
                    }
                } else {
                    if (!entireScenes(this.displayer)[scenePath]) {
                        putScenes(this.room, scenePath, [{ name: scenes[0].name }]);
                    }
                }
            }
            if (scenePath && scenes === undefined) {
                putScenes(this.room, scenePath, [{}]);
            }
        }
        return isDynamicPPT;
    }

    /**
     * 设置 mainView 的 ScenePath, 并且切换白板为可写状态
     */
    public async setMainViewScenePath(scenePath: string): Promise<void> {
        if (this.appManager) {
            await this.appManager.setMainViewScenePath(scenePath);
        }
    }

    /**
     * 设置 mainView 的 SceneIndex, 并且切换白板为可写状态
     */
    public async setMainViewSceneIndex(index: number): Promise<void> {
        if (this.appManager) {
            await this.appManager.setMainViewSceneIndex(index);
        }
    }

    public async nextPage(): Promise<boolean> {
        if (this.appManager) {
            const nextIndex = this.mainViewSceneIndex + 1;
            if (nextIndex >= this.mainViewScenesLength) {
                console.warn(`[WindowManager]: current page is the last page`);
                return false;
            }
            await this.appManager.setMainViewSceneIndex(nextIndex);
            return true;
        } else {
            return false;
        }
    }

    public async prevPage(): Promise<boolean> {
        if (this.appManager) {
            const prevIndex = this.mainViewSceneIndex - 1;
            if (prevIndex < 0) {
                console.warn(`[WindowManager]: current page is the first page`);
                return false;
            }
            await this.appManager.setMainViewSceneIndex(prevIndex);
            return true;
        } else {
            return false;
        }
    }

    public async jumpPage(index: number): Promise<boolean> {
        if (this.appManager) {
            if (index < 0 || index >= this.pageState.length) {
                console.warn(`[WindowManager]: index ${index} out of range`);
                return false;
            }
            await this.appManager.setMainViewSceneIndex(index);
            return true;
        } else {
            return false;
        }
    }

    public async addPage(params?: AddPageParams): Promise<void> {
        if (this.appManager) {
            const after = params?.after;
            const scene = params?.scene;
            if (after) {
                const nextIndex = this.mainViewSceneIndex + 1;
                this.room.putScenes(ROOT_DIR, [scene || {}], nextIndex);
            } else {
                this.room.putScenes(ROOT_DIR, [scene || {}]);
            }
        }
    }

    /**
     * 删除一页
     * 默认删除当前页, 可以删除指定 index 页
     * 最低保留一页
     */
    public async removePage(index?: number): Promise<boolean> {
        if (this.appManager) {
            const needRemoveIndex = index === undefined ? this.pageState.index : index;
            if (this.pageState.length === 1) {
                console.warn(`[WindowManager]: can not remove the last page`);
                return false;
            }
            if (needRemoveIndex < 0 || needRemoveIndex >= this.pageState.length) {
                console.warn(`[WindowManager]: index ${index} out of range`);
                return false;
            }
            return this.appManager.removeSceneByIndex(needRemoveIndex);
        } else {
            return false;
        }
    }

    /**
     * 返回 mainView 的 ScenePath
     */
    public getMainViewScenePath(): string | undefined {
        return this.appManager?.store.getMainViewScenePath();
    }

    /**
     * 返回 mainView 的 SceneIndex
     */
    public getMainViewSceneIndex(): number {
        return this.appManager?.store.getMainViewSceneIndex();
    }

    /**
     * 设置所有 app 的 readonly 模式
     */
    public setReadonly(readonly: boolean): void {
        this.readonly = readonly;
        this.boxManager?.setReadonly(readonly);
        internalEmitter.emit("setReadonly", readonly);
    }

    /**
     * 切换 mainView 为可写
     */
    public switchMainViewToWriter(): Promise<void> | undefined {
        return this.appManager?.mainViewProxy.mainViewClickHandler();
    }

    /**
     * app destroy 回调
     */
    public onAppDestroy(kind: string, listener: (error: Error) => void): void {
        addEmitterOnceListener(`destroy-${kind}`, listener);
    }

    /**
     * app 本地自定义事件回调
     *
     * 返回一个用于撤销此监听的函数
     */
    public onAppEvent(
        kind: string,
        listener: (args: { kind: string; appId: string; type: string; value: any }) => void
    ): () => void {
        return internalEmitter.on(`custom-${kind}` as any, listener);
    }

    /**
     * 设置 ViewMode
     */
    public setViewMode(mode: ViewMode): void {
        if (mode === ViewMode.Broadcaster || mode === ViewMode.Follower) {
            if (!this.originSize && this.canOperate && mode === ViewMode.Broadcaster) {
                this.appManager?.mainViewProxy.setCameraAndSize();
            }
            this.appManager?.mainViewProxy.start();
        }
        if (mode === ViewMode.Freedom) {
            this.appManager?.mainViewProxy.stop();
        }
        this.viewMode = mode;
        this.appManager?.mainViewProxy.setViewMode(mode);
    }

    public setBoxState(boxState: TeleBoxState): void {
        if (!this.canOperate) return;
        if (boxState === "normal" && this.forceMaximized) {
            this._roomLogger?.warn(
                "[WindowManager] setBoxState(normal) ignored while forceMaximized is enabled"
            );
            return;
        }
        switch (boxState) {
            case "normal":
                this.setMaximized(false);
                this.setMinimized(false);
                break;
            case "maximized":
                this.setMaximized(true);
                this.setMinimized(false);
                break;
            case "minimized":
                this.setMinimized(true);
                break;
            default:
                break;
        }
    }

    public setMaximized(maximized: boolean): void {
        if (!this.canOperate) return;
        if (!maximized && this.forceMaximized) {
            this._roomLogger?.warn(
                "[WindowManager] setMaximized(false) ignored while forceMaximized is enabled"
            );
            return;
        }
        this.boxManager?.setMaximized(maximized, false);
    }

    /** Update the room-wide force policy. Clearing it leaves the window state unchanged. */
    public setForceMaximized(force: boolean): void {
        if (this.useBoxesStatus) {
            this._roomLogger?.warn(
                "[WindowManager] setForceMaximized ignored while useBoxesStatus is enabled"
            );
            return;
        }
        if (!this.canOperate) {
            this._roomLogger?.warn(
                "[WindowManager] setForceMaximized requires writable room access"
            );
            return;
        }
        if (force) {
            this.safeSetAttributes({ forceMaximized: true, maximized: true });
            this._forceMaximized = true;
            this.boxManager?.setForceMaximized(true);
            this.setMaximized(true);
            return;
        }
        this.safeSetAttributes({ forceMaximized: undefined });
        this.applyForceMaximized(false);
    }

    private setEffectiveUseBoxesStatus(useBoxesStatus: boolean): void {
        if (this._useBoxesStatus === useBoxesStatus) return;
        this._useBoxesStatus = useBoxesStatus;
        if (this.appManager) this.appManager.useBoxesStatus = useBoxesStatus;
        if (useBoxesStatus) this.boxManager?.setBoxesStatus(this.attributes?.boxesStatus);
        this.boxManager?.setUseBoxesStatus(useBoxesStatus);
        WindowManager.wrapper?.classList.toggle(
            "netless-window-manager-use-boxes-status",
            useBoxesStatus
        );
    }

    /** Apply a room-level force policy observed from attributes. */
    public applyForceMaximized(force: boolean): void {
        if (force && this.useBoxesStatus) {
            this._roomLogger?.warn(
                "[WindowManager] room forceMaximized overrides local useBoxesStatus"
            );
        }
        const leavingLazy = !force && this._lazySetupInMaximizedMode;
        if (leavingLazy) {
            this._lazySetupInMaximizedMode = false;
            this.appManager?.clearLazyBookkeeping();
        }
        this._forceMaximized = force;
        this.setEffectiveUseBoxesStatus(
            this._requestedUseBoxesStatus && !force && !this._lazySetupInMaximizedMode
        );
        this.boxManager?.setForceMaximized(force);
        if (force && this.canOperate && this.attributes?.maximized !== true) {
            this.safeSetAttributes({ maximized: true });
        }
        if (leavingLazy) {
            // Eager mode does not consult the cache; drop the lazy
            // bookkeeping so no stale entries survive the transition. If
            // lazy is ever re-enabled, ready apps re-enter the cache via
            // touchRuntime on their next focus.
            void this.appManager?.setupAllApps();
        }
        if (
            force &&
            this._lazySetupInMaximizedMode &&
            !this.attributes?.minimized &&
            !this.attributes?.maximized
        ) {
            // Defensive fallback: with forceMaximized enabled the state
            // machine blocks normal for every client honoring the field, so
            // this branch is unreachable in practice (only an un-upgraded
            // legacy client could theoretically write normal).
            this._roomLogger?.warn(
                "[WindowManager] forceMaximized is enabled but the room is normal; falling back to eager setup"
            );
            this._lazySetupInMaximizedMode = false;
            this.appManager?.clearLazyBookkeeping();
            void this.appManager?.setupAllApps();
        }
    }

    public setMinimized(minimized: boolean): void {
        if (!this.canOperate) return;
        if (!minimized && this.forceMaximized && !this.attributes?.maximized) {
            this._roomLogger?.warn(
                "[WindowManager] setMinimized(false) ignored while forceMaximized room is normal"
            );
            return;
        }
        this.boxManager?.setMinimized(minimized, false);
    }

    /** 设置指定 box 的状态, 如果为 undefined, 则移除状态*/
    public setBoxStatus(boxId: string, boxStatus?: TELE_BOX_STATE): void {
        if (!this.canOperate) return;
        this.appManager?.store.setBoxStatus(boxId, boxStatus);
    }

    /** 设置指定 box 的非最小化状态, 如果为 undefined, 则移除状态 */
    public setLastNotMinimizedBoxStatus(
        boxId: string,
        lastNotMinimizedBoxStatus?: NotMinimizedBoxState
    ): void {
        if (!this.canOperate) return;
        this.appManager?.store.setLastNotMinimizedBoxStatus(boxId, lastNotMinimizedBoxStatus);
    }

    public setFullscreen(fullscreen: boolean): void {
        if (this._fullscreen !== fullscreen) {
            this._fullscreen = fullscreen;
            WindowManager.sizer?.classList.toggle("netless-window-manager-fullscreen", fullscreen);
            this.appManager?.scheduleAppBoxSizeSync(undefined, { forceRefresh: true });
            callbacks.emit("fullscreenChange", fullscreen);
        }
    }

    public get cursorUIDs(): string[] {
        return this._cursorUIDs;
    }

    public setCursorUIDs(cursorUIDs?: string[] | null): void {
        this._cursorUIDs = cursorUIDs || [];
        if (this._cursorUIDs.length === 0) {
            this._cursorUIDsStyleDOM?.remove();
        } else {
            if (!this._cursorUIDsStyleDOM) {
                this._cursorUIDsStyleDOM = document.createElement("style");
            }
            WindowManager.playground?.appendChild(this._cursorUIDsStyleDOM);
            let style = "[data-cursor-uid] { display: none }";
            for (const uid of this._cursorUIDs) {
                style += `\n[data-cursor-uid="${uid}"] { display: flex }`;
            }
            this._cursorUIDsStyleDOM.textContent = style;
        }
    }

    public get mainView(): View {
        if (this.appManager) {
            return this.appManager.mainViewProxy.view;
        } else {
            throw new Errors.AppManagerNotInitError();
        }
    }

    public get camera(): Camera {
        if (this.appManager) {
            return this.appManager.mainViewProxy.view.camera;
        } else {
            throw new Errors.AppManagerNotInitError();
        }
    }

    public get cameraState(): CameraState {
        if (this.appManager) {
            return this.appManager.mainViewProxy.cameraState;
        } else {
            throw new Errors.AppManagerNotInitError();
        }
    }

    public get apps(): Apps | undefined {
        return this.appManager?.store.apps();
    }

    public get boxState(): TeleBoxState | undefined {
        if (this.appManager) {
            return this.appManager.boxManager?.boxState;
        } else {
            throw new Errors.AppManagerNotInitError();
        }
    }

    public get boxStatus(): Record<string, TeleBoxState> | undefined {
        if (this.appManager) {
            return this.appManager.store.getBoxesStatus();
        } else {
            throw new Errors.AppManagerNotInitError();
        }
    }

    public get lastNotMinimizedBoxStatus(): Record<string, NotMinimizedBoxState> | undefined {
        if (this.appManager) {
            return this.appManager.store.getLastNotMinimizedBoxesStatus();
        } else {
            throw new Errors.AppManagerNotInitError();
        }
    }

    public get darkMode(): boolean {
        return Boolean(this.appManager?.boxManager?.darkMode);
    }

    public get prefersColorScheme(): TeleBoxColorScheme | undefined {
        if (this.appManager) {
            return this.appManager.boxManager?.prefersColorScheme;
        } else {
            throw new Errors.AppManagerNotInitError();
        }
    }

    public get focused(): string | undefined {
        return this.attributes.focus;
    }

    public get focusedView(): View | undefined {
        return this.appManager?.focusApp?.view || this.mainView;
    }

    public get polling(): boolean {
        return this.appManager?.polling || false;
    }

    public set polling(b: boolean) {
        if (this.appManager) {
            this.appManager.polling = b;
        }
    }

    public get cursorStyle(): "default" | "custom" {
        return this.cursorManager?.style || "default";
    }

    public set cursorStyle(value: "default" | "custom") {
        if (!this.cursorManager) {
            throw new Error("[WindowManager]: cursor is not enabled, please set { cursor: true }.");
        }
        this.cursorManager.style = value;
    }

    public get mainViewSceneIndex(): number {
        return this._pageState?.index || 0;
    }

    public get mainViewSceneDir(): string {
        if (this.appManager) {
            return this.appManager?.getMainViewSceneDir();
        } else {
            throw new Errors.AppManagerNotInitError();
        }
    }

    public get topApp(): string | undefined {
        return this.boxManager?.getTopBox()?.id;
    }

    public get mainViewScenesLength(): number {
        return this._pageState?.length || 0;
    }

    public get canRedoSteps(): number {
        return this.focusedView?.canRedoSteps || 0;
    }

    public get canUndoSteps(): number {
        return this.focusedView?.canUndoSteps || 0;
    }

    public get sceneState(): SceneState {
        if (this.appManager) {
            // eslint-disable-next-line @typescript-eslint/no-non-null-assertion
            return this.appManager.sceneState!;
        } else {
            throw new Errors.AppManagerNotInitError();
        }
    }

    public get pageState(): PageState {
        if (this._pageState) {
            return this._pageState.toObject();
        } else {
            throw new Errors.AppManagerNotInitError();
        }
    }

    public get fullscreen(): boolean {
        return Boolean(this._fullscreen);
    }

    /**
     * 查询所有的 App
     */
    public queryAll(): AppProxy[] {
        return Array.from(this.appManager?.appProxies.values() || []);
    }

    /**
     * 查询单个 App
     */
    public queryOne(appId: string): AppProxy | undefined {
        return this.appManager?.appProxies.get(appId);
    }

    private dispatchUnifiedDocsViewerEvent(
        app: AppProxy,
        event: DocsEvent,
        page?: number
    ): boolean {
        const dom = app.box?.$footer;
        if (!dom || event === "scalePage") return false;
        const click = (element: Element | null): boolean => {
            if (!element) return false;
            element.dispatchEvent(new MouseEvent("click"));
            return true;
        };
        if (event === "prevPage" || event === "prevStep") {
            return click(dom.querySelector('button[class$="btn-page-back"]'));
        }
        if (event === "nextPage" || event === "nextStep") {
            return click(dom.querySelector('button[class$="btn-page-next"]'));
        }
        if (event === "jumpToPage") {
            const input = dom.querySelector<HTMLInputElement>('input[class$="page-number-input"]');
            if (!input || page === undefined) return false;
            input.value = String(page);
            input.dispatchEvent(new InputEvent("change"));
            return true;
        }
        return false;
    }

    /**
     * Dispatches a unified document command. The result only means that the
     * command was accepted. unifiedPageStateChange reports the observed state.
     */
    public dispatchDocsEvent(
        event: DocsEvent,
        options: DocsEventOptions = {}
    ): Promise<DispatchDocsEventResult> {
        if (this._destroyed) {
            return this.rejectDocsEvent("stateUnavailable", "window manager was destroyed");
        }
        this.ensureUnifiedPageStateListeners();
        if (!options || typeof options !== "object" || Array.isArray(options))
            return this.rejectDocsEvent("invalidOptions", "options must be an object");
        if (
            event !== "prevPage" &&
            event !== "nextPage" &&
            event !== "prevStep" &&
            event !== "nextStep" &&
            event !== "jumpToPage" &&
            event !== "scalePage"
        ) {
            return this.rejectDocsEvent("invalidEvent", `unknown docs event: ${String(event)}`);
        }
        const target = this.resolveUnifiedPageTarget(options);
        if (!target) {
            return this.rejectDocsEvent(
                "invalidOptions",
                "target and appId must not specify different targets"
            );
        }
        if (target === "mainView") {
            if (!this.canOperate)
                return this.rejectDocsEvent("notWritable", "mainView is not writable");
            if (!this.appManager || !this._pageState || !this.pageState.length)
                return this.rejectDocsEvent(
                    "stateUnavailable",
                    "mainView page state is unavailable"
                );
            const currentPage = this.pageState.index + 1;
            const pageCount = this.pageState.length;
            if (event === "scalePage") {
                if (!this.isUnifiedPageScale(options.scale))
                    return this.rejectDocsEvent(
                        "outOfRange",
                        "scale must be a finite positive number within pageScaleRange"
                    );
                const cameraScale = this.appManager.mainViewProxy.toLocalScale(options.scale);
                if (cameraScale === undefined)
                    return this.rejectDocsEvent(
                        "stateUnavailable",
                        "mainView scale state is unavailable"
                    );
                try {
                    this.moveCamera({
                        scale: cameraScale,
                        animationMode: AnimationMode.Immediately,
                    });
                    return this.acceptDocsEvent();
                } catch (error) {
                    this.logUnifiedPageException(
                        this.unifiedPageStateKey(undefined, "mainView"),
                        "dispatchDocsEvent",
                        error,
                        { target: "mainView", event, scale: options.scale }
                    );
                    return this.rejectDocsEvent("commandFailed", String(error));
                }
            }
            let expectedPage = currentPage;
            if (event === "prevStep" || event === "nextStep")
                return this.rejectDocsEvent(
                    "eventNotSupported",
                    `mainView does not support ${event}`
                );
            if (event === "prevPage") expectedPage -= 1;
            if (event === "nextPage") expectedPage += 1;
            if (event === "jumpToPage") {
                if (!this.isUnifiedPage(options.page, pageCount))
                    return this.rejectDocsEvent(
                        "outOfRange",
                        `page must be an integer from 1 to ${pageCount}`
                    );
                expectedPage = options.page;
            }
            if (expectedPage < 1 || expectedPage > pageCount)
                return this.rejectDocsEvent(
                    "outOfRange",
                    `page must be an integer from 1 to ${pageCount}`
                );
            if (expectedPage === currentPage)
                return this.rejectDocsEvent("outOfRange", `page ${expectedPage} is already active`);
            const currentScenePath = this.getUnifiedMainViewScenePath(currentPage);
            const expectedScenePath = this.getUnifiedMainViewScenePath(expectedPage);
            if (
                !currentScenePath ||
                !expectedScenePath ||
                !this.isUnifiedMainViewSceneConfirmed(currentPage, currentScenePath)
            ) {
                return this.rejectDocsEvent(
                    "stateUnavailable",
                    "mainView scene state is not confirmed"
                );
            }
            let command: Promise<boolean>;
            try {
                if (event === "prevPage") command = this.prevPage();
                else if (event === "nextPage") command = this.nextPage();
                else command = this.jumpPage(expectedPage - 1);
            } catch (error) {
                this.logUnifiedPageException(
                    this.unifiedPageStateKey(undefined, "mainView"),
                    "dispatchDocsEvent",
                    error,
                    { target: "mainView", event, page: expectedPage, pageCount }
                );
                return this.rejectDocsEvent("commandFailed", String(error));
            }
            void command
                .then(success => {
                    if (!success) {
                        this.emitUnifiedPageCommandFailure(
                            "mainView",
                            event,
                            expectedPage,
                            pageCount
                        );
                    }
                })
                .catch(error => {
                    this.emitUnifiedPageCommandFailure(
                        "mainView",
                        event,
                        expectedPage,
                        pageCount,
                        undefined,
                        String(error)
                    );
                });
            return this.acceptDocsEvent();
        }

        const appId = target;
        if (!appId) return this.rejectDocsEvent("targetNotFound", "target was not resolved");
        const app = this.queryOne(appId);
        if (!app) return this.rejectDocsEvent("targetNotFound", `app ${appId} was not found`);
        const appKind = this.getUnifiedAppKind(app?.kind);
        if (!appKind)
            return this.rejectDocsEvent(
                "targetNotSupported",
                `app kind ${app.kind} is not supported`
            );
        if (!WindowManager.registered.has(appKind))
            return this.rejectDocsEvent(
                "targetNotSupported",
                `app kind ${appKind} is not registered`
            );
        if (event === "scalePage" && appKind === DocsViewerAppKind)
            return this.rejectDocsEvent(
                "eventNotSupported",
                "DocsViewer does not support scalePage"
            );
        if (appKind !== DocsViewerAppKind && !app.appResult)
            return this.rejectDocsEvent(
                "stateUnavailable",
                `app ${appId} controller is unavailable`
            );
        const state = this.readUnifiedAppPageState(appId, appKind);
        if (!this.canOperate)
            return this.rejectDocsEvent("notWritable", `app ${appId} is not writable`);
        if (!state || !app.box)
            return this.rejectDocsEvent(
                "stateUnavailable",
                `app ${appId} page state is unavailable`
            );
        this.ensureUnifiedAppObserver(appId, appKind);
        if (!this.canInitializeUnifiedAppState(appId, appKind, state)) {
            return this.rejectDocsEvent(
                "stateUnavailable",
                `app ${appId} page state is not confirmed`
            );
        }
        const isStepEvent = this.isUnifiedStepEvent(event);
        if (isStepEvent) {
            if (appKind !== SlideAppKind && appKind !== DocsViewerAppKind) {
                return this.rejectDocsEvent(
                    "eventNotSupported",
                    `${appKind} does not support ${event}`
                );
            }
        }
        if (appKind === SlideAppKind && !this.canDispatchUnifiedSlideCommand(appId, event)) {
            return this.rejectDocsEvent(
                "stateUnavailable",
                `Slide app ${appId} is not ready for ${event}`
            );
        }
        if (event === "scalePage") {
            if (!this.isUnifiedPageScale(options.scale))
                return this.rejectDocsEvent(
                    "outOfRange",
                    "scale must be a finite positive number within pageScaleRange"
                );
            try {
                if (appKind === SlideAppKind) {
                    (app.appResult as unknown as SlidePageController).scaleView(options.scale);
                } else {
                    const controller = app.appResult as unknown as PresentationPageController;
                    const originScale = controller.getOriginScale();
                    if (!Number.isFinite(originScale) || originScale <= 0) {
                        return this.rejectDocsEvent(
                            "stateUnavailable",
                            `app ${appId} origin scale is unavailable`
                        );
                    }
                    (
                        controller.moveCamera as (camera: {
                            centerX: number;
                            centerY: number;
                            scale: number;
                            animationMode: AnimationMode;
                        }) => void
                    )({
                        centerX: 0,
                        centerY: 0,
                        scale: originScale * options.scale,
                        animationMode: AnimationMode.Immediately,
                    });
                }
                return this.acceptDocsEvent();
            } catch (error) {
                this.logUnifiedPageException(
                    this.unifiedPageStateKey(appId),
                    "dispatchDocsEvent",
                    error,
                    { target: state.target, appId, event, scale: options.scale }
                );
                return this.rejectDocsEvent("commandFailed", String(error));
            }
        }
        let expectedPage = state.page;
        const docsViewerStepEvent = appKind === DocsViewerAppKind && isStepEvent;
        if (event === "prevPage" || (docsViewerStepEvent && event === "prevStep"))
            expectedPage -= 1;
        if (event === "nextPage" || (docsViewerStepEvent && event === "nextStep"))
            expectedPage += 1;
        if (event === "jumpToPage") {
            if (!this.isUnifiedPage(options.page, state.pageCount))
                return this.rejectDocsEvent(
                    "outOfRange",
                    `page must be an integer from 1 to ${state.pageCount}`
                );
            expectedPage = options.page;
        }
        if (
            event === "prevPage" ||
            event === "nextPage" ||
            event === "jumpToPage" ||
            docsViewerStepEvent
        ) {
            if (expectedPage < 1 || expectedPage > state.pageCount)
                return this.rejectDocsEvent(
                    "outOfRange",
                    `page must be an integer from 1 to ${state.pageCount}`
                );
            if (expectedPage === state.page)
                return this.rejectDocsEvent("outOfRange", `page ${expectedPage} is already active`);
        }
        if (appKind === SlideAppKind) {
            this.ensureUnifiedSlideRenderListener(appId, app);
        }
        if (appKind === DocsViewerAppKind) {
            return this.dispatchUnifiedDocsViewerEvent(app, event, expectedPage)
                ? this.acceptDocsEvent()
                : this.rejectDocsEvent(
                      "stateUnavailable",
                      `DocsViewer app ${appId} controls are unavailable`
                  );
        }
        let result: boolean | Promise<boolean>;
        try {
            result = executeAppPageCommand(
                appKind,
                app.appResult as unknown as PresentationPageController | SlidePageController,
                event,
                expectedPage,
                true
            );
        } catch (error) {
            this.logUnifiedPageException(
                this.unifiedPageStateKey(appId),
                "dispatchDocsEvent",
                error,
                {
                    target: state.target,
                    appId,
                    event,
                    page: expectedPage,
                    pageCount: state.pageCount,
                }
            );
            return this.rejectDocsEvent("commandFailed", String(error));
        }
        if (typeof result === "boolean") {
            return result
                ? this.acceptDocsEvent()
                : this.rejectDocsEvent("commandFailed", `${appKind} rejected ${event}`);
        }
        if (!result || typeof (result as any).then !== "function") {
            return this.rejectDocsEvent(
                "commandFailed",
                `${appKind} returned an invalid command result`
            );
        }
        void Promise.resolve(result)
            .then(accepted => {
                if (!accepted) {
                    this.emitUnifiedPageCommandFailure(
                        state.target,
                        event,
                        expectedPage,
                        state.pageCount,
                        appId
                    );
                }
            })
            .catch(error => {
                this.emitUnifiedPageCommandFailure(
                    state.target,
                    event,
                    expectedPage,
                    state.pageCount,
                    appId,
                    String(error)
                );
            });
        return this.acceptDocsEvent();
    }

    private acceptDocsEvent(): Promise<DispatchDocsEventResult> {
        return Promise.resolve({ accepted: true });
    }

    private rejectDocsEvent(
        reason: DispatchDocsEventFailureReason,
        message: string
    ): Promise<DispatchDocsEventResult> {
        return Promise.resolve({ accepted: false, reason, message });
    }

    public getPageState(options: PageStateOptions = {}): Promise<UnifiedPageState> {
        if (this._destroyed) {
            return Promise.reject(new Error("window manager was destroyed"));
        }
        this.ensureUnifiedPageStateListeners();
        if (!options || typeof options !== "object" || Array.isArray(options))
            return Promise.reject(new Error("invalid page state options"));
        if (
            Object.prototype.hasOwnProperty.call(options, "page") ||
            Object.prototype.hasOwnProperty.call(options, "scale") ||
            Object.prototype.hasOwnProperty.call(options, "appId")
        ) {
            return Promise.reject(new Error("invalid page state options"));
        }
        const target = this.resolveUnifiedPageTarget(options);
        if (!target) return Promise.reject(new Error("invalid page state target"));
        if (target === "mainView") {
            if (!this.appManager || !this._pageState || !this.pageState.length)
                return Promise.reject(new Error("mainView page state unavailable"));
            const state = {
                target: "mainView",
                page: this.pageState.index + 1,
                pageCount: this.pageState.length,
                ...(this.readUnifiedMainViewScale() === undefined
                    ? {}
                    : { scale: this.readUnifiedMainViewScale() }),
            } as const;
            const scenePath = this.getUnifiedMainViewScenePath(state.page);
            if (!scenePath || !this.isUnifiedMainViewSceneConfirmed(state.page, scenePath)) {
                return Promise.reject(new Error("mainView page state is not confirmed"));
            }
            return Promise.resolve(state);
        }
        const appId = target;
        const app = appId ? this.queryOne(appId) : undefined;
        const appKind = appId ? this.getUnifiedAppKind(app?.kind) : undefined;
        if (appId && appKind) this.ensureUnifiedAppObserver(appId, appKind);
        if (appId && appKind === SlideAppKind) {
            const state = this.readUnifiedAppPageState(appId, appKind);
            if (!state) {
                return Promise.reject(new Error("page state unavailable"));
            }
            return Promise.resolve(state);
        }
        const state = appId && appKind ? this.readUnifiedAppPageState(appId, appKind) : undefined;
        if (
            !state ||
            !appId ||
            !appKind ||
            !this.canInitializeUnifiedAppState(appId, appKind, state)
        ) {
            return Promise.reject(new Error("page state unavailable or not confirmed"));
        }
        return Promise.resolve(state);
    }

    private isUnifiedPage(page: number | undefined, pageCount: number): page is number {
        return typeof page === "number" && Number.isInteger(page) && page >= 1 && page <= pageCount;
    }

    private isUnifiedPageScale(scale: number | undefined): scale is number {
        if (typeof scale !== "number" || !Number.isFinite(scale) || scale <= 0) return false;
        const { minScale, maxScale } = this._pageScaleRange || {};
        if (minScale !== undefined && scale < minScale) return false;
        if (maxScale !== undefined && scale > maxScale) return false;
        return true;
    }

    private emitUnifiedPageCommandFailure(
        target: UnifiedPageState["target"],
        event: DocsEvent,
        page: number,
        pageCount: number,
        appId?: string,
        message?: string
    ): void {
        this.emitUnifiedPageStateChange({
            status: "failure",
            target,
            appId,
            event,
            page,
            pageCount,
            reason: "commandFailed",
            message,
        });
    }

    private emitUnifiedPageStateChange(state: UnifiedPageStateChange): void {
        const key = this.unifiedPageStateKey(state.appId, state.target);
        const logger = this.Logger;
        if (state.status === "success") {
            this._unifiedPageControl.clearLoggedError(key);
            if (logger && this._unifiedPageControl.shouldLogSuccessState(key, state)) {
                this._unifiedPageControl.debounceSuccessLog(
                    key,
                    () =>
                        logger.info(
                            `[WindowManager]: unifiedPageStateChange success ${JSON.stringify(
                                state
                            )}`
                        ),
                    UNIFIED_PAGE_STATE_LOG_DEBOUNCE_TIME
                );
            }
        } else if (state.status === "failure" && logger) {
            const signature = JSON.stringify(state);
            if (this._unifiedPageControl.shouldLogError(key, signature)) {
                const message = `[WindowManager]: unifiedPageStateChange failure ${signature}`;
                if (state.message) logger.error(message);
                else logger.warn(message);
            }
        }
        this.emitter.emit("unifiedPageStateChange", state);
    }

    private logUnifiedPageException(
        key: string,
        stage: string,
        error: unknown,
        context: Record<string, unknown>
    ): void {
        const summary = error instanceof Error ? `${error.name}: ${error.message}` : String(error);
        const detail = error instanceof Error ? error.stack || summary : summary;
        const signature = `${stage}:${summary}`;
        const logger = this.Logger;
        if (!logger) return;
        if (!this._unifiedPageControl.shouldLogError(key, signature)) return;
        logger.error(
            `[WindowManager]: unified page control exception, stage=${stage}, context=${JSON.stringify(
                context
            )}, error=${detail}`
        );
    }

    private unifiedPageStateKey(appId?: string, target?: UnifiedPageState["target"]): string {
        return appId ? `app:${appId}` : `target:${target}`;
    }

    private isUnifiedStepEvent(event: DocsEvent): boolean {
        return event === "prevStep" || event === "nextStep";
    }

    private getUnifiedMainViewScenePath(page: number): string | undefined {
        const sceneName = this.appManager?.sceneState?.scenes?.[page - 1]?.name;
        return sceneName ? `${ROOT_DIR}${sceneName}` : undefined;
    }

    private isUnifiedMainViewSceneConfirmed(page: number, expectedScenePath: string): boolean {
        const focusSceneIndex = this.mainView.focusSceneIndex;
        return (
            typeof focusSceneIndex === "number" &&
            focusSceneIndex + 1 === page &&
            this.mainView.focusScenePath === expectedScenePath
        );
    }

    private resolveUnifiedPageTarget(
        options: DocsEventOptions | PageStateOptions
    ): DocsEventTarget | undefined {
        const legacyAppId = "appId" in options ? options.appId : undefined;
        if (
            options.target !== undefined &&
            legacyAppId !== undefined &&
            options.target !== legacyAppId
        ) {
            return undefined;
        }
        const explicitTarget = options.target ?? legacyAppId;
        if (explicitTarget !== undefined) {
            if (typeof explicitTarget !== "string" || explicitTarget.length === 0) return undefined;
            return explicitTarget;
        }
        return this.focused || "mainView";
    }

    private getUnifiedAppKind(
        kind?: string
    ): typeof DocsViewerAppKind | typeof SlideAppKind | typeof PresentationAppKind | undefined {
        if (kind === DocsViewerAppKind) return DocsViewerAppKind;
        if (kind === SlideAppKind) return SlideAppKind;
        if (kind === PresentationAppKind) return PresentationAppKind;
        return undefined;
    }

    private readUnifiedAppPageState(appId: string, kind: string): UnifiedPageState | undefined {
        try {
            const app = this.queryOne(appId);
            if (!app) return undefined;
            if (app.isDestroyed || app.isSetup === false) return undefined;
            if (kind === DocsViewerAppKind) {
                const state = app.getContentPageState?.() ?? app.pageState;
                if (
                    !Number.isInteger(state.index) ||
                    !Number.isInteger(state.length) ||
                    state.length < 1 ||
                    state.index < 0 ||
                    state.index >= state.length
                ) {
                    return undefined;
                }
                return {
                    target: "DocsViewer",
                    appId,
                    page: state.index + 1,
                    pageCount: state.length,
                };
            }
            if (kind === SlideAppKind) {
                const position = (app.appResult as any)?.position?.();
                if (
                    !position ||
                    !Number.isInteger(position[0]) ||
                    !Number.isInteger(position[1]) ||
                    position[0] < 1 ||
                    position[1] < 1 ||
                    position[0] > position[1]
                )
                    return undefined;
                const scale = this.readUnifiedAppScale(appId, kind);
                return {
                    target: "Slide",
                    appId,
                    page: position[0],
                    pageCount: position[1],
                    ...(scale === undefined ? {} : { scale }),
                };
            }
            const state = (app.appResult as PresentationPageController | undefined)?.pageState?.();
            if (
                !state ||
                !Number.isInteger(state.index) ||
                !Number.isInteger(state.length) ||
                state.length < 1 ||
                state.index < 0 ||
                state.index >= state.length
            )
                return undefined;
            const scale = this.readUnifiedAppScale(appId, kind);
            return {
                target: "Presentation",
                appId,
                page: state.index + 1,
                pageCount: state.length,
                ...(scale === undefined ? {} : { scale }),
            };
        } catch (error) {
            this.logUnifiedPageException(this.unifiedPageStateKey(appId), "readPageState", error, {
                target: kind,
                appId,
            });
            return undefined;
        }
    }

    private readUnifiedAppScale(appId: string, kind: string): number | undefined {
        const app = this.queryOne(appId);
        if (!app) return undefined;
        if (kind === SlideAppKind) {
            const scale = (app.appResult as SlidePageController | undefined)?.getViewScale?.();
            return typeof scale === "number" && Number.isFinite(scale) && scale > 0
                ? scale
                : undefined;
        }
        if (kind === PresentationAppKind) {
            const controller = app.appResult as PresentationPageController | undefined;
            const originScale = controller?.getOriginScale?.();
            const cameraScale = app.view?.camera?.scale;
            if (
                typeof originScale !== "number" ||
                !Number.isFinite(originScale) ||
                originScale <= 0 ||
                typeof cameraScale !== "number" ||
                !Number.isFinite(cameraScale) ||
                cameraScale <= 0
            ) {
                return undefined;
            }
            return cameraScale / originScale;
        }
        return undefined;
    }

    private canInitializeUnifiedAppState(
        appId: string,
        kind: string,
        state: UnifiedPageState
    ): boolean {
        if (kind !== SlideAppKind) return this.isUnifiedAppSceneConfirmed(appId, state.page);
        if (this._unifiedPageControl.getLastSlideRenderPage(appId) === state.page) return true;
        try {
            const appResult = this.queryOne(appId)?.appResult as any;
            const controller = appResult?.controller?.();
            const slide = appResult?.slide?.();
            return Boolean(
                controller?.ready &&
                    slide &&
                    slide.isLoading === false &&
                    slide.slideState?.currentSlideIndex === state.page
            );
        } catch (error) {
            this.logUnifiedPageException(
                this.unifiedPageStateKey(appId),
                "initializeSlideState",
                error,
                { target: "Slide", appId, page: state.page, pageCount: state.pageCount }
            );
            return false;
        }
    }

    private canDispatchUnifiedSlideCommand(appId: string, event?: DocsEvent): boolean {
        try {
            const appResult = this.queryOne(appId)?.appResult as any;
            const controller = appResult?.controller?.();
            const slide = appResult?.slide?.();
            // Infinite animations can keep isAnimating true. Let Slide handle commands during playback.
            const ready = Boolean(controller?.ready && slide && slide.isLoading === false);
            if (!ready || !event || !this.isUnifiedStepEvent(event)) return ready;
            const hasStep = event === "prevStep" ? slide.hasPrevStep : slide.hasNextStep;
            if (typeof hasStep !== "function") return false;
            return hasStep.call(slide) === true;
        } catch (error) {
            this.logUnifiedPageException(
                this.unifiedPageStateKey(appId),
                "checkSlideCommand",
                error,
                { target: "Slide", appId, event }
            );
            return false;
        }
    }

    private tryEmitUnifiedMainViewState(pageState?: PageState): void {
        try {
            this.emitUnifiedMainViewState(pageState);
        } catch (error) {
            this.logUnifiedPageException(
                this.unifiedPageStateKey(undefined, "mainView"),
                "observeMainViewState",
                error,
                { target: "mainView" }
            );
        }
    }

    private readUnifiedMainViewScale(): number | undefined {
        return this.appManager?.mainViewProxy.getRelativeScale?.();
    }

    private tryEmitUnifiedMainViewScaleState(): void {
        try {
            if (!this._pageState) return;
            const pageState = this.pageState;
            const scale = this.readUnifiedMainViewScale();
            if (
                scale === undefined ||
                !Number.isInteger(pageState.index) ||
                !Number.isInteger(pageState.length) ||
                pageState.length < 1 ||
                pageState.index < 0 ||
                pageState.index >= pageState.length
            ) {
                return;
            }
            const next: UnifiedPageStateChange = {
                target: "mainView",
                page: pageState.index + 1,
                pageCount: pageState.length,
                scale,
                status: "success",
                changeType: "scale",
                mainView: pageState.index + 1,
            };
            const key = this.unifiedPageStateKey(undefined, "mainView");
            if (this._unifiedPageControl.hasObservedPageChange(key, next)) return;
            const changed = this._unifiedPageControl.emitObservedState(key, next);
            if (changed) this.emitUnifiedPageStateChange(next);
        } catch (error) {
            this.logUnifiedPageException(
                this.unifiedPageStateKey(undefined, "mainView"),
                "observeMainViewScale",
                error,
                { target: "mainView" }
            );
        }
    }

    private emitUnifiedMainViewState(pageState?: PageState): void {
        const currentPageState = pageState || (this._pageState ? this.pageState : undefined);
        if (!currentPageState) return;
        if (
            !Number.isInteger(currentPageState.length) ||
            currentPageState.length < 1 ||
            !Number.isInteger(currentPageState.index) ||
            currentPageState.index < 0 ||
            currentPageState.index >= currentPageState.length
        )
            return;
        const next = {
            target: "mainView" as const,
            page: currentPageState.index + 1,
            pageCount: currentPageState.length,
            ...(this.readUnifiedMainViewScale() === undefined
                ? {}
                : { scale: this.readUnifiedMainViewScale() }),
            status: "success" as const,
            mainView: currentPageState.index + 1,
        };
        const expectedScenePath = this.getUnifiedMainViewScenePath(next.page);
        if (
            !expectedScenePath ||
            !this.isUnifiedMainViewSceneConfirmed(next.page, expectedScenePath)
        )
            return;
        if (
            this._unifiedPageControl.emitObservedState(
                this.unifiedPageStateKey(undefined, "mainView"),
                next
            )
        ) {
            this.emitUnifiedPageStateChange(next);
        }
    }

    private ensureUnifiedPageStateListeners() {
        if (this._unifiedPageControl.isListenersInstalled) return;
        this._unifiedPageControl.markListenersInstalled();
        this._unifiedPageControl.addListenerDisposer(
            this.emitter.on("pageStateChange", state => {
                this.tryEmitUnifiedMainViewState(state);
            })
        );
        this._unifiedPageControl.addListenerDisposer(
            this.emitter.on("mainViewScenePathChange", () => {
                this.tryEmitUnifiedMainViewState();
            })
        );
        this._unifiedPageControl.addListenerDisposer(
            this.emitter.on("cameraStateChange", () => {
                this.tryEmitUnifiedMainViewScaleState();
            })
        );
        this._unifiedPageControl.addListenerDisposer(
            this.emitter.on("onMainViewRebind", () => {
                this._unifiedPageControl.clearState(
                    this.unifiedPageStateKey(undefined, "mainView")
                );
            })
        );
        this._unifiedPageControl.addListenerDisposer(
            this.emitter.on("appsChange", () => {
                for (const app of this.queryAll()) {
                    const kind = this.getUnifiedAppKind(app.kind);
                    if (kind) this.ensureUnifiedAppObserver(app.id, kind);
                }
            })
        );
        this._unifiedPageControl.addListenerDisposer(
            this.onAppEvent(DocsViewerAppKind, event => {
                if (event.type === "pageStateChange") {
                    this.tryEmitUnifiedAppState(event.appId, DocsViewerAppKind);
                }
            })
        );
        this._unifiedPageControl.addListenerDisposer(
            this.emitter.on("onAppSetup", appId => {
                const app = this.queryOne(appId);
                const kind = app && this.getUnifiedAppKind(app.kind);
                if (kind) {
                    this._unifiedPageControl.clearAppObserverDisposers(appId);
                    this.ensureUnifiedAppObserver(appId, kind);
                    this.tryEmitUnifiedAppState(appId, kind);
                }
            })
        );
        this._unifiedPageControl.addListenerDisposer(
            this.emitter.on("onAppScenePathChange", async payload => {
                // Presentation updates its controller page index from the same event.
                // Read it after every listener has observed the new View scene path.
                await Promise.resolve();
                const app = this.queryOne(payload.appId);
                const kind = app && this.getUnifiedAppKind(app.kind);
                if (kind) this.tryEmitUnifiedAppState(payload.appId, kind);
            })
        );
        for (const app of this.queryAll()) {
            const kind = this.getUnifiedAppKind(app.kind);
            if (kind) this.ensureUnifiedAppObserver(app.id, kind);
        }
    }

    private ensureUnifiedAppObserver(appId: string, kind: string) {
        const app = this.queryOne(appId);
        if (!app) return;
        if (this._unifiedPageControl.hasAppObserver(appId)) {
            if (kind === SlideAppKind) this.ensureUnifiedSlideRenderListener(appId, app);
            return;
        }
        const destroyDisposer = app.appEmitter.on("destroy", () => {
            this._unifiedPageControl.clearApp(appId);
        });
        const disposers = [destroyDisposer];
        if (kind === PresentationAppKind || kind === DocsViewerAppKind) {
            disposers.push(
                app.appEmitter.on("pageStateChange", () => {
                    this.tryEmitUnifiedAppState(appId, kind);
                })
            );
        }
        if (kind === SlideAppKind) {
            const removeScaleListener = (
                app.appResult as SlidePageController | undefined
            )?.onScaleChanged?.(() => {
                this.tryEmitUnifiedAppScaleState(appId, kind);
            });
            if (typeof removeScaleListener === "function") {
                disposers.push(removeScaleListener);
            }
        }
        if (kind === PresentationAppKind && app.view?.callbacks) {
            const onCameraUpdated = () => {
                this.tryEmitUnifiedAppScaleState(appId, kind);
            };
            app.view.callbacks.on("onCameraUpdated", onCameraUpdated);
            disposers.push(() => app.view?.callbacks.off("onCameraUpdated", onCameraUpdated));
        }
        this._unifiedPageControl.setAppObserverDisposers(appId, disposers);
        if (kind === SlideAppKind) this.ensureUnifiedSlideRenderListener(appId, app);
    }

    private ensureUnifiedSlideRenderListener(appId: string, app: AppProxy) {
        if (!app.appResult || this._unifiedPageControl.hasSlideObserverDisposer(appId)) return;
        this.armUnifiedSlideRenderListener(appId, app);
    }

    private armUnifiedSlideRenderListener(appId: string, app: AppProxy) {
        try {
            const slide = (app.appResult as any)?.slide?.();
            if (!slide?.on) return;
            if (this._unifiedPageControl.hasSlideObserverDisposer(appId)) return;
            this.getOrInitializeUnifiedSlideRenderPage(appId);
            const renderListener = (page: number) => {
                if (!Number.isInteger(page) || page < 1) return;
                this._unifiedPageControl.setLastSlideRenderPage(appId, page);
                this.emitUnifiedSlidePageComparison(appId, page);
            };
            slide.on("renderEnd", renderListener);
            this._unifiedPageControl.setSlideObserverDisposer(appId, () => {
                slide.off?.("renderEnd", renderListener);
            });
        } catch (error) {
            this.logUnifiedPageException(
                this.unifiedPageStateKey(appId),
                "installSlideRenderListener",
                error,
                { target: "Slide", appId }
            );
        }
    }

    private tryEmitUnifiedAppState(appId: string, kind: string) {
        if (kind === SlideAppKind) {
            this.emitUnifiedSlidePageComparison(appId);
            return;
        }
        const state = this.readUnifiedAppPageState(appId, kind);
        if (!state || !this.isUnifiedAppSceneConfirmed(appId, state.page)) return;
        const next: UnifiedPageStateChange = {
            ...state,
            status: "success",
            ...(kind === PresentationAppKind ? { presentation: state.page } : {}),
        };
        const changed = this._unifiedPageControl.emitObservedState(
            this.unifiedPageStateKey(appId),
            next
        );
        if (changed) this.emitUnifiedPageStateChange(next);
    }

    private tryEmitUnifiedAppScaleState(appId: string, kind: string): void {
        if (kind !== SlideAppKind && kind !== PresentationAppKind) return;
        const state = this.readUnifiedAppPageState(appId, kind);
        if (!state || state.scale === undefined) return;
        const next: UnifiedPageStateChange = {
            ...state,
            status: "success",
            changeType: "scale",
        };
        const key = this.unifiedPageStateKey(appId);
        if (this._unifiedPageControl.hasObservedPageChange(key, next)) return;
        const changed = this._unifiedPageControl.emitObservedState(key, next);
        if (changed) this.emitUnifiedPageStateChange(next);
    }

    private emitUnifiedSlidePageComparison(appId: string, renderPage?: number): void {
        const state = this.readUnifiedAppPageState(appId, SlideAppKind);
        const viewPage = this.readUnifiedSlideViewPage(appId);
        const comparedRenderPage =
            renderPage ?? this.getOrInitializeUnifiedSlideRenderPage(appId, state?.pageCount);
        if (
            !state ||
            !Number.isInteger(comparedRenderPage) ||
            (comparedRenderPage as number) < 1 ||
            (comparedRenderPage as number) > state.pageCount ||
            viewPage === undefined
        ) {
            return;
        }
        const slidePage = comparedRenderPage as number;
        const next: UnifiedPageStateChange = {
            target: "Slide",
            appId,
            page: slidePage,
            pageCount: state.pageCount,
            ...(state.scale === undefined ? {} : { scale: state.scale }),
            status: viewPage === slidePage ? "success" : "pending",
            view: viewPage,
            slide: slidePage,
        };
        this._unifiedPageControl.emitObservedState(this.unifiedPageStateKey(appId), next, true);
        this.emitUnifiedPageStateChange(next);
    }

    private getOrInitializeUnifiedSlideRenderPage(
        appId: string,
        pageCount?: number
    ): number | undefined {
        const cached = this._unifiedPageControl.getLastSlideRenderPage(appId);
        if (cached !== undefined) return cached;
        try {
            const appResult = this.queryOne(appId)?.appResult as any;
            const controller = appResult?.controller?.();
            const slide = appResult?.slide?.();
            const page = slide?.slideState?.currentSlideIndex;
            if (
                controller?.ready !== true ||
                slide?.isLoading !== false ||
                !Number.isInteger(page) ||
                page < 1 ||
                (pageCount !== undefined && page > pageCount)
            ) {
                return undefined;
            }
            this._unifiedPageControl.setLastSlideRenderPage(appId, page);
            return page;
        } catch (error) {
            this.logUnifiedPageException(
                this.unifiedPageStateKey(appId),
                "readSlideRenderState",
                error,
                { target: "Slide", appId, pageCount }
            );
            return undefined;
        }
    }

    private readUnifiedSlideViewPage(appId: string): number | undefined {
        try {
            const scenePath = this.queryOne(appId)?.view?.focusScenePath;
            if (typeof scenePath !== "string") return undefined;
            const pageName = scenePath.split("/").filter(Boolean).pop();
            if (!pageName || !/^\d+$/.test(pageName)) return undefined;
            const page = Number(pageName);
            return Number.isSafeInteger(page) && page >= 1 ? page : undefined;
        } catch (error) {
            this.logUnifiedPageException(
                this.unifiedPageStateKey(appId),
                "readSlideViewState",
                error,
                { target: "Slide", appId }
            );
            return undefined;
        }
    }

    private isUnifiedAppSceneConfirmed(appId: string, page: number): boolean {
        try {
            const app = this.queryOne(appId);
            if (!app) return false;
            const kind = this.getUnifiedAppKind(app.kind);
            if (kind === DocsViewerAppKind) {
                return this.readUnifiedAppPageState(appId, DocsViewerAppKind)?.page === page;
            }
            const view = app?.view;
            if (!view) return false;
            const expectedPath = app.getFullScenePath();
            if (
                typeof expectedPath !== "string" ||
                expectedPath.length === 0 ||
                expectedPath !== view.focusScenePath
            )
                return false;
            if (kind === PresentationAppKind) {
                return this.readUnifiedAppPageState(appId, PresentationAppKind)?.page === page;
            }
            return view.focusSceneIndex !== undefined && view.focusSceneIndex + 1 === page;
        } catch (error) {
            this.logUnifiedPageException(
                this.unifiedPageStateKey(appId),
                "confirmScenePath",
                error,
                { appId, page }
            );
            return false;
        }
    }

    /**
     * 关闭 APP
     */
    public async closeApp(appId: string): Promise<void> {
        return this.appManager?.closeApp(appId);
    }

    /**
     * 切换 focus 到指定的 app, 并且把这个 app 放到最前面
     *
     * 返回 Promise：`true` 表示房间 focus 与本地 Box 焦点、zIndex 已提交；
     * setup 或 App focus 通知失败不会撤销已提交的焦点，而是记录错误。
     * `false` 表示请求被取代或焦点未能提交。
     * 快速连续调用时内部只保留最新请求，旧的未处理请求立即以 `false` 结束。
     * 非 lazy 模式保持原有同步 focus 行为，返回值会立即 resolve 为 `true`。
     */
    public focusApp(appId: string): Promise<boolean> {
        const box = this.boxManager?.getBox(appId);
        if (!box) {
            this.Logger?.warn(`[WindowManager]: focusApp ignored, no box for appId: ${appId}`);
            return Promise.resolve(false);
        }
        if (this.lazySetupInMaximizedMode) {
            return this.appManager?.requestFocusAndWait(appId) ?? Promise.resolve(false);
        }
        this.boxManager?.focusBox({ appId }, false);
        // 1.0 版本这里会有正式的 api
        (this.boxManager?.teleBoxManager as any).makeBoxTop(box, false);
        return Promise.resolve(true);
    }

    public moveCamera(
        camera: Partial<Camera> & { animationMode?: AnimationMode | undefined }
    ): void {
        if (this.originSize) {
            this.appManager?.mainViewProxy.moveCameraByApi(camera);
            return;
        }
        const pureCamera = omit(camera, ["animationMode"]);
        const mainViewCamera = { ...this.mainView.camera };
        if (isEqual({ ...mainViewCamera, ...pureCamera }, mainViewCamera)) return;
        this.mainView.moveCamera(camera);
        this.scheduleLegacyCameraCommit();
    }

    public moveCameraToContain(
        rectangle: Rectangle &
            Readonly<{
                animationMode?: AnimationMode;
            }>
    ): void {
        if (this.originSize) {
            this.appManager?.mainViewProxy.moveCameraToContainByApi(rectangle);
            return;
        }
        this.mainView.moveCameraToContain(rectangle);
        this.scheduleLegacyCameraCommit();
    }

    private scheduleLegacyCameraCommit(): void {
        if (this.legacyCameraCommitTimer) clearTimeout(this.legacyCameraCommitTimer);
        this.legacyCameraCommitTimer = window.setTimeout(() => {
            this.legacyCameraCommitTimer = 0;
            this.appManager?.mainViewProxy.setCameraAndSize();
        }, 500);
    }

    public convertToPointInWorld(point: Point): Point {
        return this.mainView.convertToPointInWorld(point);
    }

    public setCameraBound(cameraBound: CameraBound): void {
        const { damping, centerX, centerY, width, height } = cameraBound;
        this.Logger?.info(
            `[WindowManager]: setCameraBound ${JSON.stringify({
                damping,
                centerX,
                centerY,
                width,
                height,
                hasMaxContentMode: typeof cameraBound.maxContentMode === "function",
                hasMinContentMode: typeof cameraBound.minContentMode === "function",
                originSize: this.originSize,
                mainViewSize: this.appManager?.mainViewProxy.view.size,
            })}`
        );
        this.appManager?.mainViewProxy.setCameraBoundByApi(cameraBound);
    }

    public fitOriginSizeAndCamera(): void {
        this.appManager?.mainViewProxy.fitOriginSizeAndCamera();
    }

    public override onDestroy(): void {
        this._destroy();
    }

    public override destroy(): void {
        this._destroy();
    }

    private _destroy() {
        if (this._destroyed) return;
        this._destroyed = true;
        this._unifiedPageControl.destroy();
        this.finishDestroy();
    }

    private finishDestroy() {
        if (this.legacyCameraCommitTimer) {
            clearTimeout(this.legacyCameraCommitTimer);
            this.legacyCameraCommitTimer = 0;
        }
        this.attributesDeboundceLog?.destroy();
        this.attributesDeboundceLog = undefined;
        this.containerResizeObserver?.disconnect();
        this.appManager?.destroy();
        this.cursorManager?.destroy();
        this.extendPluginManager?.destroy();
        WindowManager.container = undefined;
        WindowManager.wrapper = undefined;
        WindowManager.sizer = undefined;
        WindowManager.isCreated = false;
        if (WindowManager.playground) {
            WindowManager.playground.parentNode?.removeChild(WindowManager.playground);
        }
        WindowManager.params = undefined;
        this._pageScaleRange = undefined;
        this._lazySetupInMaximizedMode = false;
        this._forceMaximized = false;
        this._useBoxesStatus = false;
        this._requestedUseBoxesStatus = false;
        this.emitter.off("mainViewScenePathChange", this.onMainViewScenePathChangeHandler);
        this._iframeBridge?.destroy();
        this._iframeBridge = undefined;
        log("Destroyed");
    }

    private bindMainView(divElement: HTMLDivElement, disableCameraTransform: boolean | undefined) {
        if (this.appManager) {
            this.appManager.bindMainView(divElement, Boolean(disableCameraTransform));
            this.cursorManager?.setMainViewDivElement(divElement);
        }
    }

    public get canOperate(): boolean {
        if (isRoom(this.displayer)) {
            return (
                (this.displayer as Room).isWritable &&
                (this.displayer as Room).phase === RoomPhase.Connected
            );
        } else {
            return false;
        }
    }

    public get room(): Room {
        return this.displayer as Room;
    }

    public safeSetAttributes(attributes: any): void {
        if (this.canOperate) {
            this.setAttributes(attributes);
            if (this.attributesDeboundceLog) {
                this.attributesDeboundceLog.logDebouncedShallowMerge(
                    "safeSetAttributes",
                    attributes
                );
            }
        }
    }

    public safeUpdateAttributes(keys: string[], value: any): void {
        if (this.canOperate) {
            this.updateAttributes(keys, value);
            if (this.attributesDeboundceLog) {
                this.attributesDeboundceLog.logDebouncedUpdateAttributes(keys, value);
            }
        }
    }

    public setPrefersColorScheme(scheme: TeleBoxColorScheme): void {
        this.appManager?.boxManager?.setPrefersColorScheme(scheme);
    }

    public cleanCurrentScene(): void {
        log("clean current scene");
        this.focusedView?.cleanCurrentScene();
        this.Logger &&
            this.Logger.info(
                `[WindowManager]: cleanCurrentScene ${this.focusedView?.focusScenePath}`
            );
    }

    public redo(): number {
        return this.focusedView?.redo() || 0;
    }

    public undo(): number {
        return this.focusedView?.undo() || 0;
    }

    public delete(): void {
        this.focusedView?.delete();
        this.Logger &&
            this.Logger.info(`[WindowManager]: delete ${this.focusedView?.focusScenePath}`);
    }

    public copy(): void {
        this.focusedView?.copy();
    }

    public paste(): void {
        this.focusedView?.paste();
    }

    public duplicate(): void {
        this.focusedView?.duplicate();
    }

    public insertText(x: number, y: number, text: string | undefined): string {
        return this.focusedView?.insertText(x, y, text) || "";
    }

    public insertImage(info: ImageInformation): void {
        return this.focusedView?.insertImage(info);
    }

    public completeImageUpload(uuid: string, url: string): void {
        return this.focusedView?.completeImageUpload(uuid, url);
    }

    public lockImage(uuid: string, locked: boolean): void {
        return this.focusedView?.lockImage(uuid, locked);
    }

    public lockImages(locked: boolean): void {
        return this.focusedView?.lockImages(locked);
    }

    public refresh() {
        this._refresh();
        this.appManager?.dispatchInternalEvent(Events.Refresh);
    }

    /** @internal */
    public _refresh() {
        this.appManager?.mainViewProxy.rebind();
        if (WindowManager.container) {
            this.bindContainer(WindowManager.container);
        }
        this.appManager?.refresher.refresh();
    }

    public setContainerSizeRatio(ratio: number) {
        if (
            !isNumber(ratio) ||
            !(ratio > 0) ||
            (this.originSize !== undefined && !Number.isFinite(ratio))
        ) {
            throw new Error(
                `[WindowManager]: updateContainerSizeRatio error, ratio must be a positive number. but got ${ratio}`
            );
        }
        WindowManager.containerSizeRatio = ratio;
        this.containerSizeRatio = ratio;
        internalEmitter.emit("containerSizeRatioUpdate", ratio);
    }

    private resolveOriginSize(
        configuredOriginSize: Readonly<Size> | undefined
    ): Readonly<Size> | undefined {
        if (configuredOriginSize) return configuredOriginSize;
        return normalizeOriginSize(this.attributes?.[Fields.OriginSize]);
    }

    private startOriginSizeSync(): void {
        this.appManager?.refresher.add("roomOriginSize", () =>
            reaction(
                () => {
                    const originSize = this.attributes?.[Fields.OriginSize];
                    return { width: originSize?.width, height: originSize?.height };
                },
                () => this.syncOriginSizeFromAttributes(),
                { equals: isEqual }
            )
        );
    }

    private syncOriginSizeFromAttributes(): void {
        const roomOriginSize = this.attributes?.[Fields.OriginSize];
        let nextOriginSize: Readonly<Size> | undefined;
        try {
            nextOriginSize = normalizeOriginSize(roomOriginSize);
        } catch (error) {
            const message =
                error instanceof Error
                    ? error.message
                    : `[WindowManager]: invalid room originSize ${String(error)}`;
            this.Logger?.error(message);
            console.error(message);
            return;
        }
        if (
            (this._originSize === undefined && nextOriginSize === undefined) ||
            (this._originSize !== undefined &&
                nextOriginSize !== undefined &&
                isSameOriginSize(this._originSize, nextOriginSize))
        ) {
            return;
        }
        this._originSize = nextOriginSize;
        this.Logger?.info(
            `[WindowManager]: adopt updated room originSize ${JSON.stringify(nextOriginSize)}`
        );
        this.appManager?.mainViewProxy.onOriginSizeChanged();
    }

    private ensureOriginCameraCompatibility(candidate?: Readonly<Size>): void {
        const attributes = this.attributes || {};
        const roomOriginSize = attributes[Fields.OriginSize];
        const originCamera = attributes[Fields.OriginCamera];
        const mainViewCamera = attributes[Fields.MainViewCamera];
        const mainViewSize = attributes[Fields.MainViewSize];
        const normalizedRoomOrigin = normalizeOriginSize(roomOriginSize);
        const normalizedCandidate = normalizeOriginSize(candidate);

        if (normalizedRoomOrigin === undefined && normalizedCandidate === undefined) return;

        if (normalizedRoomOrigin !== undefined) {
            if (
                !isValidCamera(originCamera) ||
                originCamera.centerX !== 0 ||
                originCamera.centerY !== 0 ||
                originCamera.scale !== 1
            ) {
                throw new Error(
                    `[WindowManager]: room originCamera is invalid in originSize mode: ${JSON.stringify(
                        originCamera
                    )}`
                );
            }
            if (!isValidSize(mainViewSize)) {
                throw new Error(
                    `[WindowManager]: room mainViewSize is invalid in originSize mode: ${JSON.stringify(
                        mainViewSize
                    )}`
                );
            }
            if (!isValidCamera(mainViewCamera)) {
                throw new Error(
                    `[WindowManager]: room mainViewCamera is invalid in originSize mode: ${JSON.stringify(
                        mainViewCamera
                    )}`
                );
            }
            if (
                normalizedCandidate === undefined ||
                isSameOriginSize(normalizedRoomOrigin, normalizedCandidate) ||
                !this.canOperate
            ) {
                return;
            }
        }

        // A readonly mount cannot establish an origin when attributes do not
        // contain one; it remains on the legacy path.
        if (!this.canOperate || !normalizedCandidate) return;

        const id = this.room.uid;
        const nextOriginCamera = { centerX: 0, centerY: 0, scale: 1, id };
        const nextOriginSize = { ...normalizedCandidate, id };
        log(
            `[WindowManager]: initialize room originSize ${JSON.stringify(
                nextOriginSize
            )} and reset mainView camera contract`
        );
        this.safeSetAttributes({
            [Fields.OriginCamera]: nextOriginCamera,
            [Fields.OriginSize]: nextOriginSize,
            [Fields.MainViewCamera]: { ...nextOriginCamera },
            [Fields.MainViewSize]: { ...nextOriginSize },
        });
    }

    private isDynamicPPT(scenes: SceneDefinition[]) {
        const sceneSrc = scenes[0]?.ppt?.src;
        return sceneSrc?.startsWith("pptx://");
    }

    private async ensureAttributes() {
        if (isNull(this.attributes)) {
            await wait(50);
        }
        if (isObject(this.attributes)) {
            if (!this.attributes[Fields.Apps]) {
                this.safeSetAttributes({ [Fields.Apps]: {} });
            }
            if (!this.attributes[Fields.Cursors]) {
                this.safeSetAttributes({ [Fields.Cursors]: {} });
            }
            if (!this.attributes["_mainScenePath"]) {
                this.safeSetAttributes({ _mainScenePath: INIT_DIR });
            }
            if (!this.attributes["_mainSceneIndex"]) {
                this.safeSetAttributes({ _mainSceneIndex: 0 });
            }
            if (!this.attributes[Fields.Registered]) {
                this.safeSetAttributes({ [Fields.Registered]: {} });
            }
            if (!this.attributes[Fields.IframeBridge]) {
                this.safeSetAttributes({ [Fields.IframeBridge]: {} });
            }
        }
    }

    private _iframeBridge?: IframeBridge;
    public getIframeBridge() {
        if (!this.appManager) {
            throw new Error("[WindowManager]: should call getIframeBridge() after await mount()");
        }
        this._iframeBridge || (this._iframeBridge = new IframeBridge(this, this.appManager));
        return this._iframeBridge;
    }

    public useExtendPlugin(extend: ExtendPluginInstance<any>) {
        this.extendPluginManager?.use(extend);
    }
}

setupBuiltin();

export * from "./typings";

export { BuiltinApps } from "./BuiltinApps";
export type { BuiltinAppOptions } from "./BuiltinApps";
export type { PublicEvent } from "./callback";

export * from "./ExtendPluginManager";
