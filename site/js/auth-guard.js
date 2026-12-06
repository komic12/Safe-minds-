import { ApiError, getCurrentUser } from "./api.js";

document.documentElement.style.visibility = "hidden";

const dashboardPages = {
  student: "dashboard.html",
  counsellor: "counsellor-dashboard.html",
  admin: "admin-dashboard.html"
};

function redirect(destination) {
  window.location.replace(destination);
  return new Promise(() => {});
}

export async function requireAuthRole(expectedRole = null) {
  try {
    const page = window.location.pathname.split("/").pop();
    const roleForPage = {
      "dashboard.html": "student",
      "counsellor-dashboard.html": "counsellor",
      "admin-dashboard.html": "admin"
    }[page];
    const requiredRole = expectedRole || roleForPage;
    if (!requiredRole || !dashboardPages[requiredRole]) {
      throw new Error("Unknown dashboard or invalid role.");
    }

    const user = await getCurrentUser();
    if (!user.emailVerified) {
      return redirect("login.html?error=email-not-verified");
    }
    if (user.role !== requiredRole) {
      const destination = dashboardPages[user.role];
      if (destination) return redirect(destination);
      return redirect("login.html?error=role-not-authorized");
    }

    document.documentElement.style.visibility = "visible";
    document.dispatchEvent(new CustomEvent("safer-minds-authenticated", {
      detail: { user, role: user.role }
    }));
    return { user, role: user.role };
  } catch (error) {
    const query = error instanceof ApiError && error.status < 500
      ? "login.html"
      : "login.html?error=service-unavailable";
    return redirect(query);
  }
}
