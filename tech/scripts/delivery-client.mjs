import { DELIVERY_STAGES } from '../src/receipt-audit.mjs';
// Read-only deployment polling may retry. A delivery POST with an uncertain
// result never retries here; the existing D1 receipts remain the authority.
import {PRIOR_ISSUE,priorApproval} from '../src/prior-issue-recovery.mjs';
export const SITE = 'https://tech.teamhjd.com';
const sleep = milliseconds => new Promise(resolve => setTimeout(resolve, milliseconds));
const dateInSeoul = milliseconds => new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Asia/Seoul', year: 'numeric', month: '2-digit', day: '2-digit'
}).format(new Date(milliseconds));

function checkIssueId(issueId) {
  if (typeof issueId !== 'string' || issueId.length > 80 || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(issueId)) {
    throw new Error('Invalid issue ID.');
  }
}

/** Wait for the exact live manifest entry AND its dated article, with a deadline. */
export async function waitForLiveIssue(issueId, {
  expectedDate, expectedArticleUrl, expectedTitle, expectedVersion, fetcher = fetch, clock = Date.now, pause = sleep,
  maxWaitMs = 360000, pollMs = 10000, onProgress = () => {}, recovery = null
} = {}) {
  checkIssueId(issueId);
  const validDate=()=>recovery?priorApproval(recovery,clock())&&issueId===PRIOR_ISSUE.id&&expectedDate===PRIOR_ISSUE.date&&expectedVersion===PRIOR_ISSUE.version:dateInSeoul(clock())===expectedDate;
  if (!validDate()) throw new Error('Release date is not today in Asia/Seoul. No email sent.');
  if (!Number.isSafeInteger(maxWaitMs) || maxWaitMs < 1 || maxWaitMs > 360000 ||
      !Number.isSafeInteger(pollMs) || pollMs < 1) throw new Error('Invalid deployment wait limits.');
  const deadline = clock() + maxWaitMs; let getRequests = 0;
  for (let attempt = 1; getRequests < 60 && clock() < deadline; attempt++) {
    if (!validDate()) throw new Error('The Seoul date changed while waiting. No email sent.');
    let waitingOn='manifest_fetch';
    try {
      getRequests++;
      const response = await fetcher(`${SITE}/publication.json?release=${clock()}`, {
        headers: { 'Cache-Control': 'no-cache' }, redirect: 'error',
        signal: AbortSignal.timeout(Math.max(1, Math.min(15000, deadline - clock())))
      });
      if (response.ok) {
        waitingOn='manifest_decode';
        const manifest = await response.json();
        waitingOn='manifest_entry';
        const matches = Array.isArray(manifest.issues)
          ? manifest.issues.filter(issue => issue.id === issueId || issue.date === expectedDate) : [];
        if (matches.length === 1 && matches[0].id === issueId && matches[0].date === expectedDate) {
          waitingOn='manifest_version';
          const issue = matches[0];
          if (typeof issue.url !== 'string' || typeof issue.title !== 'string' || !issue.title.trim()) {
            throw new Error('Invalid manifest entry.');
          }
          const address = new URL(issue.url);
          const validPath = new RegExp(`^/${expectedDate}/[a-z0-9]+(?:-[a-z0-9]+)*/$`);
          if (address.origin !== SITE || address.username || address.password ||
              address.search || address.hash || !validPath.test(address.pathname)) {
            throw new Error('Unexpected article address.');
          }
          if ((expectedArticleUrl && address.href !== expectedArticleUrl) || (expectedTitle && issue.title !== expectedTitle) || (expectedVersion && issue.contentVersion!==expectedVersion)) throw new Error('The live issue differs from the validated source.');
          if (clock() >= deadline || getRequests >= 60) break;
          getRequests++;
          waitingOn='article_fetch';
          const article = await fetcher(address.href, {
            headers: { 'Cache-Control': 'no-cache' }, redirect: 'error',
            signal: AbortSignal.timeout(Math.max(1, Math.min(15000, deadline - clock())))
          });
          let ready = article.ok && (article.headers.get('content-type') || '').includes('text/html');
          if(ready)waitingOn='article_version';
          if(ready&&expectedVersion)ready=(await article.text()).includes(`<meta name="note-content-version" content="${expectedVersion}">`);
          else await article.body?.cancel();
          if (ready && clock() < deadline && validDate()) return issue;
        }
      } else {
        await response.body?.cancel();
      }
    } catch {
      // Retry only these public GETs. Do not print raw errors, URLs or response bodies.
    }
    onProgress({ stage: 'waiting_for_live_issue', issueId, attempt, getRequests, waitingOn });
    const remaining = deadline - clock();
    if (remaining > 0) await pause(Math.min(pollMs, remaining));
  }
  throw new Error('The exact article did not become live before the deadline. No email sent.');
}

