import {expect,it,vi} from 'vitest';
import {identifyOperation, identifyCaller, observe} from '../src/observability';
import {request,setupAuth,token} from './fixtures';

it('correlates sanitized events without logging arguments, caller IDs or untrusted strings',async()=>{
  const log=vi.spyOn(console,'log').mockImplementation(()=>{});
  try {
    const run=(orgId:string,name:string)=>observe(async()=>{
      await identifyCaller({orgId,userId:'private-identity',requestId:crypto.randomUUID(),role:'staff'});
      identifyOperation('tools/call',name);
      return Response.json({result:{isError:true,content:[{text:'sensitive-note'}]}});
    });
    const response=await run('private-org','get_stock');
    await run('another-org','get_stock');
    await run('private-org','secret-input');
    const records=log.mock.calls.map(([s])=>JSON.parse(String(s)));
    expect(records[0]).toMatchObject({operation:'get_stock',result:'error',requestId:response.headers.get('X-Request-Id')});
    expect(records[0].caller).not.toEqual(records[1].caller);
    expect(records[2].operation).toBe('unknown');
    expect(JSON.stringify(records)).not.toMatch(/private-org|private-identity|another-org|sensitive-note|secret-input/);
  } finally {log.mockRestore();}
});
it('adds a distinct request ID on denial and on success',async()=>{
  await setupAuth();
  const denied=await request('tools/list');
  const ok=await request('tools/list',{},await token());
  expect(denied.headers.get('X-Request-Id')).toMatch(/^[a-f0-9-]{36}$/);
  expect(ok.headers.get('X-Request-Id')).toMatch(/^[a-f0-9-]{36}$/);
  expect(ok.headers.get('X-Request-Id')).not.toEqual(denied.headers.get('X-Request-Id'));
});
