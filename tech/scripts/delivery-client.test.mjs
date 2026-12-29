import assert from 'node:assert/strict';
import test from 'node:test';
import {waitForLiveIssue,deliverBatches,SITE,auditReceipts,checkConnection} from './delivery-client.mjs';
const scheduled={id:'note-2026-11-03-example',date:'2026-11-03'};
const late=new Date('2026-11-03T12:35:00Z');
test('manifest title and original dated URL must match the validated manuscript',async()=>{
 for(const changed of [{title:'different title'},{url:`${SITE}/${scheduled.date}/another-slug/`}]){
  const timer=pollClock();let articles=0;
  await assert.rejects(waitForLiveIssue(scheduled.id,{expectedDate:scheduled.date,expectedArticleUrl:liveIssue.url,expectedTitle:liveIssue.title,...timer,maxWaitMs:3,pollMs:1,
   fetcher:async url=>{if(!url.includes('/publication.json'))articles++;return Response.json({issues:[{...liveIssue,...changed}]});}}),/deadline/);
  assert.equal(articles,0);
 }
});
test('deployment polling caps the combined manifest and article GET count at sixty',async()=>{
 const timer=pollClock();let gets=0;
 await assert.rejects(waitForLiveIssue(scheduled.id,{expectedDate:scheduled.date,...timer,maxWaitMs:1000,pollMs:1,
  fetcher:async(url,options)=>{gets++;assert.equal(options.method,undefined);return url.includes('/publication.json')?Response.json({issues:[liveIssue]}):new Response('',{status:404});}}),/deadline/);
 assert.equal(gets,60);
});
const liveIssue = { id: scheduled.id, date: scheduled.date, title: '오늘의 글', url: `${SITE}/${scheduled.date}/recovery-test/` };
const html = () => new Response('<!doctype html><title>오늘의 글</title>', { headers: { 'content-type': 'text/html; charset=utf-8' } });
test('same ID with stale manuscript or stale article HTML cannot pass the version gate',async()=>{
 const expectedVersion='a'.repeat(64);
 for(const staleManifest of [true,false]){
  const timer=pollClock();let articles=0;
  await assert.rejects(waitForLiveIssue(scheduled.id,{expectedDate:scheduled.date,expectedVersion,...timer,maxWaitMs:3,pollMs:1,
   fetcher:async url=>url.includes('/publication.json')?Response.json({issues:[{...liveIssue,contentVersion:staleManifest?'b'.repeat(64):expectedVersion}]}):(articles++,html())}),/deadline/);
  assert.equal(articles,staleManifest?0:3);
 }
 const timer=pollClock();
 const result=await waitForLiveIssue(scheduled.id,{expectedDate:scheduled.date,expectedVersion,...timer,maxWaitMs:3,pollMs:1,
 fetcher:async url=>url.includes('/publication.json')?Response.json({issues:[{...liveIssue,contentVersion:expectedVersion}]}):new Response(`<meta name="note-content-version" content="${expectedVersion}">`,{headers:{'content-type':'text/html'}})});
 assert.equal(result.contentVersion,expectedVersion);
});
function pollClock() {
  let time = +late;
  return { clock: () => time, pause: async ms => { time += ms; }, advance: ms => { time += ms; } };
}
test('deployment polling retries a network error, stale manifest and missing article', async () => {
  const timer = pollClock(); let manifests = 0, articles = 0;
  const fetcher = async url => {
    if (url.includes('/publication.json')) {
      manifests++;
      if (manifests === 1) throw new Error('simulated network fault');
      return Response.json({ issues: manifests === 2 ? [] : [liveIssue] });
    }
    assert.equal(url, liveIssue.url); articles++;
    return articles === 1 ? new Response('', { status: 404 }) : html();
  };
  assert.deepEqual(await waitForLiveIssue(scheduled.id, { expectedDate: scheduled.date, fetcher, ...timer, maxWaitMs: 100, pollMs: 1 }), liveIssue);
  assert.equal(manifests, 4); assert.equal(articles, 2);
});
test('deployment polling never sends email and stops at its deadline', async () => {
  const timer = pollClock(); let calls = 0;
  await assert.rejects(waitForLiveIssue(scheduled.id, {
    expectedDate: scheduled.date, ...timer, maxWaitMs: 4, pollMs: 1,
    fetcher: async (url, options) => { calls++; assert.ok(url.startsWith(SITE + '/publication.json')); assert.equal(options.method, undefined); return new Response('', { status: 503 }); }
  }), /deadline/);
  assert.equal(calls, 4);
});
test('manifest cannot redirect checks to an external article URL', async () => {
  const timer = pollClock();
  await assert.rejects(waitForLiveIssue(scheduled.id, {
    expectedDate: scheduled.date, ...timer, maxWaitMs: 3, pollMs: 1,
    fetcher: async url => {
      assert.ok(url.startsWith(SITE));
      return Response.json({ issues: [{ ...liveIssue, url: 'https://evil.example/article/' }] });
    }
  }), /deadline/);
});
test('duplicate or stale manifest entries do not satisfy the live-publication gate', async () => {
  for (const issues of [[liveIssue, liveIssue], [{ ...liveIssue, date: '2026-11-02' }]]) {
    const timer = pollClock();
    await assert.rejects(waitForLiveIssue(scheduled.id, {
      expectedDate: scheduled.date, ...timer, maxWaitMs: 2, pollMs: 1,
      fetcher: async () => Response.json({ issues })
    }), /deadline/);
  }
});
test('a wrong release date is rejected before any network request', async () => {
  let calls = 0;
  await assert.rejects(waitForLiveIssue(scheduled.id, {
    expectedDate: '2026-11-04', clock: () => +late, fetcher: async () => { calls++; }
  }), /not today/);
  assert.equal(calls, 0);
});
test('invalid ID or polling bounds cannot initiate requests', async () => {
  await assert.rejects(waitForLiveIssue('../bad', { expectedDate: scheduled.date, clock: () => +late }), /Invalid issue/);
  await assert.rejects(waitForLiveIssue(scheduled.id, { expectedDate: scheduled.date, clock: () => +late, maxWaitMs: 700000 }), /wait limits/);
});

