import type { WindowManager } from "@netless/window-manager";

export const DEFAULT_YOUTUBE_SRC = "https://www.youtube.com/embed/POq5FCnwCbI?si=ByczJcM3wslUYggg";

export const createYouTube = (manager: WindowManager, src = DEFAULT_YOUTUBE_SRC) => manager.addApp({
    kind: "Plyr",
    options: { title: "YouTube · Plyr" },
    attributes: {
        src,
        provider: "youtube",
        useNewPlayer: true,
        useCustomControls: true,
        youtubeInteractionMode: "owner",
        youtubeOwnerUid: manager.room.uid,
        paused: true,
    },
});
