import test from 'node:test';
import assert from 'node:assert/strict';
import {approvalCode,validatePush,processPlan,requirePassedPreview} from './operator-mail.mjs';
import {readPlan,OPERATOR,REQUEST} from '../src/operator-mail.mjs';

const stamp='2026-11-03T12:00:00+09:00', now=Date.parse(stamp);
const draft={version:1,action:'preview',kind:'apology',requestedAt:stamp,cutoff:stamp,subject:'지연 안내',text:'오늘 정오 발행이 지연되어 죄송합니다. 점검 후 다시 안내하겠습니다.'};
const sha='a'.repeat(40), parent='b'.repeat(40);
const counts={accepted:6,remaining:1,cancelled:0,unresolved:0,existingReceipts:6,appRemaining:10};
const confirm=approval=>({version:1,action:'confirm',approval,previewSha:sha,previewRun:'123456789'});

test('operator push requires the single owner, exact main revision, single file and first attempt',()=>{
 const env={GITHUB_REPOSITORY:'Team-HJD/team-hjd-site', GITHUB_REPOSITORY_ID:'1403035183', GITHUB_REPOSITORY_OWNER_ID:'183283930',GITHUB_EVENT_NAME:'push',GITHUB_ACTOR_ID:OPERATOR,GITHUB_REF:'refs/heads/main',GITHUB_RUN_ATTEMPT:'1',GITHUB_SHA:sha};
 const event={ref:env.GITHUB_REF,forced:false,after:sha,before:parent,head_commit:{message:'Notes ops: preview'}};
 const args={env,event,head:sha,parent,paths:REQUEST,request:draft};
 validatePush(args);
 for(const other of [{GITHUB_RUN_ATTEMPT:'2'},{GITHUB_ACTOR_ID:'0'},{GITHUB_EVENT_NAME:'schedule'},{GITHUB_REPOSITORY:'other/fork'},{GITHUB_REPOSITORY_ID:'1'},{GITHUB_REPOSITORY_OWNER_ID:'2'},{GITHUB_REF:'refs/heads/topic'}]){
  assert.throws(()=>validatePush({...args,env:{...env,...other}}));
 }
 for(const change of [{head:parent},{paths:REQUEST+'\nother'},{event:{...event,forced:true}},{event:{...event,head_commit:{message:'Notes ops: confirm'}}}])
  assert.throws(()=>validatePush({...args,...change}));
});

test('public service drafts reject addresses, links, raw HTML, stale dates and arbitrary recipients',async()=>{
 const a=await readPlan(draft,now);
 assert.equal(a.id,(await readPlan({...draft,subject:'다른 제목',kind:'notice'},now)).id);
 for(const change of [{to:[]},{subject:'제목\nBcc: test'},{cutoff:'2026-11-03T12:00:01+09:00'},
   {text:draft.text+' reader@example.test'},{text:draft.text+' <b>markup</b>'},{text:draft.text+' https://example.com/'}])
  await assert.rejects(readPlan({...draft,...change},now));
 await assert.rejects(readPlan(draft,now+1800000));
 await assert.rejects(readPlan({...draft,requestedAt:'2026-11-03T23:55:00+09:00'},Date.parse('2026-11-04T00:01:00+09:00')));
});

test('approval pins the exact successful owner preview and cannot use another run or a skipped job',async()=>{
 const request=confirm('SEND-aaaaaaaaaaaa');
 const run={head_sha:sha,conclusion:'success',run_attempt:1,actor:{id:OPERATOR},head_branch:'main',event:'push',path:'.github/workflows/publish-newsletter.yml'};
 const verify=(change={},job={})=>requirePassedPreview(request,async url=>Response.json(url.endsWith(request.previewRun)?
    {...run,...change}:{jobs:[{name:'operator_mail',conclusion:'success',head_sha:sha,...job}]}));
 await verify();
 for (const change of [{head_sha:parent},{actor:{id:5}},{conclusion:'failure'},{event:'pull_request'},{run_attempt:2}])
  await assert.rejects(verify(change));
 await assert.rejects(verify({},{conclusion:'skipped'}));
});

test('preview and status cannot deliver; only unchanged incomplete receipts can be approved',async()=>{
 for(const kind of ['notice','apology','missing']){
  let calls=0;
  const plan=await readPlan(kind==='missing'?{version:1,action:'preview',kind,requestedAt:stamp,issueId:'today'}:{...draft,kind},now);
  const rows=[];
  const args={plan,sha,version:'original',report:r=>rows.push(r),read:async()=>counts,verify:async()=>{},
   send:async()=>{calls++;return {acceptedThisRun:1};}};
  await processPlan({...args,plan:{kind:'status',id:'today'}});
  await processPlan(args);
  const confirmation=confirm(rows.at(-1).approval);
  assert.equal(calls,0);
  assert.equal(confirmation.approval,await approvalCode(sha,plan,counts,args.version));
  for(const change of [{remaining:2},{remaining:0},{unresolved:1},{appRemaining:0}]){
   await assert.rejects(processPlan({...args,confirmation,read:async()=>({...counts,...change})}));
  }
  await assert.rejects(processPlan({...args,confirmation,version:'edited'}));
  await assert.rejects(processPlan({...args,confirmation,sha:parent}));
  assert.equal(calls,0);
  await processPlan({...args,confirmation,read:async()=>calls?{...counts,accepted:7,remaining:0,existingReceipts:7}:counts});
  assert.equal(calls,1);
  assert.equal(rows.at(-1).stage,'operator_completed');
 }
});

test('lost response still triggers a final audit and never retries the mail operation',async()=>{
 const plan=await readPlan(draft,now);
 const confirmation=confirm(await approvalCode(sha,plan,counts));
 let sends=0,reads=0;
 await assert.rejects(processPlan({plan,sha,confirmation,report:()=>{},verify:()=>{},read:async()=>{reads++;return counts;},
   send:async()=>{sends++;throw new Error('lost');}}),/lost/);
 assert.equal(sends,1); assert.equal(reads,2);
});
