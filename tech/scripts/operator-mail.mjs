import {execFileSync} from 'node:child_process';
import {readFile,appendFile} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import {resolve} from 'node:path';
import {matchesRepository, REPOSITORY} from '../src/github-identity.mjs';
import {REQUEST,OPERATOR,checksum,readPlan,isConfirmation,ownerPush} from '../src/operator-mail.mjs';
import {auditReceipts,deliverBatches,waitForLiveIssue,SITE} from './delivery-client.mjs';
import {oidcToken} from './actions-oidc.mjs';
import {loadContent} from './content.mjs';
import {publicationVersion} from './publication-version.mjs';
import {assertCurrentMain} from './same-day-delivery.mjs';

function check(ok,message){if(!ok)throw new Error(message);}
const summary = async record => {
  const line=JSON.stringify(record);
  console.log(line);
  if(process.env.GITHUB_STEP_SUMMARY)await appendFile(process.env.GITHUB_STEP_SUMMARY,'\n    '+line+'\n');
};

export function validatePush({env,event,head,parent,paths,request}){
  check(matchesRepository(env) && env.GITHUB_REF==='refs/heads/main' &&
    ownerPush({event_name:env.GITHUB_EVENT_NAME,actor_id:env.GITHUB_ACTOR_ID,run_attempt:env.GITHUB_RUN_ATTEMPT,sha:env.GITHUB_SHA}) &&
    event.ref===env.GITHUB_REF && event.forced===false && !event.deleted && !event.created &&
    event.before===parent && /^[0-9a-f]{40}$/.test(parent) && head===event.after && head===env.GITHUB_SHA &&
    paths===REQUEST && ['status','preview','confirm'].includes(request?.action) &&
    event.head_commit?.message?.trim()===`Notes ops: ${request.action}`,
    'Expected a fresh single-file operator push on main.');
  if(request.action==='confirm')check(isConfirmation(request)&&request.previewSha===parent,'Review the latest preview again.');
}

// Public repository metadata only. A code copied from another run or a
// cancelled, skipped, superseded or rerun preview cannot authorize execution.
export async function requirePassedPreview(request,fetcher=fetch){
  check(isConfirmation(request),'Invalid approval.');
  const base=`https://api.github.com/repos/${REPOSITORY}/actions/runs/${request.previewRun}`;
  const get=async suffix=>{
    const r=await fetcher(base+suffix,{redirect:'error',signal:AbortSignal.timeout(15000)});
    check(r.ok,'Could not confirm preview completion.');
    return r.json();
  };
  const run=await get('');
  check(run.head_sha===request.previewSha && run.conclusion==='success' && run.run_attempt===1 &&
    String(run.actor?.id)===OPERATOR && run.head_branch==='main' && run.event==='push' &&
    run.path==='.github/workflows/publish-newsletter.yml','Preview run mismatch.');
  const jobs=(await get('/attempts/1/jobs?per_page=100')).jobs;
  check(jobs.some(job=>job.name==='operator_mail'&&job.conclusion==='success'&&job.head_sha===request.previewSha),
    'Missing completed operator preview.');
}

// Public comparison code, not a credential. Authority comes from the owner
// push, exact parent, successful preview and verified OIDC identity.
export async function approvalCode(sha,plan,counts,version){
  const evidence=[sha,plan.kind,plan.id,version??null,plan.audienceCutoff??null,plan.expiresAt,
    counts.accepted,counts.cancelled,counts.remaining,counts.unresolved,counts.existingReceipts];
  return 'SEND-'+(await checksum(JSON.stringify(evidence))).slice(0,12);
}

