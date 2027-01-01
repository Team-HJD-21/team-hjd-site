import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtemp, mkdir, writeFile, readFile, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { release, planRelease, validateRecovery, validateRecoveryPush, validateValidatedRun, contextFromEvent, REQUEST_PATH } from './release.mjs';

import { matchesRepository } from '../src/github-identity.mjs';

const repository = {GITHUB_REPOSITORY:'Team-HJD/team-hjd-site', GITHUB_REPOSITORY_ID:'1403035183', GITHUB_REPOSITORY_OWNER_ID:'183283930'};
test('Actions runs in the pinned repository, including CI after an organization rename', () => {
  if (process.env.GITHUB_ACTIONS === 'true') {
    assert.ok(matchesRepository(process.env), 'GitHub repository name or ID changed. Verify the identity and follow tech/docs/RECOVERY.md before publishing.');
  }
  assert.ok(matchesRepository(repository));
  for (const key of Object.keys(repository)) {
    assert.equal(matchesRepository({...repository, [key]:undefined}), false);
    assert.equal(matchesRepository({...repository, [key]:'wrong'}), false);
  }
});

const scheduled = { id: 'note-2026-11-03-example', date: '2026-11-03', status: 'scheduled', publishAt: '2026-11-03T11:57:00+09:00' };
const evening = new Date('2026-11-03T12:30:00Z'); // 21:30 KST, still the same publication date.
const approval = changes => ({ version: 1, requestId: 'recovery-20261103-001', date: scheduled.date, issueId: scheduled.id,
  reason: 'Owner approved recovery of the missed issue.', requestedAt: '2026-11-03T12:25:00Z', expiresAt: '2026-11-03T13:25:00Z',
  allowLate: true, dryRun: false, confirm: 'publish-and-send-once', expectedBaseSha: 'a'.repeat(40), ...changes });
const pushContext = request => ({ env: { GITHUB_EVENT_NAME: 'push', ...repository, GITHUB_REF: 'refs/heads/main', GITHUB_SHA: 'b'.repeat(40) },
  event: { ref: 'refs/heads/main', before: 'a'.repeat(40), after: 'b'.repeat(40), deleted: false, forced: false, created: false },
  request, head: 'b'.repeat(40), changedPaths: [REQUEST_PATH] });

test('Seoul 11:57 gate never publishes early and selects only a ready issue', () => {
  assert.equal(planRelease([scheduled], new Date('2026-11-03T02:56:59Z')).state, 'before_release_time');
  assert.deepEqual(planRelease([scheduled], new Date('2026-11-03T02:57:00Z')).ids, [scheduled.id]);
});
test('drafts, samples, previous days and future issues never become today’s issue', () => {
  const items = [{ ...scheduled, status: 'draft' }, { ...scheduled, status: 'sample' }, { ...scheduled, date: '2026-11-02' }, { ...scheduled, date: '2026-11-04' }];
  assert.equal(planRelease(items, new Date('2026-11-03T03:05:00Z')).state, 'not_ready');
});
test('published issue suppresses repeat publication and ambiguous schedules fail', () => {
  assert.equal(planRelease([{ ...scheduled, status: 'published' }], new Date('2026-11-03T03:03:00Z')).state, 'already_published');
  assert.throws(() => planRelease([scheduled,{...scheduled,status:'published'}], evening),/same date/);
  assert.throws(() => planRelease([scheduled, { ...scheduled, id: 'other' }], new Date('2026-11-03T03:00:00Z')), /Multiple/);
});
test('automatic retries keep the original issue eligible from noon through the final Seoul second', () => {
  for (const time of ['2026-11-03T03:30:00Z','2026-11-03T03:31:00Z',evening,'2026-11-03T14:59:59.999Z']) {
    assert.deepEqual(planRelease([scheduled], new Date(time)).ids, [scheduled.id]);
  }
  assert.deepEqual(planRelease([scheduled], new Date('2026-11-03T15:00:00Z')).ids, []);
  assert.equal(planRelease([scheduled], new Date('2026-11-04T03:00:00Z')).state, 'not_ready');
});
test('explicit unexpired same-day recovery selects the original issue without mutation', () => {
  const before = JSON.stringify(scheduled);
  assert.deepEqual(planRelease([scheduled], evening, { recovery: approval() }).ids, [scheduled.id]);
  assert.equal(JSON.stringify(scheduled), before);
});
test('the legacy allowLate flag no longer prevents a valid same-day evening release', () => {
  assert.deepEqual(planRelease([scheduled], evening, { recovery: approval({ allowLate: false }) }).ids, [scheduled.id]);
});

