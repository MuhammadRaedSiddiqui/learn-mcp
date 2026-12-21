export function authPage(path: string): Response {
  const nonce = crypto.randomUUID();
  const title = path === "/sign-in" ? "Sign in to Stockroom" : path === "/select-company" ? "Choose your company"
    : path === "/accept-invitation" ? "Accept company invitation" : "Approve this connection";
  const content = path === "/sign-in" ? `
    <form id="login"><label>Name (for a new account)<input name="name" autocomplete="name" maxlength="100"></label>
    <label>Email<input name="email" type="email" required autocomplete="email"></label>
    <label>Password (at least 12 characters)<input name="password" type="password" required minlength="12" autocomplete="current-password"></label>
    <button name="action" value="sign-in">Sign in</button><button name="action" value="sign-up">Create account</button></form>`
    : path === "/select-company" ? `<form id="company"><label>Company<select id="organizations" required></select></label><button>Continue</button></form>`
    : path === "/accept-invitation" ? `<p>Sign in with the verified email address the invitation was issued to.</p><button id="accept">Accept invitation</button>`
    : `<p id="client"></p><p>This connection can read sales data in the selected company. Company admins can list company members.</p>
       <button id="approve">Approve</button> <button id="deny">Deny</button>`;
  const script = `
    const message = document.querySelector('#message');
    const params = new URLSearchParams(location.search);
    const names = new Set(params.getAll('ba_param'));
    const signed = new URLSearchParams();
    for (const [key,value] of params) if (key === 'sig' || key === 'ba_param' || names.has(key)) signed.append(key,value);
    const oauth_query = signed.toString();
    async function api(path, body) {
      const response = await fetch('/api/auth' + path, body === undefined ? {} : {
        method: 'POST', headers: {'Content-Type':'application/json'}, body: JSON.stringify({...body, ...(oauth_query ? {oauth_query} : {})})
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.message || result.error_description || 'Request failed. Please retry.');
      return result;
    }
    function navigate(result) {
      if (result.redirect && result.url) location.assign(result.url);
      else if (oauth_query) location.assign('/api/auth/oauth2/authorize?' + oauth_query);
      else if (params.get('billing') === '1') location.assign('/billing');
      else if (params.get('invite')) location.assign('/accept-invitation?id=' + encodeURIComponent(params.get('invite')));
      else message.textContent = 'Signed in. Return to MCP Inspector or ChatGPT and start connecting.';
    }
    async function run(action) {try {message.textContent=''; await action();} catch(error) {message.textContent=error.message;}}
    document.querySelector('#accept')?.addEventListener('click', () => run(async () => {
      await api('/organization/accept-invitation', {invitationId: params.get('id') || ''});
      message.textContent = 'Invitation accepted. Reconnect MCP to choose your company.';
    }));
    document.querySelector('#login')?.addEventListener('submit', event => {
      event.preventDefault(); run(async () => {
        const fields = new FormData(event.target);
        const signup = event.submitter.value === 'sign-up';
        navigate(await api(signup ? '/sign-up/email' : '/sign-in/email', {
          email: fields.get('email'), password: fields.get('password'), ...(signup ? {name: fields.get('name') || 'Stockroom user'} : {})
        }));
      });
    });
    if (document.querySelector('#company')) run(async () => {
      const orgs = await api('/organization/list');
      for (const org of orgs) {const option=document.createElement('option'); option.value=org.id; option.textContent=org.name; document.querySelector('#organizations').append(option);}
      document.querySelector('#company').addEventListener('submit', event => {event.preventDefault(); run(async () => {
        await api('/organization/set-active', {organizationId: document.querySelector('#organizations').value});
        navigate(await api('/oauth2/continue', {postLogin:true}));
      });});
    });
    if (document.querySelector('#approve')) run(async () => {
      const info = await api('/oauth2/public-client?client_id=' + encodeURIComponent(params.get('client_id') || ''));
      // Client-controlled strings are text only, never HTML or remote logos.
      document.querySelector('#client').textContent = 'Client: ' + (info.client_name || '') + ' (' + params.get('client_id') + ')';
      document.querySelector('#approve').onclick=()=>run(async()=>navigate(await api('/oauth2/consent',{accept:true})));
      document.querySelector('#deny').onclick=()=>run(async()=>navigate(await api('/oauth2/consent',{accept:false})));
    });
  `;
  return new Response(`<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>${title}</title>
    <style nonce="${nonce}">body{font:18px system-ui;max-width:600px;margin:8vh auto;padding:24px;color:#172036;background:#f5f7fb}label{display:block;margin:20px 0}input,select{display:block;padding:10px;width:95%;margin-top:8px}button{padding:12px;margin:8px 8px 8px 0;cursor:pointer}#message{color:#a00}</style>
    <h1>${title}</h1>${content}<p role="alert" id="message"></p><script nonce="${nonce}">${script}</script></html>`, {
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      "Content-Security-Policy": `default-src 'none'; script-src 'nonce-${nonce}'; style-src 'nonce-${nonce}'; connect-src 'self'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'`,
      "Referrer-Policy": "no-referrer",
      "Cache-Control": "no-store",
    },
  });
}
