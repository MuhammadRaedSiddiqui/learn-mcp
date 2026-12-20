import { test } from 'node:test';
import assert from 'node:assert/strict';
import { check } from '../scripts/smoke.mjs';

const env = { MCP_TOKEN: 'fixtureA', MCP_TOKEN_B: 'fixtureB', ORDER_A: '1', ORDER_B: '2', MCP_URL: 'https://example.test/mcp' };
function mock(leak = false) {
  return async (_, { body, headers }) => {
    const { params } = JSON.parse(body);
    const orderId = params.arguments?.orderId;
    const filter = params.arguments?.customerId ?? params.arguments?.productId;
    const own = headers.Authorization === 'Bearer fixtureA' ? 1 : 2;
    const result = !params.name ? { tools: [{ name: 'list_orders' }] }
      : params.name === 'list_orders' ? { structuredContent: { orders: filter === own || leak === 'filter' ? [{orderId:own}] : [], nextCursor:null } }
      : own === orderId || leak ? { structuredContent: { orderId } }
      : { isError: true, content: [{ type: 'text', text: 'Order not found. Use an order ID from your current company.' }] };
    const rpc = JSON.stringify({ id: 1, jsonrpc: '2.0', result });
    return new Response('data: ' + rpc + '\n\n', { headers: { 'Content-Type': 'text/event-stream' } });
  };
}
test('read and bidirectional isolation over SSE', () => check(env,true,mock()));
test('filter leak fails', () => assert.rejects(check(env,true,mock('filter')), /filter exposed/));
test('foreign order exposure fails', () => assert.rejects(check(env,true,mock(true)), /denial failed/));
test('reject redirect and hide server body', () => assert.rejects(check(env,false,async () => new Response(env.MCP_TOKEN,{status:302})), /^Error: tools\/list HTTP 302$/));
test('network errors cannot echo a credential', () => assert.rejects(check(env,false,async () => { throw Error(env.MCP_TOKEN); }), /^Error: tools\/list network failure or invalid response$/));
