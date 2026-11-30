import type { WindowManager } from "@netless/window-manager";

export const COURSEWARE_REPRO_ROOM = "f41274b0cb9211f1961971bd8af868a8";
export const COURSEWARE_REPRO_STYLES =
    '.telebox-collector{display:none !important;}' +
    '.vjs-p .player-controller{display:none !important;}' +
    '.netless-app-slide-wb-view {clip-path: none !important;}' +
    '.netless-app-slide-content [data-resizable-scroll="true"] ~ .scroll-bar { display: none !important;}' +
    '.netless-app-slide-content [data-resizable-scroll="true"] { width: 100% !important; height: 100% !important;}' +
    '.telebox-box.telebox-blur.telebox-maximized .netless-app-presentation-content img { display: none !important; }' +
    '.netless-app-presentation-content:not(.netless-app-presentation-preview-active) > .netless-app-presentation-preview { display: none !important; }' +
    '.netless-app-presentation-content img[alt="background"][src$=".gif" i], ' +
    '.netless-app-presentation-content img[alt="background"][src*=".gif?" i], ' +
    '.netless-app-presentation-content img[alt="background"][src*=".gif#" i] { transform: translateZ(0) !important; will-change: transform; }';

// Same nine resources as the customer recording. PDF pages 8–10 were completed
// from pageCount=10 telemetry and verified numbered PNG resources.
const courseware = [
    {
        "sourceAppId": "Slide-4b55c77a",
        "kind": "Slide",
        "options": {
            "scenePath": "/ppt/1f5369d6-aa4e-4018-96dc-655876b97d2b",
            "title": "Python高阶科特课W16启航直播-改.pptx"
        },
        "attributes": {
            "taskId": "3075dffd515141d4aa5c01cf67742508",
            "url": "https://dev-common-classroom.educdn.cn/shengwang/test_live_classroom/dynamicConvert",
            "originSize": {
                "width": 1280,
                "height": 720
            }
        }
    },
    {
        "sourceAppId": "Presentation-ab6cce8f",
        "kind": "Presentation",
        "options": {
            "scenePath": "/docs/aa1a97a6-21bc-4cbd-8982-52e8c8edd6b9",
            "title": "测试doc.docx",
            "scenes": [
                {
                    "name": "1",
                    "ppt": {
                        "src": "https://dev-common-classroom.educdn.cn/shengwang/test_live_classroom/staticConvert/c64ee9f5f8da490bbc44a6f2c16b9128/1.png",
                        "width": 993,
                        "height": 1404
                    }
                }
            ]
        },
        "attributes": {
            "originSize": {
                "width": 1280,
                "height": 720
            }
        }
    },
    {
        "sourceAppId": "Slide-203aefd1",
        "kind": "Slide",
        "options": {
            "scenePath": "/ppt/4324389a-ed91-4155-8663-219b2f09f7a5",
            "title": "直播系统学生端功能培训 9-1.pptx"
        },
        "attributes": {
            "taskId": "af0e7e14c7c445739bd57688f38bc7d0",
            "url": "https://dev-common-classroom.educdn.cn/shengwang/test_live_classroom/dynamicConvert",
            "originSize": {
                "width": 1280,
                "height": 720
            }
        }
    },
    {
        "sourceAppId": "Presentation-1531c836",
        "kind": "Presentation",
        "options": {
            "scenePath": "/image/b15e470b-1c89-48d7-ac34-98f85b5409e6",
            "title": "GIF1.gif",
            "scenes": [
                {
                    "name": "1",
                    "ppt": {
                        "src": "https://dev-cdn-common.educdn.cn/dev/1025/courseware/1787881725954.GIF1.gif",
                        "width": 1920,
                        "height": 1080
                    }
                }
            ]
        },
        "attributes": {
            "originSize": {
                "width": 1280,
                "height": 720
            }
        }
    },
    {
        "sourceAppId": "Slide-81731c4b",
        "kind": "Slide",
        "options": {
            "scenePath": "/ppt/72efe097-8ba5-4d4f-aad2-54611a1b359a",
            "title": "小火箭直播创赛营-学生版.pptx"
        },
        "attributes": {
            "taskId": "ca03f5d159ab4d0ca377f129f1efd363",
            "url": "https://dev-common-classroom.educdn.cn/shengwang/test_live_classroom/dynamicConvert",
            "originSize": {
                "width": 1280,
                "height": 720
            }
        }
    },
    {
        "sourceAppId": "Presentation-2bc5ac6a",
        "kind": "Presentation",
        "options": {
            "scenePath": "/image/84be23e9-6eda-4341-99f4-c155991f544f",
            "title": "40F6843F-4BC0-40D4-8947-2BDB8EF7B74E.gif",
            "scenes": [
                {
                    "name": "1",
                    "ppt": {
                        "src": "https://dev-cdn-common.educdn.cn/dev/1025/courseware/1787626914314.40F6843F-4BC0-40D4-8947-2BDB8EF7B74E.gif",
                        "width": 800,
                        "height": 498
                    }
                }
            ]
        },
        "attributes": {
            "originSize": {
                "width": 1280,
                "height": 720
            }
        }
    },
    {
        "sourceAppId": "Presentation-ddcff11c",
        "kind": "Presentation",
        "options": {
            "scenePath": "/image/090c4603-e53d-4dc7-b41a-a690c0c4508d",
            "title": "tapd_48699533_1784689470_669.jpg",
            "scenes": [
                {
                    "name": "1",
                    "ppt": {
                        "src": "https://dev-cdn-common.educdn.cn/dev/1025/courseware/tapd_48699533_1784689470_669.jpg",
                        "width": 700,
                        "height": 394
                    }
                }
            ]
        },
        "attributes": {
            "originSize": {
                "width": 1280,
                "height": 720
            }
        }
    },
    {
        "sourceAppId": "Presentation-1b2ec13a",
        "kind": "Presentation",
        "options": {
            "scenePath": "/docs/98e84350-d605-44c7-937e-07644c50a243",
            "title": "【自研直播V3.0】直播间授权功能 9-1.pdf",
            "scenes": [
                {
                    "name": "1",
                    "ppt": {
                        "src": "https://dev-common-classroom.educdn.cn/shengwang/test_live_classroom/staticConvert/3b2dccc0337447e6a3e2fd34d43e0bf6/1.png",
                        "width": 993,
                        "height": 1403
                    }
                },
                {
                    "name": "2",
                    "ppt": {
                        "src": "https://dev-common-classroom.educdn.cn/shengwang/test_live_classroom/staticConvert/3b2dccc0337447e6a3e2fd34d43e0bf6/2.png",
                        "width": 993,
                        "height": 1403
                    }
                },
                {
                    "name": "3",
                    "ppt": {
                        "src": "https://dev-common-classroom.educdn.cn/shengwang/test_live_classroom/staticConvert/3b2dccc0337447e6a3e2fd34d43e0bf6/3.png",
                        "width": 993,
                        "height": 1403
                    }
                },
                {
                    "name": "4",
                    "ppt": {
                        "src": "https://dev-common-classroom.educdn.cn/shengwang/test_live_classroom/staticConvert/3b2dccc0337447e6a3e2fd34d43e0bf6/4.png",
                        "width": 993,
                        "height": 1403
                    }
                },
                {
                    "name": "5",
                    "ppt": {
                        "src": "https://dev-common-classroom.educdn.cn/shengwang/test_live_classroom/staticConvert/3b2dccc0337447e6a3e2fd34d43e0bf6/5.png",
                        "width": 993,
                        "height": 1403
                    }
                },
                {
                    "name": "6",
                    "ppt": {
                        "src": "https://dev-common-classroom.educdn.cn/shengwang/test_live_classroom/staticConvert/3b2dccc0337447e6a3e2fd34d43e0bf6/6.png",
                        "width": 993,
                        "height": 1403
                    }
                },
                {
                    "name": "7",
                    "ppt": {
                        "src": "https://dev-common-classroom.educdn.cn/shengwang/test_live_classroom/staticConvert/3b2dccc0337447e6a3e2fd34d43e0bf6/7.png",
                        "width": 993,
                        "height": 1403
                    }
                },
                {
                    "name": "8",
                    "ppt": {
                        "src": "https://dev-common-classroom.educdn.cn/shengwang/test_live_classroom/staticConvert/3b2dccc0337447e6a3e2fd34d43e0bf6/8.png",
                        "width": 993,
                        "height": 1403
                    }
                },
                {
                    "name": "9",
                    "ppt": {
                        "src": "https://dev-common-classroom.educdn.cn/shengwang/test_live_classroom/staticConvert/3b2dccc0337447e6a3e2fd34d43e0bf6/9.png",
                        "width": 993,
                        "height": 1403
                    }
                },
                {
                    "name": "10",
                    "ppt": {
                        "src": "https://dev-common-classroom.educdn.cn/shengwang/test_live_classroom/staticConvert/3b2dccc0337447e6a3e2fd34d43e0bf6/10.png",
                        "width": 993,
                        "height": 1403
                    }
                }
            ]
        },
        "attributes": {
            "originSize": {
                "width": 1280,
                "height": 720
            }
        }
    },
    {
        "sourceAppId": "Slide-b8d8c36a",
        "kind": "Slide",
        "options": {
            "scenePath": "/ppt/f94ad250-9c3e-44bd-9a40-a623c187b2d1",
            "title": "鸿蒙编程语言（ArkTS）深度解析.pptx"
        },
        "attributes": {
            "taskId": "a5f06780e60f4f61bd444d35f60009c8",
            "url": "https://dev-common-classroom.educdn.cn/shengwang/test_live_classroom/dynamicConvert",
            "originSize": {
                "width": 1280,
                "height": 720
            }
        }
    }
];

