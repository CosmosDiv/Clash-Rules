# ProxyFlow 标准模板

这些模板从同目录的原始模板改编，节点来源交给 Sub-Store，策略组成员在 ProxyFlow 工作台与 Policy 中配置。模板本身不包含可直接使用的节点或成员方案。

| 模板 | 场景 |
|---|---|
| `mihomo_proxyflow.yaml` | 独立 Mihomo 内核 |
| `openclash_proxyflow.yaml` | OpenClash，由客户端管理运行参数 |
| `openclash_proxyflow_smart_compat.yaml` | OpenClash Smart 源模板的标准兼容版，区域 Auto 使用 `url-test`，不启用 Smart 专有策略 |
| `surfing_proxyflow.yaml` | Surfing，保留原独立运行参数 |

Smart 兼容版转换后与普通 OpenClash 版的有效配置相同。需要 Smart 专有选路时，请继续使用原始 Smart 模板；标准契约列出的组类型不含 `smart`。

## 工作台配置

- 各地区组先放对应 Auto 组，再列该地区节点；Auto 组按地区节点测速。
- Front Proxy 依次选择 Mine Manual、US Auto、Proxy、US Manual、All Manual。
- AI 依次选择 Chain、US、JP、TW、SG、Proxy。
- YouTube 依次选择 US、JP、TW、SG、HK、Proxy。
- Mine Manual 手动指定自有前置节点；Chain 使用已绑定 Front Proxy 的派生线路。前置可达的组应排除依赖该前置的派生线路，避免循环。
- 其余组依照工作台中的业务需要配置成员。模板不包含原来的质量、倍率或来源标签筛选。空组处理仍由工作台方案控制，并保留模板已有的 `empty-fallback: REJECT`。

这些是成员配置参考，导入模板后仍需配置并保存 Policy。先核对规则引用和空组提示，再生成订阅。

## 运行参数

分流规则和规则集沿用对应源模板。独立运行配置保留源模板的监听与鉴权设置。请核对局域网边界，尤其 Surfing 源配置的控制器监听为 `0.0.0.0:9090` 且 `secret` 为空。对不可信网络使用前应限制访问或设置鉴权。
