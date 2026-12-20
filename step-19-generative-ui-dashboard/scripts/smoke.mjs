import { parseRpc } from '../evals/lib.mjs';
import { pathToFileURL } from 'node:url';

export async function check(env, isolation, send = fetch) {
  const { MCP_URL, MCP_TOKEN, MCP_TOKEN_B } = env;
  if (!MCP_TOKEN?.trim()) throw Error('Missing MCP_TOKEN');
  if (!URL.canParse(MCP_URL)) throw Error('Missing or invalid MCP_URL');
  const url = new URL(MCP_URL);
  if (url.protocol !== 'https:' || url.pathname !== '/mcp' || url.search || url.hash || url.username || url.password)
    throw Error('Expected an HTTPS /mcp URL without credentials or parameters');
  async function rpc(token, name, args = {}) {
    const method = name ? 'tools/call' : 'tools/list';
    const label = name || method;
    const protocol = '2026-07-28';
    const params = {
      _meta: {
        'io.modelcontextprotocol/protocolVersion': protocol,
        'io.modelcontextprotocol/clientInfo': { name: 'step19-smoke', version: '1.0' },
        'io.modelcontextprotocol/clientCapabilities': {}
      },
      ...(name && { name, arguments: args })
    };
    let response, body;
    try {
      response = await send(url, {
        method: 'POST', redirect: 'error', signal: AbortSignal.timeout(30000),
        headers: { Accept: 'application/json, text/event-stream', 'Content-Type': 'application/json',
          Authorization: 'Bearer ' + token, 'MCP-Protocol-Version': protocol,
          'Mcp-Method': method, ...(name && { 'Mcp-Name': name }) },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params })
      });
      if (response.ok) body = parseRpc(await response.text(), response.headers.get('content-type'));
    } catch { throw Error(label + ' network failure or invalid response'); }
    if (!response.ok) throw Error(label + ' HTTP ' + response.status);
    if (body?.jsonrpc !== '2.0' || body.id !== 1 || body.error || !body.result)
      throw Error(label + ' invalid RPC result');
    return body.result;
  }
  const list = await rpc(MCP_TOKEN);
  if (list.nextCursor || !Array.isArray(list.tools) || !list.tools.some(t => t?.name === 'list_orders'))
    throw Error('Incomplete tool inventory or missing list_orders');
  const orders = await rpc(MCP_TOKEN, 'list_orders');
  if (orders.isError || !Array.isArray(orders.structuredContent?.orders)) throw Error('list_orders failed');
  console.log('tools/list returned %d tools. list_orders passed.', list.tools.length);
  if (!isolation) return;
  const a = Number(env.ORDER_A), b = Number(env.ORDER_B);
  if (!MCP_TOKEN_B?.trim() || MCP_TOKEN_B === MCP_TOKEN || a === b ||
      ![a,b].every(n => Number.isSafeInteger(n) && n > 0)) throw Error('Require distinct MCP_TOKEN_B and unique ORDER_A / ORDER_B fixtures');
  for (const [token, own, foreign] of [[MCP_TOKEN,a,b],[MCP_TOKEN_B,b,a]]) {
    const allowed = await rpc(token,'get_order',{orderId:own});
    if (allowed.isError || allowed.structuredContent?.orderId !== own) throw Error('Own order control failed');
    // Seeded order, customer and product IDs match for the two sentinel rows.
    for (const field of ['customerId', 'productId']) {
      const visible = await rpc(token,'list_orders',{[field]:own,limit:25});
      if (visible.isError || !visible.structuredContent?.orders?.some(row => row.orderId === own))
        throw Error('Missing own ' + field + ' control');
      const hidden = await rpc(token,'list_orders',{[field]:foreign});
      if (hidden.isError || !Array.isArray(hidden.structuredContent?.orders) ||
          hidden.structuredContent.orders.length || hidden.structuredContent.nextCursor !== null)
        throw Error('Foreign ' + field + ' filter exposed rows or pagination');
    }
    const denied = await rpc(token,'get_order',{orderId:foreign});
    if (denied.isError !== true || denied.structuredContent || denied.content?.length !== 1 ||
        denied.content[0]?.text !== 'Order not found. Use an order ID from your current company.')
      throw Error('Cross-tenant denial failed');
  }
  console.log('Both own-order controls and both cross-tenant denials passed.');
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  check(process.env, process.argv.includes('--isolation')).catch(error => {
    console.error('MCP check failed:', error.message);
    process.exitCode = 1;
  });
}
