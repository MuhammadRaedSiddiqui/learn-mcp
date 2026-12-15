import { beforeAll, expect, it } from 'vitest';
import { request, setupAuth, token } from './fixtures';
import snapshot from '../evals/tools-snapshot.json?raw';

declare const __CAPTURE_TOOLS__: boolean;
beforeAll(setupAuth);
it('keeps the eval snapshot equal to authenticated tools/list', async () => {
  const response = await request('tools/list', {}, await token());
  expect(response.status).toBe(200);
  const body = await response.json<{ result: { tools: { name: string }[] } }>();
  const tools = body.result.tools.sort((a, b) => a.name.localeCompare(b.name));
  expect(tools).toHaveLength(31);
  if (__CAPTURE_TOOLS__) console.log('TOOLS_SNAPSHOT:' + JSON.stringify(tools));
  else expect(tools).toEqual(JSON.parse(snapshot));
});