const COUNT_FIELDS = ['queued', 'duplicate', 'quota', 'rejected', 'uncertain', 'cancelled', 'remaining', 'unresolved'];
const ERROR_CODES = new Set([
  'outside_retention','integration_not_configured', 'unauthorized', 'invalid_body', 'invalid_issue',
  'publication_unavailable', 'publication_version_mismatch', 'issue_not_live',
  'before_release_time', 'service_unavailable', 'not_found', 'notice_unavailable', 'prior_recovery_unavailable',
  'prior_approval_fetch_failed', 'prior_approval_http_failed', 'prior_approval_read_failed', 'prior_approval_size_invalid',
  'prior_approval_utf8_invalid', 'prior_approval_json_invalid', 'prior_approval_validation_failed',
  'prior_manifest_fetch_failed', 'prior_manifest_http_failed', 'prior_manifest_json_invalid', 'prior_manifest_shape_invalid', 'prior_manifest_issue_mismatch',
  'prior_capacity_query_failed', 'prior_cohort_query_failed', 'prior_unresolved_query_failed', 'prior_receipt_query_failed'
]);
function safeCounts(result, id, idField) {
  if (!result || result[idField] !== id) throw new Error('Unexpected delivery target ID.');
  const counts = { [idField]: id };
  for (const field of COUNT_FIELDS) {
    if (!Number.isSafeInteger(result[field]) || result[field] < 0) throw new Error('Invalid delivery counts.');
    counts[field] = result[field];
  }
  return counts;
}

/** This does not receive recipients or mail contents and never resets receipts. */
export async function deliverBatches(id, {
  tokenProvider, fetcher = fetch, maxBatches = 30, onResult = () => {},
  expectedDate, contentVersion, expiresAt, clock = Date.now, notice = false, dryRun = false, recovery = null
} = {}) {
  checkIssueId(id);
  if (typeof tokenProvider !== 'function' || !Number.isSafeInteger(maxBatches) || maxBatches < 1 || maxBatches > 30) {
    throw new Error('Invalid delivery configuration.');
  }
  if(recovery&&(notice||id!==PRIOR_ISSUE.id||expectedDate!==PRIOR_ISSUE.date||contentVersion!==PRIOR_ISSUE.version||(!dryRun&&recovery.dryRun)))throw new Error('Invalid prior recovery target.');
  if (dryRun && !notice && !recovery) throw new Error('Use the release dry run for regular issues.');
  const idField = notice ? 'noticeId' : 'issueId';
  const path = notice ? '/api/internal/deliver-notice' : '/api/internal/deliver';
  const payload = notice ? {noticeId:id,dryRun} : {issueId:id,...(contentVersion?{contentVersion}:{}),...(recovery?{priorRecovery:true,dryRun}:{})};
  let acceptedThisRun = 0;
  for (let batch = 0; batch < maxBatches; batch++) {
    if (recovery ? !priorApproval(recovery,clock()) : expectedDate !== dateInSeoul(clock())) throw new Error('The Seoul date changed. No further batches sent.');
    const token = await tokenProvider();
    if(expiresAt!==undefined && !(Date.parse(expiresAt)>clock()+90000)) throw new Error('Recovery window too short for another POST.');
    if(!recovery && expectedDate!==dateInSeoul(clock()))throw new Error('The Seoul date changed before POST.');
    if(recovery&&!priorApproval(recovery,clock()))throw new Error('Prior approval expired before POST.');
    if (typeof token !== 'string' || !token) throw new Error('Missing OIDC token.');
    let response, result;
    try {
      response = await fetcher(`${SITE}${path}`, {
        method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify(payload), redirect: 'error', signal: AbortSignal.timeout(90000)
      });
      result = await response.json();
    } catch {
      throw new Error('Delivery response is uncertain. No automatic POST retry; preserve receipts and inspect the run/provider records.');
    }
    const diagnostic = DELIVERY_STAGES.has(result?.stage) ? ` stage=${result.stage}` : '';
    let counts;
    try { counts = safeCounts(result, id, idField); }
    catch {
      const code = result?.error;
      if (!response.ok && ERROR_CODES.has(code)) {
        throw new Error(`Delivery endpoint reported ${code} (HTTP ${response.status}).${diagnostic} Receipts are preserved.`);
      }
      throw new Error(`Invalid delivery result (HTTP ${response.status}). No automatic POST retry.`);
    }
    onResult(counts); // Only allowlisted aggregate counts; never dump an API response.
    acceptedThisRun += counts.queued;
    if (!response.ok || counts.unresolved || counts.quota || counts.rejected || counts.uncertain) {
      throw new Error(`Delivery needs operator review (HTTP ${response.status});${diagnostic} receipts are preserved.`);
    }
    if (dryRun) {
      if (result.dryRun !== true || counts.queued !== 0 || !Number.isSafeInteger(result.appRemaining) || result.appRemaining < counts.remaining) {
        throw new Error('Invalid notice dry-run result.');
      }
      if (result.existingReceipts !== undefined && (!Number.isSafeInteger(result.existingReceipts) || result.existingReceipts < 0)) throw new Error('Invalid existing notice receipt count.');
      return {...counts,dryRun:true,appRemaining:result.appRemaining,...(result.existingReceipts === undefined ? {} : {existingReceipts:result.existingReceipts})};
    }
    if (!counts.remaining) return { [idField]: id, acceptedThisRun, remaining: 0, unresolved: 0 };
  }
  throw new Error('Unattempted recipients remain after the bounded batch limit; do not reset receipts.');
}

