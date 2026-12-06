import { apiRequest, getSafeErrorMessage } from "./api.js";

const message = document.getElementById("message");
const requestForm = document.getElementById("resetForm");
const completeForm = document.getElementById("completeResetForm");
const token = new URLSearchParams(window.location.search).get("token");

function showMessage(text, kind) {
  message.textContent = text;
  message.className = `message ${kind}`;
}

if (token) {
  requestForm.hidden = true;
  completeForm.hidden = false;
  document.querySelector(".auth-card > p").textContent =
    "Choose a new password for your Safer Minds account.";
}

requestForm.addEventListener("submit", async event => {
  event.preventDefault();
  const button = requestForm.querySelector("button");
  button.disabled = true;
  button.textContent = "Sending...";
  try {
    await apiRequest("/auth/password-reset/request", {
      method: "POST",
      body: { email: document.getElementById("email").value.trim() }
    });
    showMessage(
      "If an account exists for that email, a password reset link has been sent.",
      "success"
    );
  } catch (error) {
    showMessage(getSafeErrorMessage(error), "error");
  } finally {
    button.disabled = false;
    button.textContent = "Send reset link";
  }
});

completeForm.addEventListener("submit", async event => {
  event.preventDefault();
  const password = document.getElementById("newPassword").value;
  const confirmation = document.getElementById("confirmNewPassword").value;
  if (password.length < 12) {
    showMessage("Choose a password with at least 12 characters.", "error");
    return;
  }
  if (password !== confirmation) {
    showMessage("The passwords do not match.", "error");
    return;
  }

  const button = completeForm.querySelector("button");
  button.disabled = true;
  button.textContent = "Updating...";
  try {
    await apiRequest("/auth/password-reset/complete", {
      method: "POST",
      body: { token, password }
    });
    showMessage("Your password has been updated. You can now sign in.", "success");
    completeForm.hidden = true;
    window.history.replaceState({}, "", window.location.pathname);
  } catch (error) {
    showMessage(getSafeErrorMessage(error), "error");
  } finally {
    button.disabled = false;
    button.textContent = "Set new password";
  }
});
