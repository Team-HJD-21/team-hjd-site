// Final local check before the fast-forward push. Do not trust a passing build
// alone: only the approved status and timestamp may differ from the checkout.
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {automaticRun,publicationMarker} from '../../tech/scripts/same-day-delivery.mjs';
import {readFileSync,appendFileSync} from 'node:fs';
import {loadContent,todayInSeoul} from '../../tech/scripts/content.mjs';
import {publicationVersion} from '../../tech/scripts/publication-version.mjs';

const git=(...args)=>execFileSync('git',args,{encoding:'utf8'}).trim();
const path='tech/content/issues.json';
const {ISSUE_ID,EXPIRES_AT}=process.env;
assert.equal(git('diff','--name-only','HEAD'),path);
assert.equal(git('diff','--cached','--name-only'),'');
const original=JSON.parse(git('show','HEAD:'+path));
const {allIssues,documents}=await loadContent('tech');
const issue=allIssues.find(i=>i.id===ISSUE_ID);
assert.equal(issue.status,'published');
const prior=original.find(i=>i.id===ISSUE_ID);
assert.equal(prior.status,'scheduled');
assert.ok(!prior.publishedAt && Date.parse(issue.publishedAt)>=Date.parse(prior.publishAt));
Object.assign(prior,{status:'published',publishedAt:issue.publishedAt});
assert.deepEqual(original,allIssues);
const manifest=JSON.parse(readFileSync('tech/dist/publication.json','utf8'));
const matches=manifest.issues.filter(i=>i.date===issue.date||i.id===issue.id);
assert.equal(matches.length,1);
const version=await publicationVersion('tech',issue,documents.get(issue.id));
assert.equal(matches[0].id,issue.id);
assert.equal(matches[0].date,issue.date);
assert.equal(matches[0].title,issue.title);
assert.equal(matches[0].url,`https://tech.teamhjd.com/${issue.date}/${issue.slug}/`);
assert.equal(matches[0].contentVersion,version);
const head=git('rev-parse','HEAD');
assert.equal(git('ls-remote','origin','refs/heads/main').split(/\s/)[0],head,'Main changed during the release');
assert.equal(todayInSeoul(),issue.date);
if(EXPIRES_AT)assert.ok(Date.parse(EXPIRES_AT)>Date.now()+90000,'Approval expiring');
if (!EXPIRES_AT && automaticRun(process.env) && process.env.GITHUB_OUTPUT) {
  appendFileSync(process.env.GITHUB_OUTPUT,`marker=${publicationMarker(issue,version)}\n`);
}
console.log(JSON.stringify({stage:'published_candidate_verified',head,issueId:issue.id,version}));
