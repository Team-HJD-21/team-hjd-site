// GitHub Actions OIDC only; never print the bearer token or recipient data.
import { appendFile, readFile } from 'node:fs/promises';
import { loadContent } from './content.mjs';
import { publicationVersion } from './publication-version.mjs';
import { fileURLToPath } from 'node:url';
import { waitForLiveIssue, deliverBatches, auditReceipts } from './delivery-client.mjs';
import { contextFromEvent } from './release.mjs';
import { PRIOR_ISSUE } from '../src/prior-issue-recovery.mjs';
import { approvedNotice, DECEMBER_26_NOTICE } from '../src/delay-notice.mjs';
const site='https://tech.teamhjd.com';
const ids=(process.env.ISSUE_IDS||'').split(',').filter(Boolean);
const expectedDate=process.env.ISSUE_DATE;
async function oidcToken(){
 const auth=await fetch(`${process.env.ACTIONS_ID_TOKEN_REQUEST_URL}&audience=${encodeURIComponent(site)}`,{headers:{Authorization:`Bearer ${process.env.ACTIONS_ID_TOKEN_REQUEST_TOKEN}`},signal:AbortSignal.timeout(15000)});
 if(!auth.ok)throw new Error('Actions OIDC unavailable.');
 const {value}=await auth.json();if(!value)throw new Error('Missing OIDC token.');
 console.log(`::add-mask::${value}`);return value;
}
if(process.argv.length>3 || process.argv[2]&&!['--check','--audit','--notice','--verify-web','--prior-dry-run'].includes(process.argv[2]))throw new Error('Unknown delivery mode.');
if (process.argv.includes('--notice')) {
 const {NOTICE_ID, NOTICE_DRY_RUN} = process.env;
 const notice = approvedNotice(NOTICE_ID);
 if (!notice || !['true','false'].includes(NOTICE_DRY_RUN)) throw new Error('Expected the exact service notice and explicit dry-run flag.');
 const dryRun = NOTICE_DRY_RUN === 'true';
 for (const articleUrl of notice.verificationUrls ?? [notice.url]) {
 const url = await fetch(articleUrl,{redirect:'error',signal:AbortSignal.timeout(20000)});
 if (!url.ok || !(url.headers.get('content-type') || '').includes('text/html')) throw new Error('Notice article verification failed.');
 await url.body?.cancel();
 }
 if (NOTICE_ID === DECEMBER_26_NOTICE.id && !dryRun) {
  const preview = await deliverBatches(NOTICE_ID,{expectedDate:notice.date,notice:true,dryRun:true,tokenProvider:oidcToken});
  console.log(JSON.stringify({stage:'notice_pre_send_check',...preview}));
  if (preview.existingReceipts !== 0 || preview.remaining === 0) throw new Error('Existing or empty notice audience; operator review required.');
 }
 const result = await deliverBatches(NOTICE_ID,{
  expectedDate:notice.date,notice:true,dryRun,tokenProvider:oidcToken,
  onResult:counts=>console.log(JSON.stringify(counts))
 });
 console.log(JSON.stringify({stage:dryRun?'notice_dry_run':'notice_delivery_complete',...result}));
 if (process.env.GITHUB_STEP_SUMMARY) await appendFile(process.env.GITHUB_STEP_SUMMARY,`## 운영 안내 메일\n\n${JSON.stringify(result)}\n`);
 process.exit(0);
}
if(process.argv.includes('--check')){
 const token=await oidcToken();
 const claims=JSON.parse(Buffer.from(token.split('.')[1],'base64url').toString());
 const header=JSON.parse(Buffer.from(token.split('.')[0],'base64url').toString());
 const {verifyActionsToken}=await import('../src/subscriptions.mjs');
 console.log(JSON.stringify({oidcDiagnostics:{algorithm:header.alg,audience:claims.aud,repository:claims.repository,subject:claims.sub,ref:claims.ref,workflow:claims.workflow_ref,lifetime:claims.exp-claims.iat,notBeforeDelta:claims.nbf-Date.now()/1000,expiresIn:claims.exp-Date.now()/1000,localVerification:await verifyActionsToken(token)}}));
 let readOnly=false;
 if(process.env.GITHUB_EVENT_NAME==='push'){
  const project=fileURLToPath(new URL('../',import.meta.url));
  const candidate=JSON.parse(await readFile(new URL('../operations/release-request.json',import.meta.url),'utf8'));
  if(candidate.priorIssueDate&&candidate.dryRun===true){
   const {recovery}=await contextFromEvent(project);
   readOnly=recovery?.priorIssueDate===PRIOR_ISSUE.date&&recovery.dryRun===true;
   if(!readOnly)throw new Error('Expected bounded prior preview approval.');
  }
 }
 for(let attempt=1;attempt<=3;attempt++){
 try{
 const response=await fetch(`${site}/api/internal/check`,{method:'POST',headers:{Authorization:`Bearer ${token}`,'Content-Type':'application/json'},body:JSON.stringify(readOnly?{priorRecovery:true,dryRun:true}:{}),signal:AbortSignal.timeout(30000)});
 const checked=await response.json();

 if(!response.ok||checked?.authenticated!==true||checked.databaseReady!==true||checked.mailConfigured!==true||checked.readOnly!==true)throw new Error(`Authenticated connection check failed (${response.status}).`);
 break;
 }catch{
  console.log(JSON.stringify({stage:'connection_check_failed',attempt}));
  if(attempt===3)throw new Error('Read-only authenticated check failed. No delivery attempted.');
  await new Promise(resolve=>setTimeout(resolve,attempt*3000));
 }
 }
 process.exit(0);
}
if(ids.length!==1) throw new Error('Exactly one released issue ID is required.');
const project=fileURLToPath(new URL('../',import.meta.url));
const {allIssues,documents}=await loadContent(project);
const auditOnly=process.argv.includes('--audit');
async function reconcile(source,contentVersion,stage) {
 const counts=await auditReceipts(source.id,{date:source.date,contentVersion,tokenProvider:oidcToken,onRetry:info=>console.log(JSON.stringify(info))});
 // These are the only totals needed in public Actions logs. Keep capacity,
 // subscriber details and provider identifiers out of the log and summary.
 const {issueId,accepted,remaining,unresolved,existingReceipts}=counts;
 const record={stage,issueId,accepted,remaining,unresolved,existingReceipts};
 console.log(JSON.stringify(record));
 if(process.env.GITHUB_STEP_SUMMARY)await appendFile(process.env.GITHUB_STEP_SUMMARY,`## 수락 기록 확인\n\n${JSON.stringify(record)}\n\n메일 서비스의 수락 건수입니다. 반송 여부와 받은편지함 도착은 별도 확인합니다.\n`);
 if(counts.unresolved)throw new Error('Unresolved receipts. Stop and reconcile with provider records.');
 return counts;
}
if(auditOnly){
 const source=allIssues.find(i=>i.id===ids[0]&&i.status==='published'&&(!expectedDate||expectedDate===i.date));
 if(!source)throw new Error('Audit requires an exact published issue.');
 const counts=await reconcile(source,await publicationVersion(project,source,documents.get(source.id)),'receipt_audit');
 if(counts.remaining)throw new Error(`Receipt check completed. ${counts.remaining} eligible recipient(s) unattempted. No send performed.`);
 if(!counts.existingReceipts)throw new Error('No receipt evidence. No send performed. Verify audience.');
 process.exit(0);
}
const recovery=expectedDate===PRIOR_ISSUE.date&&process.env.GITHUB_EVENT_NAME==='push'?(await contextFromEvent(project)).recovery:null;
if(recovery&&!recovery.priorIssueDate)throw new Error('Explicit prior recovery required.');
const priorDryRun=process.argv.includes('--prior-dry-run');
if(priorDryRun&&!recovery?.dryRun)throw new Error('Expected exact dry-run recovery.');
if(recovery?.dryRun&&!priorDryRun&&!process.argv.includes('--verify-web'))throw new Error('Dry-run cannot send.');
for(const issueId of ids){
 const source=allIssues.find(issue=>issue.id===issueId && issue.date===expectedDate && issue.status==='published');
 if(!source)throw new Error('The delivery target must be the validated published issue for the release date.');
 const contentVersion=await publicationVersion(project,source,documents.get(source.id));
 const issue=await waitForLiveIssue(issueId,{
  expectedDate,expectedArticleUrl:`${site}/${source.date}/${source.slug}/`,expectedTitle:source.title,expectedVersion:contentVersion,recovery,
  onProgress:result=>console.log(JSON.stringify(result))
 });
 console.log(JSON.stringify({stage:'web_publication_verified',issueId,url:issue.url}));
 if (process.argv.includes('--verify-web')) {
  if (process.env.GITHUB_STEP_SUMMARY) await appendFile(process.env.GITHUB_STEP_SUMMARY, `## 웹 공개 확인\n\n${issueId}\n${issue.url}\n`);
  continue;
 }
 if(recovery&&!priorDryRun){
  const preview=await deliverBatches(issueId,{expectedDate,contentVersion,tokenProvider:oidcToken,recovery,dryRun:true});
  console.log(JSON.stringify({stage:'prior_recovery_pre_send_check',...preview}));
  if(preview.remaining===0||!Number.isSafeInteger(preview.existingReceipts))throw new Error('Empty or unverified prior audience; operator review required.');
 }
 let before;
 if(!priorDryRun){
  if(process.env.SEND_AUTHORIZED!=='true')throw new Error('Delivery gate did not authorize this operation.');
  before=await reconcile(source,contentVersion,'receipt_preflight');
  if(before.appRemaining<before.remaining)throw new Error('Insufficient app capacity. No send.');
  if(!before.remaining){
   if(!before.existingReceipts)throw new Error('No eligible recipients or receipts. Verify audience.');
   console.log(JSON.stringify({stage:'already_processed',alreadyAccepted:before.accepted,acceptedThisRun:0}));
   continue;
  }
 }
 const result=await deliverBatches(issueId,{
  expectedDate,contentVersion,tokenProvider:oidcToken,recovery,dryRun:priorDryRun,expiresAt:process.env.EXPIRES_AT||undefined,
  onResult:counts=>console.log(JSON.stringify(counts))
 });
 if(priorDryRun){console.log(JSON.stringify({stage:'prior_recovery_dry_run',...result}));continue;}
 const after=await reconcile(source,contentVersion,'receipt_postflight');
 if(after.remaining||after.accepted!==before.accepted+result.acceptedThisRun)throw new Error('Receipt totals changed unexpectedly. Operator review required.');
 console.log(JSON.stringify({stage:'delivery_processing_complete',...result,alreadyAccepted:before.accepted,accepted:after.accepted}));
 if(process.env.GITHUB_STEP_SUMMARY) await appendFile(process.env.GITHUB_STEP_SUMMARY,
  `## 메일 발송 처리\n\n호: ${issueId}\n\n이번 실행 API 수락: ${result.acceptedThisRun}건 / 미시도: 0건 / 미해결: 0건\n\nAPI 수락은 받은편지함 도착과 다릅니다. 0건이면 기존 실행 기록 또는 수신 대상 유무를 함께 확인하세요.\n`);
}
