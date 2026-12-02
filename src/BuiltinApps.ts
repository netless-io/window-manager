import { WindowManager } from "./index";
import type { PresentationAppOptions } from "@netless/app-presentation";

export interface BuiltinAppOptions {
    Presentation?: PresentationAppOptions;
}

const loadAppPlyr = async () => {
    const mod = await import("@netless/app-plyr");
    return (mod.default || mod) as any;
};

const loadAppQuill = async () => {
    const mod = await import("@netless/app-quill");
    return (mod.NetlessAppQuill || mod.default || mod) as any;
};

const loadAppLittleBoard = async () => {
    const mod = await import("@netless/app-little-white-board");
    return mod.default;
};

const loadAppPresentation = async () => {
    const mod = await import("@netless/app-presentation");
    return (mod.default || mod) as any;
};

export const setupBuiltin = () => {
    WindowManager.register({
        kind: BuiltinApps.Quill,
        src: loadAppQuill,
    });
    WindowManager.register({
        kind: BuiltinApps.Plyr,
        src: loadAppPlyr,
    });
    WindowManager.register({
        kind: BuiltinApps.LittleBoard,
        src: loadAppLittleBoard,
    });
    WindowManager.register({
        kind: BuiltinApps.Presentation,
        src: loadAppPresentation,
        appOptions: {
            debounceSync: true,
            useScrollbar: true,
        },
    });
};

export const BuiltinApps = {
    Quill: "Quill",
    Plyr: "Plyr",
    LittleBoard: "LittleBoard",
    Presentation: "Presentation",
};
