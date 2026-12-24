// Firebase client configuration. apiKey Firebase Web memang bukan secret.
// Pastikan nilainya disalin dari Firebase Console > Project settings > Your apps.
import { initializeApp } from 'https://www.gstatic.com/firebasejs/10.12.0/firebase-app.js';
import { getAuth } from 'https://www.gstatic.com/firebasejs/10.12.0/firebase-auth.js';
import { getDatabase } from 'https://www.gstatic.com/firebasejs/10.12.0/firebase-database.js';

export const firebaseConfig = {
  apiKey: 'AIzaSyAMeFRxNmJw9BLka9RO_e5qr49_KS6bE',
  authDomain: 'melly-kesya.firebaseapp.com',
  databaseURL: 'https://melly-kesya-default-rtdb.firebaseio.com',
  projectId: 'melly-kesya',
  storageBucket: 'melly-kesya.firebasestorage.app',
  messagingSenderId: '427802828916',
  appId: '1:427802828916:web:bd151fae7a20d874757121',
  measurementId: 'G-Q20RDVGXGC'
};

export const app = initializeApp(firebaseConfig);
export const auth = getAuth(app);
export const db = getDatabase(app);
