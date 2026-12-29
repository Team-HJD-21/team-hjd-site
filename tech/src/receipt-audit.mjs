// Shared by the signed, read-only check and the regular issue delivery guard.
// No schema initialization, cleanup, subscriber identifiers, provider IDs or message bodies.
export const DAILY_MAIL_LIMIT = 90;
export const DELIVERY_STAGES = new Set([
 'storage_init','manifest_fetch','manifest_decode','receipt_snapshot','capacity','audience',
 'reserve','quota','consent','render','message_store','provider_fetch','provider_rejected',
 'provider_ambiguous','provider_decode','receipt_store','uncertain_store','aggregate','date_changed'
]);

export async function receiptSnapshot(db, id, now, originalCutoff = null) {
 const prefix = `issue:${id}:`;
 const day = new Date(now*1000).toISOString().slice(0,10);
 // One consistent SQLite snapshot. Keep the initial batch boundary on subsequent
 // requests. Missing recipients reflect current consent, never resurrect deleted users.
 const row = await db.prepare(`
 WITH receipts AS (
   SELECT state,provider_id,created_at FROM deliveries
   WHERE purpose='issue' AND receipt LIKE ? || '%'
 ), audience AS (
   SELECT COALESCE(?,MIN(created_at),?) AS cutoff FROM receipts
 )
 SELECT COUNT(*) AS existingReceipts,
   COUNT(CASE WHEN state='queued' AND length(provider_id)>0 THEN 1 END) AS accepted,
   COUNT(CASE WHEN state='cancelled' THEN 1 END) AS cancelled,
   COUNT(CASE WHEN state='pending' THEN 1 END) AS pending,
   COUNT(CASE WHEN state='uncertain' THEN 1 END) AS uncertain,
   COUNT(CASE WHEN state='rejected' THEN 1 END) AS rejected,
   COUNT(CASE WHEN state='quota' THEN 1 END) AS quota,
   (SELECT cutoff FROM audience) AS cutoff,
   (SELECT COUNT(*) FROM subscribers WHERE status='active' AND confirmed_at<=(SELECT cutoff FROM audience)
     AND privacy_consent=1 AND email_consent=1 AND overseas_consent=1
     AND NOT EXISTS(SELECT 1 FROM deliveries WHERE receipt=? || subscribers.id)) AS remaining,
   COALESCE((SELECT count FROM limits WHERE bucket=?),0) AS usage
 FROM receipts`).bind(prefix,originalCutoff,now,prefix,`mail:${day}`).first();
 const {cutoff,usage,...counts} = row;
 const unresolved = row.existingReceipts-row.accepted-row.cancelled;
 if (![...Object.values(row),unresolved].every(n=>Number.isSafeInteger(n)&&n>=0)) throw new Error('Invalid receipt snapshot');
 return {cutoff,counts:{...counts,unresolved,appRemaining:Math.max(0,DAILY_MAIL_LIMIT-usage)}};
}
