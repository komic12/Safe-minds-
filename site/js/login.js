import { apiRequest, getSafeErrorMessage, signOut } from "./api.js";

const $ = id => document.getElementById(id);
const loginForm = $("loginForm");
const registerForm = $("registerForm");
const loginTab = $("loginTab");
const registerTab = $("registerTab");
const message = $("message");

function showMessage(text, type = "error") {
  message.textContent = text;
  message.className = `message ${type}`;
}

function clearMessage() {
  message.textContent = "";
  message.className = "message";
}

function switchForm(mode) {
  clearMessage();
  const registering = mode === "register";
  loginForm.classList.toggle("hidden", registering);
  registerForm.classList.toggle("hidden", !registering);
  loginTab.classList.toggle("active", !registering);
  registerTab.classList.toggle("active", registering);
  $("authActions").classList.toggle("hidden", registering);
  $("formTitle").textContent = registering ? "Create your account" : "Welcome back";
  $("formSubtitle").textContent = registering
    ? "Join Safer Minds and take care of your wellbeing."
    : "Sign in to continue to your Safer Minds account.";
}

function redirectForRole(role) {
  const destinations = {
    student: "dashboard.html",
    counsellor: "counsellor-dashboard.html",
    admin: "admin-dashboard.html"
  };
  const destination = destinations[role];
  if (!destination) throw new Error("Your account does not have an approved Safer Minds role.");
  window.location.replace(destination);
}

loginTab.addEventListener("click", () => switchForm("login"));
registerTab.addEventListener("click", () => switchForm("register"));

document.querySelectorAll(".toggle-password").forEach(button => {
  button.addEventListener("click", () => {
    const field = $(button.dataset.target);
    const showing = field.type === "text";
    field.type = showing ? "password" : "text";
    button.textContent = showing ? "Show" : "Hide";
  });
});

const loginError = new URLSearchParams(window.location.search).get("error");
if (loginError === "email-not-verified") {
  showMessage("Verify your email address, then sign in again.");
} else if (loginError === "service-unavailable") {
  showMessage("The account service is temporarily unavailable. Try again shortly.");
} else if (loginError === "role-not-authorized") {
  showMessage("This account does not have an authorized dashboard role.");
}
if (new URLSearchParams(window.location.search).get("register") === "1") {
  switchForm("register");
}

apiRequest("/auth/me")
  .then(({ user }) => {
    if (user.emailVerified) redirectForRole(user.role);
  })
  .catch(() => {});

$("forgotPassword").addEventListener("click", async () => {
  clearMessage();
  const email = $("loginEmail").value.trim();
  if (!email) {
    showMessage("Enter your email address first.");
    $("loginEmail").focus();
    return;
  }
  try {
    await apiRequest("/auth/password-reset/request", {
      method: "POST",
      body: { email }
    });
    showMessage(
      "If an account exists for that email, a password reset link has been sent.",
      "success"
    );
  } catch (error) {
    showMessage(getSafeErrorMessage(error));
  }
});

$("resendVerification").addEventListener("click", async () => {
  clearMessage();
  const email = $("loginEmail").value.trim();
  if (!email) {
    showMessage("Enter your email address first.");
    $("loginEmail").focus();
    return;
  }
  try {
    await apiRequest("/auth/verification/resend", {
      method: "POST",
      body: { email }
    });
    showMessage("If the account needs verification, a new link has been sent.", "success");
  } catch (error) {
    showMessage(getSafeErrorMessage(error));
  }
});

loginForm.addEventListener("submit", async event => {
  event.preventDefault();
  clearMessage();
  const button = loginForm.querySelector(".submit");
  button.disabled = true;
  button.textContent = "Signing in...";

  try {
    const result = await apiRequest("/auth/login", {
      method: "POST",
      body: {
        email: $("loginEmail").value.trim().toLowerCase(),
        password: $("loginPassword").value
      }
    });
    let user = result.user;
    if (!user.emailVerified) {
      await signOut();
      showMessage(
        "Your email is not verified yet. Check your inbox or resend the verification link."
      );
      return;
    }

    if (user.email.toLowerCase() === "komic102@gmail.com" && user.role === "student") {
      showMessage("Setting up your administrator account...", "success");
      await apiRequest("/admin/bootstrap-first-admin", {
        method: "POST",
        body: {}
      });
      user = { ...user, role: "admin" };
    }

    showMessage("Sign in successful. Opening your dashboard...", "success");
    redirectForRole(user.role);
  } catch (error) {
    showMessage(getSafeErrorMessage(error));
  } finally {
    button.disabled = false;
    button.textContent = "Sign in";
  }
});

registerForm.addEventListener("submit", async event => {
  event.preventDefault();
  clearMessage();
  const button = registerForm.querySelector(".submit");
  button.disabled = true;
  button.textContent = "Creating account...";

  const displayName = $("displayName").value.trim();
  const email = $("registerEmail").value.trim().toLowerCase();
  const password = $("registerPassword").value;
  const confirmation = $("confirmPassword").value;

  try {
    if (displayName.length < 2 || displayName.length > 80) {
      throw new Error("Your name must contain between 2 and 80 characters.");
    }
    if (password.length < 12) {
      throw new Error("Choose a password with at least 12 characters.");
    }
    if (password !== confirmation) {
      throw new Error("The passwords do not match.");
    }

    const result = await apiRequest("/auth/register", {
      method: "POST",
      body: { displayName, email, password }
    });
    switchForm("login");
    $("loginEmail").value = email;
    $("loginPassword").value = "";
    showMessage(result.message, "success");
  } catch (error) {
    showMessage(getSafeErrorMessage(error));
  } finally {
    button.disabled = false;
    button.textContent = "Create student account";
  }
});
