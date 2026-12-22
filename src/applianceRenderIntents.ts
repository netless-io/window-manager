export interface ApplianceRenderIntent {
    viewId: string;
    visible: boolean;
}

/** Local View visibility follows the window policy, rather than DOM geometry. */
export function computeApplianceRenderIntents(
    forceMaximized: boolean,
    maximized: boolean,
    minimized: boolean,
    focused: string | undefined,
    appIds: readonly string[]
): ApplianceRenderIntent[] {
    const restricted = forceMaximized && (maximized || minimized);
    const target =
        forceMaximized && maximized && !minimized && focused && appIds.includes(focused)
            ? focused
            : undefined;
    return [
        { viewId: "mainView", visible: !restricted || !target },
        ...appIds.map(viewId => ({ viewId, visible: !restricted || viewId === target })),
    ];
}
