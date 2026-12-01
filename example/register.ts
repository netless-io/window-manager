import { WindowManager } from "@netless/window-manager";
import "./app/helloworld-app";
import "./app/counter";
import { Board } from "./app/board";
import Slide, { addHooks } from "@netless/app-slide";

WindowManager.register({
    kind: "Slide",
    src: (() => import("@netless/app-slide")) as any,
    appOptions: {
        // turn on to show debug controller
        debug: false,
        enableScale: true,
    },
    addHooks
});

WindowManager.register({
    kind: "Monaco",
    src: "https://netless-app.oss-cn-hangzhou.aliyuncs.com/@netless/app-monaco/0.1.12/dist/main.iife.js",
});

WindowManager.register({
    kind: "GeoGebra",
    src: "https://netless-app.oss-cn-hangzhou.aliyuncs.com/@netless/app-geogebra/0.0.4/dist/main.iife.js",
    appOptions: {
        HTML5Codebase: "https://flat-storage-cn-hz.whiteboard.agora.io/GeoGebra/HTML5/5.0/web3d",
    },
});

WindowManager.register({
    kind: "Countdown",
    src: "https://netless-app.oss-cn-hangzhou.aliyuncs.com/@netless/app-countdown/0.0.2/dist/main.iife.js",
});

WindowManager.register({
    kind: "Board",
    src: Board,
});

WindowManager.register({
    kind: "Plyr",
    // Compatibility for existing overlay-mode Apps in saved rooms. New owner
    // mode Apps do not use this geometry or create an input shield.
    appOptions: {
        youtubeOverlayLayout: {
            id: "youtube-2026-top-controls",
            minWidth: 200,
            maxWidth: 1400,
            minHeight: 100,
            maxHeight: 900,
            topControlsHeight: 48,
            play: { width: 56, height: 56 },
        },
    },
    src: (async () => {
        const app = await import("@netless/app-plyr");
        return app.default;
    }) as any,
});
