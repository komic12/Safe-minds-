import { ApiError, getCurrentUser } from "./api.js";

document.documentElement.style.visibility = "hidden";

const dashboardPages = {
  student: "/dashboard",
  counsellor: "/counsellor-dashboard",
  admin: "/admin-dashboard"
};

function redirect(destination) {
  window.location.replace(destination);
  return new Promise(() => {});
}

export async function requireAuthRole(expectedRole = null) {
  try {
    const page = window.location.pathname.replace(/\/+$/, "") || "/";

    const roleForPage = {
      "/dashboard": "student",
      "/counsellor-dashboard": "counsellor",
      "/admin-dashboard": "admin"
    }[page];

    const requiredRole = expectedRole || roleForPage;

    if (!requiredRole || !dashboardPages[requiredRole]) {
      throw new Error("Unknown dashboard or invalid role.");
    }

    const user = await getCurrentUser();

    if (user.role !== requiredRole) {
      const destination = dashboardPages[user.role];

      if (destination) return redirect(destination);

      return redirect("/login?error=role-not-authorized");
    }

    document.documentElement.style.visibility = "visible";

    document.dispatchEvent(new CustomEvent("safer-minds-authenticated", {
      detail: { user, role: user.role }
    }));

    return { user, role: user.role };

  } catch (error) {
    console.error("Authentication error:", error);

    const query = error instanceof ApiError && error.status < 500
      ? "/login"
      : "/login?error=service-unavailable";

    return redirect(query);
  }
}
