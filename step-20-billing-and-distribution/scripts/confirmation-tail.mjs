// Pure stdin filter for Wrangler's --format json. Never echo the source, even on parse errors.
import { createInterface } from 'node:readline';
import { z } from 'zod';

const confirmation = z.object({
  reason: z.enum(['missing_state','missing_answer','wrong_response_key','wrong_action',
    'invalid_answer_shape','word_mismatch','expired','quote_changed','nonce_reused',
    'token_invalid','mixed_mechanisms','verification_failed']).nullable(),
  hasRequestState: z.boolean(),
  hasInputResponses: z.boolean(),
  responseKeys: z.array(z.enum(['confirm','other'])).max(2),
  responseKeyCount: z.int().nonnegative(),
  answerExtraKeyCount: z.int().nonnegative().optional(),
  contentExtraKeyCount: z.int().nonnegative().optional(),
  confirmationType: z.enum(['string','number','object','other']).optional(),
  action: z.enum(['accept','decline','cancel','other']),
  typedLength: z.int().nonnegative(),
  matchesRun: z.boolean()
});

// Wrangler pretty-prints each event. Each console message is a JSON string on its own line.
for await (const line of createInterface({ input: process.stdin, crlfDelay: Infinity })) {
  try {
    if (!line.includes('tool_call') || !line.includes('confirmation')) continue;
    const message = JSON.parse(line.trim().replace(/,$/, ''));
    if (typeof message !== 'string') continue;
    const row = JSON.parse(message);
    if (row.event !== 'tool_call') continue;
    const parsed = confirmation.safeParse(row.confirmation);
    if (parsed.success) console.log(JSON.stringify(parsed.data));
  } catch { /* Drop malformed input without logging it. */ }
}