// A distinct read-only endpoint is essential: older /deliver deployments may
// ignore unknown fields. Never fall through to delivery when a check fails.
class TransientAuditFailure extends Error {}

export async function auditReceipts(issueId,{pause=sleep,onRetry=()=>{},...options}) {
  // The Worker can switch after the static site. Retry failed reads only.
  // Never retry the delivery or second-guess a valid snapshot.
  const delays=[5000,15000];
  for(let attempt=0;;attempt++){
    try {return await readReceiptSnapshot(issueId,options);}
    catch(error){
      if(!(error instanceof TransientAuditFailure)||attempt>=delays.length)throw error;
      onRetry({stage:'receipt_lookup_retry',attempt:attempt+1,delayMs:delays[attempt]});
      await pause(delays[attempt]);
    }
  }
}

const transientStatus = status => [500,502,503,504].includes(status);
async function readReceiptSnapshot(issueId,{date,contentVersion,tokenProvider,fetcher=fetch}) {
  checkIssueId(issueId);
  if (!/^\d{4}-\d\d-\d\d$/.test(date) || !/^[0-9a-f]{64}$/.test(contentVersion)) throw new Error('Invalid audit target.');
  const token=await tokenProvider();
  if(typeof token!=='string'||!token)throw new Error('Missing OIDC token.');
  let response, result;
  try {
    response=await fetcher(`${SITE}/api/internal/check`,{
      method:'POST',headers:{Authorization:`Bearer ${token}`,'Content-Type':'application/json'},
      body:JSON.stringify({audit:true,issueId,date,contentVersion}),redirect:'error',signal:AbortSignal.timeout(30000)
    });
    result=await response.json();
  } catch {
    if(response && !transientStatus(response.status))throw new Error('Invalid receipt check response.');
    throw new TransientAuditFailure('Receipt check unavailable. Delivery status unknown.');
  }
  if(!response.ok||result?.readOnly!==true||result.issueId!==issueId){
    const code=ERROR_CODES.has(result?.error)?result.error:'receipt_audit_unavailable';
    const stage=DELIVERY_STAGES.has(result?.stage)?result.stage:'unknown';
    const Failure=transientStatus(response.status)?TransientAuditFailure:Error;
    throw new Failure(`Receipt audit failed (HTTP ${response.status}, ${code}, ${stage}).`);
  }
  const counts={issueId};
  for(const key of ['existingReceipts','accepted','cancelled','remaining','unresolved','pending','uncertain','rejected','quota','appRemaining']){
    if(!Number.isSafeInteger(result[key])||result[key]<0)throw new Error('Invalid receipt counts.');
    counts[key]=result[key];
  }
  if(counts.existingReceipts!==counts.accepted+counts.cancelled+counts.unresolved||
     counts.pending+counts.uncertain+counts.rejected+counts.quota>counts.unresolved)throw new Error('Inconsistent receipt counts.');
  return counts;
}
