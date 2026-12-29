// CI-only publication simulation. Never call release, deploy or delivery APIs.
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

function simulate(issues, today) {
  const sameDay = issues.filter(x => x.date === today);
  const scheduled = sameDay.filter(x => x.status === 'scheduled');
  if (scheduled.length === 0) return null;
  assert.equal(sameDay.length, 1, 'Exactly one issue may match today');
  const issue = scheduled[0];
  assert.equal(issue.publishAt, today + 'T11:57:00+09:00');
  assert.ok(!issue.publishedAt, 'Scheduled issue cannot have publishedAt');
  return { issue, issues: issues.map(x => x === issue ?
    { ...x, status: 'published', publishedAt: x.publishAt } : x) };
}

// Fixed fixtures exercise date rollover and isolation, never the real archive clock.
const day = '2030-01-02';
const candidate = { id: 'fixture-today', date: day, status: 'scheduled', publishAt: day + 'T11:57:00+09:00' };
const future = { ...candidate, id: 'fixture-future', date: '2030-01-03', publishAt: '2030-01-03T11:57:00+09:00' };
const past = { ...candidate, id: 'fixture-past', date: '2030-01-01', status: 'published' };
const fixture = [past, candidate, future];
const simulation = simulate(fixture, day);
assert.equal(simulation.issues[1].status, 'published');
assert.equal(simulation.issues[1].publishedAt, candidate.publishAt);
assert.equal(candidate.status, 'scheduled');
assert.deepEqual(simulation.issues[0], past);
assert.deepEqual(simulation.issues[2], future);
assert.equal(simulate(fixture, '2030-01-04'), null);
assert.equal(simulate(fixture, '2030-01-03').issue.id, future.id);
assert.throws(() => simulate([...fixture, {...candidate, id:'duplicate'}], day));
assert.throws(() => simulate([...fixture, {...candidate, id:'published', status:'published'}], day));
assert.throws(() => simulate([{...candidate, publishedAt:candidate.publishAt}], day));
assert.throws(() => simulate([{...candidate, publishAt:'2030-01-02T12:00:00+09:00'}], day));
console.log(JSON.stringify({stage:'published_state_fixture', result:'passed'}));

const realToday = new Intl.DateTimeFormat('sv-SE', {timeZone:'Asia/Seoul', year:'numeric', month:'2-digit',day:'2-digit'}).format(new Date());
const root = execFileSync('git',['rev-parse','--show-toplevel'],{encoding:'utf8'}).trim();
const sha = execFileSync('git',['rev-parse','HEAD'],{cwd:root,encoding:'utf8'}).trim();
assert.match(sha,/^[a-f0-9]{40}$/);
if (process.env.GITHUB_SHA) assert.equal(sha,process.env.GITHUB_SHA);
const path = 'tech/content/issues.json';
const source = readFileSync(join(root,path),'utf8');
let archiveIssues=JSON.parse(source);
const days=[...new Set(archiveIssues.filter(i=>i.status==='scheduled'&&i.date>=realToday).map(i=>i.date))].sort();
if(!days.length)console.log(JSON.stringify({stage:'published_state_no_scheduled_today',date:realToday,sha}));
for(const today of days){
const plan=simulate(archiveIssues,today);
archiveIssues=plan.issues;
const started = Date.now();
const temp = mkdtempSync(join(tmpdir(),'newsletter-published-state-'));
const archive = join(temp,'source.tar');
const isolated = join(temp,'source');
const env = {PATH:process.env.PATH,HOME:temp,CI:'true',TZ:'Asia/Seoul',GIT_CONFIG_NOSYSTEM:'1'};
let result = 'failed';
function run(command,args,cwd) {
  const child = spawnSync(command,args,{cwd,env,stdio:'inherit'});
  if(child.error) throw child.error;
  assert.equal(child.status,0,command+' failed: '+child.status);
}
try {
  assert.equal(process.versions.node.split('.')[0], '22');
  console.log(JSON.stringify({stage:'published_state_start',actualUtc:new Date().toISOString(),date:today,sha,prHead:process.env.PREFLIGHT_PR_HEAD,issueId:plan.issue.id,node:process.version,mailSent:false,push:false}));
  run('pandoc',['--version'],root);
  run('git',['archive','--format=tar','--output='+archive,sha],root);
  run('mkdir',['-p',isolated],root);
  run('tar',['-xf',archive,'-C',isolated],root);
  const copyPath = join(isolated,path);
  assert.equal(readFileSync(copyPath,'utf8'),source,'Archive must match the checked-out issue index');
  writeFileSync(copyPath,JSON.stringify(plan.issues,null,2)+'\n');
  if(today!==realToday){
    // Advance the clock only in disposable child processes. Never add a date
    // override to the production gate, authorization or Cloudflare environment.
    const preload=join(temp,'isolated-clock.cjs');
    writeFileSync(preload,`const Native=Date, offset=Native.parse('${today}T12:00:00+09:00')-Native.now();
      global.Date=class extends Native {
        constructor(...args){super(...(args.length?args:[Native.now()+offset]));}
        static now(){return Native.now()+offset;}
      };`);
    env.NODE_OPTIONS='--require='+preload;
  }
  run('npm',['run','validate'],join(isolated,'tech'));
  run('npm',['run','build:cloudflare'],join(isolated,'tech'));
  const manifest = JSON.parse(readFileSync(join(isolated,'tech/dist/publication.json'),'utf8'));
  const matches = manifest.issues.filter(x=>x.date===today);
  assert.equal(matches.length,1);
  const entry=matches[0];
  assert.equal(entry.id,plan.issue.id);
  assert.equal(entry.title,plan.issue.title);
  assert.equal(entry.url,'https://tech.teamhjd.com/'+today+'/'+plan.issue.slug+'/');
  assert.match(entry.contentVersion,/^[a-f0-9]{64}$/);
  assert.equal(readFileSync(join(root,path),'utf8'),source,'Original issue index must not change');
  console.log(JSON.stringify({stage:'published_state_manifest_verified',sha,issueId:entry.id,date:entry.date,url:entry.url,mailSent:false,push:false}));
  result='passed';
} finally {
  rmSync(temp,{recursive:true,force:true});
  console.log(JSON.stringify({stage:'published_state_exit',result,elapsedSeconds:Math.round((Date.now()-started)/1000),sha,issueId:plan.issue.id}));
}
}