export async function processPlan({plan,sha,confirmation,version,read,send,verify,report=summary}){
  const before=await read();
  const aggregate=(stage,c)=>({stage,kind:plan.kind,id:plan.id,accepted:c.accepted,cancelled:c.cancelled,
    remaining:c.remaining,unresolved:c.unresolved,capacityOK:c.appRemaining>=c.remaining});
  await report(aggregate('operator_status',before));
  if(plan.kind==='status'){
    check(!confirmation,'Status cannot send.');
    return;
  }
  check(before.unresolved===0,'Resolve outstanding receipts before sending.');
  if(!before.remaining && !confirmation){
    await report({stage:'operator_no_action',id:plan.id,reason:'no_unattempted_recipients',mailSent:false});
    return;
  }
  check(before.remaining>0,'No unattempted recipients. No send.');
  check(before.appRemaining>=before.remaining,'Insufficient capacity. No send.');
  const approval=await approvalCode(sha,plan,before,version);
  if(!confirmation){
    await report({stage:'operator_preview',id:plan.id,previewSha:sha,previewRun:process.env.GITHUB_RUN_ID,
      approval,expiresAt:plan.expiresAt,eligible:before.remaining,mailSent:false});
    return;
  }
  check(isConfirmation(confirmation)&&confirmation.previewSha===sha&&approval===confirmation.approval,
    'Preview or audience changed. Start a new preview.');
  await verify();
  let result;
  try {result=await send();}
  finally {
    const after=await read();
    await report(aggregate('operator_receipts',after));
    if(result)check(!after.remaining&&!after.unresolved&&after.accepted===before.accepted+result.acceptedThisRun,
      'Reconcile receipts before any further action.');
  }
  await report({stage:'operator_completed',id:plan.id,acceptedThisRun:result.acceptedThisRun,alreadyAccepted:before.accepted});
}

async function main(env){
  const root=fileURLToPath(new URL('../../',import.meta.url));
  const git=(...args)=>execFileSync('git',args,{encoding:'utf8',cwd:root,stdio:'pipe',timeout:20000}).trim();
  const parse=raw=>{
    check(Buffer.byteLength(raw,'utf8')<=8192,'Oversized operator request.');
    try{return JSON.parse(raw);}catch{throw new Error('Invalid operator JSON.');}
  };
  const event=JSON.parse(await readFile(env.GITHUB_EVENT_PATH,'utf8'));
  const head=git('rev-parse','HEAD'), parent=git('show','-s','--format=%P',head);
  const request=parse(git('show','HEAD:'+REQUEST));
  validatePush({env,event,head,parent,request,paths:git('diff','--name-only',parent,head)});
  assertCurrentMain(root);
  const confirmation=isConfirmation(request)?request:null;
  const sha=confirmation?parent:head;
  const draft=confirmation?parse(git('show',parent+':'+REQUEST)):request;
  if(confirmation)await requirePassedPreview(confirmation);
  const plan=await readPlan(draft);
  const notice=['notice','apology'].includes(plan.kind);
  let version;
  if(!notice){
    const project=resolve(root,'tech');
    const {allIssues,documents}=await loadContent(project);
    const issue=allIssues.find(i=>i.id===plan.id&&i.status==='published');
    check(issue&&(!plan.date||issue.date===plan.date),'Only a published issue on the approved date is eligible.');
    plan.date=issue.date;
    version=await publicationVersion(project,issue,documents.get(issue.id));
    if(plan.kind==='missing')await waitForLiveIssue(plan.id,{expectedDate:plan.date,expectedTitle:issue.title,
      expectedArticleUrl:`${SITE}/${plan.date}/${issue.slug}/`,expectedVersion:version});
  }
  const options={tokenProvider:oidcToken,notice,operator:notice,expectedDate:plan.date,contentVersion:version};
  await processPlan({plan,sha,confirmation,version,
    read:()=>notice ? deliverBatches(plan.id,{...options,dryRun:true}) :
      auditReceipts(plan.id,{date:plan.date,contentVersion:version,tokenProvider:oidcToken}),
    verify:async()=>{assertCurrentMain(root);await readPlan(draft);},
    send:()=>deliverBatches(plan.id,{...options,expiresAt:plan.expiresAt})});
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  try {await main(process.env);}
  catch(error){
    // Never echo request bodies, GitHub responses, bearer tokens or addresses.
    const safe=String(error.message||'');
    const reason=/^[a-zA-Z0-9 ._(),;:-]{1,150}$/.test(safe)&&!/token|secret|bearer/i.test(safe)?safe:'Check the operator request, preview and receipts.';
    await summary({stage:'operator_stopped',reason});
    process.exitCode=1;
  }
}
