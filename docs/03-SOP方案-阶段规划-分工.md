# 项目 SOP 方案 / 阶段规划 / 总决策点 / AI 员工分工

> 依据全局规则「新任务启动规则」：偷师学艺（docs/01）+ RE 逆向（docs/02）已完成，本文档是动工前的方案存档。
> 项目：中文题干 + 英文句子生成器（带固定音效/停顿/男女声双读，可选本地 TTS）。

## 一、SOP 标准操作流程（每次生成音频前）
1. **输入**：准备文本（可含 `#` 一级标题、`[男声]`/`[女声]` 强制音色标记、英文句子/段落）。
2. **生成题干**：`npx ts-node src/cli.ts generate <input.txt> [output.txt]`，得到"中文题干 + 英文句子 + 男声行/女声行 + 音效线索"。
3. **生成时间线**：`npx ts-node src/cli.ts timeline <input.txt>`，得到含停顿/音效的音频时间线。
4. **生成 TTS 脚本**：`npx ts-node src/cli.ts tts <input.txt>`，得到可直接喂给 TTS 引擎的文本。
5. **（可选）音频渲染**：接本地 TTS 引擎，按 JSON/脚本渲染 wav/mp3，并拼接音效1/2、停顿、叮咚。
6. **验收**：检查标题前音效1、题干后停顿5秒+叮咚、男女声间停顿2秒、结尾音效2 是否齐全；音色强制是否生效。

## 二、阶段规划
| 阶段 | 目标 | 交付物 | 状态 |
|---|---|---|---|
| P0 方案 | 偷师学艺 + RE 逆向 + SOP/规划/分工 | docs/01、02、03 | ✅ 完成 |
| P1 核心 | 题干生成 + 结构化输出（JSON/文本） | src/extract、question、cli | ✅ 基本完成 |
| P2 音频线索 | 固定音效1/2、停顿5秒、叮咚、男女声2秒、音色强制 | src/question(audioCues)、src/audio(timeline) | ✅ 基本完成 |
| P3 前端 | 网页工具实时渲染 + 浏览器 TTS 试听 | public/index.html | ✅ 完成 |
| P4 示例 | 示例输入/输出 | sample-input.txt、output-*.txt | ✅ 完成 |
| P5 edge-tts 真音频 | 男/女双读 + 音效/停顿拼接渲染 | src/tts.ts、cli audio 命令 | ⚠️ 代码完成；当前网络 edge-tts 持续 403，仅标题占位产出，语音段跳过并记录 manifest.skipped |

## 三、总决策点（需人工拍板）
1. 题干生成用规则还是 LLM？——首版规则，LLM 列后续。
2. 是否首版接本地 TTS？——首版不接；edge-tts 已接入但受网络 403 限制。
3. 音效1/音效2 的具体 wav 素材由谁提供？——待用户提供（当前标题占位用空 mp3）。
4. 结尾"固定音效2"触发位置？——全文结尾。
5. **edge-tts 网络 403 的应对**：换网络环境 / 换 TTS 引擎（piper 本地离线）/ 仅交付文本级 MVP。需确认。

## 四、AI 员工 / Bot 协调分工
| Bot | 职责 | 写域 | 依赖 |
|---|---|---|---|
| Bot A 题干生成 | 维护 question.ts 题干规则、音色路由、音频线索 | src/question.ts、src/extract.ts | 无 |
| Bot B 音频/后处理 | 维护 audio.ts 时间线/TTS 脚本，后续接本地 TTS | src/audio.ts、src/cli.ts | Bot A 的类型契约 |
| Bot C 前端 | 维护 public/index.html 网页渲染 | public/ | Bot A/B 的输出契约 |
| Bot D 文档 | 维护 docs/ 方案、SOP、阶段、分工、变更 | docs/ | 全体 |
- 总决策点由人工拍板，Bot 在已决策范围内执行；高风险操作前先打快照，出问题可回滚。
- 各 Bot 写域互不重叠，避免冲突；跨域改动需 Bot D 更新文档 + 人工确认。

## 五、风险与不适用点
- PaddleSpeech 太重，不作为直接依赖。
- 本地 TTS 引擎包体大，首版不做。
- 题干规则法对长句/复杂句的"备选词"质量有限，LLM 增强可提升，列为后续。
