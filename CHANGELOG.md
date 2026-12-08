## Unreleased

## 2.0.0-beta.2

- 将内置 `@netless/app-quill` 锁定至 `1.0.2`，修复命中隐含末尾换行后新笔迹整体左移的问题。
- 空正文时禁用 Quill 批注入口；统一 `setEditorMode(annotation)` 沿用现有 `commandFailed` 拒绝结果。正文被本端或远端删空时，Quill 自动返回编辑模式。
- 保持 `target` 可选、采用 focused 的规则和 `editor/annotation` 参数不变；补充空文本、只读与返回编辑的回归说明。

## 2.0.0-beta.1

- 新增 `dispatchDocsEvent("setEditorMode")`，用于切换当前客户端的 Quill 正文编辑与白板批注模式。
- 将内置 `@netless/app-quill` 锁定至 `1.0.1`。输入模式与白板教具独立切换。

## 2.0.0-beta.0

- 由 White SDK 3 的入房流程初始化 WindowManager，通过 room.windowManager 访问。
- 保留强制最大化和课件懒加载。多窗口可使用原白板或 Appliance。
- 内置 Quill 1.0.0、Plyr 0.2.14、Presentation 和 LittleBoard 0.0.5，移除内置 DocsViewer 与 MediaPlayer。

## 1.0.30 (2026-11-30)

- 修复远端关闭课件与重连期间的窗口恢复。跳过已删除的记录，清理残留窗口，并在焦点未变化时避免重复发布场景。
- 改进懒加载时的课件恢复和焦点切换。App setup 等待支持可配置的退避重试。
- 接入 WB-488 的 WindowManager 初始化事件，并转发兼容 Slide 组件的初始化结果。宿主 SDK 支持对应回调时可采集。

## 1.0.29 (2026-11-08)

- 将 white-web-sdk 的 peer/development 兼容范围调整为 `^2.16.60`，允许宿主统一选择已验证版本；WindowManager 继续从宿主导入 SDK，不内嵌 SDK。

## 1.0.28 (2026-11-05)

- 修复 Slide 含无限循环动画时，统一文档控制 API 因 `isAnimating` 持续为 true 而无法操作的问题。下一步、上一步、翻页、跳页和缩放允许在动画期间交给 Slide 处理，继续保留加载、权限及步进边界检查。

## 1.0.27 (2026-11-04)

- `WindowManager.preloadApps(kinds?)` 不提供默认 App；不传参数或传 `[]` 均不预热，必须显式传入列表。

## 1.0.26 (2026-11-04)

- 新增 `WindowManager.preloadApps(kinds?)`，只准备 App 类，不创建实例或调用 `setup`。默认选择 `Slide`、`Presentation`（Slide 需由宿主先注册），支持 `MediaPlayer`、`DocsViewer`；传 `[]` 跳过预加载。
- 并发预加载和实际 App 创建共享类加载；失败后允许重试，替换注册不会被旧加载失败清除。完整校验列表后才开始下载。
- 内置 Presentation 升级到 `0.1.14`；开发与 peer 依赖对齐 `white-web-sdk@2.16.61`。

## 1.0.25 (2026-10-10)
- 重新发布 1.0.24 的 Room 动态配置能力，沿用相同的运行时实现与依赖；包含动态参数合并、宿主参数优先级、覆盖诊断和 SDK 2.16.59 接入。

## 1.0.24 (2026-10-10)
- `WindowManager.mount()` 支持读取 `white-web-sdk` 挂载在 Room 上的动态配置，在原参数校验和初始化前合并 `windowManager` 分组；不另行请求 OSS。
- 宿主显式参数优先于动态配置，动态配置优先于带来源标记的 Bridge/Fastboard 内置值。普通对象递归合并，数组和运行时实例整体保留；缺少配置和回放保持原参数流程，Room/DOM 引用始终由本地提供。
- 增加本地参数覆盖诊断和动态配置回归测试，修复 SDK 测试替身缺少 `isRoom` 导出的问题。
- `white-web-sdk` peer 最低版本升级到 `^2.16.59`；example 更新到 SDK `2.16.59` 和 TeleBox `0.3.2`，支持按 region 配置 OSS 地址。

