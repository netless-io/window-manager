import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("white-web-sdk", () => ({
    RoomPhase: { Connected: "connected", Reconnecting: "reconnecting" },
}));
vi.mock("../src/Utils/log", () => ({ log: vi.fn() }));

import { ReconnectRefresher } from "../src/ReconnectRefresher";

function fixture(writable = true) {
    const listeners = new Map<string, Set<(...args: any[]) => any>>();
    const events = new Map<string, (...args: any[]) => any>();
    const callbacks = {
        on(name: string, fn: (...args: any[]) => any) {
            if (!listeners.has(name)) listeners.set(name, new Set());
            listeners.get(name)!.add(fn);
        },
        off(name: string, fn: (...args: any[]) => any) { listeners.get(name)?.delete(fn); },
    };
    const room = {
        phase: "connected", isWritable: writable, observerId: 19, callbacks,
        dispatchMagixEvent: vi.fn(),
        addMagixEventListener: vi.fn((name, fn) => events.set(name, fn)),
        removeMagixEventListener: vi.fn((name, fn) => {
            if (events.get(name) === fn) events.delete(name);
        }),
    };
    const emit = vi.fn(), reactor = vi.fn(() => vi.fn());
    const refresher = new ReconnectRefresher({ emitter: { emit } as any });
    refresher.setRoom(room as any);
    refresher.add("view", reactor);
    const phase = (value: string) => {
        room.phase = value;
        for (const fn of listeners.get("onPhaseChanged") || []) fn(value);
    };
    const writableChanged = (readonly: boolean) => {
        room.isWritable = !readonly;
        for (const fn of listeners.get("onEnableWriteNowChanged") || []) fn(readonly);
    };
    const acknowledge = () => {
        const [name] = room.dispatchMagixEvent.mock.calls.at(-1)!;
        events.get(name)?.({ authorId: room.observerId });
    };
    return { room, refresher, emit, reactor, phase, writableChanged, acknowledge, listeners };
}

async function tick(ms: number) {
    vi.advanceTimersByTime(ms);
    await Promise.resolve();
}

describe("reconnect confirmation after writable restoration", () => {
    beforeEach(() => { vi.useFakeTimers(); });
    afterEach(() => { vi.useRealTimers(); });

    it("retries a lost confirmation when the host restores writable, then rebuilds once", async () => {
        const f = fixture();
        f.phase("reconnecting");
        // Public writable can still be true while the new session has no
        // writer. dispatch is swallowed by the existing SDK error boundary.
        f.phase("connected");
        expect(f.room.dispatchMagixEvent).toHaveBeenCalledTimes(1);
        await tick(1500);
        expect(f.reactor).toHaveBeenCalledTimes(1);
        f.writableChanged(false);
        expect(f.room.dispatchMagixEvent).toHaveBeenCalledTimes(2);
        f.acknowledge();
        await tick(1000);
        expect(f.reactor).toHaveBeenCalledTimes(2);
        expect(f.emit.mock.calls.filter(([name]) => name === "onReconnected")).toHaveLength(1);
        f.writableChanged(false);
        expect(f.room.dispatchMagixEvent).toHaveBeenCalledTimes(2);
        f.refresher.destroy();
    });

    it("keeps the existing delayed refresh for a readonly connection", async () => {
        const f = fixture(false);
        f.phase("reconnecting");
        f.phase("connected");
        await tick(500);
        await tick(1000);
        expect(f.room.dispatchMagixEvent).not.toHaveBeenCalled();
        expect(f.reactor).toHaveBeenCalledTimes(2);
        f.refresher.destroy();
    });

    it("does not refresh an old readonly session after another reconnect or destroy", async () => {
        const f = fixture(false);
        f.phase("reconnecting");
        f.phase("connected");
        f.phase("reconnecting");
        await tick(500);
        await tick(1000);
        expect(f.reactor).toHaveBeenCalledTimes(1);
        f.phase("connected");
        await tick(500);
        f.refresher.destroy();
        await tick(1000);
        expect(f.reactor).toHaveBeenCalledTimes(1);
        f.writableChanged(false);
        expect(f.room.dispatchMagixEvent).not.toHaveBeenCalled();
    });
});
