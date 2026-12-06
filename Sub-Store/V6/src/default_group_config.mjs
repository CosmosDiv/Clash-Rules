export function createDefaultGroupConfig(groups) {
  const ordinaryQuality = ["Trust", "Normal", "Unrated", "UNTESTED"];
  const ordinaryRegion = ["US", "JP", "TW", "SG", "HK"];
  const regionRule = (id, group, regions) => ({
    id, scope: "default", op: "default",
    selector: { attributesNone: ["Egress"], quality: ordinaryQuality, region: regions },
    groups: [group],
  });
  const businessGroups = groups.filter(group => !["Proxy", "Front", "Chain"].includes(group));
  return {
    schemaVersion: "p3-group-config/v1", revision: "native-initial", groups,
    ordering: {
      source: [],
      region: ["US", "JP", "TW", "SG", "HK", "KR", "CA", "AU", "UK", "EU", "Unknown"],
    },
    maxStaleSourceMs: 86400000,
    sourceOverrides: {}, nodeOverrides: {},
    rules: [
      { id: "default-proxy", scope: "default", op: "default", selector: { attributesNone: ["Egress"], quality: ordinaryQuality }, groups: ["Proxy"] },
      regionRule("default-dev", "Dev", ordinaryRegion),
      regionRule("default-social", "Social", ["US", "SG", "TW", "HK", "JP"]),
      regionRule("default-streaming", "Streaming", ["SG", "TW", "HK", "JP", "US"]),
      regionRule("default-google", "Google", ordinaryRegion),
      regionRule("default-microsoft", "Microsoft", ordinaryRegion),
      regionRule("default-games", "Games", ["HK", "TW", "JP", "SG", "US"]),
      regionRule("default-apple", "Apple", ordinaryRegion),
      { id: "default-ai-sensitive", scope: "default", op: "default", selector: { attributesNone: ["Egress"], quality: ["Trust", "Normal"], region: ["US", "JP", "TW", "SG"] }, groups: ["AI"] },
      { id: "default-ai-egress", scope: "default", op: "default", selector: { attributesAny: ["Egress"], region: ["US"] }, groups: ["AI"] },
      { id: "default-sim-us", scope: "default", op: "default", selector: { attributesNone: ["Egress"], quality: ["Trust", "Normal", "Unrated"], region: ["US"] }, groups: ["SIM Service"] },
      { id: "default-crypto", scope: "default", op: "default", selector: { attributesNone: ["Egress"], quality: ["Trust", "Normal"], region: ["SG", "TW", "JP", "HK", "US"] }, groups: ["Crypto"] },
      { id: "default-paypal", scope: "default", op: "default", selector: { attributesNone: ["Egress"], quality: ["Trust", "Normal"], region: ["US", "CA", "SG", "JP"] }, groups: ["PayPal"] },
      { id: "default-youtube-bulk", scope: "default", op: "default", selector: { attributesAll: ["Bulk"], attributesNone: ["Egress"], quality: ["Trust", "Normal"] }, groups: ["YouTube"] },
    ],
    frontNodes: [], frontSourceIds: [], frontRoleRules: [], naming: { mode: "detailed" },
    chainLandings: [], chainPaths: [],
    crossBusinessFallbacks: Object.fromEntries(businessGroups.map(group => [group, ["Proxy"]])),
  };
}