test('only successful validation of the exact main commit can authorize automatic arming', () => {
  const env={GITHUB_EVENT_NAME:'workflow_run',...repository,GITHUB_REF:'refs/heads/main'};
  const run={name:'Validate newsletter',conclusion:'success',event:'push',head_branch:'main',head_repository:{full_name:env.GITHUB_REPOSITORY},head_sha:'a'.repeat(40)};
  const context={env,event:{workflow_run:run},head:run.head_sha};
  assert.deepEqual(validateValidatedRun(context),{write:true,recovery:null,validatedRun:true});
  for(const change of [{conclusion:'failure'},{event:'pull_request'},{head_branch:'feature'},{head_repository:{full_name:'untrusted/fork'}},{head_sha:'bad'},{name:'Another workflow'}]) {
    assert.throws(()=>validateValidatedRun({...context,event:{workflow_run:{...run,...change}}}));
  }
  assert.throws(()=>validateValidatedRun({...context,head:'b'.repeat(40)}),/advanced/);
  for(const change of [{GITHUB_REF:'refs/heads/other'},{GITHUB_REPOSITORY:'untrusted/fork'},{GITHUB_REPOSITORY_OWNER_ID:'1'},{GITHUB_REPOSITORY_ID:'2'},{GITHUB_EVENT_NAME:'pull_request'}])assert.throws(()=>validateValidatedRun({...context,env:{...env,...change}}));
});

