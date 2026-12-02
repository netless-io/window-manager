import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("white-web-sdk", () => ({ WhiteVersion: "3.0.0-beta.0" }));

vi.mock("../src/index", () => ({
    WindowManager: class WindowManager {
        public static wrapper?: HTMLElement;
    },
}));

import { checkVersion, setupWrapper } from "../src/Helper";

it("accepts White SDK 3 beta at runtime", () => {
    expect(checkVersion).not.toThrow();
});

describe("setupWrapper", () => {
    let root: HTMLDivElement;

    beforeEach(() => {
        root = document.createElement("div");
    });

    it("marks the wrapper when independent box status is enabled", () => {
        const { wrapper } = setupWrapper(root, true);

        expect(wrapper.classList.contains("netless-window-manager-use-boxes-status")).toBe(true);
    });

    it("does not mark the wrapper when independent box status is disabled", () => {
        const { wrapper } = setupWrapper(root);

        expect(wrapper.classList.contains("netless-window-manager-use-boxes-status")).toBe(false);
    });
});
