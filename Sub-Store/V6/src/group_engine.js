function createP3GroupEngine() {
  const groups = ["Proxy", "AI", "Dev", "Social", "YouTube", "Streaming", "Google", "Microsoft", "Crypto", "PayPal", "Games", "Apple", "SIM Service", "Front", "Chain"];
  const businessGroups = groups.filter(name => !["Front", "Chain"].includes(name));
  const scopeRank = { default: 0, source: 1, condition: 2, exact: 3 };
  const allQuality = new Set(["Trust", "Normal", "Unrated", "UNTESTED", "Risk", "Dead"]);
  const fatalQuality = new Set(["Risk", "Dead"]);
  const allowedOverrides = new Set(["qualityOverride", "regionOverride", "probePolicy", "attributesAdd", "attributesRemove"]);
  const selectorKeys = new Set(["sourceIds", "region", "quality", "attributesAny", "attributesAll", "attributesNone", "displayNameIncludes", "originalNameIncludes", "nodeIds", "multiplier"]);
  const forbiddenOverrideQualities = new Set(["Risk", "Dead"]);

  function stable(value) {
    if (Array.isArray(value)) return `[${value.map(stable).join(",")}]`;
    if (value && typeof value === "object") return `{${Object.keys(value).sort().map(key => `${JSON.stringify(key)}:${stable(value[key])}`).join(",")}}`;
    return JSON.stringify(value);
  }
  function digest(text) {
    let a = 0x811c9dc5, b = 0x9e3779b9;
    for (let i = 0; i < text.length; i++) {
      a = Math.imul(a ^ text.charCodeAt(i), 0x01000193);
      b = Math.imul(b ^ text.charCodeAt(i), 0x85ebca6b);
    }
    return `${(a >>> 0).toString(16).padStart(8, "0")}${(b >>> 0).toString(16).padStart(8, "0")}`;
  }
  function graphHasCycle(graph) {
    const visiting = new Set(), visited = new Set();
    function visit(name) {
      if (visiting.has(name)) return false;
      if (visited.has(name)) return true;
      visiting.add(name);
      for (const next of graph[name] || []) if (Object.hasOwn(graph, next) && !visit(next)) return false;
      visiting.delete(name);
      visited.add(name);
      return true;
    }
    for (const name of Object.keys(graph || {})) if (!visit(name)) return false;
    return true;
  }
  function validateOverride(record, label, errors) {
    if (!record || typeof record !== "object" || Array.isArray(record)) { errors.push(`${label} must be an object`); return; }
    for (const key of Object.keys(record)) if (!allowedOverrides.has(key)) errors.push(`${label} has unknown key ${key}`);
    if (record.qualityOverride != null && (!allQuality.has(record.qualityOverride) || forbiddenOverrideQualities.has(record.qualityOverride))) errors.push(`${label}.qualityOverride is invalid`);
    if (record.regionOverride != null && (typeof record.regionOverride !== "string" || !/^[A-Z0-9_-]{2,12}$/.test(record.regionOverride))) errors.push(`${label}.regionOverride is invalid`);
    if (record.probePolicy != null && !["default", "ipquality", "never"].includes(record.probePolicy)) errors.push(`${label}.probePolicy is invalid`);
    for (const key of ["attributesAdd", "attributesRemove"]) if (record[key] != null && (!Array.isArray(record[key]) || record[key].some(value => typeof value !== "string"))) errors.push(`${label}.${key} must be a string array`);
  }
  function validateConfig(config) {
    const errors = [];
    if (!config || typeof config !== "object" || Array.isArray(config)) return ["config must be an object"];
    const keys = new Set(["schemaVersion", "revision", "groups", "ordering", "maxStaleSourceMs", "sourceOverrides", "nodeOverrides", "rules", "frontNodes", "frontSourceIds", "frontRoleRules", "naming", "chainLandings", "chainPaths", "crossBusinessFallbacks"]);
    for (const key of Object.keys(config)) if (!keys.has(key)) errors.push(`unknown config key ${key}`);
    if (config.schemaVersion !== "p3-group-config/v1") errors.push("unsupported schemaVersion");
    if (typeof config.revision !== "string" || !config.revision) errors.push("revision must be a nonempty string");
    if (stable(config.groups) !== stable(groups)) errors.push("group catalog mismatch");
    if (config.naming != null) {
      const naming = config.naming;
      const nameFields = new Set(["region", "source", "attributes", "quality", "networkIdentity", "multiplier", "originalName", "nodeId"]);
      if (!naming || typeof naming !== "object" || Array.isArray(naming)) errors.push("naming must be an object");
      else {
        for (const key of Object.keys(naming)) if (!new Set(["mode", "fields"]).has(key)) errors.push(`naming has unknown key ${key}`);
        if (!new Set(["minimal", "balanced", "detailed", "custom"]).has(naming.mode)) errors.push("naming.mode is invalid");
        if (naming.fields != null && (!Array.isArray(naming.fields) || naming.fields.some(field => !nameFields.has(field)) || new Set(naming.fields).size !== naming.fields.length)) errors.push("naming.fields is invalid");
        if (naming.mode === "custom" && !Array.isArray(naming.fields)) errors.push("custom naming requires fields");
      }
    }
    if (config.maxStaleSourceMs != null && (!Number.isFinite(config.maxStaleSourceMs) || config.maxStaleSourceMs <= 0)) errors.push("maxStaleSourceMs must be a positive warning threshold");
    if (!config.ordering || typeof config.ordering !== "object" || Array.isArray(config.ordering)) errors.push("ordering must be an object");
    else for (const [key, value] of Object.entries(config.ordering)) if (!new Set(["source", "region"]).has(key) || !Array.isArray(value) || value.some(x => typeof x !== "string")) errors.push(`ordering.${key} must be a string array`);
    for (const [label, records] of [["sourceOverrides", config.sourceOverrides], ["nodeOverrides", config.nodeOverrides]]) {
      if (!records || typeof records !== "object" || Array.isArray(records)) { errors.push(`${label} must be an object`); continue; }
      for (const [id, record] of Object.entries(records)) {
        if (!id || /[\r\n]/.test(id)) errors.push(`${label} has an invalid selector`);
        validateOverride(record, `${label}.${id}`, errors);
      }
    }
    if (!Array.isArray(config.rules)) errors.push("rules must be an array");
    else {
      const ids = new Set();
      for (const [index, rule] of config.rules.entries()) {
        const label = `rules[${index}]`;
        if (!rule || typeof rule !== "object" || Array.isArray(rule)) { errors.push(`${label} must be an object`); continue; }
        for (const key of Object.keys(rule)) if (!new Set(["id", "scope", "op", "selector", "groups"]).has(key)) errors.push(`${label} has unknown key ${key}`);
        if (typeof rule.id !== "string" || !rule.id || ids.has(rule.id)) errors.push(`${label} has an invalid or duplicate id`);
        ids.add(rule.id);
        if (!(rule.scope in scopeRank)) errors.push(`${label}.scope is invalid`);
        if (!("default add remove only".split(" ").includes(rule.op))) errors.push(`${label}.op is invalid`);
        if (rule.scope === "default" && rule.op !== "default") errors.push(`${label} default scope requires default op`);
        if (rule.scope !== "default" && rule.op === "default") errors.push(`${label} non-default scope cannot use default op`);
        if (!rule.selector || typeof rule.selector !== "object" || Array.isArray(rule.selector)) errors.push(`${label}.selector must be an object`);
        else for (const [key, value] of Object.entries(rule.selector)) {
          if (!selectorKeys.has(key)) errors.push(`${label}.selector has unknown key ${key}`);
          else if (key === "multiplier") {
            const ops = new Set(["eq", "lt", "lte", "gt", "gte"]);
            if (!value || typeof value !== "object" || Array.isArray(value) || Object.keys(value).some(op => !ops.has(op) || !Number.isFinite(value[op]))) errors.push(`${label}.selector.multiplier is invalid`);
          } else if (!Array.isArray(value) || value.some(item => typeof item !== "string")) errors.push(`${label}.selector.${key} must be a string array`);
        }
        if (!Array.isArray(rule.groups) || !rule.groups.length || rule.groups.some(group => !businessGroups.includes(group) && group !== "Front")) errors.push(`${label}.groups is invalid`);
        if (rule.scope === "exact" && (!rule.selector?.nodeIds || rule.selector.nodeIds.length !== 1)) errors.push(`${label} exact scope requires one nodeId`);
      }
    }
    for (const key of ["frontNodes", "frontSourceIds", "chainLandings", "chainPaths"]) if (!Array.isArray(config[key])) errors.push(`${key} must be an array`);
    if (Array.isArray(config.frontNodes)) for (const [i, item] of config.frontNodes.entries()) if (!item || typeof item.nodeId !== "string" || !item.nodeId || Object.keys(item).some(k => k !== "nodeId")) errors.push(`frontNodes[${i}] is invalid`);
    if (Array.isArray(config.frontSourceIds) && config.frontSourceIds.some(id => typeof id !== "string" || !id)) errors.push("frontSourceIds is invalid");
    if (config.frontRoleRules != null) {
      if (!Array.isArray(config.frontRoleRules)) errors.push("frontRoleRules must be an array");
      else {
        const ids = new Set();
        for (const [i, rule] of config.frontRoleRules.entries()) {
          if (!rule || typeof rule !== "object" || !/^[A-Za-z0-9._-]{1,80}$/.test(rule.id || "") || ids.has(rule.id)
            || !["source", "exact"].includes(rule.scope) || !["Mine", "COS"].includes(rule.role)) errors.push(`frontRoleRules[${i}] is invalid`);
          else ids.add(rule.id);
          if (rule?.scope === "source" && (typeof rule.sourceId !== "string" || !rule.sourceId || rule.nodeId != null)) errors.push(`frontRoleRules[${i}] source selector is invalid`);
          if (rule?.scope === "exact" && (typeof rule.nodeId !== "string" || !rule.nodeId || rule.sourceId != null)) errors.push(`frontRoleRules[${i}] node selector is invalid`);
        }
      }
    }
    if (Array.isArray(config.chainLandings)) for (const [i, item] of config.chainLandings.entries()) {
      if (!item || typeof item.nodeId !== "string" || !item.nodeId || Object.keys(item).some(k => !["nodeId", "chainOnly", "authorized"].includes(k)) || (item.chainOnly != null && typeof item.chainOnly !== "boolean") || (item.authorized != null && typeof item.authorized !== "boolean")) errors.push(`chainLandings[${i}] is invalid`);
    }
    if (Array.isArray(config.chainPaths)) {
      const ids = new Set();
      for (const [i, path] of config.chainPaths.entries()) {
        const label = `chainPaths[${i}]`;
        if (!path || typeof path.pathId !== "string" || !path.pathId || ids.has(path.pathId)) { errors.push(`${label}.pathId is invalid or duplicated`); continue; }
        ids.add(path.pathId);
        for (const key of Object.keys(path)) if (!new Set(["pathId", "landingNodeId", "frontNodeIds", "businessGroups", "authorized", "enabled", "overrideLandingRestrictions"]).has(key)) errors.push(`${label} has unknown key ${key}`);
        if (typeof path.landingNodeId !== "string" || !path.landingNodeId || !Array.isArray(path.frontNodeIds) || path.frontNodeIds.some(id => typeof id !== "string")) errors.push(`${label} endpoint references are invalid`);
        if (!Array.isArray(path.businessGroups) || path.businessGroups.some(group => !businessGroups.includes(group))) errors.push(`${label}.businessGroups is invalid`);
        for (const key of ["authorized", "enabled", "overrideLandingRestrictions"]) if (path[key] != null && typeof path[key] !== "boolean") errors.push(`${label}.${key} must be boolean`);
      }
    }
    if (!config.crossBusinessFallbacks || typeof config.crossBusinessFallbacks !== "object" || Array.isArray(config.crossBusinessFallbacks)) errors.push("crossBusinessFallbacks must be an object");
    else for (const [group, refs] of Object.entries(config.crossBusinessFallbacks)) if (!businessGroups.includes(group) || !Array.isArray(refs) || refs.some(ref => ref !== "Proxy")) errors.push(`crossBusinessFallbacks.${group} is invalid`);
    return errors;
  }
  function matchSelector(node, selector = {}) {
    const values = {
      sourceIds: node.sourceId,
      region: node.region,
      quality: node.routingQuality,
      nodeIds: node.nodeId,
    };
    for (const key of ["sourceIds", "region", "quality", "nodeIds"]) if (selector[key] && !selector[key].includes(values[key])) return false;
    const attrs = new Set(node.attributes || []);
    if (selector.attributesAny && !selector.attributesAny.some(item => attrs.has(item))) return false;
    if (selector.attributesAll && !selector.attributesAll.every(item => attrs.has(item))) return false;
    if (selector.attributesNone && selector.attributesNone.some(item => attrs.has(item))) return false;
    if (selector.displayNameIncludes && !selector.displayNameIncludes.some(item => String(node.displayName || "").includes(item))) return false;
    if (selector.originalNameIncludes && !selector.originalNameIncludes.some(item => [node.originalName, ...(node.originalNames || [])].some(name => String(name || "").includes(item)))) return false;
    if (selector.multiplier) {
      const m = Number.parseFloat(String(node.multiplier || "").replace(/x$/i, ""));
      if (!Number.isFinite(m)) return false;
      for (const [op, n] of Object.entries(selector.multiplier)) if ((op === "eq" && m !== n) || (op === "lt" && !(m < n)) || (op === "lte" && !(m <= n)) || (op === "gt" && !(m > n)) || (op === "gte" && !(m >= n))) return false;
    }
    return true;
  }
  function safeNamePart(value) {
    return String(value || "")
      .replace(/https?:\/\/\S+/gi, "URL")
      .replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, "EMAIL")
      .replace(/\b[0-9a-f]{8}-[0-9a-f-]{27,}\b/gi, "ID")
      .replace(/\b(token|password|secret|uuid|key)\s*[:=]\s*[^\s,;]+/gi, "$1=REDACTED")
      .replace(/[\u0000-\u001f\u007f]/g, " ")
      .replace(/\s+/g, " ").trim().slice(0, 64);
  }
  function formatDisplayName(node, raw = {}, naming = {}) {
    const mode = naming.mode || "detailed";
    const defaults = mode === "minimal" ? ["region", "nodeId"]
      : mode === "balanced" ? ["region", "source", "attributes", "multiplier", "nodeId"]
        : mode === "custom" ? naming.fields
          : ["region", "source", "attributes", "quality", "networkIdentity", "multiplier", "nodeId"];
    const rawText = String(raw?.name || "");
    const rawName = rawText.includes("｜") ? rawText.split("｜").slice(1).join("｜") : rawText;
    const values = {
      region: node.region || "Unknown",
      source: node.sourceName || node.sourceId,
      attributes: (node.attributes || []).join("·"),
      quality: node.routingQuality || node.measuredQuality || "UNTESTED",
      networkIdentity: node.networkIdentity || "UNTESTED",
      multiplier: node.multiplier || "",
      originalName: rawName,
      nodeId: String(node.nodeId || "").slice(-8),
    };
    const parts = (defaults || []).map(field => safeNamePart(values[field])).filter(Boolean);
    return parts.join(" ") || `Node ${String(node.nodeId || "").slice(-8)}`;
  }
  function mergeAttributes(base, ...overrides) {
    const values = new Set(Array.isArray(base) ? base : []);
    for (const override of overrides) {
      for (const value of override?.attributesRemove || []) values.delete(value);
      for (const value of override?.attributesAdd || []) values.add(value);
    }
    return [...values].sort();
  }
  function selectRoleNodes(role, nodes) {
    const ids = new Set([...(role.nodeIds || []), ...(role.nodeId ? [role.nodeId] : [])]);
    const sources = new Set(role.sourceIds || []);
    return nodes.filter(node => ids.has(node.nodeId) || sources.has(node.sourceId));
  }
  function buildArtifact(manifest, config, options = {}) {
    const errors = validateConfig(config);
    if (errors.length) return { ok: false, errors };
    if (!manifest || !Array.isArray(manifest.nodes)) return { ok: false, errors: ["manifest.nodes must be an array"] };
    const nowMs = Number.isFinite(options.nowMs) ? options.nowMs : Date.now();
    const sourceStateById = new Map((manifest.sourceStates || []).map(state => [state.sourceId, state]));
    const excludeSources = new Set(), staleSources = new Set(), sourceWarnings = [];
    for (const [sourceId, state] of sourceStateById) {
      if (state.status === "removed") { excludeSources.add(sourceId); sourceWarnings.push({ code: "SOURCE_REMOVED", sourceId }); }
      else if (state.protectedIdentityReview) { excludeSources.add(sourceId); sourceWarnings.push({ code: "PROTECTED_SOURCE_IDENTITY_REVIEW_REQUIRED", sourceId, candidates: state.identityCandidates || [] }); }
      else if (state.identityReviewRequired) { excludeSources.add(sourceId); sourceWarnings.push({ code: "SOURCE_IDENTITY_REVIEW_REQUIRED", sourceId, candidates: state.identityCandidates || [] }); }
      else if (state.status === "firstFailure") { excludeSources.add(sourceId); sourceWarnings.push({ code: "SOURCE_FIRST_FETCH_FAILED", sourceId }); }
      else if (["temporaryFailure", "emptyUnconfirmed", "notRefreshed", "identityReviewPending"].includes(state.status)) {
        staleSources.add(sourceId);
        sourceWarnings.push({ code: state.status === "emptyUnconfirmed" ? "SOURCE_EMPTY_UNCONFIRMED" : state.status === "identityReviewPending" ? "SOURCE_IDENTITY_REVIEW_PENDING" : "SOURCE_USING_LAST_GOOD", sourceId, lastValidAt: state.lastValidAt || state.lastSuccessAt || null });
      } else if (!["success", "emptySuccess", "successEmptyConfirmed", "firstEmptyUnconfirmed"].includes(state.status)) {
        excludeSources.add(sourceId); sourceWarnings.push({ code: "UNKNOWN_SOURCE_STATUS", sourceId });
      }
    }
    const nodes = [], seen = new Set(), duplicateNodeIds = [];
    for (const raw of manifest.nodes) {
      if (!raw || typeof raw.nodeId !== "string" || !raw.nodeId || typeof raw.sourceId !== "string" || !raw.sourceId) return { ok: false, errors: ["each node requires nodeId and sourceId"] };
      if (excludeSources.has(raw.sourceId)) continue;
      if (seen.has(raw.nodeId)) { duplicateNodeIds.push(raw.nodeId); continue; }
      seen.add(raw.nodeId);
      const sourceOverride = config.sourceOverrides[raw.sourceId] || {};
      const nodeOverride = config.nodeOverrides[raw.nodeId] || {};
      const measuredQuality = allQuality.has(raw.quality) ? raw.quality : "UNTESTED";
      const declaredRegion = typeof raw.declaredRegion === "string" && raw.declaredRegion
        ? raw.declaredRegion
        : typeof raw.region === "string" && raw.region ? raw.region : "Unknown";
      const measuredRegion = typeof raw.measuredRegion === "string" && raw.measuredRegion
        ? raw.measuredRegion
        : raw.testedAt && typeof raw.region === "string" ? raw.region : null;
      const overrideQuality = nodeOverride.qualityOverride ?? sourceOverride.qualityOverride ?? null;
      const qualityOverrideRejected = fatalQuality.has(measuredQuality) && overrideQuality != null;
      const routingQuality = qualityOverrideRejected ? measuredQuality : (overrideQuality || measuredQuality);
      const regionOverride = nodeOverride.regionOverride ?? sourceOverride.regionOverride ?? null;
      const probePolicy = nodeOverride.probePolicy ?? sourceOverride.probePolicy ?? "default";
      const attributes = mergeAttributes(raw.attributes, sourceOverride, nodeOverride);
      const hardBlockReasons = [];
      if (fatalQuality.has(measuredQuality)) hardBlockReasons.push(`measured-${measuredQuality.toLowerCase()}`);
      if (raw.protected === true) hardBlockReasons.push("protected-node");
      const structuralState = options.structuralStateByNodeId?.[raw.nodeId];
      if (structuralState === "INVALID") hardBlockReasons.push("invalid-connection-structure");
      if (structuralState === "UNSUPPORTED") hardBlockReasons.push("unsupported-protocol");
      const state = sourceStateById.has(raw.sourceId) ? sourceStateById.get(raw.sourceId).status : "snapshot-only";
      const frontRoles = new Set();
      for (const rule of config.frontRoleRules || []) {
        if ((rule.scope === "source" && rule.sourceId === raw.sourceId) || (rule.scope === "exact" && rule.nodeId === raw.nodeId)) frontRoles.add(rule.role);
      }
      nodes.push({
        nodeId: raw.nodeId, sourceId: raw.sourceId, displayName: raw.displayName || "", region: regionOverride || measuredRegion || declaredRegion,
        protected: raw.protected === true,
        sourceName: raw.sourceName || raw.sourceId || "", originalName: raw.originalName || "", originalNames: Array.isArray(raw.originalNames) ? raw.originalNames : [],
        declaredRegion, measuredRegion, regionOverride, multiplier: raw.multiplier ?? null, attributes,
        frontRoles: [...frontRoles].sort(),
        measuredQuality, qualityOverride: qualityOverrideRejected ? null : overrideQuality, routingQuality,
        networkIdentity: raw.networkIdentity || "UNTESTED", availability: raw.availability || "UNTESTED",
        probePolicy, testedAt: raw.testedAt || null, sourceFreshness: staleSources.has(raw.sourceId) ? "stale" : state,
        hardBlockReasons, groups: [], removedGroups: [], onlyGroups: null, chainOnly: false,
      });
    }
    const byId = new Map(nodes.map(node => [node.nodeId, node]));
    const denyById = new Map(nodes.map(node => [node.nodeId, new Set()]));
    const onlyById = new Map();
    const unmatchedRules = [];
    const orderedRules = config.rules.map((rule, index) => ({ rule, index })).sort((a, b) => scopeRank[a.rule.scope] - scopeRank[b.rule.scope] || a.index - b.index);
    for (const { rule } of orderedRules) {
      let matched = 0;
      for (const node of nodes) {
        if (!matchSelector(node, rule.selector)) continue;
        matched++;
        const groupsForNode = new Set(node.groups);
        const denied = denyById.get(node.nodeId);
        if (rule.op === "only") {
          groupsForNode.clear(); denied.clear();
          for (const group of rule.groups) groupsForNode.add(group);
          onlyById.set(node.nodeId, new Set(rule.groups));
        } else if (rule.op === "remove") {
          for (const group of rule.groups) { groupsForNode.delete(group); denied.add(group); if (onlyById.has(node.nodeId)) onlyById.get(node.nodeId).delete(group); }
        } else {
          for (const group of rule.groups) if (!denied.has(group)) { groupsForNode.add(group); if (onlyById.has(node.nodeId)) onlyById.get(node.nodeId).add(group); }
        }
        node.groups = [...groupsForNode];
      }
      if (!matched && rule.scope === "exact") unmatchedRules.push({ ruleId: rule.id, reason: "node-id-not-present", nodeId: rule.selector.nodeIds[0] });
      else if (!matched && rule.scope !== "default") unmatchedRules.push({ ruleId: rule.id, reason: "selector-matched-no-nodes" });
    }
    for (const nodeId of Object.keys(config.nodeOverrides)) if (!byId.has(nodeId)) unmatchedRules.push({ ruleId: `node-override:${nodeId}`, reason: "node-id-not-present", nodeId });
    for (const sourceId of Object.keys(config.sourceOverrides)) if (!nodes.some(node => node.sourceId === sourceId)) unmatchedRules.push({ ruleId: `source-override:${sourceId}`, reason: "source-not-present", sourceId });
    for (const node of nodes) {
      node.removedGroups = [...denyById.get(node.nodeId)].sort();
      node.onlyGroups = onlyById.has(node.nodeId) ? [...onlyById.get(node.nodeId)].sort() : null;
      if (node.hardBlockReasons.length) node.groups = node.groups.filter(group => group === "Front" ? false : !businessGroups.includes(group));
    }
    const frontNodeIds = new Set();
    for (const item of config.frontNodes) {
      const node = byId.get(item.nodeId);
      if (!node) unmatchedRules.push({ ruleId: `front:${item.nodeId}`, reason: "node-id-not-present" });
      else frontNodeIds.add(node.nodeId);
    }
    for (const sourceId of config.frontSourceIds) {
      const matched = nodes.filter(node => node.sourceId === sourceId);
      if (!matched.length) unmatchedRules.push({ ruleId: `front-source:${sourceId}`, reason: "source-not-present" });
      for (const node of matched) frontNodeIds.add(node.nodeId);
    }
    for (const id of frontNodeIds) {
      const node = byId.get(id);
      const frontDenied = node.removedGroups.includes("Front") || (node.onlyGroups && !node.onlyGroups.includes("Front"));
      if (!node.hardBlockReasons.length && !node.chainOnly && !frontDenied) node.groups = [...new Set([...node.groups, "Front"] )];
    }
    const landingRoles = new Map();
    for (const role of config.chainLandings) {
      const node = byId.get(role.nodeId);
      if (!node) { unmatchedRules.push({ ruleId: `landing:${role.nodeId}`, reason: "node-id-not-present" }); continue; }
      landingRoles.set(role.nodeId, role);
      node.chainOnly = node.protected !== true && role.chainOnly !== false;
    }
    for (const node of nodes) if (node.chainOnly) node.groups = node.groups.filter(group => !businessGroups.includes(group) && group !== "Front");

    const chainInstances = [], chainWarnings = [];
    const pathIds = new Set();
    for (const path of config.chainPaths) {
      const reasons = [];
      if (pathIds.has(path.pathId)) reasons.push("duplicate-path-id");
      pathIds.add(path.pathId);
      const landing = byId.get(path.landingNodeId);
      const landingRole = landingRoles.get(path.landingNodeId);
      if (!landing || !landingRole || landingRole.authorized === false) reasons.push("landing-not-authorized");
      const landingHardBlocks = landing?.hardBlockReasons.filter(reason =>
        !(reason === "protected-node" && landingRole?.authorized === true)
      ) || [];
      if (landing && (landingHardBlocks.length || landing.protected && landingRole?.authorized !== true)) reasons.push("landing-hard-blocked");
      if (!path.frontNodeIds.length) reasons.push("front-list-empty");
      for (const id of path.frontNodeIds) {
        const front = byId.get(id);
        if (!front) reasons.push("front-node-missing");
        else if (front.hardBlockReasons.length) reasons.push("front-hard-blocked");
        else if (!front.groups.includes("Front")) reasons.push("front-not-authorized");
        if (id === path.landingNodeId || landingRoles.has(id)) reasons.push("self-reference-or-chain-landing-used-as-front");
      }
      const authorized = path.authorized === true && path.enabled !== false;
      if (!authorized) reasons.push("chain-path-not-authorized-or-disabled");
      const conflictGroups = [];
      if (landing) for (const group of path.businessGroups) {
        if (landing.removedGroups.includes(group) || (landing.onlyGroups && !landing.onlyGroups.includes(group))) conflictGroups.push(group);
      }
      let includedBusinessGroups = path.businessGroups.filter(group => !conflictGroups.includes(group));
      const warnings = [];
      if (conflictGroups.length) {
        warnings.push({ code: "CHAIN_PATH_CONFLICTS_WITH_LANDING_BUSINESS_RULE", groups: conflictGroups });
        if (path.overrideLandingRestrictions === true) includedBusinessGroups = path.businessGroups.slice();
      }
      const structurallyValid = reasons.length === 0;
      const enabled = structurallyValid && authorized;
      const evidence = manifest.chainEvidence?.[path.pathId]?.status || "UNVERIFIED";
      const status = !enabled ? "INVALID" : evidence === "FAILED" ? "FAILED_HISTORY" : "UNVERIFIED";
      const id = `chain_${digest(path.pathId).slice(0, 12)}`;
      const result = { id, pathId: path.pathId, landingNodeId: path.landingNodeId, frontNodeIds: path.frontNodeIds.slice(), allowedBusinessGroups: includedBusinessGroups, configuredBusinessGroups: path.businessGroups.slice(), authorized, enabled, status, historicalEvidence: evidence, reasons, warnings };
      chainInstances.push(result);
      chainWarnings.push(...warnings.map(warning => ({ pathId: path.pathId, ...warning })));
    }
    const memberships = Object.fromEntries(groups.map(group => [group, []]));
    for (const node of nodes) for (const group of node.groups) if (memberships[group]) memberships[group].push({ type: "node", id: node.nodeId });
    for (const path of chainInstances) if (path.enabled) for (const group of ["Chain", ...path.allowedBusinessGroups]) memberships[group].push({ type: "chain", id: path.id });
    for (const members of Object.values(memberships)) members.sort((a, b) => a.id.localeCompare(b.id));
    const nodeRecords = nodes.map(node => {
      const executionState = node.hardBlockReasons.length ? "BLOCKED" : node.chainOnly ? "CHAIN_ONLY" : "CLIENT_RUNTIME_CHECK_REQUIRED";
      return { ...node, executionState };
    }).sort((a, b) => (config.ordering.source.indexOf(a.sourceId) < 0 ? 999 : config.ordering.source.indexOf(a.sourceId)) - (config.ordering.source.indexOf(b.sourceId) < 0 ? 999 : config.ordering.source.indexOf(b.sourceId)) || (config.ordering.region.indexOf(a.region) < 0 ? 999 : config.ordering.region.indexOf(a.region)) - (config.ordering.region.indexOf(b.region) < 0 ? 999 : config.ordering.region.indexOf(b.region)) || a.nodeId.localeCompare(b.nodeId));
    const excluded = nodeRecords.filter(node => !node.groups.some(group => businessGroups.includes(group))).map(node => ({ nodeId: node.nodeId, sourceId: node.sourceId, reasons: node.hardBlockReasons.length ? node.hardBlockReasons : node.chainOnly ? ["chain-only-landing"] : ["no-business-group-rule"] }));
    const summaryNodes = nodeRecords.map(({ nodeId, sourceId, sourceName, displayName, originalName, originalNames, region, measuredRegion, regionOverride, multiplier, attributes, measuredQuality, qualityOverride, routingQuality, networkIdentity, availability, probePolicy, sourceFreshness, executionState, frontRoles, groups: nodeGroups, removedGroups, onlyGroups, hardBlockReasons, chainOnly }) => ({ nodeId, sourceId, sourceName, displayName, originalName, ...(originalNames.length > 1 ? { originalNames } : {}), region, measuredRegion, regionOverride, multiplier, attributes, measuredQuality, qualityOverride, routingQuality, networkIdentity, availability, probePolicy, sourceFreshness, executionState, frontRoles, groups: nodeGroups, removedGroups, onlyGroups, hardBlockReasons, chainOnly }));
    const snapshotVersion = digest(stable(summaryNodes));
    return { ok: true, artifact: {
      schemaVersion: "p3-artifact-b/v1", snapshotVersion, configVersion: config.revision,
      groups: memberships, nodes: summaryNodes, chainInstances, excluded, unmatchedRules,
      sourceWarnings, chainWarnings, duplicateNodeIds: duplicateNodeIds.length,
      sourceStates: [...sourceStateById.values()].map(state => ({ sourceId: state.sourceId, status: state.status, lastSuccessAt: state.lastSuccessAt || null, nodeCount: Number.isFinite(state.nodeCount) ? state.nodeCount : null })),
    } };
  }
  function isBusinessEligible(node, root, config) {
    if (!node || node.hardBlockReasons.length || node.chainOnly || node.removedGroups.includes(root) || (node.onlyGroups && !node.onlyGroups.includes(root))) return false;
    if (node.groups.includes(root)) return true;
    return (config.crossBusinessFallbacks[root] || []).includes("Proxy") && node.groups.includes("Proxy") && !node.removedGroups.includes(root) && (!node.onlyGroups || node.onlyGroups.includes(root));
  }
  function planIPQuality(manifest, config) {
    const errors = validateConfig(config);
    if (errors.length) return { ok: false, errors };
    const selected = [], exempt = [];
    for (const node of manifest?.nodes || []) {
      const policy = config.nodeOverrides[node.nodeId]?.probePolicy ?? config.sourceOverrides[node.sourceId]?.probePolicy ?? "default";
      (policy === "never" ? exempt : selected).push(node.nodeId);
    }
    return { ok: true, selectedNodeIds: selected, exemptNodeIds: exempt, args: { "过滤Risk": "1", "过滤失效": "0", "失效复检": "0" } };
  }
  function isStrictQuality(node, level) { return node.routingQuality === level; }
  function multiplierValue(node) { const value = Number.parseFloat(String(node.multiplier || "").replace(/x$/i, "")); return Number.isFinite(value) ? value : Infinity; }
  function validateProfile(profile, artifact, config, profileName) {
    const errors = [], warnings = [];
    const proxies = profile.proxies || [], groupsList = profile["proxy-groups"] || [];
    const proxyNames = new Set(), groupByName = new Map();
    for (const proxy of proxies) {
      if (!proxy?.name || proxyNames.has(proxy.name)) errors.push("proxy names are empty or duplicated");
      proxyNames.add(proxy.name);
    }
    for (const group of groupsList) {
      if (!group?.name || groupByName.has(group.name)) errors.push("proxy group names are empty or duplicated");
      groupByName.set(group.name, group);
    }
    for (const name of groupByName.keys()) if (proxyNames.has(name)) errors.push("proxy and proxy-group names collide");
    const known = new Set([...proxyNames, ...groupByName.keys(), "DIRECT", "REJECT", "PASS", "GLOBAL", "COMPATIBLE"]);
    const graph = {};
    for (const group of groupsList) {
      const refs = Array.isArray(group.proxies) ? group.proxies : [];
      graph[group.name] = [];
      for (const ref of refs) {
        if (!known.has(ref)) errors.push(`invalid reference in ${group.name}`);
        else if (groupByName.has(ref)) graph[group.name].push(ref);
      }
      if (!refs.length && !(group["empty-fallback"] === "REJECT")) warnings.push({ code: "EMPTY_GROUP_WITHOUT_REJECT", group: group.name });
    }
    if (!graphHasCycle(graph)) errors.push("proxy-group graph contains a cycle");
    for (const proxy of proxies) if (proxy["dialer-proxy"] && !groupByName.has(proxy["dialer-proxy"]) && !proxyNames.has(proxy["dialer-proxy"])) errors.push("dialer-proxy reference is missing");
    function groupReachableProxy(groupName, targetProxyName, visited = new Set()) {
      if (visited.has(groupName)) return false;
      visited.add(groupName);
      const group = groupByName.get(groupName);
      if (!group) return false;
      for (const ref of group.proxies || []) {
        if (ref === targetProxyName) return true;
        if (groupByName.has(ref) && groupReachableProxy(ref, targetProxyName, visited)) return true;
      }
      return false;
    }
    for (const proxy of proxies) {
      const dialer = proxy["dialer-proxy"];
      if (dialer && (dialer === proxy.name || groupReachableProxy(dialer, proxy.name))) errors.push("dialer-proxy dependency contains a cycle");
    }
    const groupNames = new Set(groupByName.keys());
    for (const rule of profile.rules || []) {
      if (typeof rule !== "string") continue;
      const parts = rule.split(",");
      if (parts.length < 2) continue;
      if (parts[0] === "RULE-SET" && !Object.hasOwn(profile["rule-providers"] || {}, parts[1])) errors.push("rule-provider reference is missing");
      let target = parts[parts.length - 1];
      if (["no-resolve", "src", "src-port"].includes(target) && parts.length >= 3) target = parts[parts.length - 2];
      if (target && !groupNames.has(target) && !proxyNames.has(target) && !["DIRECT", "REJECT", "PASS", "GLOBAL", "COMPATIBLE"].includes(target)) errors.push("rule target is missing");
    }
    const proxyToNodeId = Object.fromEntries(proxies.map(proxy => [proxy.name, proxy.__p3NodeId]).filter(([, id]) => id));
    const proxyToChain = Object.fromEntries(proxies.map(proxy => [proxy.name, proxy.__p3PathId]).filter(([, id]) => id));
    function reachable(root) {
      const found = new Set(), visited = new Set();
      function visit(name) {
        if (visited.has(name)) return;
        visited.add(name);
        const group = groupByName.get(name);
        if (!group) { found.add(name); return; }
        for (const ref of group.proxies || []) visit(ref);
      }
      visit(root);
      return found;
    }
    const businessReachability = {};
    for (const root of businessGroups) {
      if (!groupByName.has(root)) continue;
      const members = reachable(root);
      const nodeIds = [];
      for (const name of members) {
        const nodeId = proxyToNodeId[name];
        const pathId = proxyToChain[name];
        if (nodeId) {
          nodeIds.push(nodeId);
          const node = artifact.nodes.find(record => record.nodeId === nodeId);
          if (!isBusinessEligible(node, root, config)) errors.push(`business policy leak from ${root}`);
        }
        if (pathId) {
          const path = artifact.chainInstances.find(record => record.pathId === pathId);
          if (!path?.enabled || !path.allowedBusinessGroups.includes(root)) errors.push(`chain policy leak from ${root}`);
        }
      }
      businessReachability[root] = {
        nodeCount: nodeIds.length,
        chainCount: [...members].filter(name => proxyToChain[name]).length,
        directReachable: members.has("DIRECT"),
        rejectReachable: members.has("REJECT"),
      };
    }
    const specialGroupReachability = {};
    for (const root of ["Final", "Direct Switch", "Fallback", "All Nodes", "Front Proxy", "Chain"]) {
      if (!groupByName.has(root)) continue;
      const members = reachable(root);
      if (root === "Front Proxy") for (const name of members) {
        const nodeId = proxyToNodeId[name];
        const node = nodeId && artifact.nodes.find(record => record.nodeId === nodeId);
        if (node && (node.removedGroups.includes("Front") || (node.onlyGroups && !node.onlyGroups.includes("Front")))) errors.push("Front Proxy bypasses an explicit Front restriction");
      }
      specialGroupReachability[root] = {
        nodeCount: [...members].filter(name => proxyToNodeId[name]).length,
        chainCount: [...members].filter(name => proxyToChain[name]).length,
        directReachable: members.has("DIRECT"),
        rejectReachable: members.has("REJECT"),
      };
    }
    const nameSet = new Set(groupsList.map(group => group.name));
    for (const node of artifact.nodes.filter(record => record.chainOnly)) {
      const rawDefinition = proxies.find(proxy => proxy.__p3NodeId === node.nodeId);
      if (rawDefinition) errors.push("chain-only landing was emitted as a direct node");
    }
    for (const proxy of proxies) { delete proxy.__p3NodeId; delete proxy.__p3PathId; }
    return { ok: errors.length === 0, errors: [...new Set(errors)], warnings, businessReachability, specialGroupReachability, groupCount: nameSet.size, proxyCount: proxies.length };
  }
  function renderProfile(templateInput, artifact, config, definitionsByNodeId, profileName) {
    const template = JSON.parse(JSON.stringify(templateInput));
    const errors = [];
    if (!Array.isArray(template["proxy-groups"])) return { ok: false, errors: ["template proxy-groups is invalid"] };
    const nodeById = new Map(artifact.nodes.map(node => [node.nodeId, node]));
    const groupsByName = new Map(template["proxy-groups"].map(group => [group.name, group]));
    const sourceGroups = template["proxy-groups"].map(group => JSON.parse(JSON.stringify(group)));
    const businessRootSet = new Set(businessGroups.filter(group => groupsByName.has(group)));
    if (businessRootSet.size !== businessGroups.length) errors.push("template is missing a required business policy group");
    const staticProxyDefinitions = Array.isArray(template.proxies) ? template.proxies.map(proxy => JSON.parse(JSON.stringify(proxy))) : [];
    const definitions = staticProxyDefinitions, proxyNameById = new Map(), chainNameById = new Map();
    const usedProxyNames = new Set(staticProxyDefinitions.map(proxy => proxy.name).filter(Boolean));
    function uniqueName(base, suffix) {
      let name = String(base || suffix).replace(/[\r\n\0]/g, " ").trim() || suffix;
      if (usedProxyNames.has(name)) name = `${name} [${suffix}]`;
      let index = 2, candidate = name;
      while (usedProxyNames.has(candidate)) candidate = `${name} (${index++})`;
      usedProxyNames.add(candidate);
      return candidate;
    }
    for (const node of artifact.nodes) {
      const raw = definitionsByNodeId[node.nodeId];
      if (!raw || node.hardBlockReasons.length || node.chainOnly) continue;
      const name = uniqueName(formatDisplayName(node, raw, config.naming || { mode: "detailed" }), node.nodeId.slice(-8));
      const definition = { ...raw, name };
      for (const key of Object.keys(definition)) if (/^p\d/i.test(key) || key.startsWith("_") || ["subName", "collectionName", "id", "resolved"].includes(key)) delete definition[key];
      delete definition["dialer-proxy"];
      definition.__p3NodeId = node.nodeId;
      definitions.push(definition);
      proxyNameById.set(node.nodeId, name);
    }
    const frontOptions = sourceGroups.find(group => group.name === "Front Manual") || sourceGroups.find(group => group.type === "select") || { type: "select", "empty-fallback": "REJECT" };
    const generatedFrontGroups = [];
    for (const path of artifact.chainInstances) {
      if (!path.enabled) continue;
      const landing = definitionsByNodeId[path.landingNodeId];
      if (!landing) { errors.push(`chain ${path.pathId} landing definition is unavailable`); continue; }
      const frontNames = path.frontNodeIds.map(id => proxyNameById.get(id)).filter(Boolean);
      if (!frontNames.length || frontNames.length !== path.frontNodeIds.length) { errors.push(`chain ${path.pathId} has an unusable Front`); continue; }
      const frontName = `Front @${path.pathId}`;
      const frontGroup = { ...JSON.parse(JSON.stringify(frontOptions)), name: frontName, type: "select", proxies: frontNames, "empty-fallback": "REJECT" };
      for (const key of ["include-all", "filter", "exclude-filter", "use"]) delete frontGroup[key];
      generatedFrontGroups.push(frontGroup);
      const chainName = uniqueName(`Chain @${path.pathId}`, path.id.slice(-8));
      const chainDefinition = { ...landing, name: chainName, "dialer-proxy": frontName };
      for (const key of Object.keys(chainDefinition)) if (/^p\d/i.test(key) || key.startsWith("_") || ["subName", "collectionName", "id", "resolved"].includes(key)) delete chainDefinition[key];
      chainDefinition.__p3PathId = path.pathId;
      definitions.push(chainDefinition);
      chainNameById.set(path.id, chainName);
    }
    if (errors.length) return { ok: false, errors };
    const euCodes = new Set(["AT", "BE", "BG", "CY", "CZ", "DE", "DK", "EE", "ES", "FI", "FR", "GR", "HR", "HU", "IE", "IT", "LT", "LU", "LV", "MT", "NL", "PL", "PT", "RO", "SE", "SI", "SK"]);
    function nodeEligible(node, root) {
      return root === "__global__" ? !node.hardBlockReasons.length && !node.chainOnly && node.groups.includes("Proxy") : isBusinessEligible(node, root, config);
    }
    function filterNodes(root, predicate) {
      return artifact.nodes.filter(node => proxyNameById.has(node.nodeId) && nodeEligible(node, root) && predicate(node)).map(node => proxyNameById.get(node.nodeId));
    }
    function dynamicMembers(name, root) {
      if (name === "Proxy" || name === "All Nodes") return filterNodes(root, node => node.groups.includes("Proxy"));
      if (name === "Front Manual" || name === "US Front Auto") return artifact.nodes.filter(node => proxyNameById.has(node.nodeId) && !node.hardBlockReasons.length && node.groups.includes("Front") && (name !== "US Front Auto" || node.region === "US")).map(node => proxyNameById.get(node.nodeId));
      if (name === "Mine") return artifact.nodes.filter(node => proxyNameById.has(node.nodeId) && !node.hardBlockReasons.length && node.groups.includes("Front") && node.frontRoles.includes("Mine")).map(node => proxyNameById.get(node.nodeId));
      if (name === "COS Auto" || name === "COS US Auto") return artifact.nodes.filter(node => proxyNameById.has(node.nodeId) && !node.hardBlockReasons.length && node.groups.includes("Front") && node.frontRoles.includes("COS") && (name !== "COS US Auto" || node.region === "US")).map(node => proxyNameById.get(node.nodeId));
      if (name === "Chain") return artifact.chainInstances.filter(path => path.enabled && (root === "__global__" || path.allowedBusinessGroups.includes(root))).map(path => chainNameById.get(path.id)).filter(Boolean);
      if (name === "Egress Auto") return filterNodes(root, node => node.region === "US" && node.attributes.includes("Egress"));
      if (name === "Unrated Backup") return filterNodes(root, node => node.attributes.includes("Egress") === false && ["Unrated", "UNTESTED"].includes(node.routingQuality));
      if (name === "YouTube Auto") return filterNodes(root, node => node.groups.includes("YouTube") && node.attributes.includes("Bulk") && ["Trust", "Normal"].some(level => isStrictQuality(node, level)) && multiplierValue(node) <= 1);
      if (name === "YouTube Bulk") return filterNodes(root, node => node.groups.includes("YouTube") && node.attributes.includes("Bulk") && ["Trust", "Normal"].some(level => isStrictQuality(node, level)));
      if (name === "YouTube Manual") return filterNodes(root, node => node.groups.includes("YouTube") && node.attributes.includes("Bulk"));
      const region = name.match(/^(HK|TW|SG|JP|KR|US|CA|AU|UK|EU) (Auto|Manual|Trust)$/);
      if (region) {
        const [, code, tier] = region;
        const matchRegion = node => code === "EU" ? euCodes.has(node.region) : node.region === code;
        return filterNodes(root, node => !node.attributes.includes("Egress") && matchRegion(node) && (tier === "Auto" ? ["Trust", "Normal"].some(level => isStrictQuality(node, level)) : tier === "Trust" ? isStrictQuality(node, "Trust") : ["Trust", "Normal", "Unrated", "UNTESTED"].includes(node.routingQuality)));
      }
      if (knownRegions.has(name)) return [];
      return [];
    }
    const rawRoots = new Map(sourceGroups.map(group => [group.name, group]));
    const autoTemplate = sourceGroups.find(group => ["url-test", "smart"].includes(group.type)) || { type: "url-test", interval: 300, "empty-fallback": "REJECT" };
    if (!rawRoots.has("Unrated Backup")) rawRoots.set("Unrated Backup", { ...JSON.parse(JSON.stringify(autoTemplate)), name: "Unrated Backup", proxies: [] });
    const fallback = rawRoots.get("Fallback");
    if (fallback && Array.isArray(fallback.proxies) && !fallback.proxies.includes("Unrated Backup")) fallback.proxies.push("Unrated Backup");
    const dynamicNames = new Set(["Proxy", "All Nodes", "Front Manual", "US Front Auto", "Mine", "COS Auto", "COS US Auto", "Chain", "Egress Auto", "Unrated Backup", "YouTube Auto", "YouTube Bulk", "YouTube Manual"]);
    for (const name of rawRoots.keys()) if (/^(HK|TW|SG|JP|KR|US|CA|AU|UK|EU) (Auto|Manual|Trust)$/.test(name)) dynamicNames.add(name);
    const generatedByName = new Map();
    const aliasName = (name, root) => root === "__global__" || name === root ? name : `${name} [${root}]`;
    function cloneGroup(name, root, asRoot = false, active = new Set()) {
      const original = rawRoots.get(name);
      if (!original) return null;
      const outputName = aliasName(name, root);
      const cacheKey = `${root}\0${name}`;
      if (generatedByName.has(cacheKey)) return generatedByName.get(cacheKey);
      if (active.has(name)) { errors.push(`template policy graph contains a cycle: ${[...active, name].join(" -> ")} (${root})`); return null; }
      active.add(name);
      const group = JSON.parse(JSON.stringify(original));
      group.name = outputName;
      for (const key of ["include-all", "filter", "exclude-filter", "use"]) delete group[key];
      const globalProxyTree = name === "Proxy" && root === "__global__";
      if ((dynamicNames.has(name) && !globalProxyTree) || original["include-all"] || original.filter || original["exclude-filter"]) {
        group.proxies = dynamicMembers(name, root);
      } else {
        const originalRefs = Array.isArray(original.proxies) ? original.proxies : [];
        const refs = [];
        for (const ref of originalRefs) {
          if (ref === "DIRECT" || ref === "REJECT" || ref === "PASS") refs.push(ref);
          else if (rawRoots.has(ref)) refs.push(cloneGroup(ref, root, false, active)?.name || ref);
          else if (usedProxyNames.has(ref)) refs.push(ref);
          else refs.push(ref);
        }
        group.proxies = refs;
      }
      if (!Array.isArray(group.proxies)) group.proxies = [];
      if (!group.proxies.length) {
        group.proxies = ["REJECT"];
        group["empty-fallback"] = "REJECT";
      }
      active.delete(name);
      generatedByName.set(cacheKey, group);
      return group;
    }
    const globalGroups = [], scopedGroups = [];
    for (const name of rawRoots.keys()) {
      if (name === "Unrated Backup") continue;
      if (businessRootSet.has(name) && name !== "Proxy") {
        const scoped = cloneGroup(name, name, true);
        if (scoped) globalGroups.push(scoped);
      } else {
        const global = cloneGroup(name, "__global__", true);
        if (global) globalGroups.push(global);
      }
    }
    for (const [key, group] of generatedByName) if (!key.startsWith("__global__\0") && !rawRoots.has(group.name)) scopedGroups.push(group);
    const existingGroupNames = new Set(globalGroups.map(group => group.name));
    for (const group of scopedGroups) if (!existingGroupNames.has(group.name)) { existingGroupNames.add(group.name); globalGroups.push(group); }
    if (!existingGroupNames.has("Unrated Backup")) globalGroups.push(cloneGroup("Unrated Backup", "__global__", true));
    for (const group of generatedFrontGroups) if (!existingGroupNames.has(group.name)) { existingGroupNames.add(group.name); globalGroups.push(group); }
    const frontProxyRoot = globalGroups.find(group => group.name === "Front Proxy");
    const globalProxy = globalGroups.find(group => group.name === "Proxy");
    if (frontProxyRoot && globalProxy) {
      const frontFallbackName = "Proxy [Front]";
      const frontFallbackMembers = artifact.nodes.filter(node => proxyNameById.has(node.nodeId)
        && !node.hardBlockReasons.length && !node.chainOnly && node.groups.includes("Proxy")
        && !node.removedGroups.includes("Front") && (!node.onlyGroups || node.onlyGroups.includes("Front")))
        .map(node => proxyNameById.get(node.nodeId));
      frontProxyRoot.proxies = frontProxyRoot.proxies.map(ref => ref === "Proxy" ? frontFallbackName : ref);
      if (!existingGroupNames.has(frontFallbackName)) {
        const frontFallback = { ...JSON.parse(JSON.stringify(globalProxy)), name: frontFallbackName, proxies: frontFallbackMembers };
        if (!frontFallback.proxies.length) {
          frontFallback.proxies = ["REJECT"];
          frontFallback["empty-fallback"] = "REJECT";
        }
        globalGroups.push(frontFallback);
        existingGroupNames.add(frontFallbackName);
      }
    }
    template.proxies = definitions;
    delete template["proxy-providers"];
    for (const key of Object.keys(template)) if (/^x-/.test(key)) delete template[key];
    template["proxy-groups"] = globalGroups;
    const profileCheck = validateProfile(template, artifact, config, profileName);
    if (!profileCheck.ok) return { ok: false, errors: [...errors, ...profileCheck.errors], profileCheck };
    profileCheck.profileName = profileName;
    return { ok: true, profile: template, profileCheck, proxyNameById: Object.fromEntries(proxyNameById), chainNameById: Object.fromEntries(chainNameById) };
  }
  function counts(artifact) { return Object.fromEntries(Object.entries(artifact.groups).map(([group, members]) => [group, members.length])); }
  return { groups, businessGroups, validateConfig, matchSelector, formatDisplayName, buildArtifact, planIPQuality, renderProfile, validateProfile, counts, stable, digest };
}

if (typeof module !== "undefined") module.exports = createP3GroupEngine;
if (typeof globalThis !== "undefined") globalThis.createP3GroupEngine = createP3GroupEngine;