const counts = changed => ({ issueId: scheduled.id, queued: 1, duplicate: 0, quota: 0, rejected: 0, uncertain: 0, cancelled: 0, remaining: 0, unresolved: 0, ...changed });
const deliveryOptions = { contentVersion:'a'.repeat(64), expectedDate: scheduled.date, clock: () => +late, tokenProvider: async () => 'test-oidc' };
test('delivery client accepts only allowlisted counts and never supplies recipients or mail content', async () => {
  const logged = [];
  const result = await deliverBatches(scheduled.id, {
    ...deliveryOptions, onResult: value => logged.push(value),
    fetcher: async (url, options) => {
      assert.equal(url, SITE + '/api/internal/deliver');
      assert.deepEqual(JSON.parse(options.body), { issueId: scheduled.id,contentVersion:deliveryOptions.contentVersion });
      return Response.json({ ...counts(), privateData: 'must not be logged' });
    }
  });
  assert.equal(result.acceptedThisRun, 1);
  assert.equal(logged[0].privateData, undefined);
});
test('notice dry run reports capacity and performs only one authenticated preview request', async () => {
  let calls = 0;
  const noticeId = 'publication-delay-2026-12-09';
  const result = await deliverBatches(noticeId, {
    ...deliveryOptions, notice:true, dryRun:true,
    fetcher: async (url, options) => {
      calls++;
      assert.equal(url, SITE + '/api/internal/deliver-notice');
      assert.deepEqual(JSON.parse(options.body), {noticeId,dryRun:true});
      return Response.json({...counts({queued:0,remaining:7}),noticeId,dryRun:true,appRemaining:70});
    }
  });
  assert.equal(calls, 1);
  assert.equal(result.remaining, 7);
  assert.equal(result.appRemaining, 70);
});
test('an uncertain POST response is not retried', async () => {
  let calls = 0;
  await assert.rejects(deliverBatches(scheduled.id, {
    ...deliveryOptions, fetcher: async () => { calls++; throw new Error('simulated lost response'); }
  }), /uncertain/);
  assert.equal(calls, 1);
});
test('provider failures remain operator-review states, even with HTTP 200', async () => {
  for (const state of ['quota', 'rejected', 'uncertain', 'unresolved']) {
    let calls = 0;
    await assert.rejects(deliverBatches(scheduled.id, {
      ...deliveryOptions, fetcher: async () => { calls++; return Response.json(counts({ [state]: 1 })); }
    }), /operator review/);
    assert.equal(calls, 1);
  }
});
test('HTTP failure with aggregate counts never reports complete', async () => {
  await assert.rejects(deliverBatches(scheduled.id, {
    ...deliveryOptions, fetcher: async () => Response.json(counts({ queued: 0 }), { status: 503 })
  }), /operator review/);
});
test('known server error codes distinguish manifest and service failures without another POST or private output', async () => {
  for (const [code, status, reason] of [
    ['publication_unavailable', 503, /reported publication_unavailable \(HTTP 503\)/],
    ['publication_version_mismatch', 409, /reported publication_version_mismatch \(HTTP 409\)/],
    ['prior_approval_fetch_failed', 503, /reported prior_approval_fetch_failed/],
    ['prior_approval_utf8_invalid', 503, /reported prior_approval_utf8_invalid/],
    ['prior_manifest_json_invalid', 503, /reported prior_manifest_json_invalid/],
    ['prior_cohort_query_failed', 503, /reported prior_cohort_query_failed/],
    ['private@example.test', 503, /^Invalid delivery result \(HTTP 503\)/]
  ]) {
    let calls = 0;
    await assert.rejects(deliverBatches(scheduled.id, {
      ...deliveryOptions,
      fetcher: async () => {
        calls++;
        return Response.json({ error: code, message: 'private@example.test' }, { status });
      },
      onResult: () => assert.fail('error-only payload cannot become a count result')
    }), error => reason.test(error.message) && !error.message.includes('private@example.test'));
    assert.equal(calls, 1);
  }
});
test('invalid JSON/counts/issue IDs cannot be mistaken for success or retried', async () => {
  for (const response of [
    () => new Response('bad-json'),
    () => Response.json({ queued: 1 }),
    () => Response.json(counts({ issueId: 'other-issue' })),
    () => Response.json(counts({ remaining: -1 }))
  ]) {
    let calls = 0;
    await assert.rejects(deliverBatches(scheduled.id, {
      ...deliveryOptions, fetcher: async () => { calls++; return response(); }
    }));
    assert.equal(calls, 1);
  }
});
test('existing receipts represented by zero new acceptance remain a normal no-resend result', async () => {
  const result = await deliverBatches(scheduled.id, {
    ...deliveryOptions, fetcher: async () => Response.json(counts({ queued: 0 }))
  });
  assert.equal(result.acceptedThisRun, 0); assert.equal(result.remaining, 0);
  // D1 receipt enforcement itself is covered by the existing subscriptions.test.mjs suite.
});
test('only the remaining unattempted batch is requested, with bounded capacity', async () => {
  let calls = 0;
  const result = await deliverBatches(scheduled.id, {
    ...deliveryOptions, fetcher: async () => { calls++; return Response.json(counts({ remaining: calls === 1 ? 1 : 0 })); }
  });
  assert.equal(calls, 2); assert.equal(result.acceptedThisRun, 2);
  calls = 0;
  await assert.rejects(deliverBatches(scheduled.id, {
    ...deliveryOptions, maxBatches: 2,
    fetcher: async () => { calls++; return Response.json(counts({ remaining: 3-calls })); }
  }), /bounded batch limit/);
  assert.equal(calls, 2);
});
test('missing token or a changed date prevents a delivery POST', async () => {
  let calls = 0;
  const fetcher = async () => { calls++; };
  await assert.rejects(deliverBatches(scheduled.id, { ...deliveryOptions, fetcher, tokenProvider: async () => '' }), /Missing OIDC/);
  await assert.rejects(deliverBatches(scheduled.id, { ...deliveryOptions, fetcher, expectedDate: '2026-11-04' }), /date changed/);
  assert.equal(calls, 0);
});

