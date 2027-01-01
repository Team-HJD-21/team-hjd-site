import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {generateKeyPairSync,randomUUID} from 'node:crypto';
import {maskEmail,redactMailTokens,reportingWindow,monitorSnapshot,audienceSnapshot,encryptMonitorReport} from './monitor.mjs';
import {SCHEMA,verifyActionsToken,handleSubscription} from './subscriptions.mjs';
import {decryptReport,extractReportZip} from '../../tools/newsletter-monitor/bridge.mjs';
function db(){const raw=new DatabaseSync(':memory:');raw.exec(SCHEMA);return {raw,prepare(sql){let args=[];return {bind(...a){args=a;return this;},async first(){return raw.prepare(sql).get(...args)||null;},async all(){return {results:raw.prepare(sql).all(...args)};}};}};}
test('private audience separates status, KST cohorts, pending age, consent and recent activity',async()=>{
 const store=db(),now=Date.parse('2026-11-03T03:00:00Z')/1000,start=Date.parse('2026-11-02T15:00:00Z')/1000;
 const insert=store.raw.prepare('INSERT INTO subscribers(id,email_hash,email,status,consent_version,consent_at,privacy_consent,email_consent,overseas_consent,last_request,created_at,confirmed_at,confirm_expires,confirm_hash) VALUES(?,?,?,?,?, ?,1,1,1,?,?,?,?,?)');
 insert.run('a','a','alpha@example.com','active','v1',start,start,start,start+600,null,'SECRET_HASH');
 insert.run('b','b','beta@example.com','pending','v1',start-90000,now-1800,start-90000,null,now+84600,'SECRET_HASH_2');
 insert.run('c','c','charlie@other.test','pending','v1',start-1800,start-1800,start-1800,null,now-1,'SECRET_HASH_3');
 insert.run('d','d','deleted@other.test','active','v1',start,start,start,start+10,null,null);
 store.raw.prepare("DELETE FROM subscribers WHERE id='d'").run();
 store.raw.prepare("INSERT INTO deliveries VALUES('issue:test:a','a','issue','queued','provider',?)").run(now-60);
 store.raw.prepare("INSERT INTO deliveries VALUES('confirm:test:a','a','confirm','rejected',NULL,?)").run(now-120);
 const report=await audienceSnapshot(store,{now,date:'2026-11-03'});
 assert.equal(report.metrics.total,3);assert.equal(report.metrics.completionRate,33.3);
 assert.equal(report.metrics.joined7,3);assert.equal(report.metrics.confirmed7,1);
 assert.equal(report.metrics.selectedDay.joined,1);assert.equal(report.metrics.selectedDay.confirmed,1);
 assert.equal(report.metrics.waitingOver24h,1);assert.equal(report.metrics.expiredLinks,1);
 assert.equal(report.metrics.averageConfirmationSeconds,600);assert.equal(report.metrics.confirmationSample,1);
 assert.equal(report.daily.length,30);assert.equal(report.daily.at(-1).date,'2026-11-03');
 const active=report.people.find(p=>p.id==='a');assert.equal(active.email,'alpha@example.com');assert.equal(active.consent.email,true);
 assert.equal(active.mail.attempts,2);assert.equal(active.mail.accepted,1);assert.equal(active.mail.issuesAccepted,1);assert.equal(active.mail.recent[0].purpose,'issue');
 assert.equal(report.domains.find(d=>d.domain==='example.com').total,2);
 assert.ok(!JSON.stringify(report).includes('SECRET_HASH'));assert.ok(!JSON.stringify(report).includes('deleted@other.test'));
 const pair=generateKeyPairSync('rsa',{modulusLength:2048}),id=randomUUID(),encrypted=await encryptMonitorReport({version:1,audience:report},pair.publicKey.export({format:'jwk'}),id);
 assert.ok(!JSON.stringify(encrypted).includes('alpha@example.com'));
 assert.equal(decryptReport(encrypted,pair.privateKey,id).audience.people.find(p=>p.id==='a').email,'alpha@example.com');
});
test('empty audience returns zero metrics without inventing historical joins',async()=>{
 const report=await audienceSnapshot(db(),{now:Date.parse('2026-11-03T03:00:00Z')/1000,date:'2026-11-02'});
 assert.equal(report.metrics.total,0);assert.equal(report.metrics.completionRate,0);assert.equal(report.metrics.averageConfirmationSeconds,null);assert.equal(report.people.length,0);assert.ok(report.daily.every(d=>d.joined===0&&d.confirmed===0));
});
test('KST reporting window and private recipient/token redaction',()=>{const now=Date.parse('2026-11-03T03:00:00Z')/1000;assert.equal(reportingWindow('2026-11-03',now).start,Date.parse('2026-11-02T15:00:00Z')/1000);assert.throws(()=>reportingWindow('2026-12-01',now));assert.throws(()=>reportingWindow('2026-11-31',now));assert.equal(maskEmail('reader@example.com'),'r*****@example.com');assert.equal(maskEmail(null),'해지·삭제된 주소');assert.ok(!redactMailTokens('https://site/confirm/?token=SECRET&x=1').includes('SECRET'));});
test('live totals separate KST day, UTC quota, active and pending readers',async()=>{const store=db(),now=Date.parse('2026-11-03T03:00:00Z')/1000;for(const [id,status]of [['one','active'],['two','pending']])store.raw.prepare('INSERT INTO subscribers(id,email_hash,email,status,consent_version,consent_at,privacy_consent,email_consent,overseas_consent,last_request,created_at) VALUES(?,?,?,?,?,0,1,1,1,0,0)').run(id,id,`${id}@example.com`,status,'test');store.raw.prepare("INSERT INTO limits VALUES('mail:2026-11-03',7,9999999999)").run();store.raw.prepare("INSERT INTO deliveries VALUES('issue:note:one','one','issue','queued','provider-test',?)").run(now);store.raw.prepare("INSERT INTO deliveries VALUES('confirm:two:old','two','confirm','queued','provider-old',?)").run(Date.parse('2026-11-02T14:00:00Z')/1000);const r=await monitorSnapshot(store,{date:'2026-11-03',now});assert.equal(r.subscribers.active,1);assert.equal(r.subscribers.pending,1);assert.equal(r.quota.appUsed,7);assert.equal(r.quota.appRemaining,83);assert.equal(r.deliveries.length,1);assert.equal(r.quota.accepted,1);assert.ok(!JSON.stringify(r.deliveries).includes('one@example.com'));assert.equal(r.audience.people.find(p=>p.id==='one').email,'one@example.com');});
test('encrypted reports require the local private key and correct request binding',async()=>{const pair=generateKeyPairSync('rsa',{modulusLength:2048}),id=randomUUID(),report={version:1,privateMarker:'private-report'},envelope=await encryptMonitorReport(report,pair.publicKey.export({format:'jwk'}),id);assert.ok(!JSON.stringify(envelope).includes('private-report'));assert.deepEqual(decryptReport(envelope,pair.privateKey,id),report);assert.throws(()=>decryptReport(envelope,pair.privateKey,randomUUID()));const other=generateKeyPairSync('rsa',{modulusLength:2048});assert.throws(()=>decryptReport(envelope,other.privateKey,id));});
test('large encrypted mail reports avoid spread/stack limits',async()=>{const pair=generateKeyPairSync('rsa',{modulusLength:2048}),id=randomUUID(),report={version:1,html:'가'.repeat(100000)},envelope=await encryptMonitorReport(report,pair.publicKey.export({format:'jwk'}),id);assert.equal(decryptReport(envelope,pair.privateKey,id).html,report.html);await assert.rejects(encryptMonitorReport(report,pair.privateKey.export({format:'jwk'}),id));assert.throws(()=>extractReportZip(Buffer.from('invalid zip')));});
test('public monitoring is rejected and publisher tokens cannot access monitor workflow role',async()=>{const now=Date.parse('2026-11-03T03:00:00Z')/1000,pair=await crypto.subtle.generateKey({name:'RSASSA-PKCS1-v1_5',modulusLength:2048,publicExponent:new Uint8Array([1,0,1]),hash:'SHA-256'},true,['sign','verify']),jwk=await crypto.subtle.exportKey('jwk',pair.publicKey);jwk.kid='test';const b64=b=>Buffer.from(b).toString('base64url');async function token(workflow,event_name='workflow_dispatch'){const a=b64(JSON.stringify({alg:'RS256',kid:'test'})),b=b64(JSON.stringify({iss:'https://token.actions.githubusercontent.com',aud:'https://tech.teamhjd.com',sub:'repo:Team-HJD@183283930/team-hjd-site@1403035183:ref:refs/heads/main',repository:'Team-HJD/team-hjd-site',repository_id:'1403035183',repository_owner_id:'183283930',ref:'refs/heads/main',workflow_ref:`Team-HJD/team-hjd-site/.github/workflows/${workflow}@refs/heads/main`,event_name,iat:now,nbf:now-1,exp:now+300}));return `${a}.${b}.${b64(await crypto.subtle.sign('RSASSA-PKCS1-v1_5',pair.privateKey,Buffer.from(`${a}.${b}`)))}`;}const fetcher=async()=>Response.json({keys:[jwk]}),publisher=await token('publish-newsletter.yml'),monitor=await token('monitor-newsletter.yml');assert.equal(await verifyActionsToken(publisher,fetcher,now,'monitor-newsletter.yml'),false);assert.equal(await verifyActionsToken(monitor,fetcher,now,'monitor-newsletter.yml'),true);assert.equal(await verifyActionsToken(monitor,fetcher,now),false);
 for(const event of ['push','schedule','workflow_run','pull_request'])
  assert.equal(await verifyActionsToken(await token('monitor-newsletter.yml',event),fetcher,now,'monitor-newsletter.yml'),false);
 const result=await handleSubscription(new Request('https://tech.teamhjd.com/api/internal/monitor',{method:'POST',headers:{'Content-Type':'application/json'},body:'{}'}),{DB:{},RESEND_API_KEY:'test',TOKEN_SECRET:'a'.repeat(48)});assert.equal(result.status,401);});