## 1.0.23 (2026-09-28)
- 新增 `forceMaximized`、`lazySetupInMaximizedMode` 与 `maxCachedAppsInMaximizedMode`，强制最大化时按焦点初始化 App，并按 LRU 管理缓存；缓存默认容量为 `4`。`useBoxesStatus=true` 时不启用强制最大化。
- 本地操作与远端同步共用最新 pending 焦点调度。缓存命中时复用 runtime；需要 setup 时等待成功、失败或超时结算，再提交有效目标的房间 focus、Box 焦点与 zIndex。旧 setup 的迟到结果不会覆盖新焦点。
- 初始化和重连时优先恢复共享 focus，缺失时选择最高 zIndex 的 Box；可写端同步恢复的焦点。同步端提交本地层级，不反复回写同一焦点。
- 已初始化的 Slide 在移出 LRU 或最小化后保留 runtime，由 App 焦点与运行活动状态管理资源；其他 App 继续按缓存策略 teardown。补齐最小化、后台与恢复时的资源状态协调。
- `focusApp()` 的成功结果以房间 focus、Box 焦点和 zIndex 提交为准；App setup 或焦点通知失败单独记录日志。`addApp()` 等待创建及适用的焦点流程并返回 `Promise<appId | undefined>`，移除 `addAppAndWaitForSetup()`。
- `closeApp()` 等待关闭及后继焦点交接，TeleBox 关闭按钮使用同一流程；连续关闭正在等待 setup 的后继 App 时，若当前共享焦点已失效，会继续选择剩余 App。
- 补齐 lazy setup、缓存、焦点、关闭和主画布切换的回归测试；升级 `@netless/telebox-insider` 到 `0.3.2`，升级内置 `@netless/app-presentation` 到 `0.1.13`。

## 1.0.22 (2026-09-13)
- 仅以房间 attributes 是否存在 `originSize` 判定 MainView 坐标模式，移除 `_mainViewCameraCoordinateVersion` 及旧迁移状态。
- `mount({ originSize })` 仅作为可写端初始化或覆盖房间配置的候选值；挂载完成后统一以房间 attributes 为运行时基准。
- 未显式传入 `originSize` 的客户端会读取房间已有配置；新的可写端显式传入不同配置时，房间内已挂载客户端会采用新值并重新计算 MainView camera。
- 移除只读端自动切换 `Freedom` 导致 MainView 停止同步的逻辑。
- 升级内置 `@netless/app-presentation` 到 `^0.1.12`，移除 Presentation 对 `_originSizeCoordinateVersion` 的依赖；开发依赖升级到 `white-web-sdk@^2.16.58`。
- `dispatchDocsEvent("scalePage")` 在 `mainView` 与 `Presentation` 上固定使用 `AnimationMode.Immediately`，不向 `DocsEventOptions` 暴露 `animationMode` 配置。

## 1.0.21 (2026-09-08)
- 新增统一文档控制 API `dispatchDocsEvent`、`getPageState` 和 `unifiedPageStateChange`，统一 MainView、DocsViewer、Slide 与 Presentation 的翻页、步进和相对缩放状态。
- 新增 `originSize` 主视图坐标契约及 `pageScaleRange`，在容器尺寸变化、重连和视图重新绑定时保持活动尺寸与相机状态，并支持恢复原始视角。
- 统一 App、主视图、容器和分页状态诊断日志，通过 Room logger 上报；全局最大化恢复时优先创建当前可见的焦点 App。
- 升级内置 `@netless/app-presentation` 到 `^0.1.11`，升级 example 的 `@netless/app-slide` 到 `^0.2.104`，并恢复从 npm 安装包解析两个 App。

## 1.0.20 (2026-08-24)
- 增加 App setup 超时与失败诊断日志，并在失败日志中记录 App 当前生命周期状态。
- 增加容器稳定后的最终状态日志，记录根容器、Playground、Sizer、Wrapper、Main View 与 TeleBox 尺寸及可见性信息。
- 容器状态采样使用 1 秒尾部防抖，只在布局稳定后读取一次诊断 DOM 状态并上报，避免增加 ResizeObserver 热路径负担和 SLS 日志压力。

## 1.0.19 (2026-08-17)
- 同步窗口最终布局尺寸到对应白板 View，并向 App 派发 `boxSizeChange` 事件。
- 升级 `white-web-sdk` peer/dev 依赖到 `^2.16.57`，优先使用公开的 `View.refreshSize` API。
- 增加窗口尺寸同步接入说明。