import {PRIOR_ISSUE} from '../src/prior-issue-recovery.mjs';
test('prior delivery preview is no-send and expiry prevents a POST',async()=>{
 const now=Date.parse('2026-12-27T20:30:00+09:00'), recovery={version:1,requestId:'recovery-20261227-test',date:PRIOR_ISSUE.approvalDate,priorIssueDate:PRIOR_ISSUE.date,issueId:PRIOR_ISSUE.id,reason:'Test approved incident recovery',requestedAt:'2026-12-27T20:20:00+09:00',expiresAt:'2026-12-27T21:00:00+09:00',allowLate:true,dryRun:true,confirm:'publish-and-send-once',expectedBaseSha:'a'.repeat(40)};
 let calls=0;const options={expectedDate:PRIOR_ISSUE.date,contentVersion:PRIOR_ISSUE.version,recovery,dryRun:true,clock:()=>now,tokenProvider:async()=> 'test',fetcher:async(url,opts)=>{calls++;assert.deepEqual(JSON.parse(opts.body),{issueId:PRIOR_ISSUE.id,contentVersion:PRIOR_ISSUE.version,priorRecovery:true,dryRun:true});return Response.json({...counts({queued:0,remaining:1}),issueId:PRIOR_ISSUE.id,dryRun:true,appRemaining:10,existingReceipts:0})}};
 assert.equal((await deliverBatches(PRIOR_ISSUE.id,options)).remaining,1);
 await assert.rejects(deliverBatches(PRIOR_ISSUE.id,{...options,clock:()=>Date.parse(recovery.expiresAt)}));
 await assert.rejects(deliverBatches(PRIOR_ISSUE.id,{...options,dryRun:false}));assert.equal(calls,1);
});

