// Only an authenticated document projection supplies these sanitized names.
// Unknown/malformed data is closed; no inferred model/config availability.
export function projectManualTools(document, permittedIds) {
  if (document?.enabled !== true || typeof document.revision !== 'string' || !document.revision || !Array.isArray(document.tools) || !(permittedIds instanceof Set)) return null;
  const seen = new Set();
  const result = [];
  for (const tool of document.tools) {
    if (!tool || typeof tool.id !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9_-]{0,79}$/.test(tool.id) || seen.has(tool.id) ||
        !['action', 'retrieval'].includes(tool.category) || !['available', 'disabled', 'denied', 'unknown'].includes(tool.status) ||
        typeof tool.name !== 'string' || !tool.name.trim() || tool.name.length > 120 || /[\x00-\x1f\x7f<>]/.test(tool.name) ||
        typeof tool.passageId !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9_-]{0,79}$/.test(tool.passageId)) return null;
    seen.add(tool.id);
    result.push({ id: tool.id, category: tool.category, name: tool.name, status: tool.status,
      passageId: tool.passageId, navigable: tool.status === 'available' && permittedIds.has(tool.passageId), health: projectManualHealth(tool.health) });
  }
  return result;
}

export function projectManualHealth(health) {
  if (!health || !['healthy', 'unhealthy', 'unknown'].includes(health.state) ||
      typeof health.label !== 'string' || !health.label.trim() || health.label.length > 120 || /[\x00-\x1f\x7f<>]/.test(health.label) ||
      !(health.checkedAt === null || (typeof health.checkedAt === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?(?:Z|[+-]\d{2}:\d{2})$/.test(health.checkedAt) && Number.isFinite(Date.parse(health.checkedAt)))) ||
      (health.scope !== undefined && (typeof health.scope !== 'string' || !health.scope.trim() || health.scope.length > 120 || /[\x00-\x1f\x7f<>]/.test(health.scope)))) return null;
  return { state: health.state, label: health.label, checkedAt: health.checkedAt, ...(health.scope !== undefined ? { scope: health.scope } : {}) };
}
