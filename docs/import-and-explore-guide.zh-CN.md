# 导入与探索页格式说明

本文档说明当前项目中探索库的本地缓存格式，以及点击探索页“导入”按钮时后台如何处理数据。

## 探索库当前结构

当前探索库固定落在 `backend/fixtures/explore-cache/`，使用 v2 单卡结构：

- `index.json`
- `cards/*.json`
- `images/*.webp`

其中：

- `index.json` 是轻量索引，只保存列表页和搜索所需字段
- `cards/*.json` 是单卡详情文件，一张角色卡或世界书对应一个 JSON
- `images/*.webp` 只保留大图缓存，不再区分缩略图和全图目录

## 每张卡当前保存的核心字段

单卡 JSON 至少包含这些字段：

- `uid`
- `source`
- `id`
- `type`
- `sourceLabel`
- `name`
- `cardName`
- `author`
- `description`
- `originalDescription`
- `cardSummary`
- `firstMessage`
- `personality`
- `scenario`
- `tags`
- `adult`
- `warnings`
- `license`
- `sourceUrl`
- `downloadUrl`
- `imageUrl`

索引文件会额外保存：

- `cardFile`
- `imageFile`

用于快速定位本地详情文件和图片缓存。

## 探索页角色卡规则

### 数据结构规则

探索页角色卡必须按“单卡 JSON + 轻量索引”维护：

- 每张卡一个 `cards/*.json`
- 列表页和搜索只读 `index.json`
- 详情页读取对应的单卡 JSON
- 图片只保留 `images/*.webp` 大图缓存

角色卡至少要保留以下信息：

- 名字：`name`
- 列表标题：`cardName`
- 图片地址：`imageUrl`
- 展示描述：`description`
- 原始描述底稿：`originalDescription`
- 摘要：`cardSummary`
- 导入标志符：`source + id + uid`
- 标签：`tags`
- 下载路径：`downloadUrl`
- 来源页地址：`sourceUrl`
- 唯一标识符：`uid`

除此之外，以下字段也必须继续保留，不能在展示文案改写时丢失：

- `type`
- `sourceLabel`
- `author`
- `firstMessage`
- `personality`
- `scenario`
- `adult`
- `warnings`
- `license`

### 展示文案规则

探索页前端只展示重写后的 `description` 和 `cardSummary`。

本轮约定里：

- 只改展示层文案
- 不直接改导入用原卡文本
- `originalDescription` 始终保留原始来源文本
- `firstMessage` 不并入 `description`
- 详情页不单独展示开场白

`description` 必须使用统一结构：

1. 标题 `## 名字`
2. 如果能稳定提取则保留 `**种类：**`
3. 如果能稳定提取则保留 `**定位：**`
4. 章节严格按以下顺序输出，缺失即跳过

- `### 核心身份`
- `### 身体尺寸`
- `### 外貌描述`
- `### 性格特征`
- `### 背景故事`
- `### 提示信息`

### Markdown 规则

描述文本必须能被 Markdown 和内联 HTML 一起渲染，且在入库前做规范化：

- 修复 `# # #`、`# #` 这类断裂标题
- 允许原文中保留必要的 HTML
- 不保留旧结构章节名
- 不把整张卡压成一整行长文本

必须避免的旧章节名：

- `描述与背景`
- `世界观设定`
- `使用感受`

### 中文重写规则

探索页展示文案统一采用“忠实重排 + 自然中文翻译”：

- 全部正文改成自然中文
- 保留必要专有名词、人名、作品名、设定名
- 不保留大段英文原文
- 不重复同一信息
- 同一信息只放进一个最合适的章节
- `身体尺寸` 可以用列表
- 其他章节优先用适合阅读的短段落

### 禁止项

以下内容不允许出现在探索页 `description` 中：

- `{{user}}`
- `{{char}}`
- 开场白正文
- 对话起手段落
- 舞台指令式动作文本
- 大段英文正文
- 旧结构标题

18+ 卡的规则单独说明如下：

- 只做中文化和结构统一
- 保留原有成人表达强度
- 不做净化
- 不额外降级标签或警告字段

### 标签规则

标签沿用现有导入与归档逻辑，但探索页卡面必须满足：

- 标签保留在 `tags`
- `18+` 内容保留成人标签
- 同人作品必须带同人标签
- 同人作品必须补作品名标签
- 展示文案改写不能影响标签结果

### 摘要规则

`cardSummary` 必须从重写后的 `description` 重新计算：

- 摘要应为中文
- 摘要服务于列表页预览
- 摘要不能回退成旧英文正文
- 摘要不能泄漏开场白或模板占位符

## 探索页角色卡维护流程

### 新增或迁移角色卡

新增或迁移探索页卡片时，按下面顺序处理：

1. 写入单卡 JSON
2. 下载并缓存大图到 `images/*.webp`
3. 生成符合规则的 `description`
4. 由 `description` 重算 `cardSummary`
5. 重建 `index.json`

### 批量重写展示文案

当前不再保留独立的“展示文案重写”脚本入口。探索页展示层由后端统一归一化生成，流程如下：

1. 读取 `cards/*.json`
2. 由后端共享规则生成 `description`、`cardSummary`、`name`、`cardName`
3. 重建 `index.json`

统一规则仍然保持以下字段不被展示层改写：

- `originalDescription`
- `personality`
- `scenario`
- `firstMessage`
- `tags`
- `downloadUrl`
- `sourceUrl`
- `uid`
- 导入相关标识字段

## 验收标准

### 数据级验收

至少检查以下项目：

- `cards/*.json` 数量正确
- `index.json` 中条目数量一致
- 每张卡的 `description` 是合法 Markdown 文本
- `description` 不含旧章节名
- `description` 不含 `{{user}}`、`{{char}}`
- `description` 不含开场白泄漏
- `description` 不含长段英文正文
- `cardSummary` 为中文，并已从新描述重算

### 前端验收

探索页以前端实际截图为准，至少确认：

- 列表摘要已切换到中文
- 详情页只显示重写后的卡面描述
- 不出现独立开场白区块
- 图片可以正常加载
- 桌面端无横向溢出
- 移动端无横向溢出

## 图片缓存规则

当前探索缓存里的 `images/*.webp` 只是探索页展示图，不是完整角色卡本体。

也就是说：

- 探索页展示依赖本地 `webp`
- 完整导入优先依赖 `downloadUrl`
- 如果 `downloadUrl` 不可用，才退回本地结构化文本导入

## 点击探索页“导入”时的处理顺序

当前点击“导入”按钮时，后台按下面顺序处理：

1. 从本地 `index.json + cards/*.json` 读取条目
2. 优先尝试使用该条目的 `downloadUrl` 拉取完整原卡
3. 如果完整原卡下载失败，则退回本地结构化卡面数据导入
4. 如果有可用图片，则把头像图保存到本地 `uploads/`
5. 最终生成角色或世界书记录并写入用户数据目录

这意味着当前探索库是“本地索引 + 远程导入地址优先”的模型，不再依赖旧的 `manifest.json` 内嵌完整导入载荷。
