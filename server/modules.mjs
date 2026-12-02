/* Feature modules register their API routes here. New phases (attendance, KPIs, payroll) add a line. */
import { registerAuth } from "./auth.mjs";
import { registerEmployees } from "./employees.mjs";
import { registerFiles } from "./files.mjs";
import { registerAdmin } from "./admin.mjs";
import { registerNotifications } from "./notify.mjs";
import { registerPush } from "./push.mjs";
import { registerRequests } from "./requests.mjs";
import { registerJobs, registerCapReviews } from "./jobs.mjs";
import { registerImport } from "./importer.mjs";
import { registerAudit } from "./audit.mjs";
import { registerPermissionReports } from "./permissions.mjs";
import { registerVoice } from "./voice.mjs";
import { registerCalendar } from "./calendar.mjs";
import { registerAttendance } from "./attendance.mjs";
import { registerBackup } from "./backup.mjs";
import { registerHrBackup } from "./hrbackup.mjs";
import { registerUsersHrCheck } from "./users-hr-check.mjs";
import { registerProfileChanges } from "./profile-changes.mjs";

import { registerCheckin } from "./checkin.mjs";
import { registerOvertime } from "./overtime.mjs";
import { registerWebauthn } from "./webauthn.mjs";
import { registerOrgChart } from "./orgchart.mjs";
import { registerRequestsLog } from "./requests-log.mjs";
import { registerPantry } from "./pantry.mjs";
import { registerGuides } from "./guides.mjs";
import { registerAi } from "./ai.mjs";
import { registerWhatsapp } from "./whatsapp.mjs";
export async function registerModules(api, ctx) {
  registerAuth(api, ctx);
  registerEmployees(api, ctx);
  registerFiles(api, ctx);
  registerAdmin(api, ctx);
  registerNotifications(api, ctx);
  registerPush(api, ctx);
  registerRequestsLog(api, ctx); // before the requests: /api/requests/log etc. must not be read as /api/requests/:id
  registerRequests(api, ctx);
  registerJobs(api, ctx);
  registerCapReviews(api, ctx);
  registerImport(api, ctx);
  registerAudit(api, ctx);
  registerPermissionReports(api, ctx);
  registerVoice(api, ctx);
  registerCalendar(api, ctx);
  registerAttendance(api, ctx);
  registerCheckin(api, ctx);
  registerOvertime(api, ctx);
  registerOrgChart(api, ctx);
  registerPantry(api, ctx);
  registerGuides(api, ctx);
  registerAi(api, ctx);
  registerWhatsapp(api, ctx);
  registerWebauthn(api, ctx);
  registerBackup(api, ctx);
  registerHrBackup(api, ctx);
  registerUsersHrCheck(api, ctx);
  registerProfileChanges(api, ctx);
}
