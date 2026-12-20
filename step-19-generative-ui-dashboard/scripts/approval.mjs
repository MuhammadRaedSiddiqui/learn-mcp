// This flag is an operator acknowledgement, never a substitute for chat approval.
// Default commands exit before opening credentials or contacting an account.
export function requireRemoteApproval(operation) {
  if (!process.argv.includes('--execute-remote')) {
    console.log(`Dry run: ${operation}. No private files opened; no account or remote database contacted. Separate approval and --execute-remote are required.`);
    process.exit(0);
  }
  process.argv = process.argv.filter(value => value !== '--execute-remote');
  process.env.STEP19_REMOTE_EXECUTION_APPROVED = 'true';
}
export function assertRemoteApproval() {
  if (process.env.STEP19_LOCAL_DISPOSABLE === 'true') return;
  if (process.env.STEP19_REMOTE_EXECUTION_APPROVED !== 'true') throw new Error('Remote access blocked: use an explicitly approved command with --execute-remote.');
}