## 1.0.18 (2026-08-13)
- 增强初始化日志：记录重复 mount 校验结果以及 IndexedDB 打开开始、成功、失败和阻塞状态。
- 修复设置主视图聚焦场景失败时异常向外抛出的问题；失败时记录上下文并返回 `false`。

## 1.0.17(2026-07-15)
- 升级 `@netless/app-presentation` 到 `^0.1.10`，修复内置 Presentation 在 Whiteboard-bridge CJS 打包链路下的加载兼容问题。
- 升级 `white-web-sdk` peer/dev 依赖到 `^2.16.56`。
- 保持 DocsViewer、MediaPlayer 以及 fastboard normal/full 现有集成行为不变。

## 1.0.16(2026-07-15)
- 新增 `WindowManager.mount({ builtinAppOptions })`，支持在恢复已有窗口前配置内置 Presentation。
- 未传 `builtinAppOptions` 时保持原注册配置，不重复注册 App 或写入 IndexedDB。
- Presentation 内置默认配置移除 `reScaleOnPageChange`。

## 1.0.15(2026-07-13)
- `window-manager` 内部集成 `@netless/app-presentation`
- `MediaPlayer`、`Presentation`、`DocsViewer` 改成异步加载

## 1.0.14(2026-04-14)
- AppMediaPlayer 改成异步加载

## 1.0.13(2026-04-13)
- 修复 `scalePptToFit` 和 `setContainerSizeRatio` 混用时序问题.
- 修复 部分低端机无法监听到`mianview`的size的变化问题, 添加了 `forceSyncMainViewDivElement` workaround.
- 完善argus日志

## 1.0.12(2026-01-20)
- 修复: `closeApp` 内部无法通过`await`同步问题

## 1.0.11(2026-01-09)
- 升级 @netless/telebox-insider@0.3.0

## 1.0.10(2025-12-10)
- 修复: `onReconnected`的时候, boxStatus的值被设置成了 `normal`

## 1.0.9(2025-11-27)
- 修复: `appliancePlugin` 和 `RedoUndo` 的事件冲突问题

## 1.0.8(2025-10-22)

- 新增: `useBoxesStatus`,用于可以独立管理单个窗口状态,以及`forceTop`、`forceNormal`、`isDragContent`等窗口特殊属性
- 修复: `moveCamera`中间过程状态会有一次回退,导致内容闪动
- 修复: 白板回放过程中因课件获焦错误导致笔记显示在错误的视口中

## 1.0.6(2025-07-08)

- 新增 `ExtendPluginManager`, 用于扩展window-managerd内部插件管理

## 1.0.5(2025-06-12)

- 升级 @netless/telebox-insider@0.2.32
- 修复: `appManager.onCreated`的时候, 因setProxy异步导致`RedoUndo`初始化获取appProxy为空

## 1.0.4(2025-06-10)

- 升级 @netless/app-docs-viewer@0.2.19

## 1.0.3(2025-06-02)

- 升级 @telebox-insider@0.2.31

## 1.0.2(2025-05-20)

- 升级 @netless/app-media-player@0.1.4

## 1.0.1 (2025-05-18)

- 升级 @netless/app-media-player@0.1.3

## 1.0.0 (2024-12-02)
- 升级 @netless/app-docs-viewer@0.2.18

## 0.4.75 (2024-09-10)
- 升级 @netless/app-media-player@0.1.0-beta.9

## 0.4.74 (2024-09-02)

- 升级 @netless/app-media-player@0.1.0-beta.7

## 0.4.73 (2024-07-02)

- 新增: `setCursorUIDs([uid])` 可以限制只显示相关用户的光标，不传参数或传入空数组表示显示所有用户的光标
- 新增: `supportAppliancePlugin` 配置项，开启用于支持 `AppliancePlugin` 接入

## 0.4.72 (2024-04-03)

- 修复: `side-effect-manager` `0.1.6` 导致上一条功能出问题，锁版本到 `0.1.5`

## 0.4.71 (2024-04-03)

- 新增: `cursorOptions.style` 初始化参数和 `cursorStyle=` 方法，可以切换到另一种光标样式

  提示: 可以添加以下配置来隐藏远端光标上的用户名部分

  ```js
  overwriteStyles: ".netless-window-manager-cursor-name { display: none }"
  ```

