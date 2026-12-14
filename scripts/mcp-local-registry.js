'use strict';

// Server-owned configuration only. No discovery, endpoint calls, or populated defaults.
function validateRegistry(config) {
  const deny = () => { throw new Error('MCP_REGISTRY_INVALID'); };
  // n8n's task-runner VM omits the URL global. Resolve the already-allowlisted
  // built-in inside this function so serialized workflow code works as well.
  const { URL } = require('url');
  const object = v => v && typeof v === 'object' && !Array.isArray(v);
  const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  const name = /^[a-zA-Z][a-zA-Z0-9_-]{0,79}$/;
  if (!object(config) || !Array.isArray(config.servers) || config.servers.length > 32 ||
      Object.keys(config).some(k => k !== 'servers')) deny();
  const names = new Set();
  const servers = config.servers.map(s => {
    if (!object(s) || typeof s.server_name !== 'string' || !name.test(s.server_name) || names.has(s.server_name) ||
        typeof s.enabled !== 'boolean' || typeof s.tenant_id !== 'string' || !uuid.test(s.tenant_id) ||
        !Array.isArray(s.required_group_ids) || !s.required_group_ids.length ||
        s.required_group_ids.some(g => typeof g !== 'string' || !uuid.test(g)) ||
        typeof s.credential_id !== 'string' || !s.credential_id.trim() || s.credential_id.length > 128 ||
        !['sse', 'httpStreamable'].includes(s.transport) || !Array.isArray(s.tools) || s.tools.length > 256 ||
        Object.keys(s).some(k => !['server_name','enabled','tenant_id','required_group_ids','credential_id','endpoint','transport','tools'].includes(k))) deny();
    names.add(s.server_name);
    let url;
    try { url = new URL(s.endpoint); } catch { deny(); }
    if (typeof s.endpoint !== 'string' || s.endpoint.length > 2048 || !['http:', 'https:'].includes(url.protocol) ||
        url.username || url.password || url.search || url.hash) deny();
    const tools = new Set();
    for (const t of s.tools) {
      if (!object(t) || typeof t.name !== 'string' || !name.test(t.name) || tools.has(t.name) || typeof t.enabled !== 'boolean' ||
          typeof t.description !== 'string' || t.description.length > 16000 || !object(t.inputSchema) ||
          (t.annotations !== undefined && !object(t.annotations)) ||
          Object.keys(t).some(k => !['name','enabled','description','inputSchema','annotations'].includes(k))) deny();
      tools.add(t.name);
    }
    return { ...s, tenant_id: s.tenant_id.toLowerCase(), required_group_ids: [...new Set(s.required_group_ids.map(g => g.toLowerCase()))] };
  });
  return { servers };
}

function readRegistry(env = process.env, fs) {
  const json = env.MCP_HUB_REGISTRY_JSON;
  const file = env.MCP_HUB_REGISTRY_FILE;
  if (json && file) throw new Error('MCP_REGISTRY_INVALID');
  if (!json && !file) return { servers: [] };
  let raw = json;
  if (file) {
    fs ||= require('node:fs');
    const stat = fs.statSync(file);
    if (!stat.isFile() || stat.size > 524288) throw new Error('MCP_REGISTRY_INVALID');
    raw = fs.readFileSync(file, 'utf8');
  }
  if (typeof raw !== 'string' || Buffer.byteLength(raw, 'utf8') > 524288) throw new Error('MCP_REGISTRY_INVALID');
  let parsed;
  try { parsed = JSON.parse(raw); } catch { throw new Error('MCP_REGISTRY_INVALID'); }
  return validateRegistry(parsed);
}

function validIdentity(input, server) {
  const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  return server?.enabled === true
    && input.user_authorization_verified === true && input.user_authorization_mode === 'entra_delegated'
    && typeof input.user_internal_handle === 'string' && input.user_internal_handle.trim().length > 0
    && typeof input.user_tid === 'string' && uuid.test(input.user_tid) && input.user_tid.toLowerCase() === server.tenant_id
    && typeof input.user_oid === 'string' && uuid.test(input.user_oid)
    && typeof input.user_sub === 'string' && input.user_sub.trim().length > 0
    && Number.isSafeInteger(input.user_token_expires_at) && input.user_token_expires_at > Math.floor(Date.now() / 1000)
    && Array.isArray(input.user_authorized_groups) && input.user_authorized_groups.length > 0
    && input.user_authorized_groups.every(g => typeof g === 'string' && uuid.test(g))
    && server.required_group_ids.some(g => input.user_authorized_groups.some(u => u.toLowerCase() === g));
}

module.exports = { readRegistry, validateRegistry, validIdentity };
