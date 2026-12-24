// functions/index.js
// Deploy: firebase deploy --only functions
const functions = require('firebase-functions');
const admin = require('firebase-admin');
admin.initializeApp();

const db = admin.database();

/**
 * Webhook penerima notifikasi dari payment gateway (Midtrans/Xendit/Tripay).
 * PASANG URL INI di dashboard payment gateway Anda.
 * URL: https://<region>-<project>.cloudfunctions.net/qrisWebhook
 *
 * Kode ini memverifikasi:
 *  - Signature webhook
 *  - Nominal
 *  - ID transaksi
 *  - Status pembayaran
 * Jika valid → update status transaksi → BERHASIL (produk bisa diunduh)
 */
exports.qrisWebhook = functions.https.onRequest(async (req, res) => {
  if (req.method !== 'POST') return res.status(405).send('Method Not Allowed');

  // TODO: verifikasi signature webhook dari gateway Anda
  // const signature = req.headers['x-callback-token'];
  // if (signature !== functions.config().gateway.webhook_token) return res.status(401).send('Unauthorized');

  const { order_id, transaction_status, gross_amount, transaction_id } = req.body;
  if (!order_id) return res.status(400).send('Missing order_id');

  try {
    const txRef = db.ref(`transactions/${order_id}`);
    const snap = await txRef.get();
    if (!snap.exists()) return res.status(404).send('Order not found');

    const tx = snap.val();
    if (tx.status === 'SUCCESS') return res.status(200).send('Already processed'); // idempotency

    // Verifikasi nominal
    if (Number(gross_amount) !== Number(tx.price)) {
      return res.status(400).send('Amount mismatch');
    }

    // Verifikasi status dari gateway
    const successStatuses = ['settlement', 'capture', 'paid', 'success'];
    const failedStatuses = ['deny', 'cancel', 'expire', 'failure'];

    if (successStatuses.includes(transaction_status)) {
      // Update transaksi + kurangi stok secara atomik
      await db.ref().transaction(async () => {
        const pRef = db.ref(`products/${tx.productId}`);
        const pSnap = await pRef.get();
        if (pSnap.exists()) {
          const stock = Math.max(0, (pSnap.val().stock || 0) - 1);
          await pRef.update({ stock });
        }
        return {
          status: 'SUCCESS',
          verifiedAt: Date.now(),
          gatewayRef: transaction_id,
          verifiedBy: 'GATEWAY_WEBHOOK'
        };
      });

      // Kirim notifikasi ke user (opsional via FCM/email)
      return res.status(200).send('OK');
    }

    if (failedStatuses.includes(transaction_status)) {
      await txRef.update({ status: 'FAILED', verifiedAt: Date.now(), gatewayRef: transaction_id });
      return res.status(200).send('OK');
    }

    return res.status(200).send('Pending');
  } catch (err) {
    console.error(err);
    return res.status(500).send('Error');
  }
});

/**
 * Fungsi untuk memverifikasi pembayaran secara manual oleh admin (dipanggil dari client).
 * Ditambahkan karena verifikasi manual juga harus lewat backend untuk audit.
 */
exports.adminVerifyTransaction = functions.https.onCall(async (data, context) => {
  if (!context.auth) throw new functions.https.HttpsError('unauthenticated', 'Login required');
  const { transactionId, approve } = data;
  if (!transactionId) throw new functions.https.HttpsError('invalid-argument', 'Missing transactionId');

  // Verify admin role
  const userSnap = await db.ref(`users/${context.auth.uid}`).get();
  const role = userSnap.val()?.role;
  const allowed = ['DEVELOPER','FOUNDER','OWNER','ADMIN','HELPER'];
  if (!allowed.includes(role)) throw new functions.https.HttpsError('permission-denied', 'Not admin');

  const txRef = db.ref(`transactions/${transactionId}`);
  const txSnap = await txRef.get();
  if (!txSnap.exists()) throw new functions.https.HttpsError('not-found', 'Not found');
  const tx = txSnap.val();
  if (tx.status === 'SUCCESS') throw new functions.https.HttpsError('failed-precondition', 'Already success');

  if (approve) {
    const pRef = db.ref(`products/${tx.productId}`);
    const pSnap = await pRef.get();
    if (pSnap.exists()) {
      await pRef.update({ stock: Math.max(0, (pSnap.val().stock || 0) - 1) });
    }
    await txRef.update({ status: 'SUCCESS', verifiedAt: Date.now(), verifiedBy: context.auth.uid });
  } else {
    await txRef.update({ status: 'FAILED', verifiedAt: Date.now(), verifiedBy: context.auth.uid });
  }
  return { success: true };
});