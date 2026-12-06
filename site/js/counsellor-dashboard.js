import { getSafeErrorMessage } from "./api.js";
import { requireAuthRole } from "./auth-guard.js";
import { initializeDashboard } from "./dashboard-common.js";

requireAuthRole("counsellor")
  .then(initializeDashboard)
  .catch(error => {
    console.error("Could not initialize the counsellor dashboard.", error);
    window.alert(getSafeErrorMessage(error));
  });