test('receipt audit is check-only, ignores provider events and refuses legacy or inconsistent counters',async()=>{
 const record={readOnly:true,issueId:scheduled.id,existingReceipts:8,accepted:6,remaining:1,unresolved:1,cancelled:1,pending:0,quota:0,uncertain:1,rejected:0,appRemaining:74};
 const audit=body=>auditReceipts(scheduled.id,{date:scheduled.date,contentVersion:'a'.repeat(64),tokenProvider:async()=>'test',fetcher:async(url,options)=>{
  assert.equal(url,SITE+'/api/internal/check');assert.equal(JSON.parse(options.body).audit,true);
  return Response.json(body);
 }});
 const counts=await audit({...record,delivered:5,bounced:1,email:'private@example.test'});
 assert.equal(counts.accepted,6);assert.equal(counts.delivered,undefined);assert.equal(counts.email,undefined);
 for(const bad of [{authenticated:true},{...record,accepted:7},{...record,quota:1},{...record,remaining:-1}])await assert.rejects(audit(bad));
});
test('approval expiry and midnight while requesting OIDC prevent the next POST',async()=>{
 let sent=0;
 const options={...deliveryOptions,fetcher:async()=>{sent++;}};
 await assert.rejects(deliverBatches(scheduled.id,{...options,expiresAt:late.toISOString()}),/window/);
 let time=+late;
 await assert.rejects(deliverBatches(scheduled.id,{...options,clock:()=>time,tokenProvider:async()=>{time+=86400000;return 'fake';}}),/date changed/);
 assert.equal(sent,0);
});

test('a stale Worker can fail before rollout; only the signed receipt read retries',async()=>{
 const delays=[],calls=[];
 const snapshot={readOnly:true,issueId:scheduled.id,existingReceipts:6,accepted:6,remaining:1,unresolved:0,cancelled:0,pending:0,quota:0,uncertain:0,rejected:0,appRemaining:84};
 const options={date:scheduled.date,contentVersion:'a'.repeat(64),tokenProvider:async()=>'fake',pause:async ms=>delays.push(ms)};
 const result=await auditReceipts(scheduled.id,{...options,fetcher:async(url,init)=>{
  calls.push(url);
  assert.equal(JSON.parse(init.body).audit,true);
  if(calls.length===1)return Response.json({error:'service_unavailable',stage:'receipt_snapshot'},{status:503});
  if(calls.length===2)throw new Error('network response lost');
  return Response.json(snapshot);
 }});
 assert.equal(result.accepted,6);assert.equal(result.remaining,1);
 assert.deepEqual(delays,[5000,15000]);
 assert.deepEqual(calls,Array(3).fill(SITE+'/api/internal/check'));
 for(const status of [401,409,503]){
  let attempts=0;
  await assert.rejects(auditReceipts(scheduled.id,{...options,fetcher:async()=>{attempts++;return Response.json({error:'secret'},{status});}}),/receipt_audit_unavailable/);
  assert.equal(attempts,status===503?3:1);
 }
});

