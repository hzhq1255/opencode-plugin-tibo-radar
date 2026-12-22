# omo-tibo-radar

OpenCode V2 TUI 插件：在 session sidebar 展示 codexradar.com 的 Tibo 雷达数据。

- Tibo 状态：按 PT 时区本地复算时段（清晨 / 上班 / 可能在线 / 睡觉 / 周末）与当地时间。
- 推文时间线：最新十条 X 推文，按信号分级标记：
  - `▲` 直接信号
  - `△` 间接相关
  - `·` 无重置信号
- 有重置信号时展示站点提取的"关键词句"（phrases），并附一条中文摘要。

## 数据来源

轮询抓取 `https://codexradar.com/` 首页 HTML，并优先按 `id="tibo-updates"`
解析服务端直出的 Tibo 动态区块，每 2 分钟刷新一次；时段时钟每 30 秒复算。
无第三方解析依赖，正则提取 + 实体解码。

## 构建

```sh
pnpm install
pnpm run build
```

入口产物为 `dist/tui.js`。

## OpenCode 配置

在 V2 TUI 插件列表中加入：

```json
{
  "plugins": [
    "file:///path/to/omo-tibo-radar/dist/tui.js"
  ]
}
```
