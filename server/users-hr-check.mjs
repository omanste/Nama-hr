/* Users & permissions › Check against HR · مطابقة مع الموظفين (system admin only).
 * An account has no name or number of its own: it shows the name and number of the HR › Employees profile it is linked
 * to. So it shows the wrong person only when it is linked to a profile that is not the person's current one (one who has
 * left, or a second record of the same person), or to none. The check lists, read-only:
 *  - fix: linked to a profile that is not current, or to one of two records of the same person, and exactly one current
 *    profile is clearly the same person (the same name in Arabic or English, or the login equal to its number), with no
 *    account of its own → "Apply" links the account to that profile (only users.employee_id changes);
 *  - unmatched: no profile linked, no clear match, two possible matches, or the match already has an account — listed only;
 *  - loginDiffers: the login looks like a staff number that isn't the person's HR number — listed only (logins are never
 *    changed here).
 * "Apply" takes a full HR backup first, changes only the accounts the admin saw in the list (and still in it), logs each
 * change, and checks that nothing else about any account changed. */
import { tx } from "./db.mjs";
import { send, readJson, HttpError } from "./http.mjs";
import { audit } from "./audit.mjs";
import { normEmpNo } from "./employees.mjs";
import { nameTokens } from "./orgchart.mjs";
import { backupBeforeChange } from "./hrbackup.mjs";

const CURRENT = ["active", "on_leave"];
const key = (s) => nameTokens(s).join(" ");
const pick = (e) => (e ? { id: e.id, emp_no: e.emp_no, name_ar: e.name_ar, name_en: e.name_en, status: e.status } : null);

export function hrCheck(db) {
  const emps = db.prepare("SELECT id, emp_no, name_ar, name_en, status FROM employees").all();
  const byId = new Map(emps.map((e) => [e.id, e]));
  const current = emps.filter((e) => CURRENT.includes(e.status));
  const users = db.prepare("SELECT id, username, role, active, employee_id FROM users ORDER BY username").all();
  const owner = new Map(users.filter((u) => u.employee_id).map((u) => [u.employee_id, u.id]));
  const sameName = (a, b) => (key(a.name_ar) && key(a.name_ar) === key(b.name_ar)) || (key(a.name_en) && key(a.name_en) === key(b.name_en));
  const fix = [], unmatched = [], loginDiffers = [];
  for (const u of users) {
    const L = u.employee_id ? byId.get(u.employee_id) : null;
    const login = normEmpNo(u.username), loginIsNo = /^NAMA-\d{3,}$/.test(login);
    const row = (extra) => ({ id: u.id, username: u.username, role: u.role, active: !!u.active, account: pick(L), ...extra });
    if (!L) {
      const hit = loginIsNo ? current.find((e) => e.emp_no.toUpperCase() === login) : null;
      unmatched.push(row({ hr: pick(hit), reason: "no_profile" }));
      continue;
    }
    // other current records of the same person (the same name); the login, when it is one of their numbers, only says
    // which of them is right — it never points to someone with another name
    const others = current.filter((e) => e.id !== L.id && sameName(e, L));
    const isCurrent = CURRENT.includes(L.status);
    if (isCurrent && !others.length) {
      if (loginIsNo && login !== L.emp_no.toUpperCase()) loginDiffers.push(row({ hr: pick(L), reason: "login" }));
      continue;
    }
    if (!others.length) { unmatched.push(row({ hr: null, reason: "no_match" })); continue; }
    const byLogin = loginIsNo ? others.filter((e) => e.emp_no.toUpperCase() === login) : [];
    if (isCurrent && loginIsNo && login === L.emp_no.toUpperCase()) continue; // the login confirms the profile it is on
    const chosen = byLogin.length === 1 ? byLogin[0] : !isCurrent && others.length === 1 ? others[0] : null;
    if (!chosen) { unmatched.push(row({ hr: null, candidates: [L, ...others].map(pick), reason: "ambiguous" })); continue; }
    others.splice(0, others.length, chosen);
    const target = others[0];
    if (owner.has(target.id) && owner.get(target.id) !== u.id) { unmatched.push(row({ hr: pick(target), reason: "has_account" })); continue; }
    fix.push(row({ hr: pick(target), reason: isCurrent ? "duplicate" : "left_profile" }));
  }
  return { fix, unmatched, loginDiffers, accounts: users.length };
}

export function registerUsersHrCheck(api, ctx) {
  const { db } = ctx;
  const admin = (sess) => { if (sess.user.role !== "admin") throw new HttpError(403, "forbidden", "You do not have permission for this"); };
  api.get("/api/users/hr-check", (req, res) => { admin(req.sess); send(req, res, 200, hrCheck(db)); });
  api.post("/api/users/hr-check/apply", async (req, res) => {
    admin(req.sess);
    const ids = new Set(((await readJson(req)).ids || []).map(Number));
    const todo = hrCheck(db).fix.filter((r) => ids.has(r.id));
    if (!todo.length) throw new HttpError(400, "nothing", "Nothing to correct — check again");
    const backup = backupBeforeChange(ctx, req.sess.user.id, `${req.sess.user.username} (before matching accounts to HR)`);
    // everything about every account except the profile link, before and after
    const snap = () => db.prepare("SELECT * FROM users ORDER BY id").all().map(({ employee_id, ...rest }) => JSON.stringify(rest)).join("\n");
    const before = snap();
    tx(db, () => {
      for (const r of todo) {
        db.prepare("UPDATE users SET employee_id=? WHERE id=?").run(r.hr.id, r.id);
        audit(db, req.sess.user.id, "user.relink_to_hr", "user", r.id,
          { employee_id: r.account.id, emp_no: r.account.emp_no, name_ar: r.account.name_ar, name_en: r.account.name_en },
          { employee_id: r.hr.id, emp_no: r.hr.emp_no, name_ar: r.hr.name_ar, name_en: r.hr.name_en, reason: "Matched to HR › Employees" });
      }
    });
    send(req, res, 200, { applied: todo.map((r) => ({ id: r.id, username: r.username, from: r.account, to: r.hr })), backup, nothingElseChanged: snap() === before });
  });
}
