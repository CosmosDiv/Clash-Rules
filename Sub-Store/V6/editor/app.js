(() => {
  "use strict";
  const $ = id => document.getElementById(id);
  const engine = globalThis.createP3GroupEngine();
  const groups = engine.businessGroups;
  const specialGroups = [...groups, "Front"];
  const manifestKeys = new Set(["schemaVersion", "generatedAt", "sourceCount", "nodeCount", "sourceStates", "nodes"]);
  const nodeKeys = new Set(["nodeId", "sourceId", "sourceName", "displayName", "originalName", "originalNames", "region", "declaredRegion", "measuredRegion", "multiplier", "attributes", "quality", "networkIdentity", "availability", "latencyMs", "testedAt", "protected"]);
  const sourceKeys = new Set(["sourceId", "sourceName", "status", "lastAttemptAt", "lastValidAt", "lastRemoteSuccessAt", "lastSuccessAt", "cacheState", "freshness", "lastGoodUsed", "identityReviewRequired", "identityReviewPending", "protectedIdentityReview", "identityFingerprint", "identityCandidates", "identityCandidateDetails", "cacheValueChanged", "lastErrorCategory", "lastErrorStage", "nodeCount"]);
  const secretKey = /server|host|address|port|password|uuid|cipher|secret|token|url|username|credential|privatekey|publickey/i;
  let manifest = null, previousManifest = null, config = null, originalConfig = null, artifact = null;
  let selected = new Set(), undoConfig = null, online = false, serverHash = null, serverStatus = null;
  let generation = null, specialArchive = [], dragged = null, chainEditingId = null, chainFrontDraft = [], excludedSourceIds = new Set(), discoverySources = [];
  const fixtureA2 = __FIXTURE_A2__;
  const fixtureConfig = __FIXTURE_CONFIG__;

  function clone(value) { return JSON.parse(JSON.stringify(value)); }
  function setBanner(text, mood = "info") { const e = $("banner"); e.textContent = text; e.className = `banner ${mood}`; }
  function configText(value = config) {
    if (!value) return "";
    return `/* P3_GROUP_CONFIG_BEGIN */\nconst P3_GROUP_CONFIG = Object.freeze(\n${JSON.stringify(sortKeys(value), null, 2)}\n);\nexport default P3_GROUP_CONFIG;\n/* P3_GROUP_CONFIG_END */\n`;
  }
  function sortKeys(value) {
    if (Array.isArray(value)) return value.map(sortKeys);
    if (value && typeof value === "object") return Object.fromEntries(Object.keys(value).sort().map(key => [key, sortKeys(value[key])]));
    return value;
  }
  function parseConfigText(text) {
    const match = String(text).match(/^\/\* P3_GROUP_CONFIG_BEGIN \*\/\s*const P3_GROUP_CONFIG = Object\.freeze\(\s*([\s\S]*?)\s*\);\s*export default P3_GROUP_CONFIG;\s*\/\* P3_GROUP_CONFIG_END \*\/\s*$/);
    if (!match) throw new Error("配置格式不正确：需要 Sub-Store 标记格式");
    let result;
    try { result = JSON.parse(match[1]); } catch { throw new Error("配置内容不是合法 JSON"); }
    const errors = engine.validateConfig(result);
    if (errors.length) throw new Error(`配置校验失败：${errors.slice(0, 4).join("；")}`);
    return result;
  }
  function parseManifest(value) {
    if (!value || value.schemaVersion !== "p3-a2/v1" || !Array.isArray(value.nodes) || !Array.isArray(value.sourceStates)) throw new Error("A2 版本或结构不受支持");
    if (Object.keys(value).some(key => !manifestKeys.has(key))) throw new Error("A2 含有未知字段");
    for (const state of value.sourceStates) {
      if (!state || Object.keys(state).some(key => !sourceKeys.has(key)) || typeof state.sourceId !== "string") throw new Error("A2 来源状态字段无效");
      if (state.protectedIdentityReview != null && typeof state.protectedIdentityReview !== "boolean") throw new Error("A2 保护状态格式无效");
      if (state.lastErrorStage != null && typeof state.lastErrorStage !== "string") throw new Error("A2 错误阶段格式无效");
      if (state.identityCandidateDetails != null && (!Array.isArray(state.identityCandidateDetails) || state.identityCandidateDetails.some(item => !item || typeof item.sourceId !== "string" || typeof item.sourceName !== "string" || !Number.isInteger(item.nodeCount) || item.nodeCount < 0))) throw new Error("A2 来源身份候选无效");
    }
    for (const node of value.nodes) {
      if (!node || Object.keys(node).some(key => !nodeKeys.has(key)) || typeof node.nodeId !== "string" || typeof node.sourceId !== "string") throw new Error("A2 节点字段无效");
      if (node.protected != null && typeof node.protected !== "boolean") throw new Error("A2 受保护标记无效");
      if (Object.keys(node).some(key => secretKey.test(key))) throw new Error("A2 含有连接或凭据字段");
      if (node.attributes != null && !Array.isArray(node.attributes)) throw new Error("A2 属性格式无效");
      if (node.sourceName != null && (typeof node.sourceName !== "string" || /https?:\/\/|\b(token|password|secret|uuid|key)\s*[:=]/i.test(node.sourceName))) throw new Error("A2 来源显示名含有不安全内容");
      if (node.originalName != null && (typeof node.originalName !== "string" || node.originalName.length > 240)) throw new Error("A2 私有原始名称格式无效");
      if (node.originalNames != null && (!Array.isArray(node.originalNames) || node.originalNames.length < 2 || node.originalNames.length > 20 || node.originalNames.some(name => typeof name !== "string" || name.length > 240))) throw new Error("A2 多逻辑名称格式无效");
    }
    return value;
  }
  function noteMutation(previousValue) {
    if (!config) return;
    undoConfig = clone(previousValue || config);
    config.revision = `p5-${new Date().toISOString().replace(/[-:.TZ]/g, "").slice(0, 14)}`;
    refresh();
  }
  function dirty() { return !!(config && originalConfig && engine.stable(config) !== engine.stable(originalConfig)); }
  function unique(values) { return [...new Set(values.filter(Boolean))]; }
  function currentNodeMap() { return new Map((manifest?.nodes || []).map(node => [node.nodeId, node])); }
  function currentSourceStates() { return new Map((manifest?.sourceStates || []).map(state => [state.sourceId, state])); }
  function getNodeIdsBySource(sourceId) { return (manifest?.nodes || []).filter(node => node.sourceId === sourceId).map(node => node.nodeId); }
  function currentSelectedNodes() { const map = currentNodeMap(); return [...selected].map(id => map.get(id)).filter(Boolean); }
  function allSpecialReferences(value = config) {
    return value ? P5Logic.collectSpecialReferences(value) : new Map();
  }
  function orphanDetails() {
    if (!config || !manifest) return [];
    return P5Logic.compareSnapshots(previousManifest, manifest, config, specialArchive).orphans;
  }
  function populateSourceFilters() {
    const sourceIds = unique((manifest?.sourceStates || []).map(x => x.sourceId).concat((manifest?.nodes || []).map(x => x.sourceId))).sort();
    const regions = unique((manifest?.nodes || []).map(x => x.region || "Unknown")).sort();
    const qualities = unique((manifest?.nodes || []).map(x => x.quality || "UNTESTED")).sort();
    const attrs = unique((manifest?.nodes || []).flatMap(x => x.attributes || [])).sort();
    const fill = (id, values, first) => { const e = $(id), old = e.value; e.innerHTML = ""; const option = document.createElement("option"); option.value = ""; option.textContent = first; e.append(option); for (const v of values) { const o = document.createElement("option"); o.value = v; o.textContent = v; e.append(o); } if (values.includes(old)) e.value = old; };
    fill("sourceFilter", sourceIds, "全部来源"); fill("ruleSource", sourceIds, "选择来源"); fill("regionFilter", regions, "全部地区"); fill("ruleRegion", regions, "不限"); fill("qualityFilter", qualities, "全部质量"); fill("attributeFilter", attrs, "全部属性"); fill("ruleAttribute", attrs, "不限");
  }
  function effectiveGroups() {
    if (!manifest || !config) return null;
    const built = engine.buildArtifact(manifest, config, { nowMs: Date.now() });
    if (!built.ok) throw new Error(built.errors.join("; "));
    artifact = built.artifact;
    return artifact;
  }
  function filteredManifestNodes() {
    const search = $("searchInput").value.trim().toLocaleLowerCase();
    return (manifest?.nodes || []).filter(node => {
      const quality = node.quality || "UNTESTED";
      return (!search || `${node.displayName} ${node.originalName || ""} ${(node.originalNames || []).join(" ")} ${node.sourceName || ""} ${node.sourceId}`.toLocaleLowerCase().includes(search))
        && (!$("sourceFilter").value || node.sourceId === $("sourceFilter").value)
        && (!$("regionFilter").value || (node.region || "Unknown") === $("regionFilter").value)
        && (!$("qualityFilter").value || quality === $("qualityFilter").value)
        && (!$("attributeFilter").value || (node.attributes || []).includes($("attributeFilter").value));
    });
  }
  function makeChip(text, type = "") { const span = document.createElement("span"); span.className = `chip ${type}`; span.textContent = text; return span; }
  function renderNodes() {
    const host = $("sourceList"); host.replaceChildren();
    if (!manifest) { host.innerHTML = '<div class="empty-state">载入 A2 后显示节点</div>'; return; }
    const visible = filteredManifestNodes();
    const byId = new Map((artifact?.nodes || []).map(node => [node.nodeId, node]));
    const sourceStatesById = new Map((manifest?.sourceStates || []).map(state => [state.sourceId, state]));
    const sourceList = unique([...(manifest?.sourceStates || []).map(state => state.sourceId), ...visible.map(node => node.sourceId), ...discoverySources.map(source => source.sourceId)]);
    if (!sourceList.length) { host.innerHTML = '<div class="empty-state">没有符合筛选条件的节点</div>'; return; }
    for (const sourceId of sourceList) {
      const rows = visible.filter(node => node.sourceId === sourceId);
      const sourcePreview = discoverySources.find(source => source.sourceId === sourceId);
      const sourceState = sourceStatesById.get(sourceId) || sourcePreview;
      const sourceName = rows.find(node => node.sourceName)?.sourceName || sourceState?.sourceName || sourceId;
      const head = document.createElement("div"); head.className = "source-heading"; head.draggable = rows.length > 0;
      head.innerHTML = `<span>▾</span><span class="source-title"></span><span class="source-meta"></span><span class="count"></span>`;
      head.children[1].textContent = sourceName; head.children[3].textContent = `${rows.length} 个`;
      const attempted = sourceState?.lastAttemptAt ? new Date(sourceState.lastAttemptAt).toLocaleString() : "未刷新";
      const valid = sourceState?.lastValidAt ? new Date(sourceState.lastValidAt).toLocaleString() : "无有效快照";
      const cacheStateLabel = ({ "direct-no-cache-request": "本次直接请求", "native-cache-updated": "原生乐观缓存已更新；远程确认未知", "native-cache-unchanged": "原生乐观缓存返回；远程确认未知", "native-cache-missing": "原生缓存未命中；远程确认未知" })[sourceState?.cacheState] || "";
      const freshness = sourceState?.freshness === "remote-confirmed" ? "远程确认" : sourceState?.freshness === "unknown" ? "远程状态未知" : "";
      head.children[2].textContent = `${sourceState?.status || (sourcePreview ? "待同步" : "无状态")} · 尝试 ${attempted} · 有效 ${valid}${cacheStateLabel ? ` · ${cacheStateLabel}` : freshness ? ` · ${freshness}` : ""}${sourceState?.identityReviewRequired ? " · 来源身份待确认" : ""}`;
      if (online) {
        if (sourceState?.identityReviewRequired && sourceState.identityCandidates?.length && sourceState.identityFingerprint) {
          const candidateSelect = document.createElement("select"); candidateSelect.className = "identity-candidate-select";
          const prompt = document.createElement("option"); prompt.value = ""; prompt.textContent = "选择旧来源映射"; candidateSelect.append(prompt);
          for (const candidate of sourceState.identityCandidateDetails || sourceState.identityCandidates.map(id => ({ sourceId: id, sourceName: "历史来源", nodeCount: 0 }))) {
            const option = document.createElement("option"); option.value = candidate.sourceId;
            option.textContent = `${candidate.sourceName || "历史来源"} · ${candidate.nodeCount} 节点 · ${candidate.sourceId.slice(-8)}`; candidateSelect.append(option);
          }
          const confirmButton = document.createElement("button"); confirmButton.type = "button"; confirmButton.className = "text-button"; confirmButton.textContent = "确认映射并仅刷新";
          confirmButton.disabled = excludedSourceIds.has(sourceId) || sourceState?.status === "excluded";
          confirmButton.addEventListener("click", ev => { ev.stopPropagation(); confirmSourceIdentity(sourceId, sourceName, sourceState.identityFingerprint, candidateSelect.value); });
          head.append(candidateSelect, confirmButton);
        } else {
          const refreshButton = document.createElement("button"); refreshButton.type = "button"; refreshButton.className = "text-button";
          refreshButton.textContent = "仅刷新此来源"; refreshButton.disabled = excludedSourceIds.has(sourceId) || sourceState?.status === "excluded" || sourceState?.excluded === true;
          refreshButton.addEventListener("click", ev => { ev.stopPropagation(); refreshOneSource(sourceId, sourceName); }); head.append(refreshButton);
        }
        const excludeButton = document.createElement("button"); excludeButton.type = "button"; excludeButton.className = "text-button";
        excludeButton.textContent = excludedSourceIds.has(sourceId) || sourceState?.status === "excluded" ? "重新纳入" : "排除此来源";
        excludeButton.addEventListener("click", ev => { ev.stopPropagation(); toggleSourceExclusion(sourceId); }); head.append(excludeButton);
      }
      if (rows.length) head.addEventListener("dragstart", ev => { dragged = { kind: "source", sourceId }; ev.dataTransfer.setData("text/plain", `source:${sourceId}`); });
      host.append(head);
      for (const node of rows) {
        const normalized = byId.get(node.nodeId); const row = document.createElement("div"); row.className = `node-row ${selected.has(node.nodeId) ? "selected" : ""}`; row.draggable = true;
        const check = document.createElement("input"); check.type = "checkbox"; check.checked = selected.has(node.nodeId); check.setAttribute("aria-label", `选择 ${node.displayName}`);
        check.addEventListener("change", () => { check.checked ? selected.add(node.nodeId) : selected.delete(node.nodeId); render(); });
        const content = document.createElement("div"); const name = document.createElement("div"); name.className = "node-name"; name.textContent = engine.formatDisplayName(normalized || node, { name: node.displayName }, config?.naming || { mode: "detailed" });
        const meta = document.createElement("div"); meta.className = "node-meta"; meta.textContent = `${node.region || "Unknown"} · ${node.multiplier || "倍率未标注"} · ${node.quality || "UNTESTED"}`;
        const chips = document.createElement("div"); chips.className = "chips";
        for (const group of normalized?.groups || []) if (group !== "Chain") chips.append(makeChip(group, group === "Front" ? "blue" : ""));
        for (const attr of node.attributes || []) chips.append(makeChip(attr));
        if (normalized?.probePolicy === "never") chips.append(makeChip("免测", "amber"));
        content.append(name, meta, chips); row.append(check, content);
        row.addEventListener("click", ev => { if (ev.target === check) return; selected.has(node.nodeId) ? selected.delete(node.nodeId) : selected.add(node.nodeId); render(); });
        row.addEventListener("dragstart", ev => { const ids = selected.has(node.nodeId) ? [...selected] : [node.nodeId]; dragged = { kind: "nodes", nodeIds: ids }; ev.dataTransfer.setData("text/plain", `nodes:${ids.join(",")}`); });
        host.append(row);
      }
    }
  }
  function renderGroupCards() {
    const host = $("groupCards"); host.replaceChildren();
    const counts = artifact ? Object.fromEntries(Object.entries(artifact.groups).map(([g, list]) => [g, { nodes: list.filter(item => item.type === "node").length, chains: list.filter(item => item.type === "chain").length }])) : {};
    for (const group of groups) {
      const card = document.createElement("div"); card.className = "group-card"; card.dataset.drop = group;
      card.innerHTML = "<strong></strong><span></span>"; card.firstChild.textContent = group; card.lastChild.textContent = `${counts[group]?.nodes || 0} 节点${counts[group]?.chains ? ` + ${counts[group].chains} Chain` : ""}`;
      card.addEventListener("dragover", ev => { ev.preventDefault(); card.classList.add("drop-target"); }); card.addEventListener("dragleave", () => card.classList.remove("drop-target"));
      card.addEventListener("drop", ev => { ev.preventDefault(); card.classList.remove("drop-target"); handleDrop(group, ev); }); host.append(card);
    }
    const front = document.createElement("div"); front.className = "group-card special"; front.dataset.drop = "Front"; front.innerHTML = "<strong>Front</strong><span></span>";
    front.lastChild.textContent = `${counts.Front?.nodes || 0} 节点`;
    front.addEventListener("dragover", ev => { ev.preventDefault(); front.classList.add("drop-target"); }); front.addEventListener("dragleave", () => front.classList.remove("drop-target")); front.addEventListener("drop", ev => { ev.preventDefault(); front.classList.remove("drop-target"); handleDrop("Front", ev); }); host.append(front);
    const chain = document.createElement("div"); chain.className = "group-card special chain-card";
    const chainTitle = document.createElement("strong"), chainCount = document.createElement("span"), chainButton = document.createElement("button");
    chainTitle.textContent = "Chain 路径"; chainCount.textContent = `${(config?.chainPaths || []).length} 条`;
    chainButton.type = "button"; chainButton.className = "button small"; chainButton.textContent = "管理"; chainButton.addEventListener("click", () => openChainManager());
    chain.append(chainTitle, chainCount, chainButton); host.append(chain);
  }
  function renderSummary() {
    const host = $("groupSummary"); host.replaceChildren();
    for (const group of [...groups, "Front", "Chain"]) { const row = document.createElement("div"); row.className = "summary-row"; const label = document.createElement("span"), count = document.createElement("strong"); const members = artifact?.groups[group] || []; label.textContent = group; count.textContent = group === "Chain" ? `${members.length} 条` : `${members.filter(item => item.type === "node").length} 节点${members.filter(item => item.type === "chain").length ? ` + ${members.filter(item => item.type === "chain").length} Chain` : ""}`; row.append(label, count); host.append(row); }
    const multi = artifact?.nodes.filter(node => node.groups.filter(group => groups.includes(group)).length > 1).length || 0;
    $("multiCount").textContent = `${multi} 个节点多用途`;
  }
  function renderRules() {
    const host = $("rulePreview"); host.replaceChildren();
    const rules = config?.rules || []; $("ruleCount").textContent = `${rules.length} 条规则`;
    for (const rule of rules.slice(-18).reverse()) { const row = document.createElement("div"); row.className = "rule-row"; const title = document.createElement("strong"); title.textContent = `${rule.op} · ${rule.groups.join("、")}`; const desc = document.createElement("span"); const scope = rule.scope === "exact" ? "精确节点" : rule.scope === "source" ? "来源动态" : rule.scope === "condition" ? "条件动态" : "默认"; desc.textContent = `${scope} · ${Object.values(rule.selector || {}).flat().join(" / ")}`; const id = document.createElement("small"); id.textContent = rule.id.slice(0, 17); row.append(title, desc, id); host.append(row); }
    if (!rules.length) host.innerHTML = '<div class="empty-state">没有自定义用途规则</div>';
  }
  function renderWarnings() {
    const host = $("sourceWarnings"); host.replaceChildren();
    const states = manifest?.sourceStates || [];
    for (const state of states) if (["temporaryFailure", "firstFailure", "emptyUnconfirmed", "firstEmptyUnconfirmed", "removed"].includes(state.status) || state.identityReviewRequired) { const box = document.createElement("div"); box.className = `notice ${state.status === "removed" ? "error" : ""}`; const title = document.createElement("strong"); title.textContent = state.sourceId; const msg = document.createElement("span"); msg.textContent = state.identityReviewRequired ? "订阅身份发生变化，未自动继承来源规则或特殊权限；确认映射前，旧来源继续保留且新身份不进入运行组。" : state.status === "temporaryFailure" ? "来源获取失败；继续使用最近有效快照，不按数据年龄自动淘汰。" : state.status === "emptyUnconfirmed" || state.status === "firstEmptyUnconfirmed" ? "来源返回空结果但无法确认是真实空订阅；保留最近有效节点。" : state.status === "firstFailure" ? "来源首次获取失败；不创建节点，也不推断为用户删除。" : "来源已从 Sub-Store 移除；相关特殊规则仍保留。"; box.append(title, msg); host.append(box); }
    if (!host.childElementCount) host.innerHTML = '<div class="notice good">当前没有来源失败或主动移除状态。</div>';
    const orphanHost = $("orphanList"); orphanHost.replaceChildren();
    const details = orphanDetails();
    if (!details.length) { orphanHost.innerHTML = '<div class="notice good">没有未匹配的精确特殊节点规则。</div>'; return; }
    for (const item of details) {
      const box = document.createElement("div"); box.className = `notice ${item.hold ? "" : "error"}`; const title = document.createElement("strong"); title.textContent = item.displayName;
      const meta = document.createElement("span"); meta.textContent = `${item.status} · ${item.sourceId || "来源未知"} · ${item.kinds.join("、")}`; box.append(title, meta);
      if (!item.hold && manifest.nodes.length) { const button = document.createElement("button"); button.className = "button small"; button.textContent = "人工重新绑定"; button.addEventListener("click", () => openRebind(item)); box.append(button); }
      host.append(box);
    }
  }
  function render() {
    try { effectiveGroups(); } catch (error) { artifact = null; setBanner(`规则无法运行：${error.message}`, "error"); }
    renderNodes(); renderGroupCards(); renderSummary(); renderRules(); renderWarnings(); renderSourceFiltersIfNeeded(); renderNamingControls();
    $("metricNodes").textContent = manifest ? String(manifest.nodes.length) : "—";
    $("metricSources").textContent = manifest ? String(unique(manifest.sourceStates.map(s => s.sourceId).concat(manifest.nodes.map(n => n.sourceId))).length) : "—";
    $("metricAlerts").textContent = String(orphanDetails().length + (manifest?.sourceStates || []).filter(s => ["temporaryFailure", "firstFailure", "emptyUnconfirmed", "firstEmptyUnconfirmed", "removed"].includes(s.status) || s.identityReviewRequired).length);
    $("metricDirty").textContent = dirty() ? "是" : "否";
    $("selectionCount").textContent = `已选 ${selected.size} 个`;
    $("revisionLabel").textContent = config ? `规则 ${config.revision}` : "配置未载入";
    $("snapshotLabel").textContent = manifest ? `节点清单 ${manifest.generatedAt || "时间未标记"}` : "尚未载入节点库";
    $("saveButton").disabled = !config || !online || !dirty(); $("exportButton").disabled = !config;
    $("undoButton").disabled = !undoConfig; $("assignButton").disabled = selected.size === 0;
    for (const id of ["savePropertiesButton", "clearPropertiesButton", "frontToggleButton"]) $(id).disabled = selected.size === 0 || !config;
    $("saveFrontRolesButton").disabled = !config || ($("frontRoleScope").value === "exact" ? selected.size === 0 : !$("ruleSource").value);
    $("connectButton").textContent = online ? "已连接私有服务器" : "连接私有服务器";
    for (const id of ["generateButton", "refreshButton", "ipqButton"]) $(id).classList.toggle("hidden", !online);
    $("groupSelect").innerHTML = [...groups, "Front"].map(group => `<option>${group}</option>`).join("");
    const onlyHost = $("onlyGroups"), selectedOnly = new Set([...onlyHost.querySelectorAll("input:checked")].map(item => item.value));
    onlyHost.replaceChildren();
    for (const group of groups) { const label = document.createElement("label"), input = document.createElement("input"); input.type = "checkbox"; input.value = group; input.checked = selectedOnly.has(group); label.append(input, document.createTextNode(group)); onlyHost.append(label); }
    onlyHost.classList.toggle("hidden", $("operationSelect").value !== "only");
    if ($("frontRoleScope").value === "source" && $("ruleSource").value) {
      const sourceRoles = new Set((config.frontRoleRules || []).filter(rule => rule.scope === "source" && rule.sourceId === $("ruleSource").value).map(rule => rule.role));
      $("frontRoleMine").checked = sourceRoles.has("Mine"); $("frontRoleCos").checked = sourceRoles.has("COS");
    } else {
      const selectedRoles = [...selected].map(id => artifact?.nodes.find(node => node.nodeId === id)?.frontRoles || []);
      $("frontRoleMine").checked = selectedRoles.length > 0 && selectedRoles.every(roles => roles.includes("Mine"));
      $("frontRoleCos").checked = selectedRoles.length > 0 && selectedRoles.every(roles => roles.includes("COS"));
    }
    $("configText").value = config ? configText() : "";
    if (online) $("modeBadge").textContent = "私有在线"; else $("modeBadge").textContent = "离线";
    $("modeBadge").className = `badge ${online ? "good" : "neutral"}`;
    if (serverStatus) {
      const state = $("generationState"); state.className = `state-box ${serverStatus.generationStatus === "failed" ? "warn" : serverStatus.generationStatus === "pass" ? "good" : ""}`;
      state.textContent = `保存版本 ${serverStatus.configRevision || "未保存"}；最近生成 ${serverStatus.generatedAt || "尚无记录"}；运行版本 ${serverStatus.runningConfigVersion || "未知"}${serverStatus.generationStatus === "failed" ? "；生成失败，仍保留 last-good 运行配置" : ""}`;
    }
    $("restoreConfigButton").classList.toggle("hidden", !online || !serverStatus?.hasLastGoodConfig || serverStatus?.generationStatus !== "failed");
    if (manifest && config && !dirty()) setBanner(online ? "私有数据已载入；编辑后保存配置与生成是两个可区分状态。" : "离线模式可编辑并导出 group_config.js；本文件不含真实节点凭据。", "success");
  }
  const namingFields = [
    ["region", "国家/地区"], ["source", "来源简称"], ["attributes", "线路与节点属性"],
    ["quality", "质量标签"], ["networkIdentity", "网络身份"], ["multiplier", "流量倍率"],
    ["originalName", "原始名称（仅私有生成阶段可用）"], ["nodeId", "短身份编号"],
  ];
  function renderNamingControls() {
    if (!config) return;
    const naming = config.naming || { mode: "detailed" };
    $("namingMode").value = naming.mode || "detailed";
    const host = $("namingFields"), fields = new Set(naming.fields || []); host.replaceChildren();
    for (const [key, title] of namingFields) {
      const label = document.createElement("label"), input = document.createElement("input");
      input.type = "checkbox"; input.value = key; input.checked = fields.has(key); input.disabled = naming.mode !== "custom";
      input.addEventListener("change", () => {
        const before = clone(config), next = new Set(config.naming?.fields || []);
        input.checked ? next.add(key) : next.delete(key);
        config.naming = { mode: "custom", fields: namingFields.map(([field]) => field).filter(field => next.has(field)) };
        if (!config.naming.fields.length) { config.naming = before.naming || { mode: "detailed" }; setBanner("自定义模式至少需要一个名称字段。", "warning"); render(); return; }
        noteMutation(before);
      });
      label.append(input, document.createTextNode(title)); host.append(label);
    }
    const examples = (artifact?.nodes || []).slice(0, 3).map(node => engine.formatDisplayName(node, { name: manifest?.nodes.find(item => item.nodeId === node.nodeId)?.displayName || "" }, naming));
    $("namingPreview").textContent = examples.length ? `名称预览：${examples.join(" · ")}${naming.mode === "custom" && naming.fields?.includes("originalName") ? " · 原始名称由私有生成器读取" : ""}` : "导入节点清单后显示预览。";
  }
  function commitNamingMode() {
    if (!config) return;
    const before = clone(config), mode = $("namingMode").value;
    config.naming = mode === "custom" ? { mode, fields: config.naming?.fields?.length ? config.naming.fields : ["region", "source", "attributes", "quality", "nodeId"] } : { mode };
    if (engine.stable(before) !== engine.stable(config)) noteMutation(before);
  }
  let filtersInitialized = false;
  function renderSourceFiltersIfNeeded() { if (!manifest) return; if (!filtersInitialized) { populateSourceFilters(); filtersInitialized = true; } }
  function refresh() { render(); }
  function normalizeRevision() { config.revision = `p5-${new Date().toISOString().replace(/[-:.TZ]/g, "").slice(0, 14)}`; }
  function pushRule(scope, op, selector, groupList, ids = null) {
    if (!groupList.length) throw new Error("请至少选择一个用途");
    const specs = scope === "exact" ? (ids || selector.nodeIds || []).map(nodeId => ({ scope: "exact", op, selector: { nodeIds: [nodeId] } })) : [{ scope, op, selector }];
    for (const spec of specs) config.rules.push({ id: `p5-ui-${crypto.randomUUID?.() || `${Date.now()}-${Math.random().toString(16).slice(2)}`}`, ...spec, groups: [...groupList] });
  }
  function dynamicSelector() {
    const sourceId = $("ruleSource").value;
    if (!sourceId) throw new Error("动态规则必须明确选择来源");
    const selector = { sourceIds: [sourceId] };
    if ($("ruleRegion").value) selector.region = [$("ruleRegion").value];
    if ($("ruleQuality").value) selector.quality = [$("ruleQuality").value];
    if ($("ruleAttribute").value) selector.attributesAny = [$("ruleAttribute").value];
    const multiplier = $("ruleMultiplier").value;
    if (multiplier) { const [op, n] = multiplier.split(":"); selector.multiplier = { [op]: Number(n) }; }
    const keyword = $("ruleKeyword").value.trim(); if (keyword) selector[$("keywordSource").value === "originalName" ? "originalNameIncludes" : "displayNameIncludes"] = [keyword];
    const hasCondition = Object.keys(selector).length > 1;
    if ($("scopeSelect").value === "condition" && !hasCondition) throw new Error("条件级规则请至少指定地区、质量、属性、倍率或名称关键词");
    return selector;
  }
  function applyAssignment({ scopeOverride = null, sourceOverride = null, nodeIds = null, opOverride = null } = {}) {
    if (!config) return;
    const before = clone(config);
    const op = opOverride || $("operationSelect").value, group = $("groupSelect").value;
    const selectedGroups = op === "only" ? [...$("onlyGroups").querySelectorAll("input:checked")].map(input => input.value) : [group];
    const groupList = selectedGroups.length ? selectedGroups : [group];
    const scope = scopeOverride || $("scopeSelect").value;
    if (group === "Front") {
      if (op === "only") throw new Error("Front 是独立资格；请用 Front 按钮管理，不用 only 覆盖业务组");
      const ids = nodeIds || [...selected];
      if (scope === "source" || scope === "condition") {
        const selector = scope === "source" && sourceOverride ? { sourceIds: [sourceOverride] } : dynamicSelector();
        const rule = { id: `p5-ui-${crypto.randomUUID()}`, scope, op, selector, groups: ["Front"] };
        if (op === "add") config.rules.push(rule); else config.rules.push(rule);
      } else {
        if (op === "remove") pushRule("exact", "remove", {}, ["Front"], ids);
        else { config.rules = config.rules.filter(rule => !(rule.id.startsWith("p5-ui-") && rule.scope === "exact" && rule.op === "remove" && rule.groups.includes("Front") && rule.selector.nodeIds.some(id => ids.includes(id)))); config.frontNodes ||= []; for (const id of ids) if (!config.frontNodes.some(item => item.nodeId === id)) config.frontNodes.push({ nodeId: id }); }
      }
    } else {
      if (scope === "exact") pushRule("exact", op, {}, groupList, nodeIds || [...selected]);
      else if (scope === "source") {
        const sourceId = sourceOverride || $("ruleSource").value;
        if (!sourceId) throw new Error("请选择动态规则来源");
        pushRule("source", op, { sourceIds: [sourceId] }, groupList);
      } else pushRule("condition", op, dynamicSelector(), groupList);
    }
    noteMutation(before);
  }
  function handleDrop(group, ev) {
    const value = ev.dataTransfer.getData("text/plain");
    try {
      if (value.startsWith("source:")) { const sourceId = value.slice(7); if (group === "Front") $("groupSelect").value = "Front"; else $("groupSelect").value = group; applyAssignment({ scopeOverride: "source", sourceOverride: sourceId, opOverride: "add" }); }
      else if (value.startsWith("nodes:")) { const ids = value.slice(6).split(",").filter(Boolean); $("groupSelect").value = group; applyAssignment({ scopeOverride: "exact", nodeIds: ids, opOverride: "add" }); }
    } catch (error) { setBanner(error.message, "warning"); }
  }
  function chainNodeLabel(nodeId) {
    const node = currentNodeMap().get(nodeId);
    return node ? `${node.sourceId} · ${node.displayName || nodeId} (${nodeId.slice(-8)})` : `节点暂缺 (${nodeId.slice(-8)})`;
  }
  function fillChainFrontOrder() {
    const host = $("chainFrontOrder"); host.replaceChildren();
    for (const [index, nodeId] of chainFrontDraft.entries()) {
      const item = document.createElement("li"), label = document.createElement("span"); label.textContent = `${index + 1}. ${chainNodeLabel(nodeId)}`; item.append(label);
      for (const [text, delta] of [["↑", -1], ["↓", 1]]) {
        const button = document.createElement("button"); button.type = "button"; button.className = "button small"; button.textContent = text; button.disabled = index + delta < 0 || index + delta >= chainFrontDraft.length;
        button.addEventListener("click", () => { const next = index + delta; [chainFrontDraft[index], chainFrontDraft[next]] = [chainFrontDraft[next], chainFrontDraft[index]]; fillChainFrontOrder(); }); item.append(button);
      }
      const remove = document.createElement("button"); remove.type = "button"; remove.className = "button small"; remove.textContent = "移除"; remove.addEventListener("click", () => { chainFrontDraft = chainFrontDraft.filter((_, i) => i !== index); fillChainFrontOrder(); }); item.append(remove); host.append(item);
    }
    if (!chainFrontDraft.length) host.textContent = "尚未选择前置节点。";
  }
  function renderChainForm(path = null) {
    chainEditingId = path?.pathId || null; chainFrontDraft = [...(path?.frontNodeIds || [])];
    $("chainPathId").value = path?.pathId || `path-${Date.now().toString(36)}`;
    const landingSelect = $("chainLandingSelect"); landingSelect.replaceChildren(new Option("选择落地节点", ""));
    for (const node of manifest.nodes) landingSelect.append(new Option(chainNodeLabel(node.nodeId), node.nodeId));
    if (path?.landingNodeId && !manifest.nodes.some(node => node.nodeId === path.landingNodeId)) landingSelect.append(new Option(chainNodeLabel(path.landingNodeId), path.landingNodeId));
    landingSelect.value = path?.landingNodeId || "";
    const role = config.chainLandings.find(item => item.nodeId === landingSelect.value);
    $("chainLandingOnly").checked = role ? role.chainOnly !== false : true;
    $("chainLandingAuthorized").checked = role?.authorized === true;
    $("chainPathAuthorized").checked = path?.authorized === true;
    $("chainPathEnabled").checked = path ? path.enabled !== false : false;
    const fronts = $("chainFrontChoice"); fronts.replaceChildren(new Option("选择可用 Front", ""));
    for (const node of artifact?.nodes || []) if (node.groups.includes("Front")) fronts.append(new Option(chainNodeLabel(node.nodeId), node.nodeId));
    const businesses = $("chainBusinessGroups"); businesses.replaceChildren();
    for (const group of groups) { const label = document.createElement("label"), input = document.createElement("input"); input.type = "checkbox"; input.value = group; input.checked = (path?.businessGroups || []).includes(group); label.append(input, document.createTextNode(group)); businesses.append(label); }
    fillChainFrontOrder();
    const status = artifact?.chainInstances.find(item => item.pathId === path?.pathId);
    $("chainValidation").textContent = path ? `${status?.status || "UNVERIFIED"}${status?.reasons?.length ? ` · ${status.reasons.join("、")}` : ""}${status?.warnings?.length ? " · 业务限制已生效" : ""}` : "新路径尚未保存。链路连通性不会由编辑器自动测试。";
    $("chainDeleteButton").classList.toggle("hidden", !path);
    $("chainPathSelect").value = path?.pathId || "";
  }
  function openChainManager(pathId = null) {
    if (!manifest || !config) { setBanner("请先载入节点清单和分组规则。", "warning"); return; }
    const select = $("chainPathSelect"); select.replaceChildren(new Option("新建路径…", ""));
    for (const path of config.chainPaths || []) {
      const status = artifact?.chainInstances.find(item => item.pathId === path.pathId)?.status || "UNVERIFIED";
      select.append(new Option(`${path.pathId} · ${status}`, path.pathId));
    }
    const path = (config.chainPaths || []).find(item => item.pathId === pathId) || config.chainPaths?.[0] || null;
    renderChainForm(path); $("chainDialog").showModal();
  }
  function saveChainPath() {
    const pathId = $("chainPathId").value.trim(), landingNodeId = $("chainLandingSelect").value;
    const authorized = $("chainPathAuthorized").checked, enabled = $("chainPathEnabled").checked;
    const businessGroups = [...$("chainBusinessGroups").querySelectorAll("input:checked")].map(input => input.value);
    if (!/^[A-Za-z0-9._-]{1,64}$/.test(pathId)) { $("chainValidation").textContent = "路径 ID 只能包含英文字母、数字、点、下划线或连字符。"; return; }
    if (!landingNodeId) { $("chainValidation").textContent = "请选择落地节点。"; return; }
    if (enabled && (!authorized || !$("chainLandingAuthorized").checked)) { $("chainValidation").textContent = "启用前需分别明确授权链路和 Chain 落地。"; return; }
    if (enabled && (!chainFrontDraft.length || chainFrontDraft.includes(landingNodeId))) { $("chainValidation").textContent = "启用链路需有至少一个非落地的前置节点。"; return; }
    if (enabled && chainFrontDraft.some(id => !artifact?.nodes.some(node => node.nodeId === id && node.groups.includes("Front")))) { $("chainValidation").textContent = "前置节点必须当前具备 Front 资格。"; return; }
    const next = clone(config), existing = next.chainPaths.find(item => item.pathId === chainEditingId);
    if (next.chainPaths.some(item => item.pathId === pathId && item.pathId !== chainEditingId)) { $("chainValidation").textContent = "路径 ID 已存在。"; return; }
    const role = { nodeId: landingNodeId, chainOnly: $("chainLandingOnly").checked, authorized: $("chainLandingAuthorized").checked };
    const roleIndex = next.chainLandings.findIndex(item => item.nodeId === landingNodeId);
    if (roleIndex >= 0) next.chainLandings[roleIndex] = role; else next.chainLandings.push(role);
    const path = { pathId, landingNodeId, frontNodeIds: [...chainFrontDraft], businessGroups, authorized, enabled, overrideLandingRestrictions: false };
    if (existing) next.chainPaths = next.chainPaths.map(item => item.pathId === chainEditingId ? path : item); else next.chainPaths.push(path);
    const errors = engine.validateConfig(next);
    if (errors.length) { $("chainValidation").textContent = `配置无效：${errors.slice(0, 3).join("；")}`; return; }
    const built = engine.buildArtifact(manifest, next, { nowMs: Date.now() });
    const result = built.artifact?.chainInstances.find(item => item.pathId === pathId);
    if (enabled && (!built.ok || !result?.enabled)) { $("chainValidation").textContent = `链路结构未通过：${result?.reasons?.join("、") || built.errors.join("、")}`; return; }
    const before = clone(config); config = next; noteMutation(before); chainEditingId = pathId;
    const select = $("chainPathSelect"); select.replaceChildren(new Option("新建路径…", ""));
    for (const item of config.chainPaths) select.append(new Option(`${item.pathId} · ${artifact?.chainInstances.find(record => record.pathId === item.pathId)?.status || "UNVERIFIED"}`, item.pathId));
    renderChainForm(config.chainPaths.find(item => item.pathId === pathId));
    setBanner("Chain 路径已保存到本地规则；尚未写入服务器或执行真实连通性测试。", "success");
  }
  function deleteChainPath() {
    if (!chainEditingId) return;
    const before = clone(config);
    // Chain-only is a separate safety role. Removing a path does not grant direct egress.
    config = P5Logic.removeChainPathPreservingLanding(config, chainEditingId);
    noteMutation(before); chainEditingId = null;
    const select = $("chainPathSelect"); select.replaceChildren(new Option("新建路径…", ""));
    for (const item of config.chainPaths) select.append(new Option(`${item.pathId} · ${artifact?.chainInstances.find(record => record.pathId === item.pathId)?.status || "UNVERIFIED"}`, item.pathId));
    renderChainForm(null);
    setBanner("已删除路径；专用落地角色仍保留，需单独明确解除。", "success");
  }
  function restoreDefault(sourceId = null, ids = null) {
    const before = clone(config);
    const idSet = new Set(ids || (sourceId ? getNodeIdsBySource(sourceId) : [...selected]));
    config = P5Logic.restoreManagedRules(config, { sourceId, nodeIds: [...idSet] });
    noteMutation(before); setBanner("已清除所选对象由编辑器创建的用途限制；质量、地区和检测豁免设置保留。", "success");
  }
  function applyProperties(clear = false) {
    const before = clone(config);
    const ids = [...selected];
    if (!clear && $("probePolicy").value) {
      const blocked = ids.some(id => config.sourceOverrides[currentNodeMap().get(id)?.sourceId]?.probePolicy === "never" && $("probePolicy").value !== "never");
      if (blocked) { setBanner("所选节点包含永久免测来源，不能将它改为允许检测。", "warning"); return; }
    }
    for (const id of ids) {
      const sourceId = currentNodeMap().get(id)?.sourceId;
      const sourceExempt = config.sourceOverrides[sourceId]?.probePolicy === "never";
      if (clear) { if (sourceExempt) delete config.nodeOverrides[id]?.probePolicy; else delete config.nodeOverrides[id]; if (config.nodeOverrides[id] && !Object.keys(config.nodeOverrides[id]).length) delete config.nodeOverrides[id]; continue; }
      const record = { ...(config.nodeOverrides[id] || {}) };
      const quality = $("qualityOverride").value; const region = $("regionOverride").value.trim().toUpperCase(); const probe = $("probePolicy").value;
      const add = $("attributesAdd").value.split(",").map(v => v.trim()).filter(Boolean); const remove = $("attributesRemove").value.split(",").map(v => v.trim()).filter(Boolean);
      if (quality) record.qualityOverride = quality;
      if (region) record.regionOverride = region;
      if (probe) record.probePolicy = probe;
      if (add.length) record.attributesAdd = unique(add);
      if (remove.length) record.attributesRemove = unique(remove);
      if (Object.keys(record).length) config.nodeOverrides[id] = record; else delete config.nodeOverrides[id];
    }
    noteMutation(before); setBanner(clear ? "已清除所选节点的人工属性；A2 检测结论没有被修改。" : "已保存人工属性；测量结果仍来自 A2，未被改写。", "success");
  }
  function toggleFront() {
    const before = clone(config);
    const ids = [...selected]; config.frontNodes ||= [];
    const hasAll = ids.every(id => config.frontNodes.some(item => item.nodeId === id));
    config.frontNodes = config.frontNodes.filter(item => !ids.includes(item.nodeId));
    if (!hasAll) for (const id of ids) config.frontNodes.push({ nodeId: id });
    noteMutation(before);
  }
  function saveFrontRoles() {
    if (!config) return;
    const scope = $("frontRoleScope").value;
    const sourceId = $("ruleSource").value;
    const ids = [...selected];
    if (scope === "source" && !sourceId) { setBanner("来源级前置池角色请先选择来源。", "warning"); return; }
    if (scope === "exact" && !ids.length) { setBanner("精确前置池角色请先选择节点。", "warning"); return; }
    const before = clone(config); config.frontRoleRules ||= [];
    for (const role of ["Mine", "COS"]) {
      const checked = $(role === "Mine" ? "frontRoleMine" : "frontRoleCos").checked;
      const targets = scope === "source" ? [sourceId] : ids;
      for (const target of targets) {
        config.frontRoleRules = config.frontRoleRules.filter(rule => !(rule.scope === scope && rule.role === role && (scope === "source" ? rule.sourceId === target : rule.nodeId === target)));
        if (checked) config.frontRoleRules.push({ id: `front-role-${crypto.randomUUID?.() || `${Date.now()}-${Math.random().toString(16).slice(2)}`}`, scope, ...(scope === "source" ? { sourceId: target } : { nodeId: target }), role });
      }
    }
    noteMutation(before); setBanner("前置池角色已单独保存；角色本身不授予普通出口或 Front 资格。", "success");
  }
  function openRebind(item) {
    const refs = allSpecialReferences(); const categories = refs.get(item.nodeId) || new Set();
    $("rebindSummary").textContent = `${item.displayName} → 选择新 Node ID。只迁移选中的用途、人工属性或链路引用；不复制旧检测结果。`;
    const select = $("rebindTarget"); select.replaceChildren();
    for (const node of manifest.nodes) { const option = document.createElement("option"); option.value = node.nodeId; option.textContent = `${node.sourceId} · ${node.displayName} (${node.nodeId.slice(-8)})`; select.append(option); }
    const host = $("rebindOptions"); host.replaceChildren();
    for (const [key, label] of [["rules", "精确业务用途规则"], ["override", "人工属性"], ["front", "Front 资格"], ["landing", "Chain 落地角色"], ["chainRefs", "Chain 路径前置或落地引用"]]) {
      const relevant = key === "rules" ? categories.has("精确用途规则") : key === "override" ? categories.has("人工节点属性") : key === "front" ? categories.has("Front 资格") : key === "landing" ? categories.has("Chain 落地角色") : [...categories].some(c => c.startsWith("链路 "));
      if (!relevant) continue; const l = document.createElement("label"), cb = document.createElement("input"); cb.type = "checkbox"; cb.value = key; cb.checked = true; l.append(cb, document.createTextNode(label)); host.append(l);
    }
    $("rebindDialog").dataset.oldId = item.nodeId; $("rebindDialog").showModal();
  }
  function doRebind() {
    const oldId = $("rebindDialog").dataset.oldId, newId = $("rebindTarget").value; if (!newId || oldId === newId) return;
    const before = clone(config);
    const options = new Set([...$("rebindOptions").querySelectorAll("input:checked")].map(x => x.value));
    if (!options.size) { setBanner("请至少选择一类要迁移的设置。", "warning"); return; }
    const oldOverride = config.nodeOverrides[oldId], targetOverride = config.nodeOverrides[newId];
    if (options.has("override") && oldOverride && targetOverride && Object.keys(oldOverride).some(k => targetOverride[k] != null && engine.stable(targetOverride[k]) !== engine.stable(oldOverride[k]))) { setBanner("目标节点已有冲突属性；请先人工处理冲突，再分批迁移。", "warning"); return; }
    config = P5Logic.rebindSettings(config, oldId, newId, options);
    $("rebindDialog").close(); noteMutation(before); setBanner("已迁移所选配置字段；测量结果没有从旧身份复制。", "success");
  }
  function resetSourceFilters() { filtersInitialized = false; renderSourceFiltersIfNeeded(); }
  function installData(a2, configValue, options = {}) {
    manifest = parseManifest(a2); config = configValue; originalConfig = clone(configValue); previousManifest = options.previous || null; specialArchive = options.archive || [];
    selected.clear(); filtersInitialized = false; serverHash = options.sha256 !== undefined ? options.sha256 : serverHash; serverStatus = options.status !== undefined ? options.status : serverStatus; online = options.online ?? online;
    resetSourceFilters(); render();
  }
  async function fileJson(file) { return JSON.parse(await file.text()); }
  async function readFile(file, asConfig = false) {
    if (!file) return;
    try {
      if (asConfig) { const next = parseConfigText(await file.text()); if (!manifest) throw new Error("请先导入 A2"); config = next; if (!online) originalConfig = clone(next); undoConfig = null; render(); setBanner(`已导入并校验 ${file.name}。`, "success"); }
      else { const data = await fileJson(file); if (file === $("a2File").files[0]) { manifest = parseManifest(data); selected.clear(); resetSourceFilters(); render(); }
        else if (file === $("previousFile").files[0]) { previousManifest = parseManifest(data); render(); }
        setBanner(`已载入 ${file.name}。`, "success"); }
    } catch (error) { setBanner(error.message, "error"); }
  }
  function downloadConfig() {
    try {
      const text = configText(); const blob = new Blob([text], { type: "text/javascript;charset=utf-8" }); const url = URL.createObjectURL(blob); const link = document.createElement("a"); link.href = url; link.download = "group_config.js"; link.style.display = "none"; document.body.append(link); link.click(); link.remove(); setTimeout(() => URL.revokeObjectURL(url), 30000);
      $("configText").value = text; $("configText").focus(); $("configText").select(); setBanner("已触发 group_config.js 下载。若浏览器拦截，可在高级文本框手工复制。", "success");
    } catch { $("configText").value = configText(); $("configText").focus(); $("configText").select(); setBanner("下载受浏览器限制；完整配置已在高级文本框选中，可手工复制。", "warning"); }
  }
  const nativeFiles = {
    runner: "P5 Native Runner", a2: "P5 Native A2", previousA2: "P5 Native A2 Previous",
    config: "P5 Native Group Config", exclusions: "P5 Native Source Exclusions",
    status: "P5 Native Status", archive: "P5 Native Special Archive"
  };
  async function nativeRecord(name) {
    const response = await fetch(`/api/wholeFile/${encodeURIComponent(name)}`, { cache: "no-store" });
    const body = await response.json().catch(() => ({}));
    if (!response.ok || body.status !== "success" || !body.data) throw new Error(body.error?.message || `无法读取原生文件 (${response.status})`);
    return body.data;
  }
  async function nativeTrigger(mode, params = {}) {
    const query = new URLSearchParams({ mode, ...params });
    const response = await fetch(`/api/file/${encodeURIComponent(nativeFiles.runner)}?${query}`, { cache: "no-store" });
    const body = await response.text();
    if (!response.ok) throw new Error(`Sub-Store 执行失败 (${response.status})`);
    let result;
    try { result = JSON.parse(body); } catch { throw new Error("Sub-Store 返回了无效结果"); }
    if (result.result === "failed") throw new Error(result.errorCategory || "原生处理失败");
    return result;
  }
  async function nativeHash(value) {
    if (globalThis.crypto?.subtle) {
      const bytes = new TextEncoder().encode(value), digest = await crypto.subtle.digest("SHA-256", bytes);
      return [...new Uint8Array(digest)].map(byte => byte.toString(16).padStart(2, "0")).join("");
    }
    return engine.digest(value);
  }
  async function api(path, options = {}) {
    const method = options.method || "GET";
    if (window.location.protocol === "file:") throw new Error("离线文件模式不连接 Sub-Store；请使用在线同源页面或导入/导出文件");
    if (path === "/api/status" && method === "GET") return JSON.parse((await nativeRecord(nativeFiles.status)).content || "{}");
    if (path === "/api/private-a2" && method === "GET") return JSON.parse((await nativeRecord(nativeFiles.a2)).content || "{}");
    if (path === "/api/previous-a2" && method === "GET") {
      try { return JSON.parse((await nativeRecord(nativeFiles.previousA2)).content || "null"); } catch { return null; }
    }
    if (path === "/api/special-archive" && method === "GET") {
      try { return JSON.parse((await nativeRecord(nativeFiles.archive)).content || "{}"); } catch { return { items: [] }; }
    }
    if (path === "/api/source-exclusions" && method === "GET") {
      const value = JSON.parse((await nativeRecord(nativeFiles.exclusions)).content || "{}");
      return { ...value, sha256: await nativeHash(JSON.stringify(value)) };
    }
    if (path === "/api/source-exclusions" && method === "POST") {
      const requested = JSON.parse(options.body || "{}");
      const old = await nativeRecord(nativeFiles.exclusions), oldValue = JSON.parse(old.content || "{}");
      if (requested.expectedSha256 !== await nativeHash(JSON.stringify(oldValue))) throw new Error("配置已被其他操作修改，请重新连接后再保存");
      const value = { schemaVersion: "p5-source-exclusions/v1", sourceIds: [...new Set(requested.sourceIds || [])].sort(), subscriptionNames: oldValue.subscriptionNames || [] };
      const saved = await fetch(`/api/file/${encodeURIComponent(nativeFiles.exclusions)}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ content: JSON.stringify(value) }) });
      if (!saved.ok) throw new Error(`来源清单保存失败 (${saved.status})`);
      return { ...value, sha256: await nativeHash(JSON.stringify(value)) };
    }
    if (path === "/api/config" && method === "GET") {
      const item = await nativeRecord(nativeFiles.config);
      return { configText: item.content || "", sha256: await nativeHash(item.content || "") };
    }
    if (path === "/api/config" && method === "POST") {
      const requested = JSON.parse(options.body || "{}");
      const current = await nativeRecord(nativeFiles.config), currentText = current.content || "";
      if (requested.expectedSha256 !== await nativeHash(currentText)) throw new Error("配置已被其他操作修改，请重新连接后再保存");
      parseConfigText(requested.configText);
      const saved = await fetch(`/api/file/${encodeURIComponent(nativeFiles.config)}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ content: requested.configText }) });
      if (!saved.ok) throw new Error(`规则保存失败 (${saved.status})`);
      return { sha256: await nativeHash(requested.configText), status: await api("/api/status") };
    }
    if (path === "/api/source-discovery" && method === "GET") return nativeTrigger("discover");
    if (path === "/api/generate") return nativeTrigger("generate");
    if (path === "/api/refresh") return nativeTrigger("refresh");
    if (path === "/api/refresh-source") return nativeTrigger("refresh", JSON.parse(options.body || "{}"));
    if (path === "/api/source-identity/confirm") return nativeTrigger("confirmIdentity", JSON.parse(options.body || "{}"));
    if (path === "/api/ipquality/plan") return nativeTrigger("ipqualityPlan");
    if (path === "/api/ipquality/run") {
      const requested = JSON.parse(options.body || "{}").nodeIds || [];
      return nativeTrigger("ipquality", { nodeIds: requested.join(",") });
    }
    if (path === "/api/restore-last-good") return nativeTrigger("restore");
    throw new Error(`此操作尚未接入 Sub-Store 原生 API: ${path}`);
  }
  async function connect() {
    if (dirty() && !confirm("连接会载入 VPS 当前规则并替换本地未保存修改。继续？")) return;
    try {
      const [status, a2, configResult, previous, archive, exclusions, discovery] = await Promise.all([api("/api/status"), api("/api/private-a2"), api("/api/config"), api("/api/previous-a2"), api("/api/special-archive"), api("/api/source-exclusions"), api("/api/source-discovery")]);
      const parsedConfig = parseConfigText(configResult.configText);
      excludedSourceIds = new Set(exclusions.sourceIds || []);
      discoverySources = Array.isArray(discovery.sources) ? discovery.sources : [];
      installData(a2, parsedConfig, { previous: previous?.nodes ? previous : null, archive: archive.items || [], sha256: configResult.sha256, status, online: true });
      setBanner("已通过 Sub-Store 同源文件 API 读取 A2 和分组规则；完整节点凭据不会载入浏览器。", "success");
    } catch (error) { setBanner(`私有服务器连接失败：${error.message}。离线导入和导出仍可继续。`, "warning"); }
  }
  async function generateOnly() {
    try {
      setBanner("正在由 Sub-Store 读取当前有效快照生成配置…", "info");
      const result = await api("/api/generate", { method: "POST", body: "{}", headers: { "Content-Type": "application/json" } });
      if (result.result !== "pass" || !Number.isFinite(result.profileCount)) throw new Error(result.errorCategory || "配置生成未确认成功");
      generation = result; serverStatus = result.status || await api("/api/status"); render();
      setBanner(`已生成 ${result.profileCount} 套配置；前处理与 IPQuality 未运行。`, "success"); return true;
    } catch (error) {
      setBanner(`配置生成失败：${error.message}。服务器保留上一份 last-good 运行配置。`, "error");
      try { serverStatus = await api("/api/status"); render(); } catch {}
      return false;
    }
  }
  async function saveAndGenerate() {
    try {
      const savingConfig = clone(config), text = configText(savingConfig); setBanner("正在校验并保存规则…", "info");
      const saved = await api("/api/config", { method: "POST", body: JSON.stringify({ configText: text, expectedSha256: serverHash }), headers: { "Content-Type": "application/json" } });
      serverHash = saved.sha256; originalConfig = savingConfig; serverStatus = saved.status; render(); setBanner(dirty() ? "保存时你又修改了本地规则；已保存版本开始生成，后续编辑仍标记为未保存。" : "分组配置已原子保存；最终 YAML 尚未确认更新。", "success");
      await generateOnly();
    } catch (error) { setBanner(`保存未完成：${error.message}。现有配置和运行产物保持可用。`, "error"); try { serverStatus = await api("/api/status"); render(); } catch {} }
  }
  async function toggleSourceExclusion(sourceId) {
    if (!online || !confirm("此操作只修改来源纳入清单，不会立即请求订阅。需随后单独刷新节点库才生效。继续？")) return;
    try {
      const current = await api("/api/source-exclusions");
      const ids = new Set(current.sourceIds || []);
      if (ids.has(sourceId)) ids.delete(sourceId); else ids.add(sourceId);
      const saved = await api("/api/source-exclusions", { method: "POST", body: JSON.stringify({ sourceIds: [...ids].sort(), expectedSha256: current.sha256 }), headers: { "Content-Type": "application/json" } });
      excludedSourceIds = new Set(saved.sourceIds); discoverySources = (await api("/api/source-discovery")).sources || []; render();
      setBanner("来源纳入清单已更新；尚未刷新或请求任何来源。", "success");
    } catch (error) { setBanner(`来源清单未保存：${error.message}。未触发订阅刷新。`, "error"); }
  }
  async function refreshNodes() {
    if (dirty()) { setBanner("先保存并生成，或导出规则后再刷新节点库；本次刷新未发送来源请求。", "warning"); return; }
    if (!confirm("这会按统一发现结果刷新当前纳入的机场及本地节点；每个来源调用一次，不对已排除来源、受保护来源运行 IPQuality，也不运行延迟检测。继续？")) return;
    try { setBanner("正在刷新机场节点库；请等待 Sub-Store 完成…", "info"); const result = await api("/api/refresh", { method: "POST", body: "{}", headers: { "Content-Type": "application/json" } });
      const [a2, previous, archive, status, discovery] = await Promise.all([api("/api/private-a2"), api("/api/previous-a2"), api("/api/special-archive"), api("/api/status"), api("/api/source-discovery")]);
      discoverySources = discovery.sources || [];
      installData(a2, config, { previous: previous?.nodes ? previous : null, archive: archive.items || [], sha256: serverHash, status, online: true });
      const exclusions = await api("/api/source-exclusions"); excludedSourceIds = new Set(exclusions.sourceIds || []);
      setBanner(`节点库刷新完成：${result.sourceFetchInvocations ?? result.feedFetches ?? 0} 次来源获取调用；IPQuality 与延迟检测新增 0。`, "success"); await generateOnly();
    } catch (error) { setBanner(`节点库刷新失败：${error.message}。保留上一有效 A1/A2。`, "error"); }
  }
  async function refreshOneSource(sourceId, sourceName) {
    if (!online || dirty()) { setBanner("请先连接私有服务器并保存规则；本次未请求来源。", "warning"); return; }
    if (!confirm(`仅刷新来源“${sourceName}”一次，并重新生成四套 YAML？其他来源快照不变，不运行 IPQuality 或延迟检测。`)) return;
    try {
      setBanner(`正在单独刷新来源“${sourceName}”…`, "info");
      const result = await api("/api/refresh-source", { method: "POST", body: JSON.stringify({ sourceId }), headers: { "Content-Type": "application/json" } });
      const [a2, previous, archive, status, discovery] = await Promise.all([api("/api/private-a2"), api("/api/previous-a2"), api("/api/special-archive"), api("/api/status"), api("/api/source-discovery")]);
      discoverySources = discovery.sources || [];
      installData(a2, config, { previous: previous?.nodes ? previous : null, archive: archive.items || [], sha256: serverHash, status, online: true });
      const fetchCount = result.feedFetches ?? result.sourceFetchInvocations ?? result.refresh?.feedFetches ?? 0;
      if (await generateOnly()) setBanner(`单来源刷新完成：${fetchCount} 次来源获取调用；未运行 IPQuality 或延迟检测，四套 YAML 已更新。`, "success");
    } catch (error) { setBanner(`单来源刷新未完成：${error.message}。其他来源及现有运行配置保持可用。`, "error"); }
  }
  async function confirmSourceIdentity(currentSourceId, sourceName, identityFingerprint, previousSourceId) {
    if (!previousSourceId) { setBanner("先选择要关联的历史来源；本次未请求来源。", "warning"); return; }
    if (!online || dirty()) { setBanner("请先连接私有服务器并保存规则；本次未请求来源。", "warning"); return; }
    const detail = discoverySources.find(source => source.sourceId === currentSourceId)?.identityCandidateDetails?.find(item => item.sourceId === previousSourceId);
    const previousLabel = detail?.sourceName || "历史来源（待确认）";
    if (!confirm(`将“${sourceName}”关联到历史来源“${previousLabel}”，并只请求该来源一次后生成四套 YAML？这会迁移该来源的稳定身份与现有规则，不会请求其他机场或运行 IPQuality。`)) return;
    try {
      setBanner(`正在确认来源映射并仅刷新“${sourceName}”…`, "info");
      const result = await api("/api/source-identity/confirm", { method: "POST", body: JSON.stringify({ identityFingerprint, sourceId: previousSourceId }), headers: { "Content-Type": "application/json" } });
      const [a2, previous, archive, status, discovery] = await Promise.all([api("/api/private-a2"), api("/api/previous-a2"), api("/api/special-archive"), api("/api/status"), api("/api/source-discovery")]);
      discoverySources = discovery.sources || [];
      installData(a2, config, { previous: previous?.nodes ? previous : null, archive: archive.items || [], sha256: serverHash, status, online: true });
      const fetchCount = result.feedFetches ?? result.sourceFetchInvocations ?? result.refresh?.feedFetches ?? 0;
      if (await generateOnly()) setBanner(`来源映射已确认：${fetchCount} 次来源获取调用；未运行 IPQuality 或延迟检测，四套 YAML 已更新。`, "success");
    } catch (error) { setBanner(`来源映射未完成：${error.message}。旧身份和最近有效配置继续保留。`, "error"); }
  }
  async function refreshIpquality() {
    if (dirty()) { setBanner("先保存当前分组规则，再运行 IPQuality；避免检测完成后按旧配置生成运行文件。", "warning"); return; }
    try { const plan = await api("/api/ipquality/plan"); const count = plan.selectedCount || 0;
      if (plan.result !== "pass") throw new Error(plan.errorCategory || "IPQUALITY_PLAN_UNAVAILABLE");
      if (!count) { setBanner(`当前没有符合条件的普通节点；受保护来源 ${plan.protectedSourceCount || 0} 个、Chain 落地免测。未发起网络请求。`, "success"); return; }
      const requestedNodeIds = [...selected];
      if (requestedNodeIds.length < 1 || requestedNodeIds.length > 3) { setBanner("请先从节点清单明确选择 1–3 个普通节点，再运行 IPQuality；本次未发起网络请求。", "warning"); return; }
      const eligible = new Set(plan.eligibleNodeIds || []);
      if (requestedNodeIds.some(nodeId => !eligible.has(nodeId))) throw new Error("所选节点不在普通节点检测范围内");
      const requestedNames = requestedNodeIds.map(nodeId => manifest.nodes.find(node => node.nodeId === nodeId)?.displayName || nodeId);
      if (!confirm(`本次仅检测所选 ${requestedNodeIds.length} 个普通节点：\n${requestedNames.join("\n")}\n受保护来源及 Chain 落地免测。确认执行？`)) return;
      const result = await api("/api/ipquality/run", { method: "POST", body: JSON.stringify({ nodeIds: requestedNodeIds }), headers: { "Content-Type": "application/json" } });
      if (result.result !== "pass" || result.checked !== requestedNodeIds.length) throw new Error(result.errorCategory || "IPQUALITY_RESULT_NOT_CONFIRMED");
      if ((result.checked || 0) > 0) {
        const latest = parseManifest(await api("/api/private-a2"));
        const availableIds = new Set(latest.nodes.map(node => node.nodeId));
        manifest = latest; selected = new Set([...selected].filter(nodeId => availableIds.has(nodeId)));
        filtersInitialized = false; resetSourceFilters(); render();
      }
      if (await generateOnly()) setBanner(`IPQuality 完成并写回节点属性：${result.checked} 个；已重新生成四套 YAML。`, "success");
    } catch (error) { setBanner(`IPQuality 入口未执行：${error.message}。没有以分组刷新触发检测。`, "warning"); }
  }
  async function restoreLastGood() {
    if (!serverHash || !confirm("将当前分组规则恢复到最近一次成功生成的版本，并重新生成四套 YAML。继续？")) return;
    try {
      const restored = await api("/api/restore-last-good", { method: "POST", body: JSON.stringify({ expectedSha256: serverHash }), headers: { "Content-Type": "application/json" } });
      const value = await api("/api/config"); config = parseConfigText(value.configText); originalConfig = clone(config); serverHash = value.sha256; serverStatus = restored.status; undoConfig = null; render();
      await generateOnly();
    } catch (error) { setBanner(`恢复未完成：${error.message}`, "error"); }
  }

  $("demoButton").addEventListener("click", () => { try { installData(clone(fixtureA2), parseConfigText(fixtureConfig), { online: false, status: null, sha256: null }); setBanner("虚构演示数据已载入；所有节点地址均为占位身份，未执行网络请求。", "success"); } catch (error) { setBanner(error.message, "error"); } });
  $("a2File").addEventListener("change", ev => readFile(ev.target.files[0])); $("previousFile").addEventListener("change", ev => readFile(ev.target.files[0])); $("configFile").addEventListener("change", ev => readFile(ev.target.files[0], true));
  $("searchInput").addEventListener("input", render); for (const id of ["sourceFilter", "regionFilter", "qualityFilter", "attributeFilter"]) $(id).addEventListener("change", render);
  $("selectVisibleButton").addEventListener("click", () => { for (const node of filteredManifestNodes()) selected.add(node.nodeId); render(); }); $("clearSelectionButton").addEventListener("click", () => { selected.clear(); render(); });
  $("assignButton").addEventListener("click", () => { try { applyAssignment(); } catch (error) { setBanner(error.message, "warning"); } });
  $("operationSelect").addEventListener("change", render);
  $("keywordSource").addEventListener("change", render);
  $("namingMode").addEventListener("change", commitNamingMode);
  $("frontRoleScope").addEventListener("change", render);
  $("ruleSource").addEventListener("change", () => { if ($("frontRoleScope").value === "source") render(); });
  $("restoreSelectionButton").addEventListener("click", () => { const src = $("ruleSource").value; if (!selected.size && !src) { setBanner("请选中节点，或先选择要恢复默认的来源。", "warning"); return; } restoreDefault(selected.size ? null : src, selected.size ? [...selected] : null); });
  $("savePropertiesButton").addEventListener("click", () => applyProperties(false)); $("clearPropertiesButton").addEventListener("click", () => applyProperties(true)); $("frontToggleButton").addEventListener("click", toggleFront); $("saveFrontRolesButton").addEventListener("click", saveFrontRoles);
  $("undoButton").addEventListener("click", () => { if (!undoConfig) return; config = clone(undoConfig); undoConfig = null; refresh(); });
  $("exportButton").addEventListener("click", downloadConfig); $("copySelectButton").addEventListener("click", () => { $("configText").focus(); $("configText").select(); setBanner("完整规则文本已选中；可用键盘复制。", "success"); });
  $("connectButton").addEventListener("click", connect); $("saveButton").addEventListener("click", saveAndGenerate); $("generateButton").addEventListener("click", generateOnly); $("refreshButton").addEventListener("click", refreshNodes); $("ipqButton").addEventListener("click", refreshIpquality);
  $("restoreConfigButton").addEventListener("click", restoreLastGood);
  $("chainPathSelect").addEventListener("change", () => renderChainForm(config.chainPaths.find(item => item.pathId === $("chainPathSelect").value) || null));
  $("chainNewButton").addEventListener("click", () => renderChainForm(null));
  $("chainFrontAdd").addEventListener("click", () => { const id = $("chainFrontChoice").value; if (id && !chainFrontDraft.includes(id)) chainFrontDraft.push(id); fillChainFrontOrder(); });
  $("chainSaveButton").addEventListener("click", saveChainPath); $("chainDeleteButton").addEventListener("click", deleteChainPath); $("chainCloseButton").addEventListener("click", () => $("chainDialog").close());
  $("rebindForm").addEventListener("submit", ev => { if (ev.submitter?.id !== "confirmRebind") return; ev.preventDefault(); doRebind(); });
  for (const target of [$("groupCards"), document.querySelector(".auto-zone")]) target.addEventListener("dragover", ev => ev.preventDefault());
  document.querySelector(".auto-zone").addEventListener("drop", ev => { ev.preventDefault(); const value = ev.dataTransfer.getData("text/plain"); if (value.startsWith("source:")) restoreDefault(value.slice(7)); else if (value.startsWith("nodes:")) restoreDefault(null, value.slice(6).split(",").filter(Boolean)); });
  render();
})();
