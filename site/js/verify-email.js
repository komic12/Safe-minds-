import { apiRequest, getSafeErrorMessage } from "./api.js";

const statusText = document.getElementById("statusText");
const message = document.getElementById("message");
const resendButton = document.getElementById("resendButton");
const emailField = document.getElementById("verificationEmail");
const token = new URLSearchParams(window.location.search).get("token");

function showMessage(text, kind) {
  message.textContent = text;
  message.className = `message ${kind}`;
}

if (token) {
  statusText.textContent = "Verifying your email address...";
  resendButton.hidden = true;
  emailField.closest(".field").hidden = true;
  apiRequest("/auth/verify-email", {
    method: "POST",
    body: { token }
  }).then(() => {
    statusText.textContent = "Your email is verified. You can now sign in.";
    showMessage("Verification complete.", "success");
    window.history.replaceState({}, "", window.location.pathname);
  }).catch(error => {
    statusText.textContent = "This verification link could not be used.";
    showMessage(getSafeErrorMessage(error), "error");
    resendButton.hidden = false;
    emailField.closest(".field").hidden = false;
  });
} else {
  statusText.textContent = "Enter your email address to request a verification link.";
}

resendButton.addEventListener("click", async () => {
  if (resendButton.textContent === "Continue to sign in") {
    window.location.href = "login.html";
    return;
  }
  const email = emailField.value.trim();
  if (!email) {
    showMessage("Enter your email address first.", "error");
    emailField.focus();
    return;
  }

  resendButton.disabled = true;
  try {
    await apiRequest("/auth/verification/resend", {
      method: "POST",
      body: { email }
    });
    showMessage("If the account needs verification, a new link has been sent.", "success");
  } catch (error) {
    showMessage(getSafeErrorMessage(error), "error");
  } finally {
    resendButton.disabled = false;
  }
});
