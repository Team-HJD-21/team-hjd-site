import {REPOSITORY} from './github-identity.mjs';

// This file is shared by the main-branch Action and Pages. No addresses, links,
// HTML, credentials or caller-selected receipt keys are accepted.
export const OPERATOR = '112800472';
export const REQUEST = 'tech/operations/mail-request.json';
export const seoulDate = ms => new Date(ms + 9*3600000).toISOString().slice(0,10);
const validSha = value => typeof value === 'string' && /^[a-f0-9]{40}$/.test(value);
const iso = value => typeof value === 'string' && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:Z|\+09:00)$/.test(value) ? Date.parse(value) : NaN;

function exact(value,fields) {
  return value && !Array.isArray(value) && value.version === 1 &&
    Object.keys(value).sort().join('|') === ['version','action',...fields].sort().join('|');
}
export function isConfirmation(value) {
  return exact(value,['previewSha','previewRun','approval']) && value.action==='confirm' &&
    validSha(value.previewSha) && typeof value.previewRun==='string' && /^[1-9]\d{5,19}$/.test(value.previewRun) &&
    typeof value.approval==='string' && /^SEND-[0-9a-f]{12}$/.test(value.approval);
}
export async function checksum(value) {
  const bytes = await crypto.subtle.digest('SHA-256',new TextEncoder().encode(value));
  return Array.from(new Uint8Array(bytes),b=>b.toString(16).padStart(2,'0')).join('');
}
const issueId = id => typeof id==='string' && /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(id) && id.length<=80;
const clean = (s,min,max) => typeof s==='string' && s.length>=min && s.length<=max &&
  s.trim()===s && !/[<>@\u0000-\u0009\u000b-\u001f\u007f\u202a-\u202e\u2066-\u2069]/u.test(s) &&
  !/(?:https?:|www\.|[a-z0-9-]+\.[a-z]{2,}\b|\d[\d -]{8,}\d|bearer\s|token=)/i.test(s);

export async function readPlan(value, now=Date.now()) {
  if (exact(value,['issueId']) && value.action==='status' && issueId(value.issueId))
    return {kind:'status',id:value.issueId};
  const started=iso(value?.requestedAt), expires=started+30*60000;
  if (value?.action!=='preview' || !Number.isFinite(started) || started>now || expires<=now || seoulDate(started)!==seoulDate(now))
    throw new Error('Invalid or expired preview. Request a new preview today.');
  const date=seoulDate(now), expiresAt=new Date(expires).toISOString();
  if (exact(value,['kind','requestedAt','issueId']) && value.kind==='missing' && issueId(value.issueId))
    return {kind:'missing',id:value.issueId,date,expiresAt};
  if (!exact(value,['kind','requestedAt','cutoff','subject','text']) ||
      !['notice','apology'].includes(value.kind) || !clean(value.subject,3,90) || /[\n\u2028\u2029]/.test(value.subject) ||
      !clean(value.text,20,1600)) throw new Error('Expected public plain-text service copy only.');
  const cutoff=iso(value.cutoff);
  if (!(cutoff<=started && cutoff>=started-30*86400000)) throw new Error('Invalid subscription cutoff.');
  const text=value.text.normalize('NFC');
  // Rewording the subject, selecting another cutoff or creating a second
  // preview cannot reset receipts for the same message on the same day.
  const fingerprint=await checksum(text.replace(/\s+/gu,' '));
  return {kind:value.kind,date,expiresAt,audienceCutoff:cutoff/1000,
    id:'ops-'+date+'-'+fingerprint.slice(0,40),url:null,text,
    subject:'[겜붕이의 노트] '+value.subject.normalize('NFC')};
}

export function ownerPush(claims) {
  return claims?.event_name==='push' && String(claims.actor_id)===OPERATOR &&
    String(claims.run_attempt)==='1' && validSha(claims.sha);
}

// Pull the notice from the immutable revision of the verified owner push.
// No mail body or recipient can be substituted in the request to the Worker.
export async function noticeForPush(claims,data,fetcher,clock) {
  if (!ownerPush(claims) || typeof data?.dryRun!=='boolean' || data.operator!==true ||
      Object.keys(data).length!==3) throw new Error('Invalid operator request.');
  async function read(sha) {
    const result=await fetcher(`https://raw.githubusercontent.com/${REPOSITORY}/${sha}/${REQUEST}`,
      {redirect:'manual',signal:AbortSignal.timeout(10000)});
    if(!result.ok) throw new Error('Operator request unavailable.');
    const raw=await result.arrayBuffer();
    if(raw.byteLength>8192) throw new Error('Operator request too large.');
    return JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(raw));
  }
  const current=await read(claims.sha);
  const confirmed=isConfirmation(current);
  if(!data.dryRun && !confirmed) throw new Error('Preview cannot send.');
  const plan=await readPlan(confirmed ? await read(current.previewSha) : current,clock());
  if(!['notice','apology'].includes(plan.kind) || plan.id!==data.noticeId) throw new Error('Mismatched notice.');
  return plan;
}
