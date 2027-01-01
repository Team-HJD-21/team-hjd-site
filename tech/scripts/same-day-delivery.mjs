import { execFileSync } from 'node:child_process';
import { isDeepStrictEqual } from 'node:util';
import { matchesRepository } from '../src/github-identity.mjs';
import { auditReceipts } from './delivery-client.mjs';

const indexPath = 'tech/content/issues.json';
const subject = 'Publish validated newsletter issue';
const bot = '41898282+github-actions[bot]@users.noreply.github.com';
const seoul = new Intl.DateTimeFormat('en-CA', {timeZone:'Asia/Seoul', year:'numeric', month:'2-digit', day:'2-digit'});

// This marker records the normal automatic publication, never a manual approval.
// It cannot authorize access. Existing main workflow gates and OIDC still apply.
export function automaticRun(env) {
  return matchesRepository(env) &&
    env.GITHUB_REF === 'refs/heads/main' && env.GITHUB_RUN_ATTEMPT === '1' &&
    ['workflow_run', 'schedule'].includes(env.GITHUB_EVENT_NAME);
}

export function publicationMarker(issue, version) {
  if (!/^[a-z0-9-]{1,80}$/.test(issue.id) || !/^\d{4}-\d\d-\d\d$/.test(issue.date) ||
      !/^[a-f0-9]{64}$/.test(version)) throw new Error('Invalid automatic publication marker.');
  return `Newsletter-Day: ${issue.date} ${issue.id} ${version}`;
}

const git = (cwd, ...args) => execFileSync('git', args, {
  cwd, encoding:'utf8', timeout:20000, maxBuffer:8*1024*1024, stdio:['ignore','pipe','pipe']
}).trim();

export function assertCurrentMain(root) {
  const local = git(root, 'rev-parse', 'HEAD');
  const remote = git(root, 'ls-remote', 'origin', 'refs/heads/main').split(/\s/)[0];
  if (local !== remote) throw new Error('Main changed before same-day delivery. Revalidate on the next run.');
}

export function matchesPublication(root, issue, version, now) {
  if (issue.status !== 'published' || issue.date !== seoul.format(now) ||
      issue.publishAt !== issue.date + 'T11:57:00+09:00' ||
      !(Date.parse(issue.publishedAt) >= Date.parse(issue.publishAt) && Date.parse(issue.publishedAt) <= now)) return false;
  const marker = publicationMarker(issue, version);
  const sha = git(root, 'log', '--first-parent', '-1', '--fixed-strings', '--grep=' + marker, '--format=%H', 'HEAD');
  if (!sha) return false;
  const read = (...args) => git(root, ...args);
  const commit = read('show','-s','--format=%ae%n%ce%n%B',sha);
  if (commit !== [bot,bot,subject,'',marker].join('\n') ||
      read('show','-s','--format=%P',sha).split(' ').length !== 1 ||
      read('diff','--name-only',sha+'^',sha) !== indexPath) return false;
  const list = ref => JSON.parse(read('show',ref+':'+indexPath));
  const before = list(sha+'^'), after = list(sha);
  const original = before.find(row => row.id === issue.id);
  if (original?.status !== 'scheduled' || original.publishedAt) return false;
  Object.assign(original, {status:'published', publishedAt:issue.publishedAt});
  return isDeepStrictEqual(before,after) && isDeepStrictEqual(original,issue);
}

// Pin both reads around the production build. The Worker rechecks consent,
// the original first-attempt cutoff, quota and unique receipt before each send.
export function remainingPlan(counts) {
  if (counts.unresolved || counts.existingReceipts !== counts.accepted + counts.cancelled)
    throw new Error('Unresolved delivery. Preserve receipts and stop for operator review.');
  if (!counts.remaining) return '';
  if (counts.appRemaining < counts.remaining) throw new Error('Insufficient capacity for the remaining audience.');
  if (counts.existingReceipts && !counts.accepted) throw new Error('No accepted receipt in this partial delivery.');
  return [counts.accepted, counts.cancelled, counts.remaining].join('/');
}

export async function planContinuation({root, issue, version, env, tokenProvider, now = Date.now(), fetcher, report = () => {}}) {
  if (!automaticRun(env) || !matchesPublication(root, issue, version, now)) return '';
  const counts = await auditReceipts(issue.id, {
    date:issue.date, contentVersion:version, tokenProvider, fetcher, onRetry:report
  });
  const {accepted, cancelled, remaining, unresolved} = counts;
  report({stage:'same_day_check', issueId:issue.id, accepted, cancelled, remaining, unresolved});
  const plan = remainingPlan(counts);
  if (plan) assertCurrentMain(root);
  return plan;
}

export function verifyContinuation({root, issue, version, env, counts, now = Date.now()}) {
  if (!env.CONTINUATION || !automaticRun(env) || env.EXPIRES_AT ||
      env.CONTINUATION !== remainingPlan(counts) || !matchesPublication(root, issue, version, now)) {
    throw new Error('Publication or audience changed during same-day checks. No send.');
  }
  assertCurrentMain(root);
}
