# P5 Native 文件职责

Sub-Store 中注册一个常用处理文件：`P5 Native Runner`。其 `Script Operator` 使用固定远程 Raw URL，默认 `mode=status`，因此预览或错误访问不会意外刷新机场或启动检测。只有明确调用 `mode=daily` 才运行每日流水线。

| Sub-Store 原生文件 | 内容与用途 |
|---|---|
| `P5 Native Runner` | 固定远程 Operator；支持 `init`、`refresh`、`discover`、`ipqualityPlan`、`ipquality`、`generate`、`daily`、`editor`、`restore`、`confirmIdentity` |
| `P5 Native Daily Trigger`（可选） | 仅在用户批准启用原生定时任务后添加；仍引用同一个 Raw Runner，固定以 `mode=daily` 执行 |
| `P5 Native Private Store` | 私有 A1、来源身份、HMAC key、历史状态及 last-good 数据 |
| `P5 Native A2`、`P5 Native A2 Previous` | 当前及上一脱敏节点清单 |
| `P5 Native Group Config` | 唯一日常分组配置 |
| `P5 Native Source Exclusions` | 人工排除来源清单 |
| `P5 Native Special Archive` | 已归档人工特殊规则引用 |
| `P5 Native Status`、`P5 Native B` | 最近运行状态与分组产物 |
| `P5 Native Mihomo V6` 等四文件 | 四套已校验客户端 YAML |

运行时只使用 Sub-Store `$substore.read/write('files')`、`produceArtifact` 和 `ProxyUtils`。浏览器在线编辑只读取 A2、规则、状态及安全映射；不会读取 Private Store。

`server/migrate_rc2_to_native.mjs` 是仅供当前 RC2 私有环境的一次性迁移辅助脚本，不参与运行，也不进入 GitHub V6 发布目录。正常新建和日常使用不需要 Python Adapter、私有 REST 服务、数据库、systemd service/timer、发布同步器或本地路径 wrapper。

`P5 Native Runner` 的查询参数可以覆盖 URL fragment 默认 mode，因此同一个固定远程脚本也可服务编辑器、刷新和配置生成。`SubStore-Native-Daily-Trigger.json` 只是未来定时任务的可选文件定义，默认不导入、不启用。订阅/管理文件 URL 不含鉴权；须保持 Sub-Store API 私有。
