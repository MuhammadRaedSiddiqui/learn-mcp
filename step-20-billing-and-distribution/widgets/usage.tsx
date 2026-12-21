import { App } from '@modelcontextprotocol/ext-apps';
import { createRoot } from 'react-dom/client';
import { z } from 'zod';

const app = new App({ name:'Company usage', version:'1.0.0' }, {}, {autoResize:true});
const root = createRoot(document.getElementById('root')!);
const schema = z.object({used:z.number().int().nonnegative(),limit:z.number().int().positive(),
  reset:z.iso.datetime(), plan:z.enum(['free','pro','team']).optional()});
root.render(<main aria-live="polite">Loading monthly usage…</main>);
app.ontoolresult = result => {
  const parsed = schema.safeParse(result.structuredContent);
  if (!parsed.success) { root.render(<main role="alert">Usage unavailable. Try again.</main>); return; }
  const {used,limit,reset,plan} = parsed.data;
  root.render(<main>
    <header><strong>Monthly usage</strong>{plan && <span> · {plan.toUpperCase()}</span>}</header>
    <h2>{used.toLocaleString()} of {limit.toLocaleString()} units</h2>
    <progress aria-label="Monthly units used" style={{width:'100%'}} value={Math.min(used,limit)} max={limit}/>
    <p>{Math.max(0,limit-used).toLocaleString()} remaining · Resets {new Date(reset).toLocaleString()}</p>
  </main>);
};
void app.connect().catch(()=>root.render(<main role="alert">Reconnect to view usage.</main>));