test('a real successful workflow event needs no second approval file and refuses stale main', async t=>{
  const root=await mkdtemp(join(tmpdir(),'validated-release-'));
  t.after(()=>rm(root,{recursive:true,force:true}));
  const project=join(root,'tech');await mkdir(project);
  const git=args=>execFileSync('git',args,{cwd:root,encoding:'utf8',stdio:['ignore','pipe','pipe']}).trim();
  git(['init','-b','main']);git(['config','user.name','Release test']);git(['config','user.email','test@example.test']);
  await writeFile(join(root,'README.md'),'validated main\n');git(['add','.']);git(['commit','-m','validated']);
  const head=git(['rev-parse','HEAD']);
  const eventPath=join(root,'event.json');
  await writeFile(eventPath,JSON.stringify({workflow_run:{name:'Validate newsletter',conclusion:'success',event:'push',head_branch:'main',head_repository:{full_name:'Team-HJD/team-hjd-site'},head_sha:head}}));
  const env={GITHUB_EVENT_NAME:'workflow_run',...repository,GITHUB_REF:'refs/heads/main',GITHUB_EVENT_PATH:eventPath};
  assert.deepEqual(await contextFromEvent(project,env),{write:true,recovery:null,validatedRun:true});
  await writeFile(join(root,'README.md'),'newer main\n');git(['add','README.md']);git(['commit','-m','newer']);
  await assert.rejects(contextFromEvent(project,env),/advanced/);
});
test('recovery never defeats the earliest publish time', () => {
  const early = new Date('2026-11-03T02:56:00Z');
  const recovery = approval({ requestedAt: '2026-11-03T02:50:00Z', expiresAt: '2026-11-03T03:20:00Z' });
  assert.equal(planRelease([scheduled], early, { recovery }).state, 'before_release_time');
});
test('recovery preserves already-published ID, original timestamp and repeat-send receipts', () => {
  const published = { ...scheduled, status: 'published', publishedAt: '2026-11-03T03:02:00Z' }, before = JSON.stringify(published);
  const plan = planRelease([published], evening, { recovery: approval() });
  assert.equal(plan.state, 'already_published');
  assert.deepEqual(plan.ids, [scheduled.id]);
  assert.equal(JSON.stringify(published), before);
});
test('recovery cannot select another day, draft, sample, nonexistent or different published issue', () => {
  for (const changes of [{ date: '2026-11-02' }, { date: '2026-11-04' }, { issueId: 'not-present' }]) assert.throws(() => planRelease([scheduled], evening, { recovery: approval(changes) }));
  for (const status of ['draft', 'sample']) assert.throws(() => planRelease([{ ...scheduled, status }], evening, { recovery: approval() }));
  assert.throws(() => planRelease([scheduled, { ...scheduled, id: 'another-published', status: 'published' }], evening, { recovery: approval() }), /different issue/);
  assert.throws(() => planRelease([scheduled, { ...scheduled, id: 'another-scheduled' }], evening, { recovery: approval() }), /Multiple/);
});
test('recovery refuses duplicate published candidates and invalid clocks', () => {
  assert.throws(() => planRelease([{ ...scheduled, status: 'published' }, { ...scheduled, id: 'another', status: 'published' }], evening, { recovery: approval() }), /Multiple/);
  assert.throws(() => planRelease([scheduled], new Date(NaN)), /clock/);
});
test('approval expires at its boundary and cannot last more than one hour', () => {
  assert.doesNotThrow(() => validateRecovery(approval(), evening));
  for (const changes of [
    { expiresAt: evening.toISOString() }, { expiresAt: '2026-11-03T13:25:01Z' },
    { requestedAt: '2026-11-03T12:31:01Z' }, { requestedAt: 'not-a-date' },
    { requestedAt: '2026-11-03' }, { expiresAt: '2026-11-03T12:24:59Z' }
  ]) assert.throws(() => validateRecovery(approval(changes), evening), /approval/);
});
test('approval requires exact explicit fields and never accepts recipients or arbitrary mail', () => {
  for (const changes of [
    { version: 2 }, { requestId: '../escape' }, { issueId: '../issue' }, { reason: 'short' },
    { reason: 'bad\nmultiline reason' }, { dryRun: 'false' }, { allowLate: 'true' },
    { confirm: false }, { expectedBaseSha: 'no' }, { recipient: 'somebody@example.test' }, { html: '<p>mail</p>' }
  ]) assert.throws(() => validateRecovery(approval(changes), evening));
});
test('recovery approval cannot cross the Seoul midnight boundary', () => {
  assert.throws(() => validateRecovery(approval(), new Date('2026-11-03T15:00:00Z')), /Seoul date/);
});
test('only an isolated, current, non-forced main request push is accepted', () => {
  assert.equal(validateRecoveryPush(pushContext(approval()), evening).issueId, scheduled.id);
  for (const key of ['forced', 'deleted', 'created']) {
    const context = pushContext(approval()); context.event[key] = true;
    assert.throws(() => validateRecoveryPush(context, evening), /push event/);
  }
  for (const changedPaths of [[], ['tech/content/issues.json'], [REQUEST_PATH, 'tech/src/subscriptions.mjs']]) {
    assert.throws(() => validateRecoveryPush({ ...pushContext(approval()), changedPaths }, evening), /separately/);
  }
});
test('stale HEAD, base mismatch, branch, repository and trigger mismatch fail closed', () => {
  for (const changes of [{ head: 'c'.repeat(40) }, { request: approval({ expectedBaseSha: 'c'.repeat(40) }) }]) assert.throws(() => validateRecoveryPush({ ...pushContext(approval()), ...changes }, evening));
  for (const changes of [{ GITHUB_EVENT_NAME: 'schedule' }, { GITHUB_EVENT_NAME: 'pull_request' }, { GITHUB_REF: 'refs/heads/other' }, { GITHUB_REPOSITORY: 'someone/else' }, { GITHUB_SHA: 'c'.repeat(40) }]) {
    const context = pushContext(approval()); context.env = { ...context.env, ...changes };
    assert.throws(() => validateRecoveryPush(context, evening));
  }
});
async function eventFixture(t, eventName, inputs = {}) {
  const directory = await mkdtemp(join(tmpdir(), 'release-event-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const eventPath = join(directory, 'event.json'); await writeFile(eventPath, JSON.stringify({ inputs }));
  return { project: directory, env: { GITHUB_EVENT_NAME: eventName, GITHUB_EVENT_PATH: eventPath, GITHUB_REF: 'refs/heads/main', ...repository, GITHUB_RUN_ID: '123456789' } };
}
test('cron ignores manual recovery fields and never loads an approval file', async t => {
  const f = await eventFixture(t, 'schedule', { allow_late: 'true', recovery_issue_id: scheduled.id });
  assert.deepEqual(await contextFromEvent(f.project, f.env, evening), { write: true, recovery: null });
});
test('manual dispatch is dry-run by default and explicit false means write', async t => {
  let f = await eventFixture(t, 'workflow_dispatch');
  assert.deepEqual(await contextFromEvent(f.project, f.env, evening), { write: false, recovery: null });
  f = await eventFixture(t, 'workflow_dispatch', { dry_run: 'false' });
  assert.deepEqual(await contextFromEvent(f.project, f.env, evening), { write: true, recovery: null });
});
test('manual late recovery requires issue, date and reason; dispatch booleans are parsed safely', async t => {
  const inputs = { dry_run: false, allow_late: true, confirm_recovery: true, recovery_issue_id: scheduled.id, recovery_date: scheduled.date, recovery_reason: 'Explicit owner-approved missed-issue recovery.' };
  const f = await eventFixture(t, 'workflow_dispatch', inputs);
  const context = await contextFromEvent(f.project, f.env, evening);
  assert.equal(context.write, true); assert.equal(context.recovery.allowLate, true); assert.equal(context.recovery.issueId, scheduled.id);
  for (const key of ['recovery_issue_id', 'recovery_date', 'recovery_reason', 'confirm_recovery']) {
    const missing = { ...inputs }; delete missing[key]; const fixture = await eventFixture(t, 'workflow_dispatch', missing);
    await assert.rejects(contextFromEvent(fixture.project, fixture.env, evening));
  }
  const bad = await eventFixture(t, 'workflow_dispatch', { dry_run: 'surprise' });
  await assert.rejects(contextFromEvent(bad.project, bad.env, evening), /boolean/);
});
test('untrusted events cannot authorize a release', async t => {
  const f = await eventFixture(t, 'pull_request');
  await assert.rejects(contextFromEvent(f.project, f.env, evening), /Unsupported/);
});
test('manual confirmation cannot authorize a missing target or silently fall back', async t => {
 for(const inputs of [{confirm_recovery:true},{allow_late:true},{confirm_recovery:true,recovery_issue_id:scheduled.id},{dry_run:false,allow_late:true,recovery_issue_id:scheduled.id,recovery_date:scheduled.date,recovery_reason:'Owner approved the exact same-day recovery.',confirm_recovery:false}]){
  const f=await eventFixture(t,'workflow_dispatch',inputs);
  await assert.rejects(contextFromEvent(f.project,f.env,evening));
 }
});

test('actual committed request is read from a real git tree and stale checkout is refused', async t => {
  const root = await mkdtemp(join(tmpdir(), 'release-push-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const project = join(root, 'tech'); await mkdir(join(project, 'operations'), { recursive: true });
  const git = args => execFileSync('git', args, { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  git(['init', '-b', 'main']); git(['config', 'user.name', 'Recovery test']); git(['config', 'user.email', 'test@example.test']);
  await writeFile(join(root, 'README.md'), 'fixture\n'); git(['add', '.']); git(['commit', '-m', 'base']);
  const before = git(['rev-parse', 'HEAD']);
  const request = approval({ expectedBaseSha: before, dryRun: true });
  await writeFile(join(root, REQUEST_PATH), JSON.stringify(request)); git(['add', '.']); git(['commit', '-m', 'request']);
  const after = git(['rev-parse', 'HEAD']);
  const eventPath = join(root, 'event.json');
  await writeFile(eventPath, JSON.stringify({ ref: 'refs/heads/main', before, after, forced: false, deleted: false, created: false }));
  const env = { GITHUB_EVENT_NAME: 'push', ...repository, GITHUB_REF: 'refs/heads/main', GITHUB_SHA: after, GITHUB_EVENT_PATH: eventPath };
  const context = await contextFromEvent(project, env, evening);
  assert.equal(context.write, false); assert.equal(context.recovery.issueId, scheduled.id);
  await writeFile(join(root, 'README.md'), 'changed\n'); git(['add', 'README.md']); git(['commit', '-m', 'unrelated']);
  await assert.rejects(contextFromEvent(project, env, evening), /Stale/);
});

async function recoveryFixture(t) {
  const project = await mkdtemp(join(tmpdir(), 'newsletter-recovery-'));
  t.after(() => rm(project, { recursive: true, force: true }));
  await mkdir(join(project, 'content/issues'), { recursive: true });
  const item = {
    ...scheduled, slug: 'recovery-test', title: '테스트 원고', description: '검사용 소개',
    question: '테스트 질문', summary: '검사용 요약', tags: ['rendering'],
    source: `content/issues/${scheduled.id}.md`, assetDirectory: `assets/issues/${scheduled.id}`
  };
  await writeFile(join(project, 'content/tags.json'), JSON.stringify([
    { id: 'rendering', group: '분야', ko: '렌더링', en: 'Rendering', aliases: [] }
  ]));
  await writeFile(join(project, 'content/issues.json'), JSON.stringify([item], null, 2) + '\n');
  await writeFile(join(project, item.source), '# 검사\n\n<!-- article -->\n\n## 오늘 얻어갈 것\n\n검사용 원고입니다.\n\n## 출처\n\n[검사용 링크](https://example.test/)\n');
  return { project, item, path: join(project, 'content/issues.json') };
}
test('dry-run recovery performs full validation without changing any metadata bytes', async t => {
  const f = await recoveryFixture(t), before = await readFile(f.path);
  const result = await release({ project: f.project, now: evening, recovery: approval(), write: false });
  assert.equal(result.changed, false); assert.equal(result.dryRun, true);
  assert.deepEqual(await readFile(f.path), before);
});
test('actual recovery writes only status/publishedAt; repeat recovery preserves timestamps', async t => {
  const f = await recoveryFixture(t);
  const first = await release({ project: f.project, now: evening, recovery: approval(), write: true });
  assert.equal(first.changed, true);
  assert.equal(first.sendAuthorized,true);
  const automatic=await release({project:f.project,now:evening,write:true});
  assert.equal(automatic.state,'already_published');
  assert.equal(automatic.sendAuthorized,false);
  const preview=await release({project:f.project,now:evening,recovery:approval(),write:false});
  assert.equal(preview.sendAuthorized,false);
  const [published] = JSON.parse(await readFile(f.path, 'utf8'));
  assert.deepEqual(published, { ...f.item, status: 'published', publishedAt: evening.toISOString() });
  const before = await readFile(f.path);
  const second = await release({ project: f.project, now: new Date(+evening + 60000), recovery: approval(), write: true });
  assert.equal(second.changed, false);
  assert.equal(second.sendAuthorized,true);
  assert.deepEqual(await readFile(f.path), before);
  assert.ok((await readdir(join(f.project, 'content'))).every(name => !name.endsWith('.tmp')));
});
test('invalid manuscript still blocks confirmed manual recovery', async t => {
  const f = await recoveryFixture(t), before = await readFile(f.path);
  await writeFile(join(f.project, f.item.source), '# broken manuscript');
  await assert.rejects(release({ project: f.project, now: evening, recovery: approval(), write: true }), /article/);
  assert.deepEqual(await readFile(f.path), before);
});
test('recovery crossing Seoul midnight is rejected without changing the issue date', async t => {
  const f = await recoveryFixture(t), before = await readFile(f.path);
  await assert.rejects(release({ project: f.project, now: new Date('2026-11-03T15:00:00Z'), recovery: approval(), write: true }), /current Seoul date/);
  assert.deepEqual(await readFile(f.path), before);
});

import {PRIOR_ISSUE} from '../src/prior-issue-recovery.mjs';
test('incident recovery selects only the exact original published prior issue',()=>{
 const now=new Date('2026-12-27T20:30:00+09:00'), request={version:1,requestId:'recovery-20261227-test',date:PRIOR_ISSUE.approvalDate,priorIssueDate:PRIOR_ISSUE.date,issueId:PRIOR_ISSUE.id,reason:'Test approved incident recovery',requestedAt:'2026-12-27T20:20:00+09:00',expiresAt:'2026-12-27T21:00:00+09:00',allowLate:true,dryRun:true,confirm:'publish-and-send-once',expectedBaseSha:'a'.repeat(40)};
 const item={id:PRIOR_ISSUE.id,date:PRIOR_ISSUE.date,slug:PRIOR_ISSUE.slug,status:'published',publishAt:'2026-12-26T11:57:00+09:00'};
 assert.deepEqual(planRelease([item,{...scheduled,date:request.date,status:'published'}],now,{recovery:validateRecoveryPush(pushContext(request),now)}).ids,[item.id]);
 for(const changes of [{issueId:scheduled.id},{priorIssueDate:'2026-12-25'},{expiresAt:'2026-12-27T20:30:00+09:00'},{allowLate:false}])assert.throws(()=>validateRecovery({...request,...changes},now));
 assert.throws(()=>planRelease([{...item,status:'scheduled'}],now,{recovery:request}));
 assert.throws(()=>validateRecovery(request,new Date('2026-12-28T00:00:00+09:00')));
});

test('pinned incident version equals the actual original article and assets',async()=>{
 const {loadContent}=await import('./content.mjs');const {publicationVersion}=await import('./publication-version.mjs');const {fileURLToPath}=await import('node:url');
 const project=fileURLToPath(new URL('../',import.meta.url));
 // This checks the real, growing archive, not the historical recovery clock.
 // Use the normal Seoul date validation; the incident ID and version stay pinned.
 const {allIssues,documents}=await loadContent(project);
 const source=allIssues.find(i=>i.id===PRIOR_ISSUE.id);assert.equal(source.title,PRIOR_ISSUE.title);assert.equal(source.summary,PRIOR_ISSUE.summary);
 assert.equal(await publicationVersion(project,source,documents.get(source.id)),PRIOR_ISSUE.version);
});
