// A small Model Context Protocol server over streamable HTTP, without
// sessions: every request is one JSON-RPC message in a POST, answered with
// JSON. That is enough for tools and works with LibreChat, the MCP Inspector
// and other MCP clients. Server-sent events, sampling and resources are not
// offered; GET and DELETE answer 405 as the transport allows.
//
// Spec: https://modelcontextprotocol.io/specification (transports, tools).
const SUPPORTED = ['2025-11-25', '2025-06-18', '2025-03-26'];
const LATEST = SUPPORTED[0];

function createMcpServer({ name, title, version, instructions, contract, log = () => {} }) {
  const rpcError = (id, code, message) => ({ jsonrpc: '2.0', id: id ?? null, error: { code, message } });
  const result = (id, value) => ({ jsonrpc: '2.0', id, result: value });

  async function handle(user, message) {
    if (!message || typeof message !== 'object' || Array.isArray(message) || message.jsonrpc !== '2.0' || typeof message.method !== 'string') {
      return rpcError(message?.id, -32600, 'Invalid Request');
    }
    const { id, method, params = {} } = message;
    // Notifications (no id) get no answer.
    if (id === undefined) return null;
    switch (method) {
      case 'initialize': {
        const asked = params?.protocolVersion;
        return result(id, {
          protocolVersion: SUPPORTED.includes(asked) ? asked : LATEST,
          capabilities: { tools: { listChanged: false } },
          serverInfo: { name, title, version },
          instructions,
        });
      }
      case 'ping': return result(id, {});
      case 'tools/list':
        return result(id, { tools: contract.tools.map(({ name: n, title: t, description, inputSchema, outputSchema }) => ({ name: n, title: t, description, inputSchema, outputSchema })) });
      case 'tools/call': {
        if (!params || typeof params.name !== 'string') return rpcError(id, -32602, 'Invalid params: name ontbreekt');
        if (!contract.tools.some(tool => tool.name === params.name)) return rpcError(id, -32602, `Unknown tool: ${params.name}`);
        if (params.arguments !== undefined && (typeof params.arguments !== 'object' || params.arguments === null || Array.isArray(params.arguments))) return rpcError(id, -32602, 'Invalid params: arguments moet een object zijn');
        try {
          const structured = await contract.call(user, params.name, params.arguments || {});
          return result(id, { content: [{ type: 'text', text: JSON.stringify(structured) }], structuredContent: structured, isError: false });
        } catch (e) {
          // Errors the model can act on are tool results, not protocol errors.
          const known = typeof e.status === 'number' && e.status < 500;
          const code = e.code || 'SERVICE_UNAVAILABLE';
          const text = known ? e.message : 'De Versimpelaar is nu niet beschikbaar. Probeer het later opnieuw of gebruik de app.';
          if (!known) log(`versimpelaar mcp: ${params.name} failed with ${code}`);
          return result(id, { content: [{ type: 'text', text: JSON.stringify({ error: { code, message: text } }) }], isError: true });
        }
      }
      default: return rpcError(id, -32601, `Method not found: ${method}`);
    }
  }

  // Express handler; the caller has already authenticated and set req.mcpUser.
  async function http(req, res) {
    res.set('Cache-Control', 'no-store');
    if (req.method !== 'POST') { res.set('Allow', 'POST'); return res.status(405).json(rpcError(null, -32000, 'Method not allowed')); }
    const asked = req.get('mcp-protocol-version');
    if (asked && !SUPPORTED.includes(asked)) return res.status(400).json(rpcError(null, -32600, `Unsupported protocol version: ${asked}`));
    if (Array.isArray(req.body)) return res.status(400).json(rpcError(null, -32600, 'Batches worden niet ondersteund'));
    const answer = await handle(req.mcpUser, req.body);
    if (answer === null) return res.status(202).end();
    return res.status(200).json(answer);
  }
  return { handle, http, SUPPORTED };
}

module.exports = { createMcpServer, SUPPORTED_PROTOCOL_VERSIONS: SUPPORTED };
