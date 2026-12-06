(function (root, factory) {
  const api = factory();
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  if (root) root.P5Logic = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";
  const businessGroups = ["Proxy", "AI", "Dev", "Social", "YouTube", "Streaming", "Google", "Microsoft", "Crypto", "PayPal", "Games", "Apple", "SIM Service"];
  const clone = value => JSON.parse(JSON.stringify(value));
  function collectSpecialReferences(config) {
    const refs = new Map();
    const add = (id, kind) => { if (!id) return; const set = refs.get(id) || new Set(); set.add(kind); refs.set(id, set); };
    for (const rule of config?.rules || []) if (rule.scope === "exact") for (const id of rule.selector?.nodeIds || []) add(id, "精确用途规则");
    for (const id of Object.keys(config?.nodeOverrides || {})) add(id, "人工节点属性");
    for (const item of config?.frontNodes || []) add(item.nodeId, "Front 资格");
    for (const item of config?.chainLandings || []) add(item.nodeId, "Chain 落地角色");
    for (const path of config?.chainPaths || []) {
      add(path.landingNodeId, `链路 ${path.pathId} 落地`);
      for (const id of path.frontNodeIds || []) add(id, `链路 ${path.pathId} 前置`);
    }
    return refs;
  }
  function compareSnapshots(previous, current, config, archive = []) {
    const oldNodes = new Map((previous?.nodes || []).map(node => [node.nodeId, node]));
    const nodes = new Map((current?.nodes || []).map(node => [node.nodeId, node]));
    const oldStates = new Map((previous?.sourceStates || []).map(state => [state.sourceId, state]));
    const states = new Map((current?.sourceStates || []).map(state => [state.sourceId, state]));
    const archived = new Map(archive.map(item => [item.nodeId, item]));
    const renamed = [];
    for (const [id, node] of nodes) {
      const old = oldNodes.get(id);
      if (old && old.displayName !== node.displayName) renamed.push({ nodeId: id, sourceId: node.sourceId, from: old.displayName, to: node.displayName });
    }
    const added = [...nodes.values()].filter(node => !oldNodes.has(node.nodeId));
    const refs = collectSpecialReferences(config), orphans = [];
    for (const [id, kinds] of refs) {
      if (nodes.has(id)) continue;
      const old = oldNodes.get(id) || archived.get(id) || {};
      const sourceId = old.sourceId || null;
      const state = sourceId ? states.get(sourceId) : null;
      const previousState = sourceId ? oldStates.get(sourceId) : null;
      let status, hold = false;
      if (state && ["temporaryFailure", "firstFailure"].includes(state.status)) { status = "来源获取失败；暂不判定节点消失"; hold = true; }
      else if (state?.status === "removed") status = "来源已主动移除；特殊规则仍保留";
      else if (state && ["success", "emptySuccess"].includes(state.status)) status = "来源刷新成功后特殊节点仍缺失，需要人工处理";
      else if (previousState && ["temporaryFailure", "firstFailure"].includes(previousState.status)) { status = "最近来源状态为失败；暂不判定节点消失"; hold = true; }
      else { status = "当前来源状态不足；暂不自动删除特殊规则"; hold = true; }
      const sameNameCandidate = old.displayName ? added.find(node => node.sourceId === sourceId && node.displayName === old.displayName) : null;
      orphans.push({ nodeId: id, sourceId, displayName: old.displayName || id, region: old.region || "Unknown", kinds: [...kinds], status, hold, sameNameCandidate: sameNameCandidate?.nodeId || null });
    }
    return { added, renamed, orphans };
  }
  function archiveSpecialReferences(previous, current, config, archive = [], archivedAt = new Date().toISOString()) {
    const refs = collectSpecialReferences(config);
    const currentIds = new Set((current?.nodes || []).map(node => node.nodeId));
    const archived = new Map((archive || []).filter(item => item?.nodeId).map(item => [item.nodeId, item]));
    for (const node of previous?.nodes || []) {
      const kinds = refs.get(node.nodeId);
      if (!kinds || currentIds.has(node.nodeId)) continue;
      const old = archived.get(node.nodeId) || {};
      archived.set(node.nodeId, {
        nodeId: node.nodeId, sourceId: node.sourceId,
        displayName: node.displayName || old.displayName || node.nodeId,
        region: node.region || old.region || "Unknown",
        kinds: [...kinds].sort(), archivedAt: old.archivedAt || archivedAt,
      });
    }
    return [...archived.values()].sort((a, b) => a.nodeId.localeCompare(b.nodeId));
  }
  function restoreManagedRules(config, { nodeIds = [], sourceId = null } = {}) {
    const result = clone(config), ids = new Set(nodeIds);
    result.rules = result.rules.filter(rule => {
      if (!rule.id.startsWith("p5-ui-") || !(rule.groups || []).some(group => businessGroups.includes(group))) return true;
      if (sourceId && ["source", "condition"].includes(rule.scope) && rule.selector?.sourceIds?.includes(sourceId)) return false;
      if (rule.scope === "exact" && rule.selector?.nodeIds?.some(id => ids.has(id))) return false;
      return true;
    });
    return result;
  }
  function rebindSettings(config, oldId, newId, categories) {
    const result = clone(config), selected = new Set(categories);
    if (selected.has("rules")) for (const rule of result.rules || []) if (rule.scope === "exact" && rule.selector?.nodeIds?.includes(oldId)) rule.selector.nodeIds = rule.selector.nodeIds.map(id => id === oldId ? newId : id);
    if (selected.has("override") && result.nodeOverrides?.[oldId]) { result.nodeOverrides[newId] = { ...(result.nodeOverrides[newId] || {}), ...result.nodeOverrides[oldId] }; delete result.nodeOverrides[oldId]; }
    if (selected.has("front")) { const has = (result.frontNodes || []).some(item => item.nodeId === oldId); result.frontNodes = (result.frontNodes || []).filter(item => item.nodeId !== oldId); if (has && !result.frontNodes.some(item => item.nodeId === newId)) result.frontNodes.push({ nodeId: newId }); }
    if (selected.has("landing")) for (const role of result.chainLandings || []) if (role.nodeId === oldId) role.nodeId = newId;
    if (selected.has("chainRefs")) for (const path of result.chainPaths || []) { if (path.landingNodeId === oldId) path.landingNodeId = newId; path.frontNodeIds = [...new Set(path.frontNodeIds.map(id => id === oldId ? newId : id))]; }
    return result;
  }
  return { collectSpecialReferences, compareSnapshots, archiveSpecialReferences, restoreManagedRules, rebindSettings };
});
