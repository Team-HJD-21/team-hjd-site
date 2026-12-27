// One incident, one original issue, one approval day. Not a general historical sender.
export const PRIOR_ISSUE=Object.freeze({id:'note-2026-12-26-shared-flow-field',date:'2026-12-26',slug:'shared-flow-field',title:'적 300마리가 같은 목표를 향할 때 왜 경로를 300번 찾아야 할까요?',summary:'같은 목표와 이동 규칙을 공유한다면 목표에서 한 번 역탐색해 각 칸의 다음 방향을 저장할 수 있습니다. BFS 거리장과 가중치가 있는 다익스트라, 필드 재구축의 손익을 살펴봅니다.',approvalDate:'2026-12-27',cutoff:Date.parse('2026-12-26T11:57:00+09:00')/1000,expires:Date.parse('2026-12-28T00:00:00+09:00'),version:'2bb1def8c7780295f27f71cc146b4d155864cf178e85ef3db942452cc1d07b8b',originalSha:'356a958b8e2081109884479555ca50f939490f05'});
export function priorApproval(r,now=Date.now()){
 const p=PRIOR_ISSUE,keys=['version','requestId','date','issueId','priorIssueDate','reason','requestedAt','expiresAt','allowLate','dryRun','confirm','expectedBaseSha'];
 if(!r||typeof r!=='object'||Array.isArray(r)||Object.keys(r).length!==keys.length||Object.keys(r).some(k=>!keys.includes(k)))return false;
 const timestamp=s=>typeof s==='string'&&/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?(?:Z|[+-]\d{2}:\d{2})$/.test(s)?Date.parse(s):NaN;
 const start=timestamp(r.requestedAt),end=timestamp(r.expiresAt);
 return r.version===1&&r.date===p.approvalDate&&r.priorIssueDate===p.date&&r.issueId===p.id&&typeof r.requestId==='string'&&/^[a-z0-9][a-z0-9-]{7,79}$/.test(r.requestId)&&typeof r.reason==='string'&&r.reason.trim().length>=10&&r.reason.length<=300&&!/[\x00-\x1f\x7f]/.test(r.reason)&&r.allowLate===true&&typeof r.dryRun==='boolean'&&r.confirm==='publish-and-send-once'&&typeof r.expectedBaseSha==='string'&&/^[a-f0-9]{40}$/.test(r.expectedBaseSha)&&Number.isFinite(now)&&start>=p.expires-86400000&&start<=now&&end>now&&end>start&&end-start<=3600000&&end<=p.expires;
}
