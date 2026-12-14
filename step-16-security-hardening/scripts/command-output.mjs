// Preserve CLI diagnostics while hiding credentials. Never read an env/secret file here.
export function redactCommandOutput(value, extraSecrets = []) {
  let text = String(value ?? '');
  const secrets = [...extraSecrets, ...Object.entries(process.env)
    .filter(([key]) => /TOKEN|SECRET|PASSWORD|NEON_OWNER_URL/i.test(key))
    .map(([, value]) => value)].filter(value => typeof value === 'string' && value.length > 3);
  for (const secret of secrets.sort((a, b) => b.length - a.length)) {
    for (const form of new Set([secret, encodeURIComponent(secret), JSON.stringify(secret).slice(1, -1)])) {
      text = text.replaceAll(form, '[redacted]');
    }
  }
  return text
    .replace(/(?:postgres(?:ql)?|mysql):\/\/[^\s"'<>]+/gi, '[connection string hidden]')
    .replace(/(https?:\/\/)[^\s/@]+:[^\s/@]+@/gi, '$1[credentials hidden]@')
    .replace(/\bBearer\s+[^\s"'<>]+/gi, 'Bearer [redacted]')
    .replace(/\bwhsec_[A-Za-z0-9+/=]+/g, '[signing secret hidden]')
    .replace(/((?:password|secret|token|api[_-]?key|connection[_-]?string)["']?\s*[:=]\s*)(?:"[^"]*"|'[^']*'|[^\s,}]+)/gi, '$1[redacted]')
    .replace(/([?&](?:token|key|secret|password|api_key)=)[^&\s"'<>]+/gi, '$1[redacted]');
}
