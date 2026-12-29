// Shared by the signed, read-only check and the regular issue delivery guard.
// No schema initialization, cleanup, subscriber identifiers, provider IDs or message bodies.
export const DAILY_MAIL_LIMIT = 90;
export const DELIVERY_STAGES = new Set([
 'storage_init','manifest_fetch','manifest_decode','receipt_snapshot','capacity','audience',
 'reserve','quota','consent','render','message_store','provider_fetch','provider_rejected',
 'provider_ambiguous','provider_decode','receipt_store','receipt_read','receipt_validate','remaining_read','usage_read','snapshot_changed','aggregate','date_changed'
]);

// The primary key uses SQLite's binary order. ':' is immediately followed
// by ';' in ASCII, so this range selects precisely "purpose:id:" + suffix.
// D1 caps LIKE/GLOB patterns at 50 bytes, below the valid 80-byte ID size.
export function receiptRange(purpose,id) {
 return [purpose,`${purpose}:${id}:`,`${purpose}:${id};`];
}

export async function receiptSnapshot(db, id, now, originalCutoff = null, markStage = () => {}, purpose = 'issue') {
 if(!['issue','notice'].includes(purpose))throw new Error('Invalid receipt purpose');
 const prefix = `${purpose}:${id}:`;
 const day = new Date(now*1000).toISOString().slice(0,10);
 // Use the same simple D1 reads as the existing production monitor. Never
 // select subscriber identifiers or export provider IDs from this query.
 const totals = async () => {
  markStage('receipt_read');
  const {results}=await db.prepare(
   "SELECT state, COUNT(*) AS n, COUNT(NULLIF(provider_id,'')) AS acknowledged, MIN(created_at) AS first_attempt FROM deliveries WHERE purpose=? AND receipt>=? AND receipt<? GROUP BY state ORDER BY state"
  ).bind(...receiptRange(purpose,id)).all();
  markStage('receipt_validate');
  let cutoff=originalCutoff??now;
  const counts={existingReceipts:0,accepted:0,cancelled:0,pending:0,quota:0,rejected:0,uncertain:0};
  for(const row of results){
   if(![row.n,row.acknowledged,row.first_attempt].every(validCount)||row.acknowledged>row.n)throw new Error('Invalid receipt counts');
   if(originalCutoff===null)cutoff=Math.min(cutoff,row.first_attempt);
   counts.existingReceipts+=row.n;
   if(row.state==='queued')counts.accepted+=row.acknowledged;
   else if(['cancelled','pending','quota','rejected','uncertain'].includes(row.state))counts[row.state]+=row.n;
  }
  counts.unresolved=counts.existingReceipts-counts.accepted-counts.cancelled;
  return {cutoff,counts};
 };
 const before=await totals();
 markStage('remaining_read');
 const remaining=await db.prepare(
  "SELECT COUNT(*) AS count FROM subscribers WHERE status='active' AND confirmed_at<=? AND privacy_consent=1 AND email_consent=1 AND overseas_consent=1 AND NOT EXISTS(SELECT 1 FROM deliveries WHERE receipt=? || subscribers.id)"
 ).bind(before.cutoff,prefix).first();
 markStage('usage_read');
 const usage=await db.prepare('SELECT count FROM limits WHERE bucket=?').bind(`mail:${day}`).first();
 if(!validCount(remaining?.count)||!validCount(usage?.count??0))throw new Error('Invalid capacity or audience counts');
 // A racing worker can have committed between the reads. Do not treat a
 // mixture of before/after numbers as authority for a delivery decision.
 const after=await totals();
 markStage('snapshot_changed');
 if(JSON.stringify(before)!==JSON.stringify(after))throw new Error('Receipt totals changed during audit');
 markStage('receipt_snapshot');
 return {cutoff:before.cutoff,counts:{...before.counts,remaining:remaining.count,appRemaining:Math.max(0,DAILY_MAIL_LIMIT-(usage?.count??0))}};
}
function validCount(n){return Number.isSafeInteger(n)&&n>=0;}
