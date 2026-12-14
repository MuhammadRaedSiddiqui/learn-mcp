import { createAuth } from './auth';
import { authPage } from './pages';
// Local signup-only entrypoint. No OAuth/JWKS endpoints can mint keys using
// the temporary local signing secret. This file is never the deployed main.
export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.origin !== 'http://localhost:8787' && url.origin !== 'http://127.0.0.1:8787') return new Response('Local setup only.',{status:403});
    if (url.pathname === '/sign-in' && request.method === 'GET') return authPage('/sign-in');
    if (request.method !== 'POST' || !['/api/auth/sign-up/email','/api/auth/sign-in/email'].includes(url.pathname)) return new Response('Signup bootstrap only.',{status:404});
    if (request.headers.get('Origin') !== 'http://localhost:8787') return new Response('Forbidden origin.',{status:403});
    const auth = createAuth({database:env.AUTH_DB,secret:env.BETTER_AUTH_SECRET,baseURL:'http://localhost:8787'});
    const response = await auth.handler(request);
    const headers = new Headers(response.headers); headers.set('Cache-Control','no-store');
    return new Response(response.body,{status:response.status,headers});
  },
} satisfies ExportedHandler<Env>;
export { UserState } from './user-state';
export { GenerateSalesReport } from './report-workflow';
export { CompanyEvents } from './company-events';
