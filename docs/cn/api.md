# API

## 目录
  - [静态方法](#static-methods)
    - [`mount`](#mount)
    - [`register`](#register)
    - [`registered`](#registered)
    - [`setContainer`](#set-container)
    - [`setCollectorContainer`](#set-collector-container)
  - [实例方法](#instance-methods)
    - [`addApp`](#addApp)
    - [`closeApp`](#closeApp)
    - [`focusApp`](#focusApp)
    - [`setMainViewSceneIndex`](#setMainViewSceneIndex)
    - [`setBoxState`](#setBoxState)
    - [`cleanCurrentScene`](#cleanCurrentScene)
    - [`redo`](#redo)
    - [`undo`](#undo)
    - [`copy`](#copy)
    - [`paste`](#paste)
    - [`delete`](#delete)
    - [`duplicate`](#duplicate)
    - [`insertText`](#insertText)
    - [`insertImage`](#insertImage)
    - [`completeImageUpload`](#completeImageUpload)
    - [`lockImage`](#lockImage)
    - [`lockImages`](#lockImages)
    - [`nextPage`](#nextPage)
    - [`prevPage`](#prevPage)
    - [`dispatchDocsEvent`](#dispatchDocsEvent)
    - [`getPageState`](#getPageState)
    - [`addPage`](#addPage)
    - [`removePage`](#removePage)
    - [`refresh`](#refresh)
    - [`setContainerSizeRatio`](#setContainerSizeRatio)
    - [`fitOriginSizeAndCamera`](#fitOriginSizeAndCamera)
  - [实例属性](#prototypes)
  - [事件回调](#events)

<br>

<h2 id="static-methods">静态方法</h2>

<h3 id="mount">WindowManager.mount</h3>

> 挂载 WindowManager

```typescript
const manager = await WindowManager.mount(
    room: room,
    container: document.getElementById("container")
    // 完整配置见下方
);
```

参数

| name                   | type                                    | default | desc                         |
| ---------------------- | --------------------------------------- | ------- | ---------------------------- |
| room                   | [require] Room                          |         | 房间实例                         |
| container              | [require] HTMLElement                   |         | 房间挂载容器                       |
| originSize             | [optional] Size                         |         | mainView 原始尺寸；正常运行时同一房间所有端必须一致 |
| pageScaleRange         | [optional] { minScale?: number; maxScale?: number } | | `dispatchDocsEvent("scalePage")` 的可选相对倍率范围；未配置的边界不施加业务限制 |
| containerSizeRatio     | [optional] number                       | 9 / 16  | 多窗口区域的高宽比，默认为 9 : 16         |
| chessboard             | [optional] boolean                      | true    | 多窗口区域以外的空间显示 PS 棋盘背景，默认 true |
| collectorContainer     | [optional] HTMLElement                  |         | 用于多窗口最小化图标挂载的 dom            |
| collectorStyles        | [optional] Partial{CSSStyleDeclaration} |         | 配置 collector 的样式             |
| overwriteStyles        | [optional] string                       |         | 用于覆盖窗口的样式                    |
| cursor                 | [optional] boolean                      | false   | 开启光标同步                       |
| disableCameraTransform | [optional] boolean                      |         | 禁用主白板的相机移动                   |
| prefersColorScheme     | [optional] string                       | light   | auto, light, dark            |
| debug                  | [optional] boolean                      | false   | 打印日志信息   
| applianceIcons         | [optional] {ApplianceNames, string}     |         | 配置光标使用的教具图片           ｜
| useBoxesStatus         | [optional] boolean                      | false   | 是否使用 boxesStatus 独立管理每个窗口；开启后 `forceMaximized` 无效，且只有此时 App 的 `forceTop`/`forceNormal` 生效 |
| lazySetupInMaximizedMode | [optional] boolean                    | false   | 强制最大化房间中仅按需 setup App；生效时 `useBoxesStatus` 按 false 处理 |
| appSetupMaxRetries     | [optional] number                       | 3       | lazy 模式下，每个 App setup 的等待重试次数。首次等待 10 秒，之后每轮翻倍：20、40、80 秒。0 表示仅等待首次 10 秒。整数 0–17，仅本端生效。 |
| maxCachedAppsInMaximizedMode | [optional] number                  | 4       | lazy LRU 的目标容量，不是全部 runtime/内存上限。已 setup 的 Slide 淘汰后保留并冻结/解冻；无 `teardown()` 的 App 保留 runtime 与记账，可使缓存软超限。进行中或已让出的 setup 不属于 ready 缓存。 |
| forceMaximized         | [optional] boolean                      | false   | 可写端建立房间级强制最大化策略；`useBoxesStatus=true` 时忽略且不写入房间 |

```typescript
const manager = await WindowManager.mount({
    room,
    container: document.getElementById("container")!,
    lazySetupInMaximizedMode: true,
    appSetupMaxRetries: 3,
});
```

`appSetupMaxRetries` 控制单个 App setup 未完成时的等待次数，Slide setup 包括首帧准备；默认首次 10 秒加 3 次重试（20、40、80 秒），累计等待窗口 150 秒。配置 4 次则再增加 160 秒；定时器遇到主线程阻塞时实际触发可能延后。每轮继续等待同一次 `app.setup()` Promise，避免重复创建 runtime；成功立即结束，明确抛错立即失败，App 销毁取消等待。重试期间不提前上报初始化失败，耗尽后走现有失败回调。eager 模式保持 10 秒诊断提示，不做超时失败。

该参数不控制网络入房、Appliance View Commit 或课件资源各自的重试。配置与房间数据不做同步，可以按平台设置；省略时继承动态配置 `windowManager.appSetupMaxRetries`，再省略使用默认值，显式 mount 参数优先。上限 17 由浏览器定时器的有符号 32 位范围推导，用于阻止翻倍后溢出，不建议配置长时间等待。

每次 setup 通过 `room.logger` 记录 `[WindowManager][app-setup]` JSON：`status`、`kind`、`appId`、`generation`、`lazy`、`retry`（0 为首次）、`maxRetries`、`timeoutMs`（当前窗口）、`startedAt`、`elapsedMs`（自 setup 开始的累计耗时）、`userAgent`。`retry` 记录下一窗口与 `previousTimeoutMs`；重试和最终 `timeout` 的 `deadlineOverrunMs` 表示上一窗口定时器执行的延迟。用 `status=success` 的累计耗时计算成功 P95，`timeout`、`error`、`aborted`、`late-success` 单独统计；eager 的 `pending` 只表示等待提示。`late-success` 含 `canTeardown`，不支持顶层 teardown 的 App 不能记为已清理。

> 旧房间只有完整 `mainViewSize/mainViewCamera` 时，首次通过可写端配置 `originSize`，WindowManager
> 会在创建 MainView 前原子初始化 origin pair、active pair 和坐标版本，并将
> `mainViewSize/mainViewCamera` 重置为新的 origin pair。只读端不能完成该同步初始化，完整版本 2
> contract 建立前 mount 会失败。
>
> 房间已有完整版本 2 origin contract 且本次可写 mount 显式传入不同 `originSize` 时，
> WindowManager 会在创建 MainView 前原子重置 origin pair、active pair 和坐标版本。该重置会同步到
> 房间，并使 MainView 立即按新基准计算本地 camera scale。只读端不能发起重置，配置不一致时 mount
> 会失败。已有版本 2 contract 与 mount `originSize` 相同时保留当前 active pair。Slide、Presentation
> 的 `originSize` 仍由 `addApp()` attributes 独立配置，不受此行为影响。

<h3 id="register">WindowManager.register</h3>

> 注册 `APP` 到 `WindowManager`

```typescript
WindowManager.register({
    kind: "helloWorld",
    src: NetlessApp,
    appOptions: () => "appOptions",
    addHooks: (emitter) => {
         emitter.on("created", result => {
            console.log("HelloWordResult", result);
        });
        emitter.on("focus", result => {
            console.log("HelloWorld focus", result);
        })
        emitter.on("destroy", result => {
            console.log("HelloWorld destroy", result);
        })
    }
})
```

<br>

<h3 id="registered">WindowManager.registered</h3>

> 获取已经注册过的 `App`

```ts
WindowManager.registered
```

<br>

<h3 id="set-container">setContainer</h3>

> 设置白板挂载容器

```typescript
WindowManager.setContainer(document.getElementById("container"));
```

<h3 id="set-container">setCollectorContainer</h3>

> 设置 `Collector` 挂载的容器

```typescript
WindowManager.setCollectorContainer(document.getElementById("collector-container"));
```

<br>

<h2 id="instance-methods">实例方法</h2>

<h3 id="addApp">addApp</h3>

> 添加 `app` 至白板

```typescript
const appId = await manager.addApp({
    kind: "helloWorld"
    options: { // 可选配置
        scenePath: "/hello-world"
    }
})
```
具体参数请参考 `APP` 本身的要求

`forceTop` 和 `forceNormal` 仅在当前 WindowManager 使用 `useBoxesStatus=true` 时生效；全局窗口状态和 lazy 模式会保留同步字段，但不将其应用到本地窗口。

`addApp()` 返回 `Promise<string | undefined>`。它先写入 App 属性并创建 Box。仍是最新焦点目标时，等 setup 成功、失败或超时结算，再等房间 focus、Box 焦点和 zIndex 提交后返回 appId。setup 错误只记日志。pending 被替换或最小化时创建的 App 返回已创建的 appId，不等待 setup；创建或必要的焦点提交失败时返回 `undefined`。

<h3 id="appContextCreateLogger">AppContext.createLogger</h3>

> App 内创建带 App 上下文的 Room/SLS logger。logger 随 App 销毁，错误日志立即上报，
> 高频 info 日志可按 event 名分别防抖。防抖时间默认 300ms，小于 300ms 的配置按 300ms 处理。

```typescript
setup(context) {
    const logger = context.createLogger("camera", {
        debounceTime: 300,
        maxWaitTime: 2000,
    })

    logger.info("initialize", { camera: context.getView()?.camera })
    logger.debouncedInfo("moveCamera", { camera: context.getView()?.camera })

    try {
        // App 操作
    } catch (error) {
        logger.error("operation.failed", error)
        throw error
    }
}
```

WindowManager 内部日志和 App logger 统一进行安全序列化、敏感字段及 URL query
脱敏，并限制单条日志长度。`error()` 不进行防抖。App 的防抖 info 日志继续使用
300ms 默认/最小间隔，WindowManager 的 `attributes` 同步日志使用 500ms 尾部防抖间隔。
成功的 `unifiedPageStateChange` 诊断日志按目标分别使用 300ms 尾部防抖，事件回调本身仍即时触发。

<h3 id="closeApp">closeApp</h3>

> 关闭已经打开的 `APP`

```typescript
await manager.closeApp(appId)
```

关闭当前焦点 App 时，Promise 等待剩余最高 zIndex App 的焦点流程结算；关闭非焦点或仅 pending 的 App 不改变现有焦点。关闭最后一个 App 时清空焦点。

<h3 id="focusApp">focusApp</h3>

> 切换当前 `focus` 的 `app`, 并把此 `app` 置为最前

```typescript
const committed = await manager.focusApp(appId); // appId 必填 string；返回 Promise<boolean>
if (committed) await manager.dispatchDocsEvent("nextPage");
```

lazy 下只有 setup、焦点资源切换完成，且前台可见、非最小化时才返回 `true`。请求被取代、setup/通知失败、激活被挂起或 API 调用超过 10 秒返回 `false`，此时不能继续依赖它的分页。API 超时从调用开始计时，不取消 pending；目标之后仍可能显示。非 lazy 保持原有同步聚焦行为，已有 App 的调用立即 resolve `true`。

同步 focus、API、TeleBox 共用一个最新 pending。后台/最小化期间仍接收目标，两个条件恢复后重新处理；旧 setup 未完成且不足 10 秒继续等待，完成或已满 10 秒且有不同目标才推进。让出等待不等于强制停止第三方 JS 工作。仅符合条件的用户主动 TeleBox 切换允许兜底，API/同步焦点不自选替代课件。

Native completion/async 封装必须传递 `false` 为失败或异常，分页无需暴露 appId。两次 await 不构成事务，其他调用仍可能在两者之间切换焦点。

<h3 id="setMainViewSceneIndex">setMainViewSceneIndex</h3>

> 设置主白板的 `SceneIndex`

```ts
manager.setMainViewSceneIndex(1)
```

<h3 id="setBoxState">setBoxState</h3>

> 设置当前的 `boxState`

```ts
manager.setBoxState("normal") // boxState: normal | maximized | minimized
```

<h3 id="cleanCurrentScene">cleanCurrentScene</h3>

> 清除当前 focus 的 view 的笔迹

```ts
manager.cleanCurrentScene()
```

<h3 id="redo">redo</h3>

> 在当前 focus 的 view 上重做上一步操作

```ts
manager.redo()
```

<h3 id="undo">undo</h3>

> 在当前 focus 的 view 上撤消上一步操作

```ts
manager.undo()
```

<h3 id="nextPage">nextPage</h3>

> 切换主白板至下一页

```ts
const success = await manager.nextPage()
if (!success) {
    // 已经到了最后一页
}
```

<h3 id="prevPage">prevPage</h3>

> 切换主白板至上一页

```ts
const success = await manager.prevPage()
if (!success) {
    // 已经到了第一页
}
```

<h3 id="dispatchDocsEvent">dispatchDocsEvent</h3>

> 向 mainView、DocsViewer、Slide 或 Presentation 派发统一的翻页、动画步骤或缩放命令。

```ts
const result = await manager.dispatchDocsEvent("nextPage", { target: appId })
await manager.dispatchDocsEvent("jumpToPage", { target: appId, page: 3 })
await manager.dispatchDocsEvent("scalePage", { target: "mainView", scale: 1.5 })
```

`target` 可以是 `"mainView"` 或具体 appId。未传时优先使用当前 focused App，没有 focused
App 时回退到 mainView。`page` 使用 1-based 页码。`scale` 是相对适配尺寸的倍率，`1` 表示
适配尺寸；mainView 缩放通过 `manager.moveCamera` 生效。默认没有业务缩放范围；只有显式配置
`mount.pageScaleRange.minScale/maxScale` 时才检查边界，越界返回
`{ accepted: false, reason: "outOfRange", message }`，不会 clamp。DocsViewer 不支持
`scalePage`，固定返回 `{ accepted: false, reason: "eventNotSupported", message: "DocsViewer does not support scalePage" }`。

返回的 `Promise<DispatchDocsEventResult>` 表示命令是否被接受。拒绝时包含稳定的 `reason`
和可读 `message`。命令接受后的实际页码或相对倍率通过 `unifiedPageStateChange` 观察。

对支持输入模式切换的 Quill，`setEditorMode` 使用相同的目标规则。`mode` 必填，取
`"editor"` 或 `"annotation"`。

```ts
await manager.dispatchDocsEvent("setEditorMode", { target: quillAppId, mode: "annotation" })
await manager.dispatchDocsEvent("setEditorMode", { mode: "editor" })
```

`accepted: true` 表示目标 Quill 的本地输入模式已设置。批注模式需要白板 View 和写权限，
并使用当前白板教具。该命令的结果通过 Promise 返回，页码和缩放继续通过
`unifiedPageStateChange` 观察。

内置 Quill 1.0.2 还要求正文非空（`editor.getText().trim()` 非空）。空正文禁用批注
按钮，切入 annotation 时沿用现有 `commandFailed` 拒绝结果。本端或远端删空正文，
当前客户端实例自动回到编辑；重新输入只恢复按钮，不自动切回批注。返回 `editor`
不要求正文非空。自动输入模式变化不会通过 `unifiedPageStateChange` 发送页码/缩放事件。

省略 `target` 时使用房间共享焦点，同一房间打开多个 Quill 窗口时可传入具体 appId
以固定目标。宿主注册的 Quill 也可使用此命令，前提是实例提供输入模式切换。
缺少该能力的旧版实例返回 `eventNotSupported`。

<h3 id="getPageState">getPageState</h3>

> 查询 mainView、DocsViewer、Slide 或 Presentation 当前的统一页面状态。

```ts
const state = await manager.getPageState({ target: appId })
// { target, appId?, page, pageCount, scale? }
```

`page` 为 1-based，`pageCount` 为实际总页数。mainView、Slide、Presentation 额外返回相对
适配尺寸的实际 `scale`。

<h3 id="addPage">addPage</h3>

> 在主白板添加一页

```ts
manager.addPage() // 默认在最后添加一页
manager.addPage({ after: true }) // 在当前页后添加一页
manager.addPage({ scene: { name: "page2" } }) // 传入 page 信息
```

<h3 id="removePage">removePage</h3>

> 移除一页
> 当只剩一页时, 最后一页不允许被删除

```ts
const success = await manager.removePage() // 默认删除当前页
const success = await manager.removePage(1) // 可以删除指定 index
```

<h3 id="refresh">refresh</h3>

> 刷新 `manager` 的内部状态, 用于从其他房间 `copy` `attributes`

```ts
manager.refresh()
```

<h3 id="setContainerSizeRatio">setContainerSizeRatio</h3>

> 设置白板同步区域的宽高比

```ts
manager.setContainerSizeRatio(10 / 16)
```

<h3 id="fitOriginSizeAndCamera">fitOriginSizeAndCamera</h3>

> 将当前 mainView 的同步尺寸和 camera 恢复为 `mount({ originSize })` 建立的固定基准。
> 未配置 `originSize` 时不执行操作。

```ts
manager.fitOriginSizeAndCamera()
```

<br>

<h2 id="prototypes">实例属性</h2>

| name               | type    | default | desc                   |
| ------------------ | ------- | ------- | -----------------      |
| mainView           | View    |         | 主白板                  |
| mainViewSceneIndex | number  |         | 当前主白板的 SceneIndex  |
| mainViewScenesLength | number |        | mainView 的 scenes 长度 |
| boxState           | string  |         | 当前窗口状态             |
| darkMode           | boolean |         | 黑夜模式                 |
| prefersColorScheme | string  |         | 颜色主题                 |
| focused            | string |          | focus 的 app            |
| canRedoSteps       | number  |         | 当前 focus 的 view 可以重做的步数 |
| canRedoSteps       | number  |         | 当前 focus 的 view 可以撤销的步数 |
| sceneState         | SceneState |      | 兼容原本 SDK 的 sceneState 属性, 只对 mainView 生效 |
| pageState          | PageState |       | 组合 mainView 的 index 和 scenes 的修改 |

<br>

<h2 id="events">事件回调</h2>

```typescript
manager.emitter.on(events, listener)
```

| name                     | type           | default | desc                       |
| ------------------------ | -------------- | ------- | -------------------------- |
| mainViewModeChange       | ViewVisionMode |         |                            |
| mainViewSceneIndexChange | index: number  |         |                            |
| boxStateChange           | string         |         | normal,minimized,maximized |
| darkModeChange           | boolean        |         |                            |
| prefersColorSchemeChange | string         |         | auto,light,dark            |
| cameraStateChange        | CameraState    |         |                            |
| focusedChange            | string, undefined |     | 当前 focus 的 appId，主白板时为 undefined  |
| mainViewScenesLengthChange | number      |         | mainView scenes 添加或删除时触发 |
| canRedoStepsChange       | number         |         | 当前 focus 的 view 可重做步数改变 |
| canUndoStepsChange       | number         |         | 当前 focus 的 view 可撤销步数改变 |
| loadApp                  | LoadAppEvent   |         | 加载远程APP 事件                |
| ready                    | undefined      |         | 当所有 APP 创建完毕时触发      ｜
| sceneStateChange         | SceneState     |         | 当 sceneState 修改时触发     |
| pageStateChange          | PageState      |         | 当mainView 的页码变化的时候触发             ｜
| unifiedPageStateChange   | UnifiedPageStateChange |   | mainView、DocsViewer、Slide 或 Presentation 的实际页码或相对倍率状态 |
| fullscreenChange          | boolean      |          | 当全屏状态改变时触发          ｜
| appsChange                 | string[]    |         | 被打开的app列表改变时触发       |
| onAppSetup             | string      |         | 当 app 窗口被打开时触发     |
| onBoxesStatusChange          | Map<string, TeleBoxState> |         | 当窗口状态改变时触发,只有配置了useBoxesStatus时才会触发     |

```ts
type LoadAppEvent = {
    kind: string;
    status: "start" | "success" | "failed";
    reason?: string;
}
```

```ts
type PageState = {
    index: number;
    length: number;
}
```

```ts
type UnifiedPageStateChange = {
    target: "mainView" | "DocsViewer" | "Slide" | "Presentation";
    appId?: string;
    page: number;
    pageCount: number;
    scale?: number;
    status: "pending" | "success" | "failure";
    changeType?: "page" | "scale";
    mainView?: number;
    presentation?: number;
    view?: number;
    slide?: number;
    event?: DocsEvent;
    reason?: "commandFailed";
    message?: string;
}
```

```ts
type TeleBoxState = `${TELE_BOX_STATE}`;
declare enum TELE_BOX_STATE {
    Normal = "normal",
    Minimized = "minimized",
    Maximized = "maximized"
}
```
