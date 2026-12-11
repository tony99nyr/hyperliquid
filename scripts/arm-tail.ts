/**
 * skill:arm-tail entrypoint (thin I/O). ACTION script (ADR-0010).
 *
 * Asks production to check one DRAFT tail-lane ladder and, with --arm, to arm it under
 * the operator's standing authorisation. Production runs every check
 * (src/lib/agent-actions/agent-arm-service.ts) and arms nothing when one fails or an
 * input does not read. Arming moves no money: the watcher fires the rungs later, inside
 * the tail-lane limits of the fire path.
 *
 * Needs AGENT_ACTION_URL (https://hyperliquid-rouge.vercel.app) and AGENT_ARM_TOKEN in
 * the environment or in .env.local. The token is never printed.
 *
 * Usage:
 *   pnpm skill:arm-tail --ladder <full id>          # checks only
 *   pnpm skill:arm-tail --ladder <full id> --arm    # arm when every check passes
 */

import { parseArgs, requireString, header, line, run } from './_skill-runtime';

const TIMEOUT_MS = 60_000;

interface Answer { ok?: unknown; armed?: unknown; problems?: unknown; title?: unknown; review?: unknown; preconditionHash?: unknown }

/** The route's JSON answer, or null when the text is not a JSON object. */
function parseAnswer(text: string): Answer | null {
  try {
    const value: unknown = JSON.parse(text);
    return value && typeof value === 'object' ? (value as Answer) : null;
  } catch {
    return null;
  }
}

run(async () => {
  const args = parseArgs(process.argv.slice(2));
  const ladderId = requireString(args, 'ladder');
  const arm = args['arm'] === true;
  header(`arm-tail: ${ladderId.slice(0, 8)} (${arm ? 'ARM' : 'checks only'})`);

  const baseUrl = process.env.AGENT_ACTION_URL?.trim().replace(/\/+$/, '');
  const token = process.env.AGENT_ARM_TOKEN?.trim();
  if (!baseUrl || !/^https:\/\//.test(baseUrl)) throw new Error('AGENT_ACTION_URL is not set to an https URL.');
  if (!token) throw new Error('AGENT_ARM_TOKEN is not set.');

  // A failed request or a failed body read can come after the arm: the outcome is unknown.
  const answer = await fetch(`${baseUrl}/api/agent/arm-tail`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
    body: JSON.stringify({ ladderId, arm }),
    signal: AbortSignal.timeout(TIMEOUT_MS),
    // A redirect (for example to a Cloudflare Access login page) must not read as success.
    redirect: 'manual',
  }).then(async (res) => ({ res, text: await res.text() })).catch((error: unknown) => {
    line(`The request failed: ${error instanceof Error ? error.message : String(error)}`);
    line('The outcome is UNKNOWN: read the ladder status before any retry.');
    return null;
  });
  if (!answer) { process.exitCode = 1; return; }
  const { res, text } = answer;
  line(`HTTP ${res.status}`);
  const body = parseAnswer(text);
  if (!body) {
    line(text.slice(0, 600));
    line('NOT A ROUTE ANSWER. The outcome is UNKNOWN: read the ladder status before any retry.');
    process.exitCode = 1;
    return;
  }
  if (body.title) line(`"${String(body.title)}"`);
  if (body.review) line(`review-ladder: ${String(body.review)}`);
  const problems = Array.isArray(body.problems) ? body.problems.map(String) : [];
  if (body.ok === true && body.armed === true) {
    line(`ARMED by the desk agent (ADR-0010). Precondition ${String(body.preconditionHash)}.`);
    line('Tell the operator now: the entry, the stop and the loss at the stop.');
    return;
  }
  if (body.ok === true && !arm) { line('Every check passed. Add --arm to arm the ladder.'); return; }
  line('NOT ARMED.');
  for (const problem of problems) line(`  - ${problem}`);
  if (problems.length === 0) line(text.slice(0, 600));
  if (res.status >= 500) line('The outcome is UNKNOWN: read the ladder status before any retry.');
  process.exitCode = 1;
});