test('a verified fresh publish tolerates a slow Pages rollout without exceeding 60 GETs',async()=>{
 const version='d'.repeat(64);
 for(const lag of [8*60000,14*60000,18*60000]){
  const timer=pollClock();
  let requests=0;
  const wait=waitForLiveIssue(scheduled.id,{...timer,freshPublication:true,expectedDate:scheduled.date,
   expectedVersion:version,expectedTitle:liveIssue.title,expectedArticleUrl:liveIssue.url,
   fetcher:async(url,init)=>{
    requests++;
    assert.equal(init.method,undefined);
    if(url===liveIssue.url){
     if(timer.clock()-Number(late)<lag)return html();
     return new Response(`<meta name="note-content-version" content="${version}">`,{headers:{'content-type':'text/html'}});
    }
    assert.ok(url.startsWith(SITE+'/publication.json?release='));
    return Response.json({issues:[{...liveIssue,contentVersion:version}]});
   }});
  if(lag<=14*60000)assert.equal((await wait).id,scheduled.id);
  else await assert.rejects(wait,/deadline/);
  assert.ok(requests<=60);
  assert.ok(timer.clock()-Number(late)<=900000);
 }
});
test('extended rollout wait cannot cross midnight or be used for partially specified targets',async()=>{
 const timer=pollClock();
 await assert.rejects(waitForLiveIssue(scheduled.id,{...timer,expectedDate:scheduled.date,freshPublication:true}),/exact new/);
 const midnight=Date.parse('2026-11-04T00:00:00+09:00');
 let now=midnight-1000,requests=0;
 await assert.rejects(waitForLiveIssue(scheduled.id,{
  expectedDate:scheduled.date,freshPublication:true,expectedVersion:'a'.repeat(64),expectedTitle:liveIssue.title,
  expectedArticleUrl:liveIssue.url,clock:()=>now,pause:async ms=>{now+=ms;},
  fetcher:async()=>{requests++;return Response.json({issues:[]});}
 }),/date changed/);
 assert.equal(requests,1);
});
test('invalid version, a duplicate reservation or stalled counts cannot drive more POSTs',async()=>{
 let calls=0;
 await assert.rejects(deliverBatches(scheduled.id,{...deliveryOptions,contentVersion:undefined,
  fetcher:async()=>{calls++;}}),/verified content version/);
 assert.equal(calls,0);
 for(const [result,limit] of [[{queued:0,remaining:2},1],[{duplicate:1,remaining:1},1],[{queued:1,remaining:2},2]]){
  calls=0;
  await assert.rejects(deliverBatches(scheduled.id,{...deliveryOptions,fetcher:async()=>{
   calls++;return Response.json(counts(result));
  }}),/progress is inconsistent/);
  assert.equal(calls,limit);
 }
});
test('signed connection check retries a transient response with fresh credentials, never a rejection or wrong mode',async()=>{
 const ok={authenticated:true,databaseReady:true,mailConfigured:true,readOnly:true};
 for(const status of [401,403,409,503,200]){
  let calls=0,tokens=0;
  const pending=checkConnection({
   tokenProvider:async()=>`fake-${++tokens}`,priorPreview:true,pause:async()=>{},
   fetcher:async(url,init)=>{
    calls++;assert.equal(url,SITE+'/api/internal/check');
    assert.equal(init.headers.Authorization,`Bearer fake-${calls}`);
    assert.equal(init.redirect,'error');
    assert.deepEqual(JSON.parse(init.body),{priorRecovery:true,dryRun:true});
    if(calls===1)return Response.json({...ok,readOnly:false},{status});
    return Response.json({...ok,secret:'do not log'});
   }
  });
  if(status===503)assert.deepEqual(await pending,{stage:'connection_verified',readOnly:true});
  else await assert.rejects(pending,/No delivery attempted/);
  assert.equal(calls,status===503?2:1);
 }
});
