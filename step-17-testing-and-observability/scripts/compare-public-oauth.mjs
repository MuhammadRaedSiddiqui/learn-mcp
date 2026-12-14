// Read-only diagnostics: public discovery and unauthenticated MCP only.
// Never loads environment files, accepts credentials or prints response bodies.
import assert from 'node:assert/strict';

const fields = [
  'resource', 'authorization_servers', 'bearer_methods_supported',
  'issuer', 'authorization_endpoint', 'token_endpoint', 'registration_endpoint',
  'jwks_uri', 'userinfo_endpoint', 'scopes_supported', 'grant_types_supported',
  'response_types_supported', 'token_endpoint_auth_methods_supported',
  'code_challenge_methods_supported', 'authorization_response_iss_parameter_supported',
  'client_id_metadata_document_supported',
];

async function publicRequest(url, init) {
  return fetch(url, { ...init, redirect: 'error', signal: AbortSignal.timeout(15000) });
}

try {
  for (const step of [15, 16]) {
    const origin = `https://learn-mcp-step-${step}.gfxposting.workers.dev`;
    for (const path of [
      '/.well-known/oauth-protected-resource/mcp',
      '/.well-known/oauth-authorization-server/api/auth',
    ]) {
      const response = await publicRequest(origin + path);
      assert.equal(response.status, 200, `Step ${step} ${path}: HTTP ${response.status}`);
      const metadata = await response.json();
      console.log(JSON.stringify({ step, path, status: response.status,
        metadata: Object.fromEntries(fields.filter(key => Object.hasOwn(metadata, key))
          .map(key => [key, metadata[key]])) }, null, 2));
    }
    const response = await publicRequest(origin + '/mcp', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'MCP-Protocol-Version': '2026-07-28' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} }),
    });
    assert.equal(response.status, 401, `Step ${step} unauthenticated /mcp: HTTP ${response.status}`);
    console.log(JSON.stringify({ step, path: '/mcp', status: response.status,
      wwwAuthenticate: response.headers.get('WWW-Authenticate') }, null, 2));
  }
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