## 0.4.70 (2024-03-28)

- 修复: 不再支持通过 `room.setScenePath()` 影响 App 内白板的场景

## 0.4.69 (2024-03-25)

- 增强: 允许从窗口右上角进行拖动
- 升级 app-media-player

## 0.4.68 (2024-02-01)

- 修复: `addApp({ src: "url" })` 不能工作的问题 (可以先调 register 解决)
- 修复: 并发初始化后一端的主白板视角不对的问题

## 0.4.67 (2024-01-26)

- 修复: 元素在 mount 时不在 DOM 上，或宽高为 0 时初始视角异常

## 0.4.66 (2023-12-12)

- 修复: 窗口最大化时加载已存在 scenePath 的 app 没有自动切换 focus 的问题
- 新增: `context.dispatchAppEvent(type, value?)` 发送 app 本地事件
- 新增: `onAppEvent(kind, listener)` 监听 app 本地事件
- 已知问题: `manager.version` 返回 0.4.66-beta.0，暂时没啥影响就不发新版了

## 0.4.65 (2023-12-08)

- 修复: SDK 内置光标在修改 isWritable 后消失的问题

## 0.4.64 (2023-12-07)

- 修复: SDK 内置光标在重连后消失的问题, 此修复需要 white-web-sdk >= 2.16.43 才能工作

## 0.4.63 (2023-11-22)

- 添加 `fullscreen` 初始化参数和 `setFullscreen()` 方法，该选项启用时会隐藏窗口标题栏（但是不会自动最大化）
- 添加 `fullscreenChange` 和 `appsChange` 事件

## 0.4.62 (2023-10-12)

- 升级 @netless/app-docs-viewer@0.2.16
  - 支持抓手工具
- 新增: `jumpPage` 切页方法

## 0.4.61 (2023-07-26)

