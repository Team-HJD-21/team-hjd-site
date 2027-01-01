import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {handleSubscription,CONSENT_VERSION,SITE,verifyActionsToken,SCHEMA} from './subscriptions.mjs';
import {OPERATOR,readPlan} from './operator-mail.mjs';
import {remainingPlan} from '../scripts/same-day-delivery.mjs';
import {renderEmail} from './email-template.mjs';
import {auditReceipts,checkConnection,deliverBatches} from '../scripts/delivery-client.mjs';
import {DELAY_NOTICE, DECEMBER_26_NOTICE} from './delay-notice.mjs';
const regularTarget={issueId:'note-2026-11-03',contentVersion:'c'.repeat(64)};
function database() {
 const raw=new DatabaseSync(':memory:');
 const db={raw,async exec(sql){raw.exec(sql);},async batch(statements){raw.exec('BEGIN');try{const results=[];for(const s of statements)results.push(await s.run());raw.exec('COMMIT');return results;}catch(e){raw.exec('ROLLBACK');throw e;}},prepare(sql){let args=[];const s=raw.prepare(sql);return {bind(...v){args=v;return this;},async run(){return {meta:{changes:Number(s.run(...args).changes)}};},async first(){return s.get(...args)||null;},async all(){return {results:s.all(...args)};}};}};
 return db;
}
const b64=b=>Buffer.from(b).toString('base64url');
async function signedToken(overrides={}) {
 const keys=await crypto.subtle.generateKey({name:'RSASSA-PKCS1-v1_5',modulusLength:2048,publicExponent:new Uint8Array([1,0,1]),hash:'SHA-256'},true,['sign','verify']);
 const jwk=await crypto.subtle.exportKey('jwk',keys.publicKey);jwk.kid='test';
 const now=Date.parse('2026-11-03T03:00:00Z')/1000;
 const claims={iss:'https://token.actions.githubusercontent.com',aud:SITE,event_name:'schedule',sub:'repo:Team-HJD@183283930/team-hjd-site@1403035183:ref:refs/heads/main',repository:'Team-HJD/team-hjd-site',repository_id:'1403035183',repository_owner_id:'183283930',ref:'refs/heads/main',workflow_ref:'Team-HJD/team-hjd-site/.github/workflows/publish-newsletter.yml@refs/heads/main',iat:now,nbf:now-1,exp:now+300,...overrides};
 const head=b64(JSON.stringify({alg:'RS256',kid:'test'})),body=b64(JSON.stringify(claims));
 const signature=await crypto.subtle.sign('RSASSA-PKCS1-v1_5',keys.privateKey,Buffer.from(`${head}.${body}`));
 return {token:`${head}.${body}.${b64(signature)}`,jwk,now};
}
function fixture({provider='ok',auth,initialTime='2026-11-03T03:00:00Z',priorRequest,priorIssue,priorFault}={}) {
 const db=database(), sent=[];let time=Date.parse(initialTime);
 const env={DB:db,TOKEN_SECRET:'a'.repeat(48),RESEND_API_KEY:'fake-test-only'};
 const fetcher=async(url,options)=>{
  if(url.includes('/.well-known/jwks'))return Response.json({keys:[auth.jwk]});
  if(priorFault && (url.startsWith('https://raw.githubusercontent.com/Team-HJD/team-hjd-site/')||url.endsWith('/publication.json'))){const fault=await priorFault(url,options);if(fault)return fault;}
  if(url.startsWith('https://raw.githubusercontent.com/Team-HJD/team-hjd-site/'))return Response.json(priorRequest);
  if(url.endsWith('/publication.json')&&priorIssue)return Response.json({issues:[priorIssue]});
  if(url.endsWith('/publication.json'))return Response.json({issues:[{id:'note-2026-11-03',date:'2026-11-03',contentVersion:regularTarget.contentVersion,title:'오늘의 글입니다',summary:'게임 개발을 알아볼까요?',url:`${SITE}/2026-11-03/today/`}]});
  assert.equal(url,'https://api.resend.com/emails');sent.push(JSON.parse(options.body));
  if(typeof provider==='function')return provider(options,sent);
  if(provider==='lost')throw new Error('lost response');
  return provider==='rejected' ? Response.json({error:'no'}, {status:429}) : Response.json({id:`mock-${sent.length}`});
 };
 const call=(path,body={},headers={},method='POST')=>handleSubscription(new Request(`${SITE}${path}`,{method,headers:{'Content-Type':'application/json',origin:SITE,'CF-Connecting-IP':'192.0.2.1',...headers},...(method==='GET'?{}:{body:JSON.stringify(body)})}),env,{fetcher,clock:()=>time,pause:async()=>{}});
 const consent={email:'reader@example.com',privacyConsent:true,emailConsent:true,overseasConsent:true,consentVersion:CONSENT_VERSION};
 const token=()=>sent[0].text.match(/confirm\/\?token=([\w-]+)/)[1];
 return {db,env,sent,call,consent,token,advance:seconds=>time+=seconds*1000};
}
test('subscription requires each consent, trusted origin and complete configuration',async()=>{
 const f=fixture();
 for(const field of ['privacyConsent','emailConsent','overseasConsent'])assert.equal((await f.call('/api/subscribe',{...f.consent,[field]:false})).status,400);
 assert.equal((await f.call('/api/subscribe',f.consent,{origin:'https://evil.example'})).status,403);
 f.env.RESEND_API_KEY='';assert.equal((await f.call('/api/subscribe',f.consent)).status,503);assert.equal(f.sent.length,0);
});
test('accepted confirmation is pending; GET and link scanners cannot activate it',async()=>{
 const f=fixture();assert.equal((await f.call('/api/subscribe',f.consent)).status,200);
 assert.match(f.sent[0].html,/>이메일 확인 화면 열기<\/a>/);
 assert.match(f.sent[0].html,/>신청 취소·구독 해지<\/a>/);
 assert.match(f.sent[0].text,/링크는 24시간 동안 유효합니다/);
 let row=await f.db.prepare('SELECT * FROM subscribers').first();assert.equal(row.status,'pending');assert.equal(row.email_consent,1);assert.notEqual(row.confirm_hash,f.token());
 assert.equal((await f.call(`/api/confirm?token=${f.token()}`,{}, {},'GET')).status,405);
 assert.equal((await f.db.prepare('SELECT * FROM subscribers').first()).status,'pending');
 assert.equal((await f.call('/api/confirm',{token:f.token()})).status,200);
 row=await f.db.prepare('SELECT * FROM subscribers').first();assert.equal(row.status,'active');assert.equal(row.confirm_hash,null);
 assert.equal((await f.call('/api/confirm',{token:f.token()})).status,400);
});
test('native HTML form posts are accepted with the same explicit consents',async()=>{
 const f=fixture();
 const result=await handleSubscription(new Request(`${SITE}/api/subscribe`,{method:'POST',headers:{origin:SITE,'Content-Type':'application/x-www-form-urlencoded'},body:new URLSearchParams({email:'native@example.com',privacyConsent:'on',emailConsent:'on',overseasConsent:'on',consentVersion:CONSENT_VERSION})}),f.env,{fetcher:async()=>Response.json({id:'native-test'})});
 assert.equal(result.status,200);assert.equal((await f.db.prepare('SELECT status FROM subscribers').first()).status,'pending');
});
test('active and recent pending subscriptions do not receive duplicate confirmation',async()=>{
 const f=fixture();await f.call('/api/subscribe',f.consent);await f.call('/api/subscribe',f.consent);assert.equal(f.sent.length,1);
 await f.call('/api/confirm',{token:f.token()});f.advance(700);await f.call('/api/subscribe',f.consent);assert.equal(f.sent.length,1);
});
test('original signup session observes confirmation without exposing email in status requests',async()=>{
 const f=fixture();const started=await (await f.call('/api/subscribe',f.consent)).json();assert.equal(started.waiting,true);assert.match(started.watchToken,/^[\w-]{43}$/);
 assert.equal((await (await f.call('/api/subscription-status',{token:started.watchToken})).json()).state,'waiting');
 await f.call('/api/confirm',{token:f.token()});
 assert.equal((await (await f.call('/api/subscription-status',{token:started.watchToken})).json()).state,'confirmed');
 assert.equal((await (await f.call('/api/subscription-status',{token:'x'.repeat(43)})).json()).state,'expired');
 f.advance(86401);assert.equal((await (await f.call('/api/subscription-status',{token:started.watchToken})).json()).state,'expired');
});
test('management email provides a real signed unsubscribe and deletes the registered address',async()=>{
 const f=fixture();await f.call('/api/subscribe',f.consent);await f.call('/api/confirm',{token:f.token()});
 assert.equal((await f.call('/api/manage',{email:f.consent.email})).status,200);assert.equal(f.sent.length,2);
 assert.ok(f.sent[1].html.includes('gambungi-email-logo.png'));
 assert.match(f.sent[1].html,/>구독 해지 화면 열기<\/a>/);
 assert.equal(f.sent[1].html.match(/href="[^"\n]+\/subscription\/unsubscribe\//g).length,1);
 assert.equal(f.sent[1].text.match(/\/subscription\/unsubscribe\//g).length,1);
 const token=new URL(f.sent[1].text.match(/구독 해지: (.+)/)[1]).searchParams.get('token');
 await f.call('/api/unsubscribe',{token});assert.equal((await f.db.prepare('SELECT COUNT(*) AS n FROM subscribers').first()).n,0);
});
test('management requests for unknown email never send mail',async()=>{const f=fixture();assert.equal((await f.call('/api/manage',{email:'unknown@example.com'})).status,200);assert.equal(f.sent.length,0);});
test('expired confirmation cannot activate and a later request replaces its token',async()=>{
 const f=fixture();await f.call('/api/subscribe',f.consent);const old=f.token();f.advance(86401);
 assert.equal((await f.call('/api/confirm',{token:old})).status,400);await f.call('/api/subscribe',f.consent);assert.equal(f.sent.length,2);
 assert.equal((await f.call('/api/confirm',{token:old})).status,400);
});
test('provider rejection or lost response never claims a sent confirmation',async()=>{
 for(const provider of ['rejected','lost']){const f=fixture({provider});assert.equal((await f.call('/api/subscribe',f.consent)).status,503);assert.equal((await f.db.prepare('SELECT status FROM subscribers').first()).status,'pending');}
});
test('rate limits are bounded and contain no original IP',async()=>{
 const f=fixture();for(let i=0;i<5;i++)await f.call('/api/subscribe',{...f.consent,email:`reader${i}@example.com`});
 assert.equal((await f.call('/api/subscribe',{...f.consent,email:'last@example.com'})).status,429);
 const rows=await f.db.prepare('SELECT bucket FROM limits').all();assert.ok(rows.results.every(r=>!r.bucket.includes('192.0.2.1')));
});
test('publisher OIDC requires the exact immutable identity and a supported event',async()=>{
 const verify = async (overrides) => {
  const item = await signedToken(overrides);
  return verifyActionsToken(item.token, async()=>Response.json({keys:[item.jwk]}), item.now);
 };
 for(const event_name of ['schedule','push','workflow_dispatch','workflow_run'])
  assert.equal(await verify({event_name}),true);
 const stale='former-owner';
 for(const change of [
   {event_name:undefined}, {event_name:'pull_request'}, {event_name:'pull_request_target'},
   {repository_id:'1'}, {repository_owner_id:'1'}, {repository_id:undefined}, {repository_owner_id:undefined},
   {repository:`${stale}/team-hjd-site`},
   {sub:`repo:${stale}@183283930/team-hjd-site@1403035183:ref:refs/heads/main`},
   {sub:'repo:Team-HJD/team-hjd-site:ref:refs/heads/main'},
   {workflow_ref:`${stale}/team-hjd-site/.github/workflows/publish-newsletter.yml@refs/heads/main`},
   {workflow_ref:'Team-HJD/team-hjd-site/.github/workflows/publish-newsletter.yml@refs/heads/other'}
 ]) assert.equal(await verify(change),false);
});
test('Actions OIDC requires a valid signature, audience, main branch and exact workflow',async()=>{
 const valid=await signedToken();const fetcher=async()=>Response.json({keys:[valid.jwk]});assert.equal(await verifyActionsToken(valid.token,fetcher,valid.now),true);
 assert.equal(await verifyActionsToken(valid.token+'x',fetcher,valid.now),false);
 for(const override of [{aud:'wrong'},{sub:'repo:other:ref:refs/heads/main'},{ref:'refs/heads/other'},{exp:valid.now-1},{workflow_ref:'other.yml'}]){const item=await signedToken(override);assert.equal(await verifyActionsToken(item.token,async()=>Response.json({keys:[item.jwk]}),item.now),false);}
});

test('the exact approved notice is manual, checks eligibility without sending, and sends once with unsubscribe', async () => {
 const at = DELAY_NOTICE.audienceCutoff;
 const tokenClaims = {iat:at,nbf:at-1,exp:at+600};
 const scheduled = await signedToken({...tokenClaims,event_name:'schedule'});
 const scheduledFixture = fixture({auth:scheduled,initialTime:new Date(at*1000).toISOString()});
 const endpoint = '/api/internal/deliver-notice';
 const request = {noticeId:DELAY_NOTICE.id,dryRun:true};
 assert.equal((await scheduledFixture.call(endpoint,request,{authorization:`Bearer ${scheduled.token}`})).status,401);

 const auth = await signedToken({...tokenClaims,event_name:'workflow_dispatch'});
 const f = fixture({auth,initialTime:new Date(at*1000).toISOString()});
 const headers = {authorization:`Bearer ${auth.token}`};
 await f.call('/api/subscribe',f.consent);
 await f.call('/api/confirm',{token:f.token()});
 await f.call('/api/subscribe',{...f.consent,email:'pending@example.com'});
 await f.call('/api/subscribe',{...f.consent,email:'later@example.com'});
 const laterToken = f.sent[2].text.match(/confirm\/\?token=([\w-]+)/)[1];
 f.advance(1);
 await f.call('/api/confirm',{token:laterToken});

 assert.equal((await f.call(endpoint,{...request,body:'unapproved'},headers)).status,409);
 const preview = await f.call(endpoint,request,headers);
 assert.equal(preview.status,200);
 const estimate = await preview.json();
 assert.equal(estimate.remaining,1);
 assert.equal(estimate.appRemaining,87);
 assert.equal(estimate.queued,0);
 assert.equal(f.sent.length,3);

 const delivered = await f.call(endpoint,{...request,dryRun:false},headers);
 assert.equal(delivered.status,200);
 assert.equal((await delivered.json()).queued,1);
 const mail = f.sent[3];
 assert.deepEqual(mail.to,[f.consent.email]);
 assert.equal(mail.subject,DELAY_NOTICE.subject);
 assert.match(mail.html,/href="https:\/\/tech.teamhjd.com\/concepts\/"/);
 assert.match(mail.text,/매일의 노트를 기다려 주신 독자 여러분께 죄송합니다\./);
 assert.equal(mail.headers['List-Unsubscribe-Post'],'List-Unsubscribe=One-Click');
 const retry = await f.call(endpoint,{...request,dryRun:false},headers);
 assert.equal((await retry.json()).queued,0);
 assert.equal(f.sent.length,4);
 const receipt = await f.db.prepare("SELECT receipt,purpose FROM deliveries WHERE purpose='notice'").first();
 assert.match(receipt.receipt,/^notice:publication-delay-2026-12-09:/);
 const midnight = Date.parse('2026-12-10T00:00:00+09:00') / 1000;
 const nextDay = await signedToken({iat:midnight,nbf:midnight-1,exp:midnight+600,event_name:'workflow_dispatch'});
 const expired = fixture({auth:nextDay,initialTime:new Date(midnight*1000).toISOString()});
 assert.equal((await expired.call(endpoint,request,{authorization:`Bearer ${nextDay.token}`})).status,409);
});

test('the notice fails before sending when the eligible audience exceeds the shared quota', async () => {
 const at = DELAY_NOTICE.audienceCutoff;
 const auth = await signedToken({iat:at,nbf:at-1,exp:at+600,event_name:'workflow_dispatch'});
 const f = fixture({auth,initialTime:new Date(at*1000).toISOString()});
 await f.call('/api/subscribe',f.consent);
 await f.call('/api/confirm',{token:f.token()});
 await f.db.prepare('UPDATE limits SET count=90 WHERE bucket=?').bind('mail:2026-12-09').run();
 const response = await f.call('/api/internal/deliver-notice',{noticeId:DELAY_NOTICE.id,dryRun:false},{authorization:`Bearer ${auth.token}`});
 assert.equal(response.status,503);
 assert.equal((await response.json()).appRemaining,0);
 assert.equal(f.sent.length,1);
 assert.equal((await f.db.prepare("SELECT COUNT(*) AS n FROM deliveries WHERE purpose='notice'").first()).n,0);
});
test('only confirmed readers receive an issue; receipts prevent duplicates and unsubscribe deletes email',async()=>{
 const auth=await signedToken(),f=fixture({auth}),headers={authorization:`Bearer ${auth.token}`};
 await f.call('/api/subscribe',f.consent);
 assert.equal((await f.call('/api/internal/deliver',regularTarget,headers)).status,200);assert.equal(f.sent.length,1);
 await f.call('/api/confirm',{token:f.token()});
 const first=await f.call('/api/internal/deliver',regularTarget,headers);assert.equal(first.status,200);assert.equal((await first.json()).queued,1);
 const second=await f.call('/api/internal/deliver',regularTarget,headers);assert.equal(second.status,200);assert.equal(f.sent.length,2);
 const token=new URL(f.sent[1].text.match(/구독 해지: (.+)/)[1]).searchParams.get('token');
 assert.equal((await f.call('/api/unsubscribe',{token:token+'wrong'})).status,400);
 assert.equal((await f.call('/api/unsubscribe',{token})).status,200);assert.equal((await f.db.prepare('SELECT COUNT(*) AS n FROM subscribers').first()).n,0);
 assert.equal((await f.db.prepare('SELECT COUNT(*) AS n FROM deliveries').first()).n,2);
});

test('regular email renders the live issue information in HTML and plain text with the same unsubscribe receipt',async()=>{
 const auth=await signedToken();
 const f=fixture({auth});
 await f.call('/api/subscribe',f.consent);
 await f.call('/api/confirm',{token:f.token()});
 assert.equal((await f.call('/api/internal/deliver',regularTarget,{authorization:`Bearer ${auth.token}`})).status,200);
 const issueMail=f.sent[1];
 assert.equal(issueMail.subject,'오늘의 글입니다');
 assert.match(issueMail.html,/2026년 11월 3일 · 오늘의 게임 개발 노트/);
 assert.match(issueMail.html,/이번 노트의 핵심/);
 assert.match(issueMail.html,/>웹에서 노트 읽기<\/a>/);
 assert.match(issueMail.text,/이번 노트의 핵심\n게임 개발을 알아볼까요\?/);
 assert.ok(issueMail.text.includes(`${SITE}/2026-11-03/today/`));
 assert.ok(issueMail.html.includes(`href="${SITE}/2026-11-03/today/"`));
 const unsubscribe=new URL(issueMail.text.match(/구독 해지: (.+)/)[1]);
 assert.ok(issueMail.html.includes(`href="${unsubscribe.href}"`));
 assert.equal(issueMail.headers['List-Unsubscribe'],`<${SITE}/api/unsubscribe${unsubscribe.search}>`);
 assert.equal(issueMail.headers['List-Unsubscribe-Post'],'List-Unsubscribe=One-Click');
 const saved=await f.db.prepare('SELECT html,text FROM mail_messages WHERE receipt LIKE ?').bind('issue:%').first();
 assert.ok(saved.html.includes('token=[removed]'));
 assert.ok(saved.text.includes('token=[removed]'));
 assert.ok(!saved.html.includes(unsubscribe.searchParams.get('token')));
});

test('all subscription emails keep the original dark palette without head styles',()=>{
 for(const purpose of ['issue','confirm','manage','notice']){
  const {html}=renderEmail({purpose,subject:'오늘의 노트',text:'게임 개발 이야기',url:SITE,unsubscribe:`${SITE}/subscription/manage/`});
  assert.match(html,/<meta name="color-scheme" content="dark">/);
  assert.doesNotMatch(html,/prefers-color-scheme/);
  const body=html.slice(html.indexOf('<body'));
  assert.match(body,/<table [^>]*class="canvas"[^>]*bgcolor="#080f17"[^>]*background-color:#080f17/);
  assert.match(body,/class="card"[^>]*bgcolor="#13202c"[^>]*background-color:#13202c/);
  assert.match(body,/class="meta"[^>]*color:#d9eea6/);
  assert.match(body,/class="headline"[^>]*color:#f3f0e8/);
  assert.match(body,/class="body-text"[^>]*color:#d9e0df/);
  assert.match(body,/<td bgcolor="#d9eea6"[^>]*background-color:#d9eea6[^>]*>\s*<a [^>]*;color:#080f17/);
  assert.match(body,/class="footer"[^>]*;color:#a2afab/);
  assert.match(body,/class="sub-link"[^>]*color:#f3f0e8/);
 }
});

test('manuscript markup and link delimiters render as literal email text',()=>{
 const input={purpose:'issue',subject:'좌표 < 4 & 밝기',text:'GPU <조건> & 값\n두 번째 줄',date:'2026-11-03',url:`${SITE}/2026-11-03/today/?q=shader&theme=dark`};
 const message=renderEmail(input);
 assert.match(message.html,/좌표 &lt; 4 &amp; 밝기/);
 assert.match(message.html,/GPU &lt;조건&gt; &amp; 값<br>두 번째 줄/);
 assert.match(message.html,/\?q=shader&amp;theme=dark/);
 assert.ok(message.text.includes(input.text));
 assert.ok(message.text.includes(input.url));
});
test('issue delivery starts at 11:57 Seoul and the 12:03 retry does not send it again',async()=>{
 const issuedAt=Date.parse('2026-11-03T02:56:00Z')/1000;
 const auth=await signedToken({iat:issuedAt,nbf:issuedAt-1,exp:issuedAt+900}),f=fixture({auth}),headers={authorization:`Bearer ${auth.token}`};
 f.advance(-181); // 11:56:59 Asia/Seoul.
 await f.call('/api/subscribe',f.consent);await f.call('/api/confirm',{token:f.token()});
 const early=await f.call('/api/internal/deliver',regularTarget,headers);
 assert.equal(early.status,409);assert.equal((await early.json()).error,'before_release_time');assert.equal(f.sent.length,1);
 f.advance(1); // 11:57:00 Asia/Seoul.
 const first=await f.call('/api/internal/deliver',regularTarget,headers);
 assert.equal(first.status,200);assert.equal((await first.json()).queued,1);assert.equal(f.sent.length,2);
 f.advance(360); // 12:03:00 Asia/Seoul.
 const retry=await f.call('/api/internal/deliver',regularTarget,headers);
 assert.equal(retry.status,200);assert.equal((await retry.json()).queued,0);assert.equal(f.sent.length,2);
 assert.equal((await f.db.prepare("SELECT COUNT(*) AS n FROM deliveries WHERE purpose='issue'").first()).n,1);
});
test('untrusted delivery requests and unknown or stale issues are rejected',async()=>{
 const f=fixture();assert.equal((await f.call('/api/internal/deliver',regularTarget)).status,401);
 const auth=await signedToken(),g=fixture({auth});assert.equal((await g.call('/api/internal/deliver',{...regularTarget,issueId:'unknown'},{authorization:`Bearer ${auth.token}`})).status,409);
});

test('manifest content version mismatch blocks provider calls',async()=>{
 const auth=await signedToken(),f=fixture({auth});
 const result=await f.call('/api/internal/deliver',{issueId:'note-2026-11-03',contentVersion:'a'.repeat(64)},{authorization:`Bearer ${auth.token}`});
 assert.equal(result.status,409);assert.equal((await result.json()).error,'publication_version_mismatch');assert.equal(f.sent.length,0);
});

test('after a six-reader interruption only the seventh unattempted reader is processed',async()=>{
 const auth=await signedToken(),f=fixture({auth}),headers={authorization:`Bearer ${auth.token}`};
 await f.call('/api/subscribe',f.consent);await f.call('/api/confirm',{token:f.token()});
 const s=await f.db.prepare('SELECT * FROM subscribers').first();
 for(let i=1;i<=6;i++)await f.db.prepare('INSERT INTO subscribers(id,email_hash,email,status,consent_version,consent_at,privacy_consent,email_consent,overseas_consent,last_request,confirmed_at,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)').bind(`mock-${i}`,`hash-${i}`,`reader${i}@example.test`,'active',CONSENT_VERSION,s.consent_at,1,1,1,s.last_request,s.confirmed_at,s.created_at+i).run();
 const first=await (await f.call('/api/internal/deliver',regularTarget,headers)).json();assert.equal(first.queued,3);assert.equal(first.remaining,4);
 const second=await (await f.call('/api/internal/deliver',regularTarget,headers)).json();assert.equal(second.queued,3);assert.equal(second.remaining,1);
 const recovery=await (await f.call('/api/internal/deliver',regularTarget,headers)).json();assert.equal(recovery.queued,1);assert.equal(recovery.remaining,0);assert.equal(recovery.unresolved,0);
 assert.equal(f.sent.length,8);assert.equal(new Set(f.sent.slice(1).map(m=>m.to[0])).size,7);
});

test('concurrent worker and repeated runs cannot reserve a second receipt',async()=>{
 let entered,finish;const reached=new Promise(r=>entered=r),barrier=new Promise(r=>finish=r);
 const auth=await signedToken(),f=fixture({auth,provider:async(options,sent)=>{if(sent.length===2){entered();await barrier;}return Response.json({id:'mock'});}}),headers={authorization:`Bearer ${auth.token}`};
 await f.call('/api/subscribe',f.consent);await f.call('/api/confirm',{token:f.token()});
 const first=f.call('/api/internal/deliver',regularTarget,headers);await reached;
 const concurrent=await (await f.call('/api/internal/deliver',regularTarget,headers)).json();
 assert.equal(concurrent.queued,0);assert.equal(concurrent.unresolved,1);finish();await first;
 await f.call('/api/internal/deliver',regularTarget,headers);
 assert.equal(f.sent.length,2);assert.equal((await f.db.prepare("SELECT COUNT(*) AS n FROM deliveries WHERE purpose='issue'").first()).n,1);
});

test('provider rejection and lost response persist and are never automatically retried',async()=>{
 for(const provider of ['lost','rejected']){
  const auth=await signedToken(),f=fixture({auth}),headers={authorization:`Bearer ${auth.token}`};
  await f.call('/api/subscribe',f.consent);await f.call('/api/confirm',{token:f.token()});
  f.env.RESEND_API_KEY='fake-test-only';
  const original=f.call;
  // Force provider failure only after the confirmed signup, in the isolated DB.
  const failedFetch=async(url,options)=>url.includes('/.well-known/jwks')?Response.json({keys:[auth.jwk]}):url.endsWith('/publication.json')?Response.json({issues:[{id:'note-2026-11-03',date:'2026-11-03',contentVersion:regularTarget.contentVersion,title:'검수',summary:'검수',url:`${SITE}/2026-11-03/today/`}]}):provider==='lost'?Promise.reject(new Error('lost')):Response.json({error:'rate'},{status:429});
  const request=()=>new Request(`${SITE}/api/internal/deliver`,{method:'POST',headers:{'content-type':'application/json',authorization:headers.authorization},body:JSON.stringify(regularTarget)});
  const one=await (await handleSubscription(request(),f.env,{fetcher:failedFetch,clock:()=>auth.now*1000,pause:async()=>{}})).json();
  assert.equal(one.unresolved,1);
  const again=await (await original('/api/internal/deliver',regularTarget,headers)).json();
  assert.equal(again.queued,0);assert.equal(again.unresolved,1);assert.equal(f.sent.length,1);
  assert.equal((await f.db.prepare("SELECT state FROM deliveries WHERE purpose='issue'").first()).state,provider==='lost'?'uncertain':'rejected');
 }
});

test('quota receipt and a crash-pending receipt remain unresolved instead of being resent',async()=>{
 for(const state of ['quota','pending']){
  const auth=await signedToken(),f=fixture({auth}),headers={authorization:`Bearer ${auth.token}`};
  await f.call('/api/subscribe',f.consent);await f.call('/api/confirm',{token:f.token()});
  if(state==='quota')await f.db.prepare("UPDATE limits SET count=90 WHERE bucket='mail:2026-11-03'").run();
  else {const s=await f.db.prepare('SELECT id FROM subscribers').first();await f.db.prepare("INSERT INTO deliveries VALUES(?,?,?,'pending',NULL,?)").bind(`issue:note-2026-11-03:${s.id}`,s.id,'issue',auth.now).run();}
  const result=await (await f.call('/api/internal/deliver',regularTarget,headers)).json();
  assert.equal(result.unresolved,state==='quota'?0:1);assert.equal(result.queued,0);assert.equal(f.sent.length,1);
  if(state==='quota'){assert.equal(result.remaining,1);assert.equal(result.stage,'capacity');}
 }
});

test('known boundary: deleting and re-enrolling an address creates a distinct subscriber identity',async()=>{
 const auth=await signedToken(),f=fixture({auth}),headers={authorization:`Bearer ${auth.token}`};
 await f.call('/api/subscribe',f.consent);await f.call('/api/confirm',{token:f.token()});
 await f.call('/api/internal/deliver',regularTarget,headers);
 const originalId=(await f.db.prepare('SELECT id FROM subscribers').first()).id;
 const token=new URL(f.sent[1].text.match(/구독 해지: (.+)/)[1]).searchParams.get('token');await f.call('/api/unsubscribe',{token});
 await f.call('/api/subscribe',f.consent);
 const newToken=f.sent[2].text.match(/confirm\/\?token=([\w-]+)/)[1];await f.call('/api/confirm',{token:newToken});
 assert.notEqual((await f.db.prepare('SELECT id FROM subscribers').first()).id,originalId);
 const result=await (await f.call('/api/internal/deliver',regularTarget,headers)).json();assert.equal(result.queued,1);
});


test('December 26 apology preserves approved wording, original cutoff, day gate, and receipts', async () => {
 const notice=DECEMBER_26_NOTICE;
 assert.equal(notice.subject,"[겜붕이의 노트] 12월 26일 발행 장애 안내");
 assert.equal(notice.text,"안녕하세요, 겜붕이의 노트를 만드는 TeamHJD입니다.\n\n지난 12월 26일 발행 시스템의 검증 과정에서 오류가 발생하여 노트를 정상적으로 전달해 드리지 못했습니다. 매일 정오의 노트를 기다려 주시는 독자 여러분께 진심으로 사과드립니다.\n\n현재 확인된 오류의 원인을 수정하고 검증 절차를 보완했습니다. 12월 27일 노트는 정상적으로 발행했으며, 26일 노트의 전달 문제도 확인하고 있습니다.\n\n앞으로 더욱 안정적으로 노트를 전달해 드릴 수 있도록 발행 시스템을 개선하겠습니다.\n\n기다려 주셔서 감사합니다.\nTeamHJD 드림");
 const at=notice.audienceCutoff;
 assert.equal(at,Date.parse('2026-12-26T11:57:00+09:00')/1000);
 const start=Date.parse('2026-12-27T19:23:00+09:00')/1000;
 const auth=await signedToken({iat:start,nbf:start-1,exp:start+600,event_name:'workflow_dispatch'});
 const f=fixture({auth,initialTime:new Date(at*1000).toISOString()});
 const headers={authorization:`Bearer ${auth.token}`};
 const request={noticeId:notice.id,dryRun:true};
 await f.call('/api/subscribe',f.consent);
 await f.call('/api/confirm',{token:f.token()});
 await f.call('/api/subscribe',{...f.consent,email:'late@example.com'});
 const late=f.sent[1].text.match(/confirm\/\?token=([\w-]+)/)[1];
 f.advance(1);
 await f.call('/api/confirm',{token:late});
 f.advance(start-at-1);
 const preview=await f.call('/api/internal/deliver-notice',request,headers);
 assert.equal(preview.status,200);
 const counts=await preview.json();
 assert.equal(counts.remaining,1);assert.equal(counts.existingReceipts,0);assert.equal(counts.queued,0);
 const delivered=await f.call('/api/internal/deliver-notice',{...request,dryRun:false},headers);
 assert.equal(delivered.status,200);assert.equal((await delivered.json()).queued,1);
 const mail=f.sent.at(-1);
 assert.equal(mail.subject,notice.subject);assert.ok(mail.text.includes(notice.text));
 assert.ok(!mail.text.includes('개념 그래프 둘러보기'));assert.ok(!mail.html.includes('href="null"'));
 assert.equal(mail.headers['List-Unsubscribe-Post'],'List-Unsubscribe=One-Click');
 const later=await (await f.call('/api/internal/deliver-notice',request,headers)).json();
 assert.equal(later.existingReceipts,1);assert.equal(later.remaining,0);
 const retry=await (await f.call('/api/internal/deliver-notice',{...request,dryRun:false},headers)).json();
 assert.equal(retry.queued,0);assert.equal(f.sent.length,3);
 const midnight=Date.parse('2026-12-28T00:00:00+09:00')/1000;
 const expired=await signedToken({iat:midnight,nbf:midnight-1,exp:midnight+600,event_name:'workflow_dispatch'});
 const next=fixture({auth:expired,initialTime:new Date(midnight*1000).toISOString()});
 assert.equal((await next.call('/api/internal/deliver-notice',request,{authorization:`Bearer ${expired.token}`})).status,409);
});

import {PRIOR_ISSUE} from './prior-issue-recovery.mjs';
test('prior issue dry-run preserves original cohort and all receipts; unknown outcomes block sends',async()=>{
 const at=PRIOR_ISSUE.cutoff,start=Date.parse('2026-12-27T20:30:00+09:00')/1000;
 const auth=await signedToken({iat:start,nbf:start-1,exp:start+600,event_name:'push',sha:'b'.repeat(40)});
 const priorRequest={...{version:1,requestId:'recovery-20261227-test',date:PRIOR_ISSUE.approvalDate,priorIssueDate:PRIOR_ISSUE.date,issueId:PRIOR_ISSUE.id,reason:'Test approved incident recovery',requestedAt:'2026-12-27T20:20:00+09:00',expiresAt:'2026-12-27T21:00:00+09:00',allowLate:true,dryRun:true,confirm:'publish-and-send-once',expectedBaseSha:'a'.repeat(40)},dryRun:false};
 const priorIssue={id:PRIOR_ISSUE.id,date:PRIOR_ISSUE.date,title:PRIOR_ISSUE.title,summary:PRIOR_ISSUE.summary,url:SITE+'/'+PRIOR_ISSUE.date+'/'+PRIOR_ISSUE.slug+'/',contentVersion:PRIOR_ISSUE.version};
 const f=fixture({auth,priorRequest,priorIssue,initialTime:new Date(at*1000).toISOString()});
 await f.call('/api/subscribe',f.consent);await f.call('/api/confirm',{token:f.token()});
 for(const [id,confirmed,consent] of [['late',at+1,1],['withdrawn',at,0],['accepted',at,1],['pending-receipt',at,1]])await f.db.prepare('INSERT INTO subscribers(id,email_hash,email,status,consent_version,consent_at,privacy_consent,email_consent,overseas_consent,last_request,confirmed_at,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)').bind(id,'hash-'+id,id+'@example.test','active',CONSENT_VERSION,at,1,consent,1,at,confirmed,at).run();
 await f.db.prepare("INSERT INTO deliveries VALUES(?,?,?,'queued',?,?)").bind('issue:'+PRIOR_ISSUE.id+':accepted','accepted','issue','mock',at).run();
 await f.db.prepare("INSERT INTO deliveries VALUES(?,?,?,'pending',NULL,?)").bind('issue:'+PRIOR_ISSUE.id+':pending-receipt','pending-receipt','issue',at).run();
 f.advance(start-at);
 const headers={authorization:'Bearer '+auth.token},body={issueId:PRIOR_ISSUE.id,contentVersion:PRIOR_ISSUE.version,priorRecovery:true,dryRun:true};
 const preview=await f.call('/api/internal/deliver',body,headers);assert.equal(preview.status,503);const counts=await preview.json();assert.equal(counts.remaining,1);assert.equal(counts.unresolved,1);assert.equal(counts.existingReceipts,2);assert.equal(f.sent.length,1);
 assert.equal((await f.call('/api/internal/deliver',{...body,dryRun:false},headers)).status,503);assert.equal(f.sent.length,1);
 const wrongEvent=await signedToken({iat:start,nbf:start-1,exp:start+600,event_name:'workflow_run',sha:'b'.repeat(40)});
 const wrong=fixture({auth:wrongEvent,priorRequest,priorIssue,initialTime:new Date(start*1000).toISOString()});
 assert.equal((await wrong.call('/api/internal/deliver',body,{authorization:'Bearer '+wrongEvent.token})).status,409);assert.equal(wrong.sent.length,0);
 // The push exception must never confer service-notice dispatch authority.
 assert.equal((await f.call('/api/internal/deliver-notice',{noticeId:DECEMBER_26_NOTICE.id,dryRun:true},headers)).status,401);
 const invalid=fixture({auth,priorRequest:{...priorRequest,issueId:'wrong'},priorIssue,initialTime:new Date(start*1000).toISOString()});
 assert.equal((await invalid.call('/api/internal/deliver',body,headers)).status,409);assert.equal(invalid.sent.length,0);
 const g=fixture({auth,priorRequest,priorIssue,initialTime:new Date(at*1000).toISOString()});await g.call('/api/subscribe',g.consent);await g.call('/api/confirm',{token:g.token()});g.advance(start-at);
 for(const [id,confirmed,consent] of [['late',at+1,1],['withdrawn',at,0],['accepted',at,1]])await g.db.prepare('INSERT INTO subscribers(id,email_hash,email,status,consent_version,consent_at,privacy_consent,email_consent,overseas_consent,last_request,confirmed_at,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)').bind(id,'hash-'+id,id+'@example.test','active',CONSENT_VERSION,at,1,consent,1,at,confirmed,at).run();
 await g.db.prepare("INSERT INTO deliveries VALUES(?,?,?,'queued',?,?)").bind('issue:'+PRIOR_ISSUE.id+':accepted','accepted','issue','mock',at).run();
 const clean=await (await g.call('/api/internal/deliver',body,headers)).json();assert.equal(clean.remaining,1);assert.equal(clean.queued,0);assert.equal(clean.existingReceipts,1);assert.equal(g.sent.length,1);
 const near=fixture({auth,priorRequest:{...priorRequest,expiresAt:new Date((start+10)*1000).toISOString()},priorIssue,initialTime:new Date(at*1000).toISOString()});await near.call('/api/subscribe',near.consent);await near.call('/api/confirm',{token:near.token()});near.advance(start-at);
 assert.equal((await near.call('/api/internal/deliver',{...body,dryRun:false},headers)).status,503);assert.equal(near.sent.length,1);assert.equal((await near.db.prepare("SELECT COUNT(*) AS n FROM deliveries WHERE purpose='issue'").first()).n,0);
 assert.equal((await (await g.call('/api/internal/deliver',{...body,dryRun:false},headers)).json()).queued,1);assert.equal(g.sent.length,2);
 assert.equal((await (await g.call('/api/internal/deliver',{...body,dryRun:false},headers)).json()).queued,0);assert.equal(g.sent.length,2);
 assert.equal((await g.call('/api/internal/deliver',{issueId:PRIOR_ISSUE.id,contentVersion:PRIOR_ISSUE.version},headers)).status,409);
 g.advance(3600);assert.notEqual((await g.call('/api/internal/deliver',body,headers)).status,200);assert.equal(g.sent.length,2);
});

test('authenticated prior preview isolates approval, manifest and aggregate faults without exposing errors or sending',async()=>{
 const at=PRIOR_ISSUE.cutoff,start=Date.parse('2026-12-27T20:30:00+09:00')/1000;
 const auth=await signedToken({iat:start,nbf:start-1,exp:start+600,event_name:'push',sha:'b'.repeat(40)});
 const priorRequest={version:1,requestId:'recovery-20261227-diagnostics',date:PRIOR_ISSUE.approvalDate,priorIssueDate:PRIOR_ISSUE.date,issueId:PRIOR_ISSUE.id,reason:'Test safe stage diagnostics',requestedAt:'2026-12-27T20:20:00+09:00',expiresAt:'2026-12-27T21:00:00+09:00',allowLate:true,dryRun:true,confirm:'publish-and-send-once',expectedBaseSha:'a'.repeat(40)};
 const priorIssue={id:PRIOR_ISSUE.id,date:PRIOR_ISSUE.date,title:PRIOR_ISSUE.title,summary:PRIOR_ISSUE.summary,url:SITE+'/'+PRIOR_ISSUE.date+'/'+PRIOR_ISSUE.slug+'/',contentVersion:PRIOR_ISSUE.version};
 const headers={authorization:'Bearer '+auth.token},body={issueId:PRIOR_ISSUE.id,contentVersion:PRIOR_ISSUE.version,priorRecovery:true,dryRun:true};
 const fail=()=>{throw new Error('private@example.test token body');};
 const cases=[
  ['approval',fail,'prior_approval_fetch_failed',503],
  ['approval',()=>new Response('private@example.test',{status:404}),'prior_approval_http_failed',503],
  ['approval',()=>new Response(null,{status:302,headers:{Location:'https://example.test/approval'}}),'prior_approval_http_failed',503],
  ['approval',()=>({ok:true,arrayBuffer:fail}),'prior_approval_read_failed',503],
  ['approval',()=>new Response(new Uint8Array(4097)),'prior_approval_size_invalid',409],
  ['approval',()=>new Response(Uint8Array.of(255)),'prior_approval_utf8_invalid',503],
  ['approval',()=>new Response('private@example.test'),'prior_approval_json_invalid',503],
  ['approval',()=>Response.json({...priorRequest,issueId:'wrong'}),'prior_approval_validation_failed',409],
  ['manifest',fail,'prior_manifest_fetch_failed',503],
  ['manifest',()=>new Response('',{status:503}),'prior_manifest_http_failed',503],
  ['manifest',()=>new Response('private@example.test'),'prior_manifest_json_invalid',503],
  ['manifest',()=>Response.json({issues:{}}),'prior_manifest_shape_invalid',503],
  ['manifest',()=>Response.json({issues:[]}),'prior_manifest_issue_mismatch',409]
 ];
 for(const [where,inject,code,status] of cases){
  const f=fixture({auth,priorRequest,priorIssue,initialTime:new Date(start*1000).toISOString(),priorFault:url=>(url.includes('raw.githubusercontent.com')?'approval':'manifest')===where?inject():null});
  await f.db.exec(SCHEMA);
  const result=await f.call('/api/internal/deliver',body,headers);
  assert.equal(result.status,status,code);const data=await result.json();assert.equal(data.error,code);assert.ok(!JSON.stringify(data).includes('private@example.test'));assert.equal(f.sent.length,0);
  assert.equal(f.db.raw.prepare('SELECT COUNT(*) AS n FROM deliveries').get().n,0);
 }
 for(const [query,code] of [['SELECT count FROM limits','prior_capacity_query_failed'],['SELECT COUNT(*) AS count FROM subscribers','prior_cohort_query_failed'],["state IN ('quota','rejected','uncertain','pending')",'prior_unresolved_query_failed'],['SELECT COUNT(*) AS count FROM deliveries WHERE purpose=? AND receipt>=? AND receipt<?','prior_receipt_query_failed']]){
  const f=fixture({auth,priorRequest,priorIssue,initialTime:new Date(start*1000).toISOString()});
  await f.db.exec(SCHEMA);
  const prepare=f.db.prepare.bind(f.db);f.db.prepare=sql=>(code==='prior_receipt_query_failed'?sql===query:sql.includes(query))?fail():prepare(sql);
  const result=await f.call('/api/internal/deliver',body,headers);
  assert.equal(result.status,503,code);const data=await result.json();assert.equal(data.error,code);assert.ok(!JSON.stringify(data).includes('private@example.test'));assert.equal(f.sent.length,0);
  assert.equal(f.db.raw.prepare('SELECT COUNT(*) AS n FROM deliveries').get().n,0);
 }
});


test('bounded prior preview and connection probe never initialize or clean up production data',async()=>{
 const at=PRIOR_ISSUE.cutoff,start=Date.parse('2026-12-27T20:30:00+09:00')/1000;
 const auth=await signedToken({iat:start,nbf:start-1,exp:start+600,event_name:'push',sha:'b'.repeat(40)});
 const priorRequest={version:1,requestId:'recovery-20261227-readonly',date:PRIOR_ISSUE.approvalDate,priorIssueDate:PRIOR_ISSUE.date,issueId:PRIOR_ISSUE.id,reason:'Test read-only incident recovery',requestedAt:'2026-12-27T20:20:00+09:00',expiresAt:'2026-12-27T21:00:00+09:00',allowLate:true,dryRun:true,confirm:'publish-and-send-once',expectedBaseSha:'a'.repeat(40)};
 const priorIssue={id:PRIOR_ISSUE.id,date:PRIOR_ISSUE.date,title:PRIOR_ISSUE.title,summary:PRIOR_ISSUE.summary,url:SITE+'/'+PRIOR_ISSUE.date+'/'+PRIOR_ISSUE.slug+'/',contentVersion:PRIOR_ISSUE.version};
 const f=fixture({auth,priorRequest,priorIssue,initialTime:new Date(at*1000).toISOString(),priorFault:(url,options)=>{if(url.includes('raw.githubusercontent.com')){if(options.redirect==='error')throw new TypeError('Unsupported redirect mode');assert.equal(options.redirect,'manual');assert.equal(url,`https://raw.githubusercontent.com/Team-HJD/team-hjd-site/${'b'.repeat(40)}/tech/operations/release-request.json`);}return null;}});
 await f.call('/api/subscribe',f.consent);await f.call('/api/confirm',{token:f.token()});f.advance(start-at);
 await f.db.prepare('INSERT INTO deliveries VALUES(?,?,?,?,?,?)').bind('old-test-receipt','old-test-subscriber','issue','queued','mock',start-31*86400).run();
 await f.db.prepare('INSERT INTO limits VALUES(?,?,?)').bind('expired-test',1,start-1).run();
 const before=f.db.raw.prepare('SELECT COUNT(*) AS n FROM deliveries').get().n;
 let attemptedWrites=0;const noWrite=()=>{attemptedWrites++;throw new Error('Unexpected database write');};
 const originalExec=f.db.exec,originalBatch=f.db.batch,originalPrepare=f.db.prepare;
 f.db.exec=noWrite;f.db.batch=noWrite;f.db.prepare=sql=>{if(!/^SELECT\b/i.test(sql))return noWrite();const statement=originalPrepare.call(f.db,sql);statement.run=noWrite;return statement;};
 const headers={authorization:'Bearer '+auth.token};
 const check=await f.call('/api/internal/check',{priorRecovery:true,dryRun:true},headers);assert.equal(check.status,200);assert.equal((await check.json()).readOnly,true);
 const preview=await f.call('/api/internal/deliver',{issueId:PRIOR_ISSUE.id,contentVersion:PRIOR_ISSUE.version,priorRecovery:true,dryRun:true},headers);assert.equal(preview.status,200);const counts=await preview.json();assert.equal(counts.remaining,1);assert.equal(counts.queued,0);assert.equal(counts.unresolved,0);assert.equal(f.sent.length,1);assert.equal(attemptedWrites,0);
 assert.equal(f.db.raw.prepare('SELECT COUNT(*) AS n FROM deliveries').get().n,before);assert.equal(f.db.raw.prepare("SELECT count FROM limits WHERE bucket='expired-test'").get().count,1);
 f.db.exec=originalExec;f.db.batch=originalBatch;f.db.prepare=originalPrepare;
 assert.equal((await f.call('/api/internal/check',{},headers)).status,200);
 assert.equal(f.db.raw.prepare("SELECT count FROM limits WHERE bucket='expired-test'").get().count,1);
 assert.ok(f.db.raw.prepare("SELECT receipt FROM deliveries WHERE receipt='old-test-receipt'").get());
});

test('authenticated audit uses only reads and distinguishes acceptance from missing, cancelled and uncertain records',async()=>{
 const auth=await signedToken(),headers={authorization:`Bearer ${auth.token}`};
 const issueId='note-2026-11-03',date='2026-11-03',contentVersion='a'.repeat(64);
 const f=fixture({auth,priorIssue:{id:issueId,date,contentVersion}});
 await f.call('/api/subscribe',f.consent);await f.call('/api/confirm',{token:f.token()});
 for(const [i,state] of ['pending','queued','uncertain','rejected','quota','cancelled','queued'].entries()){
  await f.db.prepare("INSERT INTO deliveries VALUES(?,?,'issue',?,?,?)").bind(`issue:${issueId}:test-${i}`,'mock',state,i===1?'secret-provider-id':null,auth.now).run();
 }
 const audit={audit:true,issueId,date,contentVersion};
 f.db.raw.exec('PRAGMA query_only=1');
 const check='/api/internal/check';
 assert.equal((await f.call(check,audit)).status,401);
 assert.equal((await f.call(check,{...audit,date:'2026-09-01'},headers)).status,409);
 assert.equal((await f.call(check,{...audit,contentVersion:'b'.repeat(64)},headers)).status,409);
 assert.equal((await f.call(check,{...audit,recipient:'forbidden'},headers)).status,400);
 const counts=await (await f.call(check,audit,headers)).json();
 assert.deepEqual(counts,{issueId,readOnly:true,existingReceipts:7,accepted:1,cancelled:1,remaining:1,unresolved:5,pending:1,uncertain:1,rejected:1,quota:1,appRemaining:89});
 assert.equal(f.sent.length,1);
});

test('provider ambiguity, lost D1 ack and aggregation failure never permit a blind retry',async()=>{
 for(const fault of ['provider_ambiguous','provider_decode','receipt_store','aggregate']){
  const auth=await signedToken(),headers={authorization:`Bearer ${auth.token}`};
  const f=fixture({auth,provider:(opts,sent)=>{
   if(sent.length>1 && fault==='provider_ambiguous')return new Response(null,{status:503});
   if(sent.length>1 && fault==='provider_decode')return Response.json({});
   return Response.json({id:'provider-accepted'});
  }});
  await f.call('/api/subscribe',f.consent);await f.call('/api/confirm',{token:f.token()});
  const prepare=f.db.prepare;
  f.db.prepare=sql=>{
   const q=prepare(sql);
   if(fault==='receipt_store' && sql.includes("SET state='queued'")){
    const save=q.run;
    q.run=async()=>{await save();throw new Error('secret post-commit failure');};
   }
   if(fault==='aggregate' && sql.startsWith('SELECT COUNT(*) AS count FROM deliveries'))throw new Error('secret aggregate failure');
   return q;
  };
  const send=()=>f.call('/api/internal/deliver',regularTarget,headers);
  const response=await send();assert.equal(response.status,503);
  const body=await response.json();assert.equal(body.stage,fault);assert.ok(!JSON.stringify(body).includes('secret'));
  f.db.prepare=prepare;
  const next=await (await send()).json();assert.equal(next.queued,0);
  const saved=f.db.raw.prepare("SELECT state FROM deliveries WHERE purpose='issue'").get();
  assert.equal(saved.state,fault.startsWith('provider')?'uncertain':'queued');
  assert.equal(f.sent.length,2);
 }
});

test('production-style read-only receipt totals reject D1 faults and concurrent inserts with precise safe stages',async()=>{
 const auth=await signedToken(),headers={authorization:`Bearer ${auth.token}`};
 const issueId='note-2026-11-03',date='2026-11-03',contentVersion='a'.repeat(64);
 const f=fixture({auth,priorIssue:{id:issueId,date,contentVersion}});
 f.db.raw.exec(SCHEMA);
 const prepare=f.db.prepare;
 for(const stage of ['receipt_read','remaining_read','usage_read','snapshot_changed']){
  let reads=0;
  f.db.prepare=sql=>{
   assert.ok(sql.startsWith('SELECT '));
   if(sql.includes('GROUP BY state')){
    if(stage==='receipt_read')throw new Error('internal secret');
    if(stage==='snapshot_changed'&&++reads===2)f.db.raw.exec(`INSERT INTO deliveries VALUES('issue:${issueId}:test','id','issue','pending',NULL,1)`);
   }
   if(stage==='remaining_read'&&sql.includes('FROM subscribers'))throw new Error('internal secret');
   if(stage==='usage_read'&&sql.includes('FROM limits'))throw new Error('internal secret');
   return prepare(sql);
  };
  const response=await f.call('/api/internal/check',{audit:true,issueId,date,contentVersion},headers);
  const data=await response.json();assert.equal(response.status,503);assert.equal(data.stage,stage);
  assert.equal(JSON.stringify(data).includes('secret'),false);
 }
 assert.equal(f.sent.length,0);
});

test('D1 50-byte pattern boundary: 42, 43, 45 and 80 byte IDs keep exact receipts across batches',async()=>{
 const auth=await signedToken(),headers={authorization:`Bearer ${auth.token}`};
 for(const id of ['a'.repeat(42),'a'.repeat(43),'note-2026-12-29-premultiplied-alpha-filtering','a'.repeat(80)]){
  const date='2026-11-03',contentVersion='a'.repeat(64);
  const f=fixture({auth,priorIssue:{id,date,title:'Long ID',summary:'offline',url:SITE+'/'+date+'/offline/',contentVersion}});
  await f.call('/api/subscribe',f.consent);await f.call('/api/confirm',{token:f.token()});
  const s=await f.db.prepare('SELECT * FROM subscribers').first();
  for(let i=1;i<7;i++)await f.db.prepare('INSERT INTO subscribers(id,email_hash,email,status,consent_version,consent_at,privacy_consent,email_consent,overseas_consent,last_request,confirmed_at,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)').bind(`mock-${i}`,`hash-${i}`,`reader${i}@example.test`,'active',CONSENT_VERSION,s.consent_at,1,1,1,s.last_request,s.confirmed_at,s.created_at+i).run();
  for(const other of [id+'-other',id.slice(1)])await f.db.prepare("INSERT INTO deliveries VALUES(?,?,'issue','uncertain',NULL,?)").bind(`issue:${other}:test`,'other',auth.now).run();
  const prepare=f.db.prepare;
  f.db.prepare=sql=>{
   if(/\b(LIKE|GLOB)\b/i.test(sql))throw new Error('Never build a D1 pattern from an issue ID');
   return prepare(sql);
  };
  const target={issueId:id,contentVersion};
  for(const [queued,remaining] of [[3,4],[3,1],[1,0],[0,0]]){
   const response=await f.call('/api/internal/deliver',target,headers);
   assert.equal(response.status,200);
   const counts=await response.json();
   assert.equal(counts.queued,queued);assert.equal(counts.remaining,remaining);assert.equal(counts.unresolved,0);
  }
  const audit=await (await f.call('/api/internal/check',{...target,date,audit:true},headers)).json();
  assert.equal(audit.accepted,7);assert.equal(audit.remaining,0);assert.equal(audit.unresolved,0);
  assert.equal(f.sent.length,8);
 }
});

test('regular delivery rejects missing versions, misplaced audit/preview fields and recipients before any writes',async()=>{
 const auth=await signedToken(),headers={authorization:`Bearer ${auth.token}`};
 const f=fixture({auth});
 f.db.raw.exec('PRAGMA query_only=1');
 for(const body of [
  {issueId:regularTarget.issueId},{...regularTarget,contentVersion:42},
  {...regularTarget,audit:true},{...regularTarget,dry_run:true},{...regularTarget,preview:true},
  {...regularTarget,to:'unexpected@example.test'}
 ]){
  const response=await f.call('/api/internal/deliver',body,headers);
  assert.ok([400,409].includes(response.status));
 }
 assert.equal(f.sent.length,0);
});

function seedReaders(f,now,n){
 f.db.raw.exec(SCHEMA);
 const insert=f.db.raw.prepare("INSERT INTO subscribers(id,email_hash,email,status,consent_version,consent_at,privacy_consent,email_consent,overseas_consent,last_request,confirmed_at,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)");
 for(let i=0;i<n;i++)insert.run(`reader-${i}`,`hash-${i}`,`reader-${i}@example.test`,'active',CONSENT_VERSION,now,1,1,1,now,now,now);
 return insert;
}

test('Actions client, signed Worker, SQLite and mocked provider agree at the final batch, full budget and lost responses',async()=>{
 const auth=await signedToken(), {issueId,contentVersion}=regularTarget, date='2026-11-03';
 for(const [mode,n] of [['normal',7],['last_slot',90],['too_many',91],['lost_batch',7],['uncertain',7]]){
  const priorIssue={id:issueId,date,contentVersion,title:'격리 점검',summary:'외부 전송 없음',url:SITE+'/'+date+'/offline/'};
  const f=fixture({auth,priorIssue,provider:(options,sent)=>{
   assert.ok(options.headers['Idempotency-Key'].startsWith(`issue:${issueId}:`));
   if(mode==='uncertain'&&sent.length===2)throw new Error('unconfirmed provider response');
   return Response.json({id:`mock-${sent.length}`});
  }});
  const insert=seedReaders(f,auth.now,n);
  insert.run('opted-out','hash-out','opted-out@example.test','active',CONSENT_VERSION,auth.now,1,0,1,auth.now,auth.now,auth.now);
  let posts=0;
  const options={contentVersion,expectedDate:date,date,clock:()=>auth.now*1000,tokenProvider:async()=>auth.token,
   fetcher:async(url,init)=>{
    assert.ok([SITE+'/api/internal/check',SITE+'/api/internal/deliver'].includes(url));
    const response=await f.call(new URL(url).pathname,JSON.parse(init.body),init.headers);
    if(url.endsWith('/deliver')){
     posts++;
     if(mode==='lost_batch')throw new Error('response lost after D1 commit');
     if(mode==='normal'&&posts===1){
      f.advance(2);
      insert.run('late','hash-late','late@example.test','active',CONSENT_VERSION,auth.now+1,1,1,1,auth.now+1,auth.now+1,auth.now+1);
     }
    }
    return response;
   }};
  assert.equal((await checkConnection(options)).readOnly,true);
  assert.equal((await auditReceipts(issueId,options)).remaining,n);
  assert.equal(f.sent.length,0);
  const run=deliverBatches(issueId,options);
  if(mode==='normal'||mode==='last_slot'){
   assert.equal((await run).acceptedThisRun,n);
   assert.equal(posts,Math.ceil(n/3));
  }else{
   await assert.rejects(run,mode==='lost_batch'?/uncertain/:/operator review/);
   assert.equal(posts,1);
  }
  const postCount=posts, delivered=f.sent.length;
  const after=await auditReceipts(issueId,options);
  assert.equal(posts,postCount);
  assert.equal(f.sent.length,delivered);
  const expected={normal:[7,0,0],last_slot:[90,0,0],too_many:[0,91,0],lost_batch:[3,4,0],uncertain:[1,5,1]}[mode];
  assert.deepEqual([after.accepted,after.remaining,after.unresolved],expected);
  assert.equal(after.appRemaining,90-delivered);
  assert.equal(new Set(f.sent.map(m=>m.to[0])).size,delivered);
  assert.ok(f.sent.every(m=>m.to[0].startsWith('reader-')));
  if(mode==='lost_batch'){
   // A later run must reconcile before sending to anyone else. No replay of
   // accepted recipients, no newly joined subscribers and no withdrawn consent.
   assert.equal(remainingPlan(after),'3/0/4');
   insert.run('later','later','later@example.test','active',CONSENT_VERSION,auth.now+1,1,1,1,auth.now+1,auth.now+1,auth.now+1);
   f.db.raw.exec("UPDATE subscribers SET email_consent=0 WHERE id='reader-6'");
   f.advance(2);
   const resumed={...options,fetcher:async(url,init)=>f.call(new URL(url).pathname,JSON.parse(init.body),init.headers)};
   const next=await auditReceipts(issueId,resumed);
   assert.equal(remainingPlan(next),'3/0/3');
   const result=await deliverBatches(issueId,resumed);
   assert.equal(result.acceptedThisRun,3);
   assert.equal(f.sent.length,6);
   assert.equal(new Set(f.sent.map(m=>m.to[0])).size,6);
   assert.ok(!f.sent.some(m=>['reader-6@example.test','later@example.test'].includes(m.to[0])));
   assert.equal(remainingPlan(await auditReceipts(issueId,resumed)),'');
  }else if(mode==='uncertain'||mode==='too_many')assert.throws(()=>remainingPlan(after));
  else assert.equal(remainingPlan(after),'');
  f.db.raw.close();
 }
});

test('a reservation that crosses midnight during storage is held and cannot start the provider call',async()=>{
 const at=Date.parse('2026-11-03T23:59:59+09:00')/1000;
 const auth=await signedToken({iat:at,nbf:at-1,exp:at+300});
 const f=fixture({auth,initialTime:new Date(at*1000).toISOString()});
 seedReaders(f,at,1);
 const prepare=f.db.prepare;
 f.db.prepare=sql=>{
  if(sql.startsWith('INSERT OR IGNORE INTO mail_messages'))f.advance(2);
  return prepare(sql);
 };
 const response=await f.call('/api/internal/deliver',regularTarget,{authorization:`Bearer ${auth.token}`});
 assert.equal(response.status,503);
 const result=await response.json();
 assert.equal(result.stage,'date_changed');assert.equal(result.unresolved,1);
 assert.equal(f.sent.length,0);
});

test('operator preview is read-only; signed live notice keeps cutoff, expires and cannot target a previous recipient',async()=>{
 const sha='a'.repeat(40), parent='b'.repeat(40);
 const at='2026-11-03T03:00:00Z';
 const auth=await signedToken({actor_id:OPERATOR,event_name:'push',run_attempt:'1',sha});
 const headers={authorization:`Bearer ${auth.token}`};
 const draft={version:1,action:'preview',kind:'apology',subject:'운영 안내',text:'오늘 웹 공개가 늦어져 죄송합니다. 읽어 주셔서 감사합니다.',requestedAt:at,cutoff:at};
 const plan=await readPlan(draft,auth.now*1000);
 const confirm={version:1,action:'confirm',previewSha:parent,previewRun:'12345678',approval:'SEND-aaaaaaaaaaaa'};
 let current=draft;
 const f=fixture({auth,priorFault:url=>Response.json(url.includes(parent)?draft:current)});
 const insert=seedReaders(f,auth.now,2);
 insert.run('late','late','late@example.test','active',CONSENT_VERSION,auth.now+1,1,1,1,auth.now+1,auth.now+1,auth.now+1);
 f.advance(2);
 const endpoint='/api/internal/deliver-notice';
 const options={notice:true,operator:true,expectedDate:plan.date,tokenProvider:async()=>auth.token,clock:()=>auth.now*1000,
   fetcher:async(url,init)=>f.call(new URL(url).pathname,JSON.parse(init.body),init.headers)};
 const preview=()=>deliverBatches(plan.id,{...options,dryRun:true});
 const live=()=>deliverBatches(plan.id,options);
 f.db.raw.exec('PRAGMA query_only=1');
 assert.equal((await preview()).remaining,2);
 await assert.rejects(live);
 assert.equal(f.sent.length,0);
 current=confirm;
 assert.equal((await f.call(endpoint,{operator:true,dryRun:false,noticeId:plan.id,subject:'replace'},headers)).status,409);
 f.db.raw.exec('PRAGMA query_only=0');
 f.db.raw.exec("UPDATE subscribers SET email_consent=0 WHERE id='reader-1'");
 assert.equal((await preview()).remaining,1);
 assert.equal((await live()).acceptedThisRun,1);
 assert.equal(f.sent[0].to[0],'reader-0@example.test');
 assert.ok(f.sent[0].headers['List-Unsubscribe']);
 assert.ok(f.sent[0].html.includes('#080f17'));
 assert.equal((await preview()).accepted,1);
 assert.equal((await live()).acceptedThisRun,0);
 assert.equal(f.sent.length,1);
 for(const change of [{actor_id:'4'},{run_attempt:'2'},{event_name:'schedule'}]){
  const other=await signedToken({actor_id:OPERATOR,event_name:'push',run_attempt:'1',sha,...change});
  const otherFixture=fixture({auth:other});
  const denied=await otherFixture.call(endpoint,{operator:true,noticeId:plan.id,dryRun:false},{authorization:`Bearer ${other.token}`});
  assert.equal(denied.status,401);
  assert.equal(otherFixture.sent.length,0);
 }
});
