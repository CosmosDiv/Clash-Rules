# P5 Native 使用指南

本指南面向通用 Sub-Store Native 候选。通用源码不包含用户的订阅地址、节点凭据、来源名单或私人分组；这些内容只保存在各自 Sub-Store 的私有 Files 和订阅记录中。

## 初次安装

1. 在 Sub-Store 的 Files 中导入 `SubStore-Native-Runner.json`，或按该文件建立同名 `text` 文件并添加其中的 Script Operator。
2. Runner 使用固定链接 `https://raw.githubusercontent.com/CosmosDiv/Clash-Rules/main/Sub-Store/V6/operators/P5-Native.js#mode=status`。默认 `status` 是只读状态，不会触发机场请求或节点检测。
3. 先用 Sub-Store 原生备份保存现有数据。仅在全新空环境调用 `/api/file/P5%20Native%20Runner?mode=init` 初始化；已有 Native 私有数据时不要重复初始化。
4. 在 Sub-Store 的订阅页添加或保留机场订阅。首次身份映射未确认前，不要把待确认来源用于 Front、Chain 或普通出口。

## 在线与离线编辑

- 在线打开：`/api/file/P5%20Native%20Runner?mode=editor`。在 Sub-Store 同源私有页面中连接后，浏览器只读取脱敏 A2、分组规则、状态和来源名称，不读取完整节点凭据。
- 离线打开 `SubStore-Editor.html`，导入 A2 与 `group_config.js`，编辑后导出规则。离线文件不会写回服务器；需要将规则导入在线编辑器后保存。
- 保存规则后会生成四套 YAML。生成失败时，Sub-Store 保留最近一次有效配置文件，并在状态栏显示失败。
- 日常规则存放在 Sub-Store 的 `P5 Native Group Config`，不需要修改 Standardizer 或重贴 Runner 脚本。

## 来源及单独刷新

- 新增普通机场后，它会进入来源发现。身份明确的来源可直接纳入；与历史身份匹配不确定的来源会要求确认，确认前不会自动继承旧身份的人工规则。
- 在在线编辑器选择一个来源后，可只刷新该来源；全量刷新和单来源刷新都不会启动 IPQuality。出现机场临时下载权限时，先在机场站点开启权限，再选择该来源并执行一次刷新。
- 检测 IPQuality 时，先从节点清单选中 1–3 个普通节点再执行。保护来源、受保护身份及 Chain 落地不能进入检测输入。
- IPQuality 未配置时，普通订阅处理、分组和 YAML 生成仍可使用；实际检测仍需要有效的保护配置。未知或受保护身份不会因为检测关闭而自动解除保护。
- `protected` 节点始终免于服务器主动检测，且默认不进入普通直连出口。家宽不会自动获得 Front/Chain 权限；用户在私有规则中明确授权为 Chain 落地后，可以生成链式代理定义并保持检测免除。
- HTTP META 与 Sub-Store 同容器时使用 loopback；分容器部署时可使用同一私有 Docker 网络中的单标签服务名。Runner 拒绝公网域名和非 loopback IP。

## 四套订阅输出

在 Sub-Store 的 Files 中获取对应文件链接：

- `P5 Native Mihomo V6`
- `P5 Native OpenClash V6`
- `P5 Native OpenClash Smart V6`
- `P5 Native Surfing V6`

客户端应只订阅与其内核和模板匹配的输出。

## 更新 GitHub 代码

在源码仓库修改后，从 `Sub-Store/V6/` 目录按说明执行构建：

```sh
python3 build_editor.py
node server/build_native.mjs
```

提交构建产物及版本清单后，固定 Raw 链接会提供新 Runner；Sub-Store 不需要重新粘贴通用 JS。Sub-Store 2.44.39 的远程 Script Operator 通过 `download()` 读取该链接，共享原生 `resourceCache`，默认 1 小时；`scriptResourceCache` 默认 48 小时，后者不是 Runner 下载缓存。通常等原生资源缓存到期后生效。Sub-Store 的“刷新资源缓存”会清除资源、脚本及 Headers 多类缓存，不建议为了 Runner 更新而对正在使用的实例执行。

远程内容尚在有效原生缓存期时，Sub-Store 会继续使用该版本。缓存过期后若 Raw 获取失败，Operator 加载会报错；原生实现不承诺无限期保留旧脚本。应先在隔离环境验证新提交，再更新 GitHub。

## 原生每日任务（可选）

`mode=daily` 的执行顺序为：刷新来源 → IPQuality → 生成配置。只有用户决定启用每日任务时，才导入 `SubStore-Native-Daily-Trigger.json`，并通过 Sub-Store Node 后端设置 `SUB_STORE_PRODUCE_CRON`，例如：

```text
0 2 * * *,file,P5 Native Daily Trigger
```

该设置使用 Sub-Store 进程本地时区。先核对 VPS 时区，再启用；本项目没有为正式环境开启该任务。日常分组保存只生成配置，不重复请求机场或运行检测。

## 备份与迁移边界

Sub-Store 原生备份用于保存订阅和 Native Files。订阅记录中的 cacheKey 参数随订阅设置保存。

Sub-Store 2.44.39 的 Node 运行时把自定义乐观缓存正文保存在 root.json；原生应用数据备份不包含这个运行时文件。迁移到新 VPS 时，若要在机场下载权限关闭期间继续使用已缓存内容，除原生备份外还需安全备份并恢复整个 Sub-Store 数据目录。只恢复原生应用数据后，缓存正文可能缺失，需要机场重新开放下载权限再刷新。实际私有数据恢复或迁移未测试。

备份含真实凭据，应只存放在私有位置。恢复后核对订阅、Native 私有 Files 和 cacheKey 参数；若需要沿用旧乐观缓存，应由服务器数据目录备份恢复 root.json。不要把订阅、节点快照、身份材料、节点配置、root.json 或备份提交到 GitHub。

## 网络边界

Sub-Store 2.44.39 管理 API 没有登录鉴权。管理端口及 `/api/wholeFile`、`/api/storage`、订阅文件必须保持网络私有；CORS 不能代替认证。Surfing 模板的客户端 external-controller 已收紧到 `127.0.0.1`，Mihomo 模板同样使用 loopback；OpenClash 模板不声明额外控制器监听。