export async function importReproCourseware(manager: WindowManager, roomUuid: string) {
    if (roomUuid !== COURSEWARE_REPRO_ROOM) throw new Error("复现课件只能导入指定测试房间");
    const result: Array<{ appId: string; kind: string; title: string; scenePath: string; reused: boolean }> = [];
    for (const item of courseware) {
        const scenePath = `/repro_b0365d70/${item.sourceAppId}`;
        // Lazy mode restores only the focused/cached AppProxy instances. The
        // synchronized app descriptors also include windows that have no proxy.
        const existing = Object.entries(manager.apps || {}).find(([, app]) => app.options?.scenePath === scenePath);
        if (existing && existing[1].kind !== item.kind) throw new Error(`复现目录类型不一致: ${scenePath}`);
        const appId = existing?.[0] || await manager.addApp({
            kind: item.kind,
            options: { ...item.options, scenePath },
            attributes: item.attributes,
        });
        if (!appId) throw new Error(`复现课件创建失败: ${item.options.title}`);
        result.push({ appId, kind: item.kind, title: item.options.title, scenePath, reused: Boolean(existing) });
    }
    console.table(result);
    if (new URLSearchParams(location.search).get("gifExperiment") === "1") {
        document.getElementById("gif-experiment-controls")?.remove();
        const panel = document.createElement("div");
        panel.id = "gif-experiment-controls";
        Object.assign(panel.style, { position: "fixed", bottom: "0", left: "0", zIndex: "999999", background: "white", maxWidth: "70vw", padding: "4px" });
        const output = document.createElement("div");
        let generation = 0;
        const presentations = result.filter(item => item.kind === "Presentation");
        const focus = async (item: typeof result[number]) => {
            const ok = await manager.focusApp(item.appId);
            output.textContent = `${Date.now()} ${item.title}: focus=${ok}`;
            console.log("[GifExperimentControl]", output.textContent);
        };
        for (const item of presentations) {
            const button = document.createElement("button");
            button.textContent = `实验切换 ${item.title}`;
            button.onclick = () => { generation++; void focus(item); };
            panel.appendChild(button);
        }
        const stress = document.createElement("button");
        stress.textContent = "实验：缓存命中与淘汰混合5轮";
        stress.onclick = async () => {
            const run = ++generation;
            const sequence = [...presentations.slice(0, 4), presentations[1], presentations[2], presentations[4], presentations[1], presentations[2]];
            for (let round = 0; round < 5 && generation === run; round++) {
                for (const item of sequence) {
                    if (generation !== run) return;
                    await focus(item);
                    await new Promise(resolve => setTimeout(resolve, 2500));
                }
            }
            if (generation === run) await focus(presentations.find(item => item.title.includes("40F6843F"))!);
        };
        panel.appendChild(stress);
        const stop = document.createElement("button");
        stop.textContent = "实验：停止循环";
        stop.onclick = () => { generation++; output.textContent = "循环已停止"; };
        panel.append(stop, output);
        document.body.appendChild(panel);
    }
    return result;
}
