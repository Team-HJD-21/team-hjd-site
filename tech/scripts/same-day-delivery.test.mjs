import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { automaticRun, matchesPublication, planContinuation, publicationMarker, remainingPlan, verifyContinuation } from './same-day-delivery.mjs';

const date = '2026-11-03', now = Date.parse(date+'T23:48:00+09:00');
const version = 'a'.repeat(64);
const env = {GITHUB_EVENT_NAME:'schedule', GITHUB_RUN_ATTEMPT:'1', GITHUB_REF:'refs/heads/main', GITHUB_REPOSITORY:'Team-HJD/team-hjd-site', GITHUB_REPOSITORY_ID:'1403035183', GITHUB_REPOSITORY_OWNER_ID:'183283930'};
const original = {id:'a'.repeat(80), status:'scheduled', date, publishAt:date+'T11:57:00+09:00'};
const issue = {...original,status:'published',publishedAt:date+'T03:10:00.000Z'};
const counts = {issueId:issue.id, readOnly:true, existingReceipts:6, accepted:6, remaining:1, cancelled:0, pending:0, quota:0, uncertain:0, rejected:0, unresolved:0, appRemaining:1};

function publication(t,{marker=true,otherChange=false}={}) {
  const root=mkdtempSync(join(tmpdir(),'same-day-release-'));
  t.after(()=>rmSync(root,{recursive:true,force:true}));
  const git=(...args)=>execFileSync('git',args,{cwd:root,stdio:'pipe'});
  git('init','-b','main');
  git('remote','add','origin',root);
  git('config','user.name','github-actions[bot]');
  git('config','user.email','41898282+github-actions[bot]@users.noreply.github.com');
  mkdirSync(join(root,'tech/content'),{recursive:true});
  const index=join(root,'tech/content/issues.json');
  writeFileSync(index,JSON.stringify([original]));
  git('add','.'); git('commit','-m','Prepare issue');
  writeFileSync(index,JSON.stringify([issue]));
  if (otherChange) writeFileSync(join(root,'other'),'changed');
  git('add','.');
  git('commit','-m','Publish validated newsletter issue','-m',marker?publicationMarker(issue,version):'');
  const fetcher=async (url,opts)=>{
    assert.ok(url.endsWith('/api/internal/check'));
    assert.deepEqual(JSON.parse(opts.body),{audit:true,issueId:issue.id,date,contentVersion:version});
    return Response.json(counts);
  };
  return {root,issue,version,env,now,fetcher,tokenProvider:async()=>'mock',git};
}

test('normal publication interrupted before mail or between batches can continue only from a fresh signed snapshot',async t=>{
  const args=publication(t);
  for(const [accepted,remaining,plan] of [[0,7,'0/0/7'],[6,1,'6/0/1'],[7,0,'']]){
    const snapshot={...counts,accepted,existingReceipts:accepted,remaining,appRemaining:remaining};
    const actual=await planContinuation({...args,fetcher:async url=>{
      assert.ok(url.endsWith('/api/internal/check'));
      return Response.json(snapshot);
    }});
    assert.equal(actual,plan);
    if(plan) verifyContinuation({...args,env:{...env,CONTINUATION:plan},counts:snapshot});
  }
  assert.equal(await planContinuation({...args,env:{...env,GITHUB_EVENT_NAME:'workflow_run'}}),'6/0/1');
});

test('old, manual, expired, different or mixed publications never become automatic sends',async t=>{
  const args=publication(t);
  for(const props of [{GITHUB_EVENT_NAME:'workflow_dispatch'},{GITHUB_EVENT_NAME:'push'},{GITHUB_RUN_ATTEMPT:'2'},
    {GITHUB_REF:'refs/heads/pr'},{GITHUB_REPOSITORY:'other/project'},{GITHUB_REPOSITORY_ID:'1'},{GITHUB_REPOSITORY_OWNER_ID:'2'}]){
    assert.equal(automaticRun({...env,...props}),false);
  }
  for(const variant of [publication(t,{marker:false}),publication(t,{otherChange:true}),{...args,version:'b'.repeat(64)},
    {...args,issue:{...issue,title:'edited'}},{...args,now:now+86400000},{...args,now:Date.parse(date+'T02:57:00Z')}]) {
    assert.equal(await planContinuation({...variant,tokenProvider:()=>assert.fail('Must not request OIDC')}),'');
  }
  assert.equal(matchesPublication(args.root,issue,version,now),true);
});

test('unconfirmed provider status, exhausted quota, drift and a changed main stop continuation',async t=>{
  const args=publication(t);
  for(const key of ['pending','uncertain','rejected','quota']){
    const bad={...counts,[key]:1,unresolved:1,accepted:5};
    await assert.rejects(planContinuation({...args,fetcher:async()=>Response.json(bad)}),/Unresolved/);
  }
  assert.throws(()=>remainingPlan({...counts,appRemaining:0}),/capacity/);
  assert.throws(()=>remainingPlan({...counts,accepted:0,cancelled:6}),/No accepted/);
  const options={...args,env:{...env,CONTINUATION:'6/0/1'},counts};
  assert.throws(()=>verifyContinuation({...options,counts:{...counts,remaining:2,appRemaining:2}}),/changed/);
  assert.throws(()=>verifyContinuation({...options,now:now+86400000}),/changed/);
  assert.throws(()=>verifyContinuation({...options,env:{...options.env,EXPIRES_AT:'x'}}),/changed/);
  args.git('checkout','--detach','-q');
  args.git('branch','-f','main','HEAD^');
  assert.throws(()=>verifyContinuation(options),/Main changed/);
});
