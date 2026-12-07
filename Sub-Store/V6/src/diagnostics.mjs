const FALLBACK_CATEGORY = Object.freeze({
  operator: 'OPERATOR_FAILED',
  'subscription-download': 'SUBSCRIPTION_DOWNLOAD_FAILED',
  'response-parse': 'SUBSCRIPTION_RESPONSE_INVALID',
  'source-identity': 'SOURCE_IDENTITY_FAILED',
  standardizer: 'STANDARDIZER_FAILED',
  'protection-gate': 'PROTECTION_GATE_FAILED',
  'group-generation': 'GROUP_GENERATION_FAILED',
  'configuration-generation': 'CONFIGURATION_GENERATION_FAILED',
  persistence: 'PERSISTENCE_FAILED',
  'operation-lock': 'OPERATION_LOCK_FAILED',
  ipquality: 'IPQUALITY_FAILED',
});

const SAFE_CODES = new Set([
  'NATIVE_OPERATION_IN_PROGRESS', 'NATIVE_OPERATION_LOCK_LOST',
  'SOURCE_RESPONSE_EMPTY_BODY', 'SOURCE_RESPONSE_UNPARSEABLE', 'SOURCE_RESPONSE_NODE_INVALID', 'PROTECTED_SOURCE_UNRESOLVED',
  'STANDARDIZER_SETTINGS_INVALID', 'STANDARDIZER_RESULT_INVALID',
  'IPQUALITY_PLAN_INVALID', 'IPQUALITY_SELECTION_INVALID', 'IPQUALITY_SELECTION_NOT_ELIGIBLE',
  'HTTP_META_HOST_NOT_LOCAL', 'IPQUALITY_SETTINGS_INVALID', 'IPQUALITY_PROTECTED_INPUT_BLOCKED',
  'STRUCTURED_DETECTION_MISSING', 'SNAPSHOT_IDENTITY_MISMATCH',
  'GROUP_BUILD_FAILED', 'PROFILE_VALIDATION_FAILED', 'TEMPLATE_MISSING', 'SERIALIZED_PROFILE_INVALID',
  'GROUP_CONFIG_INVALID', 'GROUP_CONFIG_REJECTED', 'NATIVE_STORE_MISSING_OR_INVALID', 'NODE_ID_KEY_INVALID',
]);

const SAFE_STAGES = new Set(Object.keys(FALLBACK_CATEGORY));
const SAFE_COUNT_KEYS = new Set([
  'sourceCount', 'feedAttempts', 'rawNodes', 'standardizerRuns', 'standardizedNodes',
  'protectedNodes', 'eligibleNodes', 'detectorStartAttempts', 'providerRequests',
  'groupNodes', 'profileCount',
]);

function safeCounts(input = {}) {
  const output = {};
  for (const [key, value] of Object.entries(input || {})) {
    if (!SAFE_COUNT_KEYS.has(key)) continue;
    output[key] = value === null ? null : Number.isSafeInteger(value) && value >= 0 ? value : null;
  }
  return output;
}

export function safeDiagnostic(error, fallbackStage = 'operator', counts = {}) {
  const prior = error?.p5Diagnostic && typeof error.p5Diagnostic === 'object' ? error.p5Diagnostic : {};
  let stage = SAFE_STAGES.has(prior.stage) ? prior.stage : SAFE_STAGES.has(fallbackStage) ? fallbackStage : 'operator';
  const rawCode = prior.errorCategory || String(error?.message || '');
  if (rawCode === 'NATIVE_OPERATION_LOCK_LOST' || rawCode === 'NATIVE_OPERATION_IN_PROGRESS') stage = 'operation-lock';
  const errorCategory = SAFE_CODES.has(rawCode) ? rawCode : FALLBACK_CATEGORY[stage];
  const relatedStage = SAFE_STAGES.has(prior.relatedStage) ? prior.relatedStage : null;
  const allowedRelatedCategories = new Set([...SAFE_CODES, ...Object.values(FALLBACK_CATEGORY)]);
  const relatedErrorCategory = allowedRelatedCategories.has(prior.relatedErrorCategory) ? prior.relatedErrorCategory : null;
  return {
    stage, errorCategory,
    ...(relatedStage ? { relatedStage } : {}),
    ...(relatedErrorCategory ? { relatedErrorCategory } : {}),
    counts: safeCounts({ ...(prior.counts || {}), ...counts }),
  };
}

export function diagnosticError(stage, error, counts = {}) {
  const diagnostic = safeDiagnostic(error, stage, counts);
  return Object.assign(new Error(diagnostic.errorCategory), { p5Diagnostic: diagnostic });
}
