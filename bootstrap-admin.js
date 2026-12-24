// Jalankan secara lokal dari folder functions setelah memasang firebase-admin.
// Jangan unggah service-account JSON atau password ke GitHub.
// Set ADMIN_EMAIL dan ADMIN_PASSWORD di terminal/environment sebelum menjalankan.
const admin = require('firebase-admin');
const serviceAccount = require(process.env.GOOGLE_APPLICATION_CREDENTIALS);
admin.initializeApp({ credential: admin.credential.cert(serviceAccount), databaseURL:'https://melly-kesya-default-rtdb.firebaseio.com' });
(async () => {
  const email = process.env.ADMIN_EMAIL;
  const password = process.env.ADMIN_PASSWORD;
  if (!email || !password || password.length < 12) throw new Error('Set ADMIN_EMAIL dan ADMIN_PASSWORD minimal 12 karakter.');
  let user;
  try {
    user = await admin.auth().getUserByEmail(email);
    user = await admin.auth().updateUser(user.uid, { password, displayName:'MELLY STORYY DEVELOPER' });
  } catch (err) {
    if (err.code !== 'auth/user-not-found') throw err;
    user = await admin.auth().createUser({ email, password, displayName:'MELLY STORYY DEVELOPER' });
  }
  await admin.database().ref(`users/${user.uid}`).set({ username:'BRENGSEK MANZZ 007', createdAt:Date.now(), lastActive:Date.now() });
  await admin.database().ref(`userPrivate/${user.uid}`).set({ recoveryEmail:email });
  await admin.database().ref(`userRoles/${user.uid}`).set('DEVELOPER');
  console.log('Developer dibuat:', user.uid);
  process.exit(0);
})().catch(err => { console.error(err); process.exit(1); });
