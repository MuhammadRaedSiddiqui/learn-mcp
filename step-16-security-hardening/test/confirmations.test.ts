import { beforeEach, expect, it } from 'vitest';
import { env } from 'cloudflare:workers';
import { createRequestStateCodec, type ServerContext } from '@modelcontextprotocol/server';
import { setupAuth, request, token } from './fixtures';
import { tenantObjectName, resolveTenant, tenantContext } from '../src/tenant';
import { bindConfirmation, operationContext, confirmedTools } from '../src/confirmation';

const input = { customerId: 1, orderedOn: '2026-12-10', items: [{ productId: 1, quantity: 1 }] };
const form = { elicitation: { form: {} } };
const state = (userId = 'user-a', orgId = 'company-1') => env.USER_STATE.getByName(tenantObjectName({ orgId, userId }));
beforeEach(async () => { await setupAuth(); await state().add(input); });
async function first() {
  const response = await request('tools/call', { name: 'clear_draft', arguments: {} }, await token(), form);
  const body = await response.json<{ result: { resultType: string; requestState: string; inputRequests: Record<string, unknown> } }>();
  expect(body.result.resultType).toBe('input_required');
  expect(body.result.inputRequests).toMatchObject({ confirm: { method: 'elicitation/create', params: { mode: 'form' } } });
  expect(await state().view()).not.toBeNull();
  return body.result.requestState;
}
async function retry(requestState: string | undefined, options: { user?: string; org?: string; text?: string; action?: string; name?: string; args?: Record<string, unknown> } = {}) {
  const response = await request('tools/call', { name: options.name ?? 'clear_draft', arguments: options.args ?? {},
    ...(requestState === undefined ? {} : { requestState }), inputResponses: { confirm: { action: options.action ?? 'accept', content: { confirmation: options.text ?? 'CLEAR' } } } },
    await token(options.user ?? 'user-a', options.org ?? 'company-1'), form);
  return response.json<{ result?: { isError?: boolean; structuredContent?: { cleared?: boolean } }; error?: object }>();
}
function rejected(body: { result?: { isError?: boolean }; error?: object }) { expect(!!body.error || body.result?.isError === true).toBe(true); }

it('asks for a typed form, then consumes a valid sealed confirmation exactly once', async () => {
  const sealed = await first();
  expect((await retry(sealed)).result?.structuredContent?.cleared).toBe(true);
  await state().add(input);
  rejected(await retry(sealed));
  expect(await state().view()).not.toBeNull();
});
it.each(['missing','tampered','other-user','other-company','changed-tool','changed-arguments','wrong-text','declined','cancelled','changed-draft'])(
  'refuses %s confirmation without clearing the draft', async variant => {
    let sealed: string | undefined = await first();
    const options: Parameters<typeof retry>[1] = {};
    if (variant === 'missing') sealed = undefined;
    if (variant === 'tampered') { const pieces = sealed!.split('.'); pieces[2] = (pieces[2][0] === 'A' ? 'B' : 'A') + pieces[2].slice(1); sealed = pieces.join('.'); }
    if (variant === 'other-user') options.user = 'user-b';
    if (variant === 'other-company') options.org = 'company-2';
    if (variant === 'changed-tool') { options.name = 'remove_member'; options.args = { email: 'user-b@example.test' }; }
    if (variant === 'changed-arguments') options.args = { unexpected: 'changed' };
    if (variant === 'wrong-text') options.text = 'clear';
    if (variant === 'declined') options.action = 'decline';
    if (variant === 'cancelled') options.action = 'cancel';
    if (variant === 'changed-draft') await state().add(input);
    rejected(await retry(sealed, options));
    expect(await state().view()).not.toBeNull();
    expect((await env.AUTH_DB.prepare("SELECT count(*) AS n FROM member WHERE organizationId='company-1' AND userId='user-b'").first<{ n: number }>())?.n).toBe(1);
  });

it('refuses an expired state signed with the real test codec key', async () => {
  const actor = (await resolveTenant(env.AUTH_DB,'user-a','company-1'))!;
  // The codec bind callback only reads the method here. This fixture deliberately
  // does not impersonate HTTP auth; the actual retry still uses a signed token.
  const context = { mcpReq: { method: 'tools/call' } } as ServerContext;
  const expired = await tenantContext.run(actor, () => operationContext.run({ method:'tools/call', name:'clear_draft', arguments:{} },
    () => createRequestStateCodec({ key: env.REQUEST_STATE_HMAC_KEY, ttlSeconds: -1, bind: bindConfirmation }).mint({ nonce:crypto.randomUUID(), expiresAt:Date.now()-1000, target:'' }, context)));
  rejected(await retry(expired));
  expect(await state().view()).not.toBeNull();
});

