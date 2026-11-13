import * as WhiteSdk from "white-web-sdk";
import type { Displayer } from "white-web-sdk";

/** Optional on older SDKs. All events belong to the actual Room's join trace. */
export function reportInitialization(room: Displayer, stage: string, status: string,
    source = "windowManager", details?: Record<string, unknown>): void {
    const sdk = WhiteSdk as unknown as { reportRoomInitializationProgress?:
        (room: Displayer, stage: string, status: string, source: string, details?: Record<string, unknown>) => void };
    sdk.reportRoomInitializationProgress?.(room, stage, status, source, details);
}
