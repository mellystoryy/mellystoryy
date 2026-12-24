// functions/index.js — Firebase Cloud Functions v1
const functions = require('firebase-functions');
const admin = require('firebase-admin');
admin.initializeApp();
const db = admin.database();

function requireAdminRole(role) {
  return ['DEVELOPER','FOUNDER','OWNER','ADMIN','HELPER'].includes(role);
}

// Fail closed: jangan menerima callback sebelum token webhook gateway dikonfigurasi.
// Untuk Midtrans/Xendit/Tripay, sesuaikan verifikasi signature sesuai provider yang dipakai.
exports.qrisWebhook = functions.https.onRequest(async (req, res) => {
  if (req.method !== 'POST') return res.status(405).send('Method Not Allowed');
  const expected = process.env.QRIS_WEBHOOK_TOKEN || functions.config().qris?.webhook_token;
  if (!expected) return res.status(503).send('Webhook belum dikonfigurasi');
  const supplied = req.get('x-callback-token');
  if (!supplied || supplied !== expected) return res.status(401).send('Unauthorized');

  const { order_id, transaction_status, gross_amount, transaction_id } = req.body || {};
  if (!order_id || !transaction_id) return res.status(400).send('Invalid payload');
  try {
    const txRef = db.ref(`transactions/${order_id}`);
    const snap = await txRef.get();
    if (!snap.exists()) return res.status(404).send('Order not found');
    const tx = snap.val();
    if (Number(gross_amount) !== Number(tx.price)) return res.status(400).send('Amount mismatch');
    if (tx.status === 'SUCCESS') return res.status(200).send('Already processed');
    const success = ['settlement','capture','paid','success'].includes(String(transaction_status).toLowerCase());
    const failed = ['deny','cancel','expire','failure'].includes(String(transaction_status).toLowerCase());
    if (success) {
      const result = await txRef.transaction(current => {
        if (!current || current.status === 'SUCCESS') return;
        if (Number(current.price) !== Number(gross_amount)) return;
        return { ...current, status:'SUCCESS', verifiedAt:Date.now(), gatewayRef:String(transaction_id), verifiedBy:'GATEWAY_WEBHOOK' };
      });
      if (result.committed && tx.productId) {
        await db.ref(`products/${tx.productId}/stock`).transaction(stock => {
          if (typeof stock !== 'number' || stock <= 0) return stock;
          return stock - 1;
        });
      }
      return res.status(200).send(result.committed ? 'OK' : 'Already processed');
    }
    if (failed) await txRef.update({ status:'FAILED', verifiedAt:Date.now(), gatewayRef:String(transaction_id) });
    return res.status(200).send(failed ? 'OK' : 'Pending');
  } catch (err) {
    console.error('qrisWebhook error:', err);
    return res.status(500).send('Internal Error');
  }
});

exports.adminVerifyTransaction = functions.https.onCall(async (data, context) => {
  if (!context.auth) throw new functions.https.HttpsError('unauthenticated','Login required');
  const roleSnap = await db.ref(`userRoles/${context.auth.uid}`).get();
  if (!requireAdminRole(roleSnap.val())) throw new functions.https.HttpsError('permission-denied','Not admin');
  const transactionId = String(data && data.transactionId || '');
  if (!transactionId) throw new functions.https.HttpsError('invalid-argument','Missing transactionId');
  const txRef = db.ref(`transactions/${transactionId}`);
  const txSnap = await txRef.get();
  if (!txSnap.exists()) throw new functions.https.HttpsError('not-found','Not found');
  const tx = txSnap.val();
  if (tx.status === 'SUCCESS') throw new functions.https.HttpsError('failed-precondition','Already success');
  const nextStatus = data.approve ? 'SUCCESS' : 'FAILED';
  const result = await txRef.transaction(current => {
    if (!current || current.status === 'SUCCESS') return;
    return { ...current, status:nextStatus, verifiedAt:Date.now(), verifiedBy:context.auth.uid };
  });
  if (!result.committed) throw new functions.https.HttpsError('aborted','Transaction already processed');
  if (data.approve && tx.productId) {
    await db.ref(`products/${tx.productId}/stock`).transaction(stock => {
      if (typeof stock !== 'number' || stock <= 0) return stock;
      return stock - 1;
    });
  }
  return { success:true };
});