it('offers the two-call fallback and refuses missing text, changed state and cross-company replay', async () => {
  const bearer = await token();
  const response = await request('tools/call', { name:'clear_draft', arguments:{} }, bearer);
  const { result } = await response.json<{ result: { content: { text:string }[] } }>();
  const pending = JSON.parse(result.content[0].text) as { confirmationToken:string; requiredText:string; message:string };
  expect(pending.requiredText).toBe('CLEAR'); expect(pending.message).toContain('discard');
  for (const args of [ { confirmationToken:pending.confirmationToken }, { confirmationText:'CLEAR' }, { confirmationToken:'changed', confirmationText:'CLEAR' } ]) {
    const rejectedResponse = await request('tools/call',{name:'clear_draft',arguments:args},bearer);
    rejected(await rejectedResponse.json());
    expect(await state().view()).not.toBeNull();
  }
  const args = { confirmationToken:pending.confirmationToken, confirmationText:'CLEAR' };
  rejected(await (await request('tools/call',{name:'clear_draft',arguments:args},await token('user-a','company-2'))).json());
  const accepted = await (await request('tools/call',{name:'clear_draft',arguments:args},bearer)).json<{ result:{structuredContent:{cleared:boolean}} }>();
  expect(accepted.result.structuredContent.cleared).toBe(true);
});

it('covers every declared destructive tool and advertises the fallback fields', async () => {
  const { result } = await (await request('tools/list',{},await token())).json<{result:{tools:{name:string;annotations?:{destructiveHint?:boolean};inputSchema:{properties:Record<string,unknown>}}[]}}>();
  for(const tool of result.tools) {
    if(tool.annotations?.destructiveHint)expect(confirmedTools.has(tool.name),tool.name).toBe(true);
    if(confirmedTools.has(tool.name))expect(tool.inputSchema.properties).toHaveProperty('confirmationToken');
  }
});

it('refuses changed but schema-valid arguments at the HMAC seam', async () => {
  const args={currency:'USD',fiscalYearStart:1,salesThreshold:0};
  const initial=await request('tools/call',{name:'update_company_settings',arguments:args},await token(),form);
  const {result}=await initial.json<{result:{requestState:string}}>();
  const changed=await request('tools/call',{name:'update_company_settings',arguments:{...args,currency:'EUR'},requestState:result.requestState,
    inputResponses:{confirm:{action:'accept',content:{confirmation:'REPLACE'}}}},await token(),form);
  expect(await changed.json()).toMatchObject({error:{code:-32602}});
});

it('allows only one of two concurrent retries to consume a confirmation', async () => {
  const sealed=await first();const responses=await Promise.all([retry(sealed),retry(sealed)]);
  expect(responses.filter(value=>value.result?.structuredContent?.cleared)).toHaveLength(1);
  expect(responses.filter(value=>value.error||value.result?.isError)).toHaveLength(1);
});

it.each([
  ['clear_draft',{}], ['remove_member',{email:'user-b@example.test'}],
  ['update_company_settings',{currency:'USD',fiscalYearStart:1,salesThreshold:0}],
  ['update_company_playbook',{salesTargets:'Target',productTerms:'Terms',signOffSteps:'Review'}],
  ['add_policy_document',{document:'returns',title:'Returns',content:'1. Manager approval.'}],
  ['create_order',input], ['submit_draft',{}],
  ['bulk_import_orders',{csv:'customer_id,ordered_on,product_id,quantity\n1,2026-12-13,1,1'}],
  ['invite_member',{email:'invitee@example.test'}], ['approve_report',{runId:'00000000-0000-4000-8000-000000000001'}],
  ['configure_sales_threshold',{thresholdMinor:10000}],
] as const)('requires a typed form before %s can execute',async(name,args)=>{
  const response=await request('tools/call',{name,arguments:args},await token(),form);
  const body=await response.json<{result:{resultType:string;inputRequests:{confirm:{params:{message:string;requestedSchema:{properties:object}}}}}}>();
  expect(body.result.resultType).toBe('input_required');
  expect(body.result.inputRequests.confirm.params.message).toMatch(/Type [A-Z]+ to confirm/);
  expect(body.result.inputRequests.confirm.params.requestedSchema.properties).toEqual({confirmation:expect.objectContaining({type:'string'})});
});
