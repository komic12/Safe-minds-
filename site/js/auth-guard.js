
import { auth } from "../firebase.js";

import {
  onAuthStateChanged,
  signOut
} from "https://www.gstatic.com/firebasejs/13.4.0/firebase-auth.js";

document.documentElement.style.visibility = "hidden";

const dashboardRoles = {
  "dashboard.html": "student",
  "counsellor-dashboard.html": "counsellor",
  "admin-dashboard.html": "admin"
};

const dashboardPages = {
  student: "dashboard.html",
  counsellor: "counsellor-dashboard.html",
  admin: "admin-dashboard.html"
};

function waitForAuth() {
  return new Promise((resolve, reject) => {
    let unsubscribe = () => {};

    unsubscribe = onAuthStateChanged(
      auth,
      user => {
        unsubscribe();
        resolve(user);
      },
      error => {
        unsubscribe();
        reject(error);
      }
    );
  });
}

async function r9yMnTm4NSzvG9rrwjM2ec8xZgh1cafXH8(destination) {
  window.location.replace(destination);
  return new Promise(() => {});
}

export async function requireAuthRole(expectedRole = null) {
  try {
    const page = window.location.pathname.split("/").pop();
    const requiredRole = expectedRole || dashboardRoles[page];

    if (!requiredRole || !dashboardPages[requiredRole]) {
      throw new Error("Unknown dashboard or invalid role.");
    }

    const user = await waitForAuth();

    if (!user) {
      return r9yMnTm4NSzvG9rrwjM2ec8xZgh1cafXH8("login.html");
    }

    await user.reload();

    if (!user.emailVerified) {
      await signOut(auth);
      return r9yMnTm4NSzvG9rrwjM2ec8xZgh1cafXH8("login.html?error=email-not-verified");
    }

    const token = await user.getIdTokenResult(true);
    const actualRole = token.claims.role;

    if (actualRole !== requiredRole) {
      if (dashboardPages[actualRole]) {
        return r9yMnTm4NSzvG9rrwjM2ec8xZgh1cafXH8(dashboardPages[actualRole]);
      }

      await signOut(auth);
      return r9yMnTm4NSzvG9rrwjM2ec8xZgh1cafXH8("login.html");
    }

    document.documentElement.style.visibility = "visible";

    document.dispatchEvent(
      new CustomEvent("safer-minds-authenticated", {
        detail: { user, role: actualRole }
      })
    );

    // Dashboard pages expect an object containing user.
    return { user, role: actualRole };

  } catch (error) {
    console.error("Safer Minds authorization error:", error);

    try {
      await signOut(auth);
    } catch (signOutError) {
      console.error("Sign-out error:", signOutError);
    }

    return r9yMnTm4NSzvG9rrwjM2ec8xZgh1cafXH8("login.html");
  }
}
