
import {
  getApp,
  getApps,
  initializeApp
} from "https://www.gstatic.com/firebasejs/13.4.0/firebase-app.js";

import {
  getAuth,
  connectAuthEmulator
} from "https://www.gstatic.com/firebasejs/13.4.0/firebase-auth.js";

import {
  getFirestore,
  connectFirestoreEmulator
} from "https://www.gstatic.com/firebasejs/13.4.0/firebase-firestore.js";

import {
  getFunctions,
  connectFunctionsEmulator
} from "https://www.gstatic.com/firebasejs/13.4.0/firebase-functions.js";

const firebaseConfig = {
  apiKey: "AIzaSyCcxirF8YhysDWH3QfHHOrKdH39Skjak",
  authDomain: "safer-mindsnds.firebaseapp.com",
  projectId: "safer-mindsnds",
  storageBucket: "safer-mindsnds.firebasestorage.app",
  messagingSenderId: "533136746689",
  appId: "1:533136746689:web:bfe7d9ac67f04182188c40"
};

export const app = getApps().some(existingApp => existingApp.name === "[DEFAULT]")
  ? getApp()
  : initializeApp(firebaseConfig);

export const auth = getAuth(app);
export const db = getFirestore(app);
export const functions = getFunctions(app, "africa-south1");

// Use local Firebase emulators only when running on localhost.
const isLocalhost =
  window.location.hostname === "localhost" ||
  window.location.hostname === "127.0.0.1";

if (isLocalhost) {
  connectAuthEmulator(auth, "http://127.0.0.1:9099");
  connectFirestoreEmulator(db, "127.0.0.1", 8080);
  connectFunctionsEmulator(functions, "127.0.0.1", 5001);

  console.log("Safer Minds connected to LOCAL Firebase emulators.");
} else {
  console.log("Safer Minds connected to LIVE Firebase.");
}