- 新增: [Iframe Bridge](https://github.com/netless-io/netless-iframe-bridge) 兼容接口, 通过 `getIframeBridge().insert(options)` 来使用
- 修复: 复制粘贴元素位置不对的问题, 此修复需要 white-web-sdk >= 2.16.43 才能工作

## 0.4.60 (2023-07-21)

- 升级 @netless/app-docs-viewer@0.2.15
  - 修复 `scenes[0].name` 不为 `1` 时导出 PDF 功能异常

## 0.4.59 (2023-07-14)

- 升级 @netless/app-docs-viewer@0.2.14
- 缩短回放失败超时

## 0.4.58 (2023-06-06)

- 升级 @netless/app-docs-viewer@0.2.13

## 0.4.57 (2023-05-30)

- 升级 @netless/app-docs-viewer@0.2.12

## 0.4.56 (2023-05-10)

- 修复: 第一个用户的光标消失的问题

## 0.4.55 (2022-12-07)

- 修改导出文件名为 .mjs 和 .js

  Webpack 用户可能会因此报错，解决方法详见 [fastboard#20](https://github.com/netless-io/fastboard/issues/20)

## 0.4.54 (2022-11-30)

- 增强: 默认选择最新 session 作为当前用户

## 0.4.53 (2022-11-30)

- 修复: 本地 pencilEraser 光标没有正确消失

## 0.4.52 (2022-11-30)

- 增强: 触摸输入 pencilEraser 时显示本地光标

## 0.4.51 (2022-11-18)

- 增强: 导出 PDF 现在需要额外安装 jspdf 才能使用（优化打包体积）

## 0.4.50 (2022-11-16)

- 修复: 重连后 `pageStage.length` 没有刷新的问题
- 新增: docs viewer 增加导出 pdf 功能

## 0.4.49 (2022-10-13)

- 增强: 切换 `viewMode` 为 `follower` 总是同步远端的 `camera`

## 0.4.48 (2022-10-13)

- 修复: 切换 `viewMode` 为 `freedom` 后再切换回 `follower` 没有跟随的问题

## 0.4.47 (2022-10-13)

- 增强: 禁用光标功能时, 不再发送光标移动事件

## 0.4.46 (2022-10-11)

- 修复: `rectangle` `ellipse` `straight` 等教具 icon 同步显示错误的问题

## 0.4.45 (2022-09-19)

- 功能: 添加 `focusApp` 方法

## 0.4.44 (2022-09-15)

- 功能: 添加 `follower` 视角模式
- 功能: 添加 `pencilEraser` 同步光标

## 0.4.43 (2022-08-24)

- 修复: 当注册的 `app` 为 `esm` 时没有 `__esModule` 字段的问题

## 0.4.42 (2022-08-19)

- 修复: 修改 `containerSizeRatio` 后 `app` 的窗口没有更新

## 0.4.41 (2022-08-18)

- 修复: 升级 `@netless/telebox-insider@0.2.27` 修复 ppt 最大化时最小化重新进入再恢复的显示问题

## 0.4.40 (2022-08-12)

- 修复: 适配 `white-web-sdk@2.16.33` 的 `InvisiblePlugin` 类型
- 修复: 修复加载 `url` 的问题

## 0.4.39 (2022-08-11)

- 类型: `Register` 支持 `dynamic import`

## 0.4.38 (2022-08-11)

- 修复: `setContainerSizeRatio` 动态修改比例重复调用会缩小 `camera` 的问题

## 0.4.37 (2022-07-29)

- 修复: 只读用户 Slide 最小化状态下重新进入房间恢复正常无法恢复到正确的大小

## 0.4.36 (2022-07-29)

- 修复: Slide 最小化状态下重新进入房间恢复正常无法恢复到正确的大小

## 0.4.35 (2022-07-06)

- 优化: 降低发送鼠标移动事件的频率
- 修复: 在 `writable` 进行切换的时候 `mainView` 的 `disableCameraTransform` 丢失

## 0.4.34 (2022-06-29)

- 修复: 重连之后 `app` 没有正确创建的问题
- 修复: `app` 创建之后初始化宽高没有同步的问题

## 0.4.33 (2022-06-29)

- 修复: 多人同时调用 `WindowManager.mount` 有概率出现错误的问题
- 修复: 只读用户的重连刷新问题

## 0.4.32 (2022-06-10)

- 功能: `WindowManager.mount` 添加 `applianceIcons` 选项配置光标使用的图片

## 0.4.31 (2022-06-09)

- 修复: `bindContainer` 在回放模式下直接抛出错误的问题

## 0.4.30 (2022-06-08)

- 重构: removePage 在 resolve 之后可以立即查询到正确的状态
- 修复: 重连后 app 创建错误

## 0.4.28-0.4.29 (2022-06-08)

- 修复: `removePage` 可以删除最后一页的问题
- 重构: `removePage` `index` 参数变为可选，默认删除当前页

## 0.4.27 (2022-06-07)

- 添加 `removePage` API
- `storage` 仅在第一次时设置默认状态
- `bindContainer` 在 `room` 非 `Connected` 状态下调用会直接抛出错误

## 0.4.26

1. 修复 `app` 中 `pageStateChange` 事件被多次触发的问题
2. 修复重连之后 `mainView` 显示错误的内容的问题

## 0.4.25

1. 添加 `setContainerSizeRatio` 方法, 用于初始化后更新 `containerSizeRatio`

## 0.4.24

1. `package.json` `main` 指定为 `cjs` 格式

## 0.4.23

1. 修复可写进入立即切换成只读造成初始化 camera 失败的问题

## 0.4.22

1. 修复只读端先加入时视角跟随失败的问题

## 0.4.21

1. 添加 `manager.refresh()` 方法用于从其他房间 `copy` `attributes`
## 0.4.20

1. 导出 Page 相关类型

## 0.4.19

1. 升级 @netless/app-docs-viewer@0.2.9

## 0.4.18

1. 修复设置 viewMode freedom 时, 不能 focus 到主白板的问题

## 0.4.17

1. 修复 safari 浏览器下 removeScenes 为 "/" 没有清理完成完成时可以 addApp

## 0.4.16

1. 修复 removeScenes 为 "/" 没有清理完成完成时 addApp 造成的状态错误

## 0.4.15

1. 修复 removeScenes 为 "/" 时,  切换主白板和 app focus 失效的问题

## 0.4.14

1. 修复 removeScenes 为 "/" 时， 同步端笔迹依旧存在的问题

## 0.4.13

1. 在只读状态时可以切换 `viewMode`

## 0.4.12

1. 升级 `@netless/telebox-insider` 到 `0.2.26`
2. 修复回放时 `seek` app 状态错误的问题

## 0.4.11

1. 升级 `@netless/app-docs-viewer` 到 `0.2.8`
2. 同步注册的 url 的 src 到远端
3. 添加 `pageState` 和 `pageStateChange` 事件
4. 修复 manager 设置初始化 scenePath 错误的问题
5. 添加 `containerSizeRatio` 到 `manager` 实例

## 0.3.27

1. 修复在同时调用多次 `addApp`  时, 先添加的课件不显示的问题

## 0.4.10

1. 修复 `PublicEvent` 类型没有导出的问题

## 0.3.26

1. 修复多次调用 `setWritable` 和 `setReadonly` 导致的状态错误

## 0.4.9

1. 添加 `sceneState` 属性和 `sceneStateChange` 事件
2. 修复刷新后 `dynamic DocsViewer` 页数会切换错误的问题

## 0.4.8

1. 升级 `@netless/telebox-insider` 至 `0.2.25`
2. 修复关闭 app 时可能因为 app 报错导致关闭失败的问题

## 0.4.7

1. 修改 `addPage` 接口

## 0.4.6

1. 升级 `@netless/telebox-insider` 至 `0.2.24`
2. 内置 `video.js` 的 css, 使用视频插件时不再需要手动引入
3. 添加 `addPage` `nextPage` `prevPage`

## 0.4.5
1. 修复 manager 的 `insertText` `insertImage` `completeImageUpload` `lockImage` `lockImages` 没有代理到 `room` 的问题
2. 升级 `@netless/telebox-insider` 至 `0.2.23`
3. 优化双指缩放时光标的位置

## 0.4.4

1. 代理 `room` 的 `insertText` `insertImage` `completeImageUpload` `lockImage` `lockImages` 方法
2. 修复回放时 view didRelease 的报错问题

## 0.4.3

1. 代理 `room` 的 `delete` `copy` `paste` `duplicate` 方法

## 0.4.1

1. 添加 `loadApp` 事件

## 0.4.0

### 功能
1. 在不同窗口中书写不再需要点击窗口进行切换
2. 实现了激光笔教具
3. 添加 `bindContainer` 接口，`mount` 时 `container` 参数不再是必选
4. 添加 `bindCollector` 接口
5. 关闭 `App` 会移除相关的 `Scenes`
6. 添加 `ScenePath` 相同的 `App` 会把这个 `App` 置为最上层
7. `manager.moveCamera` 和 `manager.moveCameraToContain` 会同步到所有端
8. 代理 `room.redo()` `room.undo()` `room.canRedoSteps` `room.canUndoSteps` 以及添加 `canRedoStepsChange` `canUndoStepsChange` 事件
9. 添加 `mainViewScenesLength` 属性和 `mainViewScenesLengthChange` 事件
10. 添加 `manager.cleanCurrentScene()` 方法自动清除当前 `focus` 白板的笔迹

### BreakChange
1. 移除 `WindowManager.mount` 的多参数类型


## 0.3.25

1. 修复创建 APP 之后没有设置默认 `zIndex` 的问题

## 0.3.24

1. 修复重连之后光标不见的问题(注意: 新的光标同步方式会跟 0.3.24 之前的版本不兼容)
2. 修改打包方式, 内部依赖会默认打包
3. 确保重复 mount 之后 `WindowManger` 内部状态正确

## 0.3.23

1. 修复 ios 上 `boxState` 没有正确回调的问题
2. 添加了 `setBoxState` `setMaximized` `setMinimized` 接口

## 0.3.22

1. 升级 `@netless/app-docs-viewer` 优化移动端显存占用
2. 升级 `@netless/telebox-insider` 优化移动端显存占用

## 0.3.19-0.3.21

1. 更新 `@netless/app-docs-viewer`
2. 修复 box `zIndex` 同步的问题

## 0.3.18

1. 修复最小化时刷新页面 box 位置错误的问题

## 0.3.17

1. 同步 box 的 `z-index` 以保持顺序
2. 更新 `telebox-insider` 使用新的 `focus` 和 `blur` api 以保持状态的正确
3. 更新 `@netless/app-docs-viewer@0.1.26` 减少滚动同步频率
4. 修复最小化时没有清理 `focus` 状态的问题
