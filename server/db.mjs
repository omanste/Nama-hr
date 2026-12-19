/* Database: one SQLite file (/data/hr.db) with numbered migrations.
 * Balances live in leave_ledger as integer minutes (1 day = 480). Only HR / Admin may correct a hand-entered row (opening,
 * adjustment, yearly credit, cap exception) — kept with who, when, why and the first value, and audited. */
import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";

const MIGRATIONS = [
  `CREATE TABLE users(
     id INTEGER PRIMARY KEY, username TEXT NOT NULL UNIQUE COLLATE NOCASE, employee_id INTEGER REFERENCES employees(id),
     role TEXT NOT NULL DEFAULT 'staff' CHECK(role IN ('staff','hr','accounts','ceo','admin')),
     auth_provider TEXT NOT NULL DEFAULT 'local', external_id TEXT,
     pw_hash TEXT, pw_salt TEXT, pw_iter INTEGER, must_change INTEGER NOT NULL DEFAULT 1,
     active INTEGER NOT NULL DEFAULT 1, lang TEXT NOT NULL DEFAULT 'ar',
     created_at TEXT NOT NULL, last_login_at TEXT);
   CREATE TABLE sessions(token TEXT PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
     created_at INTEGER NOT NULL, last_seen_at INTEGER NOT NULL, ip TEXT, ua TEXT);
   CREATE TABLE departments(id INTEGER PRIMARY KEY, name_ar TEXT NOT NULL, name_en TEXT NOT NULL DEFAULT '',
     approver_employee_id INTEGER REFERENCES employees(id), active INTEGER NOT NULL DEFAULT 1);
   CREATE TABLE employees(
     id INTEGER PRIMARY KEY, emp_no TEXT NOT NULL UNIQUE COLLATE NOCASE, name_ar TEXT NOT NULL DEFAULT '', name_en TEXT NOT NULL DEFAULT '',
     photo_file_id INTEGER, civil_id TEXT, civil_id_expiry TEXT, nationality TEXT, dob TEXT, mobile TEXT, email TEXT, address TEXT,
     emergency_name TEXT, emergency_relation TEXT, emergency_phone TEXT,
     department_id INTEGER REFERENCES departments(id), job_title TEXT, manager_employee_id INTEGER REFERENCES employees(id),
     join_date TEXT, contract_type TEXT, contract_end TEXT,
     status TEXT NOT NULL DEFAULT 'active' CHECK(status IN ('active','on_leave','resigned','terminated')),
     created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
   CREATE TABLE files(id INTEGER PRIMARY KEY, employee_id INTEGER REFERENCES employees(id), request_id INTEGER,
     kind TEXT NOT NULL DEFAULT 'doc', doc_type TEXT, name TEXT, mime TEXT, size INTEGER, expiry TEXT, note TEXT,
     uploaded_by INTEGER, uploaded_at TEXT NOT NULL);
   CREATE TABLE leave_requests(
     id INTEGER PRIMARY KEY, employee_id INTEGER NOT NULL REFERENCES employees(id), type TEXT NOT NULL,
     start_date TEXT NOT NULL, end_date TEXT NOT NULL, early_time TEXT, minutes INTEGER NOT NULL, reason TEXT,
     status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','approved','rejected','cancelled')),
     approver_user_id INTEGER REFERENCES users(id), route_reason TEXT,
     decided_by INTEGER, decided_at TEXT, decision_comment TEXT, created_by INTEGER, created_at TEXT NOT NULL);
   CREATE INDEX lr_emp ON leave_requests(employee_id, status);
   CREATE INDEX lr_appr ON leave_requests(approver_user_id, status);
   CREATE TABLE request_events(id INTEGER PRIMARY KEY, request_id INTEGER NOT NULL REFERENCES leave_requests(id),
     action TEXT NOT NULL, actor_user_id INTEGER, at TEXT NOT NULL, comment TEXT);
   CREATE TABLE leave_ledger(id INTEGER PRIMARY KEY, employee_id INTEGER NOT NULL REFERENCES employees(id),
     kind TEXT NOT NULL, minutes INTEGER NOT NULL, leave_year_start TEXT, effective_date TEXT NOT NULL, request_id INTEGER,
     note TEXT, created_by INTEGER, created_at TEXT NOT NULL);
   CREATE INDEX ll_emp ON leave_ledger(employee_id);
   CREATE TABLE notifications(id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id), title_ar TEXT, title_en TEXT,
     body_ar TEXT, body_en TEXT, link TEXT, read_at TEXT, created_at TEXT NOT NULL);
   CREATE INDEX nt_user ON notifications(user_id, read_at);
   CREATE TABLE settings(key TEXT PRIMARY KEY, value TEXT NOT NULL);
   CREATE TABLE audit_log(id INTEGER PRIMARY KEY, at TEXT NOT NULL, actor_user_id INTEGER, action TEXT NOT NULL,
     entity TEXT, entity_id TEXT, before TEXT, after TEXT);`,
  // 2: qualifications (from the staff questionnaire)
  `ALTER TABLE employees ADD COLUMN education TEXT; ALTER TABLE employees ADD COLUMN specialization TEXT;
   ALTER TABLE employees ADD COLUMN experience TEXT; ALTER TABLE employees ADD COLUMN languages TEXT;
   ALTER TABLE employees ADD COLUMN skills TEXT; ALTER TABLE employees ADD COLUMN certifications TEXT;
   ALTER TABLE employees ADD COLUMN main_tasks TEXT;`,
  // 3: Oman Labour Law — gender (maternity/paternity/child care), statutory leave details, HR review of balances over the cap
  `ALTER TABLE employees ADD COLUMN gender TEXT;
   ALTER TABLE leave_requests ADD COLUMN relation TEXT; ALTER TABLE leave_requests ADD COLUMN event_date TEXT;
   CREATE TABLE cap_reviews(id INTEGER PRIMARY KEY, employee_id INTEGER NOT NULL REFERENCES employees(id), year_start TEXT NOT NULL,
     excess INTEGER NOT NULL, status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','forfeited','kept')),
     reason TEXT, decided_by INTEGER, decided_at TEXT, created_at TEXT NOT NULL, UNIQUE(employee_id, year_start));`,
  // 4: holiday work compensated as a day off ("leave") or payment ("pay") — the employee chooses
  `ALTER TABLE leave_requests ADD COLUMN comp_choice TEXT;`,
  // 5: an approver names a deputy for a period (e.g. while on leave)
  `CREATE TABLE approver_cover(id INTEGER PRIMARY KEY, approver_user_id INTEGER NOT NULL REFERENCES users(id), deputy_user_id INTEGER NOT NULL REFERENCES users(id),
     start_date TEXT NOT NULL, end_date TEXT NOT NULL, created_by INTEGER, created_at TEXT NOT NULL);`,
  // 6: cover created with an approver's own leave request (removed if that request is cancelled or rejected)
  `ALTER TABLE approver_cover ADD COLUMN request_id INTEGER;`,
  // 7: the consent document behind a cash payment (each consent pays out once)
  `ALTER TABLE leave_ledger ADD COLUMN file_id INTEGER;`,
  // 8: what was read from an ID/passport photo (suggestions; a person confirms before the profile changes)
  `ALTER TABLE files ADD COLUMN extracted TEXT;`,
  // 9: permissions — a personal break has a from and a to time (early_time holds the first, end_time the second)
  `ALTER TABLE leave_requests ADD COLUMN end_time TEXT;`,
  // 10: Staff Voice — suggestions, questions, complaints and notes to a manager, HR or the CEO, with replies
  `CREATE TABLE voice_messages(id INTEGER PRIMARY KEY, employee_id INTEGER REFERENCES employees(id), user_id INTEGER NOT NULL REFERENCES users(id),
     category TEXT NOT NULL CHECK(category IN ('suggestion','question','complaint','note','other')), subject TEXT NOT NULL, body TEXT NOT NULL,
     to_kind TEXT NOT NULL CHECK(to_kind IN ('manager','hr','ceo')), to_user_id INTEGER REFERENCES users(id),
     status TEXT NOT NULL DEFAULT 'new' CHECK(status IN ('new','in_review','answered','closed')), created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
   CREATE INDEX vm_user ON voice_messages(user_id); CREATE INDEX vm_to ON voice_messages(to_kind, to_user_id, status);
   CREATE TABLE voice_replies(id INTEGER PRIMARY KEY, message_id INTEGER NOT NULL REFERENCES voice_messages(id), user_id INTEGER NOT NULL REFERENCES users(id), body TEXT NOT NULL, created_at TEXT NOT NULL);
   ALTER TABLE files ADD COLUMN voice_id INTEGER;`,
  // 11: Staff Voice goes to a person (employee), so a manager without a login yet still receives it at first sign-in
  `ALTER TABLE voice_messages ADD COLUMN to_employee_id INTEGER REFERENCES employees(id);
   UPDATE voice_messages SET to_employee_id=(SELECT employee_id FROM users WHERE users.id=voice_messages.to_user_id) WHERE to_user_id IS NOT NULL;`,
  // 12: a "manager" role, and a "disabled" staff status (no access, kept on record). SQLite can't change a CHECK in place,
  // so both tables are rebuilt from their own current definition with only the CHECK widened.
  (db) => {
    rebuildWithCheck(db, "users", "CHECK(role IN ('staff','hr','accounts','ceo','admin'))", "CHECK(role IN ('staff','manager','hr','accounts','ceo','admin'))");
    rebuildWithCheck(db, "employees", "CHECK(status IN ('active','on_leave','resigned','terminated'))", "CHECK(status IN ('active','on_leave','resigned','terminated','disabled'))");
  },
  // 13: company calendar — days when leave can't be booked, and company occasions (official holidays stay in settings)
  `CREATE TABLE calendar_events(id INTEGER PRIMARY KEY, kind TEXT NOT NULL CHECK(kind IN ('blocked','event')), start_date TEXT NOT NULL, end_date TEXT NOT NULL,
     name TEXT NOT NULL, created_by INTEGER, created_at TEXT NOT NULL);
   CREATE INDEX ce_dates ON calendar_events(start_date, end_date);`,
  // 14: Admin can hide a Staff Voice message (then only Admin sees it)
  `ALTER TABLE voice_messages ADD COLUMN hidden INTEGER NOT NULL DEFAULT 0;`,
  // 15: attendance (policy 007/2026) — each person's shift; the fingerprint machine's punches and which number is whom;
  // HR's classification of a permission or confirmation of a correction; details of an external task; the monthly sheet review
  `ALTER TABLE employees ADD COLUMN shift INTEGER NOT NULL DEFAULT 2;
   ALTER TABLE leave_requests ADD COLUMN hr_class TEXT; ALTER TABLE leave_requests ADD COLUMN hr_by INTEGER;
   ALTER TABLE leave_requests ADD COLUMN hr_at TEXT; ALTER TABLE leave_requests ADD COLUMN details TEXT;
   CREATE TABLE att_uploads(id INTEGER PRIMARY KEY, name TEXT, rows INTEGER NOT NULL, added INTEGER NOT NULL, from_date TEXT, to_date TEXT,
     uploaded_by INTEGER, uploaded_at TEXT NOT NULL);
   CREATE TABLE att_devices(machine_no TEXT PRIMARY KEY, machine_name TEXT, employee_id INTEGER REFERENCES employees(id),
     ignored INTEGER NOT NULL DEFAULT 0, first_date TEXT, last_date TEXT, updated_at TEXT);
   CREATE TABLE att_punches(id INTEGER PRIMARY KEY, machine_no TEXT NOT NULL, at TEXT NOT NULL, upload_id INTEGER, UNIQUE(machine_no, at));
   CREATE INDEX ap_at ON att_punches(at);
   CREATE TABLE att_reviews(id INTEGER PRIMARY KEY, employee_id INTEGER NOT NULL REFERENCES employees(id), month TEXT NOT NULL,
     user_id INTEGER, note TEXT, at TEXT NOT NULL, UNIQUE(employee_id, month));
   INSERT OR IGNORE INTO settings(key,value) VALUES('attendance_start', '"' || date('now') || '"');`,
  // 16: HR can stop one person choosing their own shift (the company-wide switch is the "shift_self_select" setting)
  `ALTER TABLE employees ADD COLUMN shift_locked INTEGER NOT NULL DEFAULT 0;`,
  // 17: personal e-mail and phone, bank details for salary transfer, and the changes staff make to their own profile
  // (saved at once, then HR/Admin confirm or undo them — before and after are kept)
  `ALTER TABLE employees ADD COLUMN personal_email TEXT; ALTER TABLE employees ADD COLUMN personal_phone TEXT;
   ALTER TABLE employees ADD COLUMN bank_name TEXT; ALTER TABLE employees ADD COLUMN bank_account TEXT; ALTER TABLE employees ADD COLUMN bank_iban TEXT;
   CREATE TABLE profile_changes(id INTEGER PRIMARY KEY, employee_id INTEGER NOT NULL REFERENCES employees(id), user_id INTEGER, source TEXT NOT NULL,
     changes TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','confirmed','reverted')),
     decided_by INTEGER, decided_at TEXT, note TEXT, created_at TEXT NOT NULL);
   CREATE INDEX pc_status ON profile_changes(status, employee_id);`,
  // 18: addresses — permanent (a wilayat of Oman) and current (an area of Muscat); "address" keeps the street details
  `ALTER TABLE employees ADD COLUMN perm_wilayat TEXT; ALTER TABLE employees ADD COLUMN current_area TEXT;`,
  // 19: passport number and expiry, visa expiry on the profile (filled from the uploaded documents)
  `ALTER TABLE employees ADD COLUMN passport_no TEXT; ALTER TABLE employees ADD COLUMN passport_expiry TEXT; ALTER TABLE employees ADD COLUMN visa_expiry TEXT;`,
  // 20: national and religious occasions on the company calendar (Oman's, importable each year)
  (db) => rebuildWithCheck(db, "calendar_events", "CHECK(kind IN ('blocked','event'))", "CHECK(kind IN ('blocked','event','national','religious'))"),
  // 21: staff add their own events: personal (only they see it) or shared with all staff
  `ALTER TABLE calendar_events ADD COLUMN visibility TEXT NOT NULL DEFAULT 'company';`,
  // 22: a renewed ID, passport or visa: the old copy is archived (HR/Admin still see it; the person sees only the new one)
  `ALTER TABLE files ADD COLUMN archived_at TEXT; ALTER TABLE files ADD COLUMN replaced_by INTEGER;`,
  // 23: the Chairman: sees everything, approves the CEO and any request; no leave of his own
  (db) => rebuildWithCheck(db, "users", "CHECK(role IN ('staff','manager','hr','accounts','ceo','admin'))", "CHECK(role IN ('staff','manager','hr','accounts','ceo','chairman','admin'))"),
  // 24: a request that needs the CEO's final approval after the manager's: who approved it first
  `ALTER TABLE leave_requests ADD COLUMN first_approved_by INTEGER; ALTER TABLE leave_requests ADD COLUMN first_approved_at TEXT;`,
  // 25: a read-only "consultant" login (ends with the contract), and Employee Voice messages to the Chairman
  (db) => {
    rebuildWithCheck(db, "users", "CHECK(role IN ('staff','manager','hr','accounts','ceo','chairman','admin'))", "CHECK(role IN ('staff','manager','hr','accounts','ceo','chairman','consultant','admin'))");
    rebuildWithCheck(db, "voice_messages", "CHECK(to_kind IN ('manager','hr','ceo'))", "CHECK(to_kind IN ('manager','hr','ceo','chairman'))");
  },
  // 26: a "Management" department in the list (top management and the people around them); the CEO approves it
  `INSERT INTO departments(name_ar,name_en,active) SELECT 'الإدارة','Management',1
     WHERE NOT EXISTS (SELECT 1 FROM departments WHERE lower(name_en)='management' OR name_ar IN ('الإدارة','الادارة'));`,
  // 27: the CEO, the Chairman and the consultant (whoever has those logins or is named in Settings) go into Management
  (db) => {
    const dept = db.prepare("SELECT id FROM departments WHERE lower(name_en)='management' OR name_ar='الإدارة' ORDER BY id LIMIT 1").get();
    if (!dept) return;
    const setting = (k) => { const r = db.prepare("SELECT value FROM settings WHERE key=?").get(k); try { return r ? JSON.parse(r.value) : null; } catch { return null; } };
    const ids = [setting("managers_approver_employee_id"), setting("chairman_employee_id"),
      ...db.prepare("SELECT employee_id FROM users WHERE role IN ('ceo','chairman','consultant') AND employee_id IS NOT NULL").all().map((u) => u.employee_id)].filter(Boolean);
    for (const id of new Set(ids.map(Number))) db.prepare("UPDATE employees SET department_id=? WHERE id=?").run(dept.id, id);
  },
  // 28: online check-in / check-out from the portal — the server's time, where (location, nearest work site) and who (a live photo)
  `CREATE TABLE att_checkins(id INTEGER PRIMARY KEY, employee_id INTEGER NOT NULL REFERENCES employees(id), kind TEXT NOT NULL CHECK(kind IN ('in','out')),
     at TEXT NOT NULL, lat REAL, lng REAL, accuracy_m REAL, site_id TEXT, outside INTEGER NOT NULL DEFAULT 0, reason TEXT, photo_file_id INTEGER,
     device_id TEXT, ip TEXT, user_agent TEXT, created_at TEXT NOT NULL);
   CREATE INDEX ac_emp_at ON att_checkins(employee_id, at);
   ALTER TABLE employees ADD COLUMN att_mode TEXT NOT NULL DEFAULT 'both' CHECK(att_mode IN ('machine','online','both'));
   ALTER TABLE users ADD COLUMN checkin_consent_at TEXT;`,
  // 29: a check-in outside the work sites waits for the manager's approval; the location of each sign-in (the session)
  `ALTER TABLE att_checkins ADD COLUMN approval TEXT CHECK(approval IN ('pending','approved','rejected'));
   ALTER TABLE att_checkins ADD COLUMN decided_by INTEGER; ALTER TABLE att_checkins ADD COLUMN decided_at TEXT; ALTER TABLE att_checkins ADD COLUMN decision_note TEXT;
   CREATE TABLE login_log(id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL, employee_id INTEGER, at TEXT NOT NULL, ip TEXT, user_agent TEXT,
     lat REAL, lng REAL, accuracy_m REAL, located_at TEXT);
   CREATE INDEX ll_emp_at ON login_log(employee_id, at);`,
  // 30: people who report straight to top management — their requests go to the CEO, the Chairman, or both (either one decides)
  `ALTER TABLE employees ADD COLUMN reports_to_top TEXT CHECK(reports_to_top IN ('ceo','chairman','both'));
   ALTER TABLE leave_requests ADD COLUMN alt_approver_user_id INTEGER REFERENCES users(id);`,
  // 31: reminders already sent (once a day each), and the devices that receive pop-up notifications (Web Push)
  `CREATE TABLE att_reminders(employee_id INTEGER NOT NULL, date TEXT NOT NULL, kind TEXT NOT NULL, sent_at TEXT NOT NULL, PRIMARY KEY(employee_id, date, kind));
   CREATE TABLE push_subs(id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, endpoint TEXT NOT NULL UNIQUE,
     p256dh TEXT NOT NULL, auth TEXT NOT NULL, lang TEXT NOT NULL DEFAULT 'ar', user_agent TEXT, created_at TEXT NOT NULL);
   CREATE INDEX ps_user ON push_subs(user_id);`,
  // 32: the document a profile change came from (an ID, passport or visa read on upload; a new photo), to compare when verifying
  `ALTER TABLE profile_changes ADD COLUMN file_id INTEGER;`,
  // 33: feedback on what the reader got from a document (values it got wrong, the right value, a comment), in one list
  `CREATE TABLE read_feedback(id INTEGER PRIMARY KEY, file_id INTEGER NOT NULL, employee_id INTEGER NOT NULL REFERENCES employees(id), user_id INTEGER NOT NULL,
     doc_type TEXT, items TEXT NOT NULL DEFAULT '[]', comment TEXT, status TEXT NOT NULL DEFAULT 'open' CHECK(status IN ('open','resolved')),
     resolved_by INTEGER, resolved_at TEXT, created_at TEXT NOT NULL);
   CREATE INDEX rf_status ON read_feedback(status, id);`,
  // 34: the same list also takes a mistake reported on any profile field (no document: file_id 0)
  `ALTER TABLE read_feedback ADD COLUMN source TEXT NOT NULL DEFAULT 'reading';`,
  // 35: Face ID / fingerprint at check-in (WebAuthn): each registered phone's public key; HR can exempt a person; a check-in
  //     confirmed that way is marked
  `CREATE TABLE webauthn_creds(id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, cred_id TEXT NOT NULL UNIQUE,
     public_key TEXT NOT NULL, counter INTEGER NOT NULL DEFAULT 0, transports TEXT, device_name TEXT, created_at TEXT NOT NULL, last_used_at TEXT);
   CREATE INDEX wc_user ON webauthn_creds(user_id);
   ALTER TABLE employees ADD COLUMN faceid_exempt INTEGER NOT NULL DEFAULT 0;
   ALTER TABLE att_checkins ADD COLUMN verified INTEGER NOT NULL DEFAULT 0;`,
  // 36: check-in verification (Admin): photo, Face ID / fingerprint and location, each on or off for the company and
  //     overridable per person; each check-in keeps which checks it passed, and a failed check flags it (allowed, then
  //     accepted or not by the manager)
  `ALTER TABLE employees ADD COLUMN verify_photo TEXT CHECK(verify_photo IN ('on','off'));
   ALTER TABLE employees ADD COLUMN verify_faceid TEXT CHECK(verify_faceid IN ('on','off'));
   ALTER TABLE employees ADD COLUMN verify_location TEXT CHECK(verify_location IN ('on','off'));
   UPDATE employees SET verify_faceid='off' WHERE faceid_exempt=1;
   ALTER TABLE att_checkins ADD COLUMN checks TEXT;
   ALTER TABLE att_checkins ADD COLUMN flags TEXT;
   ALTER TABLE att_checkins ADD COLUMN flag_status TEXT CHECK(flag_status IN ('open','accepted','rejected'));
   ALTER TABLE att_checkins ADD COLUMN flag_by INTEGER; ALTER TABLE att_checkins ADD COLUMN flag_at TEXT; ALTER TABLE att_checkins ADD COLUMN flag_note TEXT;
   CREATE INDEX ac_flag ON att_checkins(flag_status);`,
  // 37: staff IDs in one format — NAMA- and three digits (NAMA-07 → NAMA-007), wherever that number isn't already taken;
  //     each change is in the activity log
  (db) => { formatEmpNos(db); },
  // 38: HR backups and restores (Admin): who, when, which environment, type, sections, counts, and the file kept
  `CREATE TABLE hr_backups(id INTEGER PRIMARY KEY, kind TEXT NOT NULL CHECK(kind IN ('backup','restore','auto')), type TEXT NOT NULL,
     sections TEXT, counts TEXT, env TEXT, file TEXT, by_user_id INTEGER, at TEXT NOT NULL);`,
  // 39: the three shifts (5 Flexible, 6 10–5, 7 10–6) replace the older four: each person's shift from a date (a change
  //     applies from the next day); everyone moves to Flexible from today, their older shift stays for the days before
  (db) => {
    db.exec(`CREATE TABLE shift_history(id INTEGER PRIMARY KEY, employee_id INTEGER NOT NULL REFERENCES employees(id) ON DELETE CASCADE, shift INTEGER NOT NULL,
      from_date TEXT NOT NULL, changed_by INTEGER, changed_at TEXT NOT NULL); CREATE INDEX sh_emp ON shift_history(employee_id, from_date);`);
    const today = new Date(Date.now() + 4 * 3600e3).toISOString().slice(0, 10), now = new Date().toISOString(); // Muscat date
    const ins = db.prepare("INSERT INTO shift_history(employee_id,shift,from_date,changed_by,changed_at) VALUES(?,?,?,NULL,?)");
    for (const e of db.prepare("SELECT id, shift FROM employees").all()) {
      ins.run(e.id, e.shift, "0001-01-01", now);
      if (e.shift !== 5) { ins.run(e.id, 5, today, now); db.prepare("UPDATE employees SET shift=5 WHERE id=?").run(e.id); }
    }
    if (db.prepare("SELECT count(*) n FROM employees").get().n)
      db.prepare("INSERT INTO audit_log(at,actor_user_id,action,entity,entity_id,before,after) VALUES(?,?,?,?,?,?,?)").run(now, null, "shifts.replace", "settings", null,
        JSON.stringify({ shifts: [1, 2, 3, 4] }), JSON.stringify({ shifts: [5, 6, 7], everyone: "Flexible (5)", from: today }));
  },
  // 40: the staff status — the last working day of someone who resigned or was terminated, and whether "On leave" was set
  //     by the system (it then goes back to Active when the leave ends); a record whose login was switched off is Inactive
  (db) => {
    db.exec("ALTER TABLE employees ADD COLUMN last_working_day TEXT; ALTER TABLE employees ADD COLUMN status_auto INTEGER NOT NULL DEFAULT 0;");
    const off = db.prepare(`SELECT e.id FROM employees e WHERE e.status='active' AND EXISTS(SELECT 1 FROM users u WHERE u.employee_id=e.id AND u.active=0)
      AND NOT EXISTS(SELECT 1 FROM users u WHERE u.employee_id=e.id AND u.active=1)`).all();
    const now = new Date().toISOString();
    for (const e of off) {
      db.prepare("UPDATE employees SET status='disabled' WHERE id=?").run(e.id);
      db.prepare("INSERT INTO audit_log(at,actor_user_id,action,entity,entity_id,before,after) VALUES(?,?,?,?,?,?,?)").run(now, null, "employee.status", "employee", String(e.id), JSON.stringify({ status: "active" }), JSON.stringify({ status: "disabled", reason: "login switched off" }));
    }
  },
  // 41: HR system updates — every change to the HR portal (from the HR changelog shipped with each deploy, or added by
  //     Admin), the environments it reached and when, and each deploy
  `CREATE TABLE hr_updates(id INTEGER PRIMARY KEY, key TEXT NOT NULL UNIQUE, day TEXT NOT NULL, area TEXT NOT NULL, type TEXT NOT NULL,
     title_en TEXT NOT NULL DEFAULT '', title_ar TEXT NOT NULL DEFAULT '', desc_en TEXT NOT NULL DEFAULT '', desc_ar TEXT NOT NULL DEFAULT '',
     commit_sha TEXT, source TEXT NOT NULL DEFAULT 'file' CHECK(source IN ('file','manual')), hidden INTEGER NOT NULL DEFAULT 0,
     edited_by INTEGER, edited_at TEXT, created_at TEXT NOT NULL);
   CREATE TABLE hr_update_envs(update_id INTEGER NOT NULL REFERENCES hr_updates(id) ON DELETE CASCADE, env TEXT NOT NULL, at TEXT NOT NULL,
     version TEXT, by TEXT, PRIMARY KEY(update_id, env));
   CREATE TABLE hr_deploys(id INTEGER PRIMARY KEY, env TEXT NOT NULL, at TEXT NOT NULL, version TEXT, by TEXT, entries INTEGER NOT NULL DEFAULT 0);`,
  // 42: every punch says where it came from — "fingerprint" (the device's uploads) or "online" (the portal's check-in);
  //     an older check-in that carries nothing of the portal (no location, photo, device, checks) is left untagged and
  //     listed for HR (Attendance report › punch sources), never guessed
  (db) => {
    db.exec("ALTER TABLE att_punches ADD COLUMN source TEXT NOT NULL DEFAULT 'fingerprint'; ALTER TABLE att_checkins ADD COLUMN source TEXT DEFAULT 'online';");
    db.exec(`UPDATE att_checkins SET source=NULL WHERE lat IS NULL AND photo_file_id IS NULL AND device_id IS NULL AND ip IS NULL AND user_agent IS NULL AND checks IS NULL`);
  },
  // 43: degrees and courses as lists with the year each was obtained (the profile shows how many years ago)
  "ALTER TABLE employees ADD COLUMN degrees TEXT; ALTER TABLE employees ADD COLUMN courses TEXT;",
  // 44: experience before Nama, in months (the time at Nama comes from the join date)
  "ALTER TABLE employees ADD COLUMN prior_exp_months INTEGER;",
  // 45: the organization chart — built from the profiles (department, direct manager); each person's place in their
  //     department and "removed from the chart"; a department's place (the manager it sits under, its head); extra
  //     "reports to" people for shared roles (node "e:<employee id>" or "x:<external id>"); External / advisor entries
  //     that have no staff profile
  `ALTER TABLE employees ADD COLUMN chart_order INTEGER;
   ALTER TABLE employees ADD COLUMN chart_hidden INTEGER NOT NULL DEFAULT 0;
   ALTER TABLE departments ADD COLUMN parent_employee_id INTEGER REFERENCES employees(id);
   ALTER TABLE departments ADD COLUMN head_employee_id INTEGER REFERENCES employees(id);
   ALTER TABLE departments ADD COLUMN chart_order INTEGER;
   CREATE TABLE org_externals(id INTEGER PRIMARY KEY, name_ar TEXT NOT NULL DEFAULT '', name_en TEXT NOT NULL DEFAULT '',
     title_ar TEXT NOT NULL DEFAULT '', title_en TEXT NOT NULL DEFAULT '', department_id INTEGER REFERENCES departments(id),
     chart_order INTEGER, active INTEGER NOT NULL DEFAULT 1, created_at TEXT NOT NULL, created_by INTEGER);
   CREATE TABLE org_links(node TEXT NOT NULL, manager_employee_id INTEGER NOT NULL REFERENCES employees(id), PRIMARY KEY(node, manager_employee_id));`,
  // 46: the organization chart's change log — each "Save" of the chart: who, when, and every change (names, old → new)
  "CREATE TABLE org_saves(id INTEGER PRIMARY KEY, at TEXT NOT NULL, user_id INTEGER, count INTEGER NOT NULL DEFAULT 0, changes TEXT NOT NULL);",
  // 47: a request can be returned to the employee to correct and send again ("Returned"), besides approved / rejected
  (db) => {
    rebuildWithCheck(db, "leave_requests", "CHECK(status IN ('pending','approved','rejected','cancelled'))", "CHECK(status IN ('pending','approved','rejected','cancelled','returned'))");
    db.exec("CREATE INDEX IF NOT EXISTS lr_status ON leave_requests(status, created_at)");
  },
  // 48: the pantry — a new role (the office boy), the menu (pictures, types, sugar / milk), staff orders and their items,
  //     each step's time and who took it, "not available" with a reason, the 1–5 rating; where a person's orders go
  (db) => {
    rebuildWithCheck(db, "users", "CHECK(role IN ('staff','manager','hr','accounts','ceo','chairman','consultant','admin'))", "CHECK(role IN ('staff','manager','hr','accounts','ceo','chairman','consultant','pantry','admin'))");
    db.exec(`ALTER TABLE employees ADD COLUMN pantry_place TEXT;
      CREATE TABLE pantry_items(id INTEGER PRIMARY KEY, name_ar TEXT NOT NULL DEFAULT '', name_en TEXT NOT NULL DEFAULT '', icon TEXT, photo_file_id INTEGER,
        kind TEXT NOT NULL DEFAULT 'drink' CHECK(kind IN ('drink','food','task')), types TEXT, sugar INTEGER NOT NULL DEFAULT 0, milk INTEGER NOT NULL DEFAULT 0,
        sort INTEGER NOT NULL DEFAULT 0, active INTEGER NOT NULL DEFAULT 1, created_at TEXT NOT NULL);
      CREATE TABLE pantry_orders(id INTEGER PRIMARY KEY, employee_id INTEGER NOT NULL REFERENCES employees(id), user_id INTEGER, place TEXT, note TEXT,
        for_meeting INTEGER NOT NULL DEFAULT 0, guests INTEGER,
        status TEXT NOT NULL DEFAULT 'new' CHECK(status IN ('new','accepted','on_way','delivered','cancelled','unavailable')),
        created_at TEXT NOT NULL, accepted_at TEXT, accepted_by INTEGER, on_way_at TEXT, delivered_at TEXT, cancelled_at TEXT, unavailable_at TEXT, unavailable_reason TEXT,
        rating INTEGER CHECK(rating BETWEEN 1 AND 5), rating_note TEXT, rated_at TEXT);
      CREATE INDEX po_status ON pantry_orders(status, created_at); CREATE INDEX po_emp ON pantry_orders(employee_id, created_at);
      CREATE TABLE pantry_order_items(id INTEGER PRIMARY KEY, order_id INTEGER NOT NULL REFERENCES pantry_orders(id) ON DELETE CASCADE, item_id INTEGER,
        name_ar TEXT, name_en TEXT, kind TEXT, variant TEXT, variant_ar TEXT, qty INTEGER NOT NULL DEFAULT 1, sugar TEXT, milk INTEGER NOT NULL DEFAULT 0, note TEXT);
      CREATE INDEX poi_order ON pantry_order_items(order_id);`);
    // the starting menu (Admin and HR change it, add pictures)
    const ins = db.prepare("INSERT INTO pantry_items(name_ar,name_en,icon,kind,types,sugar,milk,sort,created_at) VALUES(?,?,?,?,?,?,?,?,?)"), at = new Date().toISOString();
    [["شاي", "Tea", "🍵", "drink", [["شاي أحمر", "Black tea"], ["شاي أخضر", "Green tea"], ["كرك", "Karak"]], 1, 1],
     ["قهوة", "Coffee", "☕", "drink", [["قهوة عربية", "Arabic coffee"], ["قهوة تركية", "Turkish coffee"], ["نسكافيه", "Nescafé"], ["إسبريسو", "Espresso"], ["كابتشينو", "Cappuccino"]], 1, 1],
     ["ماء", "Water", "💧", "drink", [["بارد", "Cold"], ["عادي", "Room temperature"]], 0, 0],
     ["عصير", "Juice", "🧃", "drink", [["برتقال", "Orange"], ["تفاح", "Apple"], ["مانجو", "Mango"]], 0, 0],
     ["مشروبات أخرى", "Other drinks", "🥤", "drink", [["مشروب غازي", "Soft drink"], ["حليب", "Milk"]], 0, 0],
     ["مهمة أخرى", "Other task", "📝", "task", null, 0, 0]].forEach(([ar, en, icon, kind, types, sugar, milk], i) =>
      ins.run(ar, en, icon, kind, types ? JSON.stringify(types.map(([a, e]) => ({ ar: a, en: e }))) : null, sugar, milk, i + 1, at));
  },
  // 49: the pantry's delivery places — HR and Admin keep the list (setting "pantry_places"); an order and a person's last
  // choice keep the place's id, so its name shows in each reader's language (and follows a rename)
  (db) => db.exec("ALTER TABLE pantry_orders ADD COLUMN place_id TEXT; ALTER TABLE employees ADD COLUMN pantry_place_id TEXT;"),
  // 50: WhatsApp notifications (Settings › WhatsApp): a person can turn them off for themselves
  (db) => db.exec("ALTER TABLE employees ADD COLUMN wa_off INTEGER NOT NULL DEFAULT 0;"),
  // 51: the department head (head_employee_id, already on the organization chart) also gets the team view and approves first,
  // before the department's manager — unless HR turns that off for the department (head_team = 0)
  (db) => db.exec("ALTER TABLE departments ADD COLUMN head_team INTEGER NOT NULL DEFAULT 1;"),
  // 52: Shift 10–5 is 7 hours and Shift 10–6 is 8 hours, no break, ending the required hours after the arrival (from 10:00):
  // the saved fixed end and the old hours / break are replaced; who is on which shift (and its history) is not touched
  (db) => {
    const row = db.prepare("SELECT value FROM settings WHERE key='shifts'").get();
    if (!row) return;
    let s; try { s = JSON.parse(row.value) || {}; } catch { return; }
    for (const [n, hours] of [[6, 7], [7, 8]]) s[n] = { start: (s[n] && s[n].start) || "10:00", work_hours: hours, break_min: 0 };
    db.prepare("UPDATE settings SET value=? WHERE key='shifts'").run(JSON.stringify(s));
  },
  // 53: organization chart drafts — named plans (people, departments, dotted lines, placement) that change nothing until
  // they are applied; Admin, HR, the CEO and the Chairman keep them
  `CREATE TABLE org_drafts(id INTEGER PRIMARY KEY, name TEXT NOT NULL, ops TEXT NOT NULL DEFAULT '[]',
     status TEXT NOT NULL DEFAULT 'open' CHECK(status IN ('open','applied','discarded')), version INTEGER NOT NULL DEFAULT 1,
     created_by INTEGER, created_at TEXT NOT NULL, updated_by INTEGER, updated_at TEXT NOT NULL,
     applied_by INTEGER, applied_at TEXT, applied_count INTEGER);`,
  // 54: user-guide update notices are no longer sent; the ones already in everyone's notifications are removed
  "DELETE FROM notifications WHERE link LIKE '#/hr-updates/guides%';",
  // 55: Pantry is now called Hospitality · الضيافة: the department the pantry set-up made is renamed (only if still so named)
  "UPDATE departments SET name_en='Hospitality' WHERE name_en='Pantry'; UPDATE departments SET name_ar='الضيافة' WHERE name_ar='البانتري';",
  // 56: notifications that ask for an action (a request to decide, an order to take) and what they are about, so they close
  // by themselves once handled (done_at); paging by id
  `ALTER TABLE notifications ADD COLUMN action INTEGER NOT NULL DEFAULT 0; ALTER TABLE notifications ADD COLUMN ref TEXT;
   ALTER TABLE notifications ADD COLUMN done_at TEXT; CREATE INDEX nt_user_id ON notifications(user_id, id);
   UPDATE notifications SET action=1, ref='req:' || substr(link, 9) WHERE link LIKE '#/leave/%' AND (title_en LIKE '%waiting%' OR title_en LIKE '%awaiting%' OR title_en LIKE '%sent again%');`,
  // 57: hospitality response speed: when an order still not accepted was flagged (the hospitality staff and HR were told)
  "ALTER TABLE pantry_orders ADD COLUMN slow_alert_at TEXT;",
  // 58: what the Ministry of Labour worker-details PDF adds to the personal data: visa number, arrival date in Oman,
  // work permit number and expiry, and the occupation registered with the ministry
  `ALTER TABLE employees ADD COLUMN visa_no TEXT; ALTER TABLE employees ADD COLUMN arrival_date TEXT; ALTER TABLE employees ADD COLUMN work_permit_no TEXT;
   ALTER TABLE employees ADD COLUMN work_permit_expiry TEXT; ALTER TABLE employees ADD COLUMN mol_occupation TEXT;`,
  // 59: family members (dependents) and their visas (the ROP "Visa Confirmation"): each visa kept, a renewal points to it;
  // family papers are ordinary files linked to the employee AND the family member; a person's own family changes are
  // listed for HR like other profile changes
  `CREATE TABLE dependents(id INTEGER PRIMARY KEY, employee_id INTEGER NOT NULL REFERENCES employees(id),
     relation TEXT NOT NULL, name_en TEXT NOT NULL DEFAULT '', name_ar TEXT NOT NULL DEFAULT '', gender TEXT CHECK(gender IN ('male','female')),
     date_of_birth TEXT, nationality TEXT, passport_no TEXT, passport_expiry TEXT, civil_or_residence_no TEXT, residence_expiry TEXT,
     sponsor_type TEXT CHECK(sponsor_type IN ('company','employee')), sponsor_name TEXT, in_oman INTEGER NOT NULL DEFAULT 0,
     status TEXT NOT NULL DEFAULT 'active' CHECK(status IN ('active','left','cancelled')), status_reason TEXT,
     photo_file_id INTEGER, notes TEXT, created_by INTEGER, created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
   CREATE INDEX dep_emp ON dependents(employee_id); CREATE INDEX dep_pass ON dependents(passport_no);
   CREATE TABLE dependent_visas(id INTEGER PRIMARY KEY, dependent_id INTEGER NOT NULL REFERENCES dependents(id),
     visa_type_code TEXT, visa_type_en TEXT, visa_type_ar TEXT, category TEXT, visa_no TEXT, application_no TEXT,
     grant_date TEXT, use_by_date TEXT, expiry_date TEXT, length_of_stay TEXT, entries TEXT CHECK(entries IN ('single','multiple')),
     occupation TEXT, sponsor_name TEXT, sponsor_address TEXT, qr_text TEXT, printed_at TEXT, file_id INTEGER,
     status TEXT NOT NULL DEFAULT 'approved' CHECK(status IN ('approved','used','expired','cancelled','renewed')),
     replaced_by_id INTEGER, created_by INTEGER, created_at TEXT NOT NULL);
   CREATE INDEX dv_dep ON dependent_visas(dependent_id); CREATE INDEX dv_exp ON dependent_visas(expiry_date); CREATE INDEX dv_use ON dependent_visas(use_by_date);
   ALTER TABLE files ADD COLUMN dependent_id INTEGER REFERENCES dependents(id); CREATE INDEX files_dep ON files(dependent_id);
   ALTER TABLE profile_changes ADD COLUMN dependent_id INTEGER;`,
  // 60: the manager's reminder before an approved leave starts: one per request and start date (a postponed leave is
  // reminded again for its new dates)
  "CREATE TABLE leave_reminders(request_id INTEGER NOT NULL, start_date TEXT NOT NULL, sent_at TEXT NOT NULL, PRIMARY KEY(request_id, start_date));",
  // 61: annual leave earned every day: the first day each person earns, one row per person and day counted (the key that
  // keeps a day from being counted twice), HR's confirmation of each person before the switch from the yearly credit
  `ALTER TABLE employees ADD COLUMN accrual_from TEXT;
   CREATE TABLE leave_accrual(employee_id INTEGER NOT NULL REFERENCES employees(id), date TEXT NOT NULL, days REAL NOT NULL DEFAULT 0,
     over REAL NOT NULL DEFAULT 0, skip TEXT, PRIMARY KEY(employee_id, date));
   CREATE TABLE accrual_switch(employee_id INTEGER PRIMARY KEY REFERENCES employees(id), confirmed_by INTEGER, confirmed_at TEXT NOT NULL, note TEXT);
   ALTER TABLE cap_reviews ADD COLUMN source TEXT NOT NULL DEFAULT 'credit';`,
  // 62: a balance review can also end with the days paid in cash
  (db) => rebuildWithCheck(db, "cap_reviews", "CHECK(status IN ('pending','forfeited','kept'))", "CHECK(status IN ('pending','forfeited','kept','paid'))"),
  // 63: the monthly permission allowance: how much of each approved late / early / break permission was within the
  // month's allowance and how much over it (empty = a month the rule wasn't applied to)
  "ALTER TABLE leave_requests ADD COLUMN allow_min INTEGER; ALTER TABLE leave_requests ADD COLUMN over_min INTEGER;",
  // 64: off-site backups (Settings › Backup): each run of a schedule — when, what, where, how big, and how it ended.
  // slot = the scheduled time it was for (Muscat, "YYYY-MM-DD HH:MM"; empty for «Run now»), so a run is never repeated
  `CREATE TABLE offsite_runs(id INTEGER PRIMARY KEY, schedule_id TEXT NOT NULL, schedule_name TEXT, dest_id TEXT, dest_name TEXT, dest_type TEXT,
     contents TEXT NOT NULL, slot TEXT, trigger TEXT NOT NULL CHECK(trigger IN ('schedule','manual')), status TEXT NOT NULL CHECK(status IN ('running','ok','failed')),
     started_at TEXT NOT NULL, finished_at TEXT, bytes INTEGER, files TEXT, error TEXT, by_user_id INTEGER);
   CREATE INDEX offsite_runs_slot ON offsite_runs(schedule_id, slot);`,
  // 65: each family member's own number under the employee (their code is <emp_no>-F<n>: NAMA-105-F1): the existing ones
  // numbered per employee in the order they were added; employees.family_seq is the last number given, so a number is
  // never given twice (not even after a family member is removed)
  `ALTER TABLE dependents ADD COLUMN family_no INTEGER; ALTER TABLE employees ADD COLUMN family_seq INTEGER NOT NULL DEFAULT 0;
   UPDATE dependents SET family_no=(SELECT n FROM (SELECT id, row_number() OVER (PARTITION BY employee_id ORDER BY created_at, id) n FROM dependents) x WHERE x.id=dependents.id);
   UPDATE employees SET family_seq=(SELECT coalesce(max(family_no),0) FROM dependents WHERE employee_id=employees.id);
   CREATE UNIQUE INDEX dep_family_no ON dependents(employee_id, family_no);`,
  // 66: a department taken out by the System Admin after it was used: archived (hidden from every list and picker; its
  // name still shows in old records and reports) instead of deleted
  "ALTER TABLE departments ADD COLUMN archived_at TEXT; ALTER TABLE departments ADD COLUMN archived_by INTEGER;",
  // 67: the PRO (Public Relations Officer) duty, ticked on any employee's profile (they keep their role and department);
  // the companies and their official documents (a renewal archives the old copy — never deleted); the renewal status of
  // each tracked document (employee / family / company), kept with the expiry it was set for
  `ALTER TABLE employees ADD COLUMN pro_duty INTEGER NOT NULL DEFAULT 0;
   CREATE TABLE companies(id INTEGER PRIMARY KEY, name_ar TEXT NOT NULL DEFAULT '', name_en TEXT NOT NULL DEFAULT '', archived_at TEXT,
     created_by INTEGER, created_at TEXT NOT NULL);
   INSERT INTO companies(name_ar,name_en,created_at) VALUES('نماء','Nama',datetime('now')),('أوبال','Opal',datetime('now'));
   CREATE TABLE company_documents(id INTEGER PRIMARY KEY, company_id INTEGER NOT NULL REFERENCES companies(id), doc_type TEXT NOT NULL,
     title TEXT, number TEXT, issue_date TEXT, expiry_date TEXT, file_id INTEGER, notes TEXT,
     archived_at TEXT, replaced_by INTEGER, created_by INTEGER, created_at TEXT NOT NULL, updated_by INTEGER, updated_at TEXT NOT NULL);
   CREATE INDEX cd_company ON company_documents(company_id); CREATE INDEX cd_expiry ON company_documents(expiry_date);
   CREATE TABLE doc_renewals(doc_key TEXT PRIMARY KEY, expiry TEXT, status TEXT NOT NULL CHECK(status IN ('not_started','in_renewal')),
     note TEXT, date TEXT, updated_by INTEGER, updated_at TEXT NOT NULL);`,
  // 68: paperless onboarding — HR enters the basics, the new person gets a one-time activation link (only its hash is
  // kept; 48 hours; single use), chooses a password, completes their own profile (a draft until HR approves it)
  `CREATE TABLE onboarding(employee_id INTEGER PRIMARY KEY REFERENCES employees(id),
     state TEXT NOT NULL DEFAULT 'invited' CHECK(state IN ('invited','active','submitted','returned','approved')),
     draft TEXT NOT NULL DEFAULT '{}', steps_done TEXT NOT NULL DEFAULT '[]', activated_at TEXT, activated_on TEXT,
     submitted_at TEXT, change_id INTEGER, note TEXT, decided_by INTEGER, decided_at TEXT, reminded_on TEXT,
     created_by INTEGER, created_at TEXT NOT NULL);
   CREATE TABLE activation_tokens(id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id), token_hash TEXT NOT NULL UNIQUE,
     created_by INTEGER, created_at TEXT NOT NULL, expires_at TEXT NOT NULL, used_at TEXT, revoked_at TEXT);
   CREATE INDEX at_user ON activation_tokens(user_id);
   CREATE TABLE activation_sends(id INTEGER PRIMARY KEY, employee_id INTEGER NOT NULL, token_id INTEGER, channel TEXT NOT NULL,
     by_user_id INTEGER, at TEXT NOT NULL, ok INTEGER NOT NULL DEFAULT 1, error TEXT);
   CREATE INDEX as_emp ON activation_sends(employee_id);`,
  // 69: recruitment and employment contracts — candidates (not employees, no login), interviews with blind assessments,
  // the hiring decision, contracts from the approved template signed by the candidate, the CEO and the Chairman and then
  // stamped by the system, the salary section, the Ministry of Labour contract, and the translation memory/glossary
  `CREATE TABLE rec_candidates(id INTEGER PRIMARY KEY, name_ar TEXT, name_en TEXT, mobile TEXT, email TEXT, nationality TEXT, dob TEXT, gender TEXT, civil_id TEXT, passport_no TEXT,
     position_ar TEXT, position_en TEXT, department_id INTEGER REFERENCES departments(id), job_id INTEGER,
     source TEXT NOT NULL DEFAULT 'other' CHECK(source IN ('ad','referral','walk_in','other')), source_note TEXT, notes TEXT,
     status TEXT NOT NULL DEFAULT 'new' CHECK(status IN ('new','interviewing','shortlisted','offer','signed','hired','rejected','withdrawn')),
     status_reason TEXT, employee_id INTEGER REFERENCES employees(id), purged_at TEXT,
     created_by INTEGER, created_at TEXT NOT NULL, updated_at TEXT, closed_at TEXT);
   CREATE INDEX rc_status ON rec_candidates(status);
   CREATE TABLE rec_files(id INTEGER PRIMARY KEY, candidate_id INTEGER REFERENCES rec_candidates(id), contract_id INTEGER,
     kind TEXT NOT NULL, name TEXT, mime TEXT, size INTEGER, sha256 TEXT, uploaded_by INTEGER, uploaded_at TEXT NOT NULL);
   CREATE INDEX rf_cand ON rec_files(candidate_id);
   CREATE TABLE rec_interviews(id INTEGER PRIMARY KEY, candidate_id INTEGER NOT NULL REFERENCES rec_candidates(id), at TEXT NOT NULL,
     place TEXT, online_link TEXT, note TEXT, status TEXT NOT NULL DEFAULT 'scheduled' CHECK(status IN ('scheduled','done','cancelled')),
     created_by INTEGER, created_at TEXT NOT NULL);
   CREATE TABLE rec_panel(interview_id INTEGER NOT NULL REFERENCES rec_interviews(id), employee_id INTEGER NOT NULL REFERENCES employees(id),
     PRIMARY KEY(interview_id, employee_id));
   CREATE TABLE rec_assessments(id INTEGER PRIMARY KEY, interview_id INTEGER NOT NULL REFERENCES rec_interviews(id),
     employee_id INTEGER NOT NULL REFERENCES employees(id), scores TEXT NOT NULL DEFAULT '{}', overall_note TEXT,
     recommendation TEXT CHECK(recommendation IN ('hire','maybe','reject')), submitted_at TEXT, updated_at TEXT,
     corrected_by INTEGER, corrected_at TEXT, correction_reason TEXT, UNIQUE(interview_id, employee_id));
   CREATE TABLE rec_proposals(id INTEGER PRIMARY KEY, candidate_id INTEGER NOT NULL REFERENCES rec_candidates(id), summary TEXT NOT NULL,
     by_user_id INTEGER, at TEXT NOT NULL, decision TEXT NOT NULL DEFAULT 'pending' CHECK(decision IN ('pending','approved','returned')),
     decided_by INTEGER, decided_at TEXT, note TEXT);
   CREATE TABLE job_descriptions(id INTEGER PRIMARY KEY, title_ar TEXT, title_en TEXT, department_id INTEGER,
     data TEXT NOT NULL DEFAULT '{}', active INTEGER NOT NULL DEFAULT 1, updated_by INTEGER, updated_at TEXT);
   CREATE TABLE contracts(id INTEGER PRIMARY KEY, candidate_id INTEGER REFERENCES rec_candidates(id), employee_id INTEGER REFERENCES employees(id),
     company TEXT NOT NULL DEFAULT 'nama', kind TEXT NOT NULL DEFAULT 'contract' CHECK(kind IN ('contract','addendum')),
     parent_id INTEGER REFERENCES contracts(id), seq INTEGER, number TEXT, draft_ref TEXT NOT NULL,
     status TEXT NOT NULL DEFAULT 'draft' CHECK(status IN ('draft','signing','locked','returned','replaced','void')),
     step TEXT, contract_type TEXT NOT NULL DEFAULT 'unlimited' CHECK(contract_type IN ('unlimited','fixed')),
     start_date TEXT, end_date TEXT, effective_date TEXT, fields TEXT NOT NULL DEFAULT '{}', translated TEXT NOT NULL DEFAULT '{}',
     changes TEXT, template_sha TEXT, signed_file_id INTEGER, signed_sha TEXT, reissued_file_id INTEGER, reissued_sha TEXT,
     mol_file_id INTEGER, mol_qr TEXT, mol_data TEXT, verify_hash TEXT UNIQUE, stamp_file_id INTEGER, stamped_at TEXT,
     locked_at TEXT, returned_note TEXT, paper INTEGER NOT NULL DEFAULT 0, reminded_on TEXT,
     created_by INTEGER, created_at TEXT NOT NULL, updated_at TEXT);
   CREATE INDEX ct_emp ON contracts(employee_id); CREATE INDEX ct_cand ON contracts(candidate_id);
   CREATE TABLE contract_signatures(id INTEGER PRIMARY KEY, contract_id INTEGER NOT NULL REFERENCES contracts(id),
     role TEXT NOT NULL CHECK(role IN ('candidate','ceo','chairman')), employee_id INTEGER, name TEXT, image_file_id INTEGER,
     at TEXT NOT NULL, ip TEXT, ua TEXT, method TEXT NOT NULL CHECK(method IN ('otp_link','portal','paper')));
   CREATE TABLE contract_sign_tokens(id INTEGER PRIMARY KEY, contract_id INTEGER NOT NULL REFERENCES contracts(id), token_hash TEXT NOT NULL UNIQUE,
     otp_hash TEXT, otp_sent_at TEXT, otp_channel TEXT, otp_tries INTEGER NOT NULL DEFAULT 0, otp_verified_at TEXT,
     created_by INTEGER, created_at TEXT NOT NULL, expires_at TEXT NOT NULL, used_at TEXT, revoked_at TEXT);
   CREATE TABLE salaries(id INTEGER PRIMARY KEY, employee_id INTEGER NOT NULL REFERENCES employees(id), contract_id INTEGER,
     basic REAL NOT NULL DEFAULT 0, housing REAL NOT NULL DEFAULT 0, transport REAL NOT NULL DEFAULT 0, phone REAL NOT NULL DEFAULT 0,
     other REAL NOT NULL DEFAULT 0, other_name_ar TEXT, other_name_en TEXT, total REAL NOT NULL DEFAULT 0, effective_date TEXT,
     created_by INTEGER, created_at TEXT NOT NULL);
   CREATE INDEX sal_emp ON salaries(employee_id);
   CREATE TABLE tr_memory(id INTEGER PRIMARY KEY, src_lang TEXT NOT NULL CHECK(src_lang IN ('ar','en')), src TEXT NOT NULL, dst TEXT NOT NULL,
     term INTEGER NOT NULL DEFAULT 0, confirmed_by INTEGER, updated_at TEXT NOT NULL, UNIQUE(src_lang, src));
   ALTER TABLE employees ADD COLUMN work_licence_no TEXT; ALTER TABLE employees ADD COLUMN work_licence_expiry TEXT;`,
  // recruitment: job vacancies, the public application link (source «public_link»), interview places
  (db) => {
    rebuildWithCheck(db, "rec_candidates", "CHECK(source IN ('ad','referral','walk_in','other'))", "CHECK(source IN ('ad','referral','walk_in','other','public_link'))");
    db.exec(`CREATE TABLE rec_vacancies(id INTEGER PRIMARY KEY, job_id INTEGER, title_ar TEXT, title_en TEXT, department_id INTEGER REFERENCES departments(id),
       needed INTEGER NOT NULL DEFAULT 1, desc_ar TEXT, desc_en TEXT, quals_ar TEXT, quals_en TEXT, closes_on TEXT,
       status TEXT NOT NULL DEFAULT 'draft' CHECK(status IN ('draft','open','closed')), closed_reason TEXT, closed_at TEXT,
       token TEXT UNIQUE, questions TEXT, created_by INTEGER, created_at TEXT NOT NULL, updated_at TEXT);
     ALTER TABLE rec_candidates ADD COLUMN vacancy_id INTEGER REFERENCES rec_vacancies(id);
     ALTER TABLE rec_candidates ADD COLUMN ref_no TEXT;
     ALTER TABLE rec_candidates ADD COLUMN answers TEXT;
     ALTER TABLE rec_candidates ADD COLUMN online INTEGER NOT NULL DEFAULT 0;
     CREATE INDEX rc_vacancy ON rec_candidates(vacancy_id);
     ALTER TABLE rec_files ADD COLUMN upload_key TEXT;
     ALTER TABLE rec_files ADD COLUMN upload_expires TEXT;
     ALTER TABLE rec_interviews ADD COLUMN place_id TEXT;`);
  },
  // interview invitations: the type (a set place · online · other place), the other place's map link, when the candidate
  // was invited and reminded; the candidate's message language
  `ALTER TABLE rec_interviews ADD COLUMN kind TEXT;
   ALTER TABLE rec_interviews ADD COLUMN maps_url TEXT;
   ALTER TABLE rec_interviews ADD COLUMN invited_at TEXT;
   ALTER TABLE rec_interviews ADD COLUMN reminded_at TEXT;
   ALTER TABLE rec_candidates ADD COLUMN lang TEXT;`,
  // business trips: check-ins outside the work sites turned into (or accepted by) a trip
  `ALTER TABLE att_checkins ADD COLUMN trip_request_id INTEGER;`,
  // job titles: one fixed list (job_descriptions); the old free text kept read-only
  `ALTER TABLE employees ADD COLUMN job_id INTEGER REFERENCES job_descriptions(id);
   ALTER TABLE employees ADD COLUMN job_title_old TEXT;`,
  // one message log for WhatsApp and e-mail: to whom, by which channel, what, when, sent or failed and why
  `CREATE TABLE message_log(id INTEGER PRIMARY KEY, at TEXT NOT NULL, type TEXT NOT NULL, channel TEXT NOT NULL CHECK(channel IN ('whatsapp','email')),
     to_addr TEXT, to_name TEXT, lang TEXT, ok INTEGER NOT NULL, reason TEXT, via TEXT, title TEXT, template TEXT, ref TEXT, by_user_id INTEGER, test INTEGER NOT NULL DEFAULT 0);
   CREATE INDEX message_log_at ON message_log(at);`,
  // Oman Labour Law Art. 76: the nursing hour — which end of the day, and an end date HR sets for a birth not in the portal
  `ALTER TABLE employees ADD COLUMN nursing_when TEXT;
   ALTER TABLE employees ADD COLUMN nursing_until TEXT;`,
  // Oman Labour Law Art. 70–71 (the owner's decision 2026-12-15): a saved shift over 6 hours with less than an hour's rest
  // gets the hour, keeping its end time (10–5: 6 h + 1 h; 10–6: 7 h + 1 h); at most 8 hours; Ramadan at most 6 hours;
  // overtime multipliers at least 1.25 (day) and 1.5 (night)
  (db) => {
    const get = (k) => { const r = db.prepare("SELECT value FROM settings WHERE key=?").get(k); if (!r) return undefined; try { return JSON.parse(r.value); } catch { return undefined; } };
    const put = (k, v) => db.prepare("UPDATE settings SET value=? WHERE key=?").run(JSON.stringify(v), k);
    const s = get("shifts");
    if (s && typeof s === "object") {
      for (const n of Object.keys(s)) {
        const d = s[n]; if (!d || typeof d !== "object") continue;
        let w = Number(d.work_hours) || 8, b = Number(d.break_min) || 0;
        if (w > 6 && b < 60) { w = Math.max(1, w - (60 - b) / 60); b = 60; }
        d.work_hours = Math.min(8, w); d.break_min = b;
      }
      put("shifts", s);
    }
    const rh = get("ramadan_hours"); if (typeof rh === "number" && rh > 6) put("ramadan_hours", 6);
    const od = get("overtime_rate_day"); if (typeof od === "number" && od < 1.25) put("overtime_rate_day", 1.25);
    const on = get("overtime_rate_night"); if (typeof on === "number" && on < 1.5) put("overtime_rate_night", 1.5);
  },  // WhatsApp for my notifications, by group: the groups a person turned WhatsApp off for (JSON list; wa_off = all off)
  (db) => db.exec("ALTER TABLE employees ADD COLUMN wa_off_groups TEXT;"),
  // a person's own check-in locations, added by HR or Admin in the profile (JSON list; see personal-sites.mjs)
  (db) => db.exec("ALTER TABLE employees ADD COLUMN checkin_sites TEXT;"),
  // HR / Admin correct an entry of the balance history in place (see employees.mjs › ledger edit): who, when, why, the first value
  (db) => db.exec(`ALTER TABLE leave_ledger ADD COLUMN edited_by INTEGER; ALTER TABLE leave_ledger ADD COLUMN edited_at TEXT;
    ALTER TABLE leave_ledger ADD COLUMN edit_note TEXT; ALTER TABLE leave_ledger ADD COLUMN orig_minutes INTEGER;`),
  // each person's own WhatsApp / e-mail choice per group of notifications (JSON {group: {wa, email}}; Admin's choice is the
  // default). The WhatsApp groups people had already turned off carry over as {wa: false}.
  (db) => {
    db.exec("ALTER TABLE employees ADD COLUMN notice_prefs TEXT;");
    for (const r of db.prepare("SELECT id, wa_off_groups FROM employees WHERE wa_off_groups IS NOT NULL").all()) {
      let gs = []; try { gs = JSON.parse(r.wa_off_groups) || []; } catch {}
      if (Array.isArray(gs) && gs.length) db.prepare("UPDATE employees SET notice_prefs=? WHERE id=?").run(JSON.stringify(Object.fromEntries(gs.map((g) => [String(g), { wa: false }]))), r.id);
    }
  },
  // "Update location" during the day (see checkin.mjs): one row per press, never in the background — the place, in the
  // office / outside (with a reason, the manager reviews it) / on an external task; and the type of a late check-out
  (db) => db.exec(`CREATE TABLE att_locations(id INTEGER PRIMARY KEY, employee_id INTEGER NOT NULL REFERENCES employees(id), date TEXT NOT NULL, at TEXT NOT NULL,
      lat REAL, lng REAL, accuracy_m REAL, site_id TEXT, status TEXT NOT NULL CHECK(status IN ('office','outside','task')), reason TEXT, trip_request_id INTEGER,
      photo_file_id INTEGER, verified INTEGER NOT NULL DEFAULT 0, checks TEXT, flags TEXT, approval TEXT CHECK(approval IN ('pending','approved','rejected')),
      decided_by INTEGER, decided_at TEXT, decision_note TEXT, device_id TEXT, ip TEXT, user_agent TEXT, created_at TEXT NOT NULL);
    CREATE INDEX al_emp_date ON att_locations(employee_id, date);
    ALTER TABLE att_checkins ADD COLUMN extra_type TEXT; ALTER TABLE att_checkins ADD COLUMN extra_note TEXT;`),
  // 82, 83: kept empty on purpose. These numbers ran on the dev database for own passwords / "Forgot password" and the
  // WhatsApp general template (now on the branch feature/password-reset, taken off dev on 2026-12-16). The places stay
  // so a later migration gets a new number; put the real ones back here when that branch is merged.
  () => {},
  () => {},
  // 84: laws & regulations watch (server/law-watch.mjs): sources (a link or an uploaded file), dated versions of their
  // articles, alerts (what changed + the AI's comparison with the company rules) and each step of advisor → HR → CEO
  (db) => db.exec(`CREATE TABLE law_sources(id INTEGER PRIMARY KEY, name TEXT NOT NULL, kind TEXT NOT NULL CHECK(kind IN ('link','file')),
      doc_type TEXT NOT NULL DEFAULT 'law' CHECK(doc_type IN ('law','decision','regulation')), number TEXT, issued_date TEXT, effective_date TEXT, url TEXT,
      parent_id INTEGER REFERENCES law_sources(id), active INTEGER NOT NULL DEFAULT 1, last_check_at TEXT, last_ok_at TEXT, fail_weeks INTEGER NOT NULL DEFAULT 0,
      last_error TEXT, unreachable_alerted INTEGER NOT NULL DEFAULT 0, created_by INTEGER, created_at TEXT NOT NULL);
    CREATE TABLE law_files(id INTEGER PRIMARY KEY, name TEXT, mime TEXT, size INTEGER, uploaded_by INTEGER, uploaded_at TEXT NOT NULL);
    CREATE TABLE law_versions(id INTEGER PRIMARY KEY, source_id INTEGER NOT NULL REFERENCES law_sources(id), fetched_at TEXT NOT NULL, hash TEXT NOT NULL,
      articles TEXT NOT NULL, file_id INTEGER REFERENCES law_files(id), is_baseline INTEGER NOT NULL DEFAULT 0);
    CREATE INDEX lv_source ON law_versions(source_id);
    CREATE TABLE law_alerts(id INTEGER PRIMARY KEY, source_id INTEGER NOT NULL REFERENCES law_sources(id), version_id INTEGER REFERENCES law_versions(id),
      kind TEXT NOT NULL, article_no TEXT, article_title TEXT, article_text TEXT, old_text TEXT, link TEXT, effective_date TEXT, ai TEXT,
      status TEXT NOT NULL CHECK(status IN ('advisor','hr','ceo','needs_update','done','rejected','ignored')), holder_since TEXT NOT NULL, last_reminded TEXT,
      created_at TEXT NOT NULL, updated_at TEXT);
    CREATE INDEX la_status ON law_alerts(status);
    CREATE TABLE law_steps(id INTEGER PRIMARY KEY, alert_id INTEGER NOT NULL REFERENCES law_alerts(id), step TEXT NOT NULL, user_id INTEGER, action TEXT NOT NULL,
      comment TEXT, file_id INTEGER REFERENCES law_files(id), proposed TEXT, effective_date TEXT, at TEXT NOT NULL);
    CREATE INDEX ls_alert ON law_steps(alert_id);`),
  // organization chart versions: the live chart (structure and hand positions) saved before a draft is applied, a draft
  // is undone or an older version is restored — nothing is lost
  `CREATE TABLE org_versions(id INTEGER PRIMARY KEY, at TEXT NOT NULL, user_id INTEGER,
     reason TEXT NOT NULL CHECK(reason IN ('apply','undo','restore')), draft_name TEXT, restored_from INTEGER, snapshot TEXT NOT NULL);`,
  // speed: indexes for lookups that read the whole table (a request's history, a person's documents, a request's ledger
  // rows, a message by its reference, the last sign-in of a user, the audit log's filter lists); and Admin › System health — response times per route
  // and hour (kept 7 days, server/health.mjs)
  `CREATE INDEX IF NOT EXISTS re_request ON request_events(request_id);
   CREATE INDEX IF NOT EXISTS files_emp_kind ON files(employee_id, kind, doc_type);
   CREATE INDEX IF NOT EXISTS files_request ON files(request_id);
   CREATE INDEX IF NOT EXISTS files_voice ON files(voice_id);
   CREATE INDEX IF NOT EXISTS ll_request ON leave_ledger(request_id);
   CREATE INDEX IF NOT EXISTS message_log_ref ON message_log(ref);
   CREATE INDEX IF NOT EXISTS login_user_at ON login_log(user_id, at);
   CREATE INDEX IF NOT EXISTS audit_action ON audit_log(action);
   CREATE INDEX IF NOT EXISTS audit_entity ON audit_log(entity);
   CREATE INDEX IF NOT EXISTS audit_actor ON audit_log(actor_user_id);
   CREATE TABLE health_hourly(hour TEXT NOT NULL, route TEXT NOT NULL, n INTEGER NOT NULL, total_ms REAL NOT NULL, max_ms REAL NOT NULL,
     slow INTEGER NOT NULL DEFAULT 0, errors INTEGER NOT NULL DEFAULT 0, PRIMARY KEY(hour, route));`,
  // own passwords (server/pwlinks.mjs): what kind of password each account has (own · temp · none · old = set before this
  // change), when it was set (a temporary one ends after 48 hours), "Remember me" sessions (15 days) and the one-use
  // set-password / reset links (only a hash of the link is kept). New names only: the dev database still holds unused
  // columns and a table from the earlier, reverted password work (migrations 82–83).
  (db) => {
    const cols = new Set(db.prepare("PRAGMA table_info(users)").all().map((c) => c.name));
    if (!cols.has("pw_kind")) db.exec("ALTER TABLE users ADD COLUMN pw_kind TEXT");
    if (!cols.has("pw_set_at")) db.exec("ALTER TABLE users ADD COLUMN pw_set_at TEXT");
    db.exec("UPDATE users SET pw_kind = CASE WHEN must_change=1 THEN 'temp' ELSE 'old' END WHERE pw_kind IS NULL");
    const sc = new Set(db.prepare("PRAGMA table_info(sessions)").all().map((c) => c.name));
    if (!sc.has("max_ms")) db.exec("ALTER TABLE sessions ADD COLUMN max_ms INTEGER");
    db.exec(`CREATE TABLE IF NOT EXISTS pw_links(id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      kind TEXT NOT NULL CHECK(kind IN ('set','reset')), token_hash TEXT NOT NULL UNIQUE, created_at TEXT NOT NULL, expires_at TEXT NOT NULL,
      used_at TEXT, revoked_at TEXT, by_user_id INTEGER, sent_ok INTEGER, sent_error TEXT, ip TEXT);
      CREATE INDEX IF NOT EXISTS pw_links_user ON pw_links(user_id, id);`);
  },
  // two-step sign-in (server/twofa.mjs): each person's methods (an authenticator app — its secret sealed with AI_SECRET —,
  // WhatsApp, e-mail), their one-use backup codes (hashes), a sign-in waiting for its code (hashes), the devices they
  // chose to trust for 15 days (hashes); the sign-in log gets the method and failed tries
  (db) => {
    db.exec(`CREATE TABLE IF NOT EXISTS twofa(user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
        totp_secret TEXT, totp_at TEXT, whatsapp_at TEXT, email_at TEXT, preferred TEXT, backup_at TEXT,
        pending_method TEXT, pending_secret TEXT, pending_hash TEXT, pending_expires INTEGER, pending_sent INTEGER, pending_tries INTEGER NOT NULL DEFAULT 0);
      CREATE TABLE IF NOT EXISTS twofa_backup(id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        code_hash TEXT NOT NULL, created_at TEXT NOT NULL, used_at TEXT);
      CREATE INDEX IF NOT EXISTS twofa_backup_user ON twofa_backup(user_id);
      CREATE TABLE IF NOT EXISTS login_challenge(id_hash TEXT PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        stage TEXT NOT NULL, method TEXT, code_hash TEXT, created_at INTEGER NOT NULL, expires_at INTEGER NOT NULL, code_expires INTEGER,
        sent_at INTEGER, tries INTEGER NOT NULL DEFAULT 0, sends INTEGER NOT NULL DEFAULT 0, remember INTEGER NOT NULL DEFAULT 0, ip TEXT);
      CREATE TABLE IF NOT EXISTS trusted_devices(id INTEGER PRIMARY KEY, token_hash TEXT NOT NULL UNIQUE, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        created_at TEXT NOT NULL, expires_at INTEGER NOT NULL, user_agent TEXT, ip TEXT, last_used_at TEXT);
      CREATE INDEX IF NOT EXISTS trusted_devices_user ON trusted_devices(user_id);`);
    const lc = new Set(db.prepare("PRAGMA table_info(login_log)").all().map((c) => c.name));
    if (!lc.has("method")) db.exec("ALTER TABLE login_log ADD COLUMN method TEXT");
    if (!lc.has("ok")) db.exec("ALTER TABLE login_log ADD COLUMN ok INTEGER NOT NULL DEFAULT 1");
    if (!lc.has("reason")) db.exec("ALTER TABLE login_log ADD COLUMN reason TEXT");
  },
  // passkeys for signing in (server/passkeys.mjs): Face ID / fingerprint / Windows Hello in place of the password and the
  // code. Only the public key is kept. Separate from the check-in phones (webauthn_creds), which don't change.
  (db) => db.exec(`CREATE TABLE IF NOT EXISTS passkeys(id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      cred_id TEXT NOT NULL UNIQUE, public_key TEXT NOT NULL, counter INTEGER NOT NULL DEFAULT 0, transports TEXT, rp_id TEXT NOT NULL,
      device_name TEXT, backed_up INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL, last_used_at TEXT);
    CREATE INDEX IF NOT EXISTS passkeys_user ON passkeys(user_id);`),
];

/** Staff IDs in one format: NAMA- and three digits (NAMA-07 → NAMA-007), wherever that number isn't on another record
 * (then HR sorts it out); each change goes in the activity log. Returns the changes. */
export function formatEmpNos(db) {
  const norm = (v) => { const m = /^nama\s*[-_ ]?\s*(\d{1,6})$/i.exec(String(v || "").trim()); return m ? `NAMA-${String(Number(m[1])).padStart(3, "0")}` : null; };
  const rows = db.prepare("SELECT id, emp_no FROM employees").all(), changed = [];
  for (const r of rows) {
    const to = norm(r.emp_no);
    if (!to || to === r.emp_no) continue;
    if (rows.some((o) => o.id !== r.id && (norm(o.emp_no) || String(o.emp_no).toUpperCase()) === to)) continue;
    db.prepare("UPDATE employees SET emp_no=? WHERE id=?").run(to, r.id);
    db.prepare("INSERT INTO audit_log(at,actor_user_id,action,entity,entity_id,before,after) VALUES(?,?,?,?,?,?,?)")
      .run(new Date().toISOString(), null, "employee.emp_no_format", "employee", String(r.id), JSON.stringify({ emp_no: r.emp_no }), JSON.stringify({ emp_no: to }));
    changed.push({ id: r.id, from: r.emp_no, to });
    r.emp_no = to;
  }
  return changed;
}

/** Recreate a table with one CHECK changed, keeping every row, id and column (foreign keys are off while this runs). */
function rebuildWithCheck(db, table, from, to) {
  const { sql } = db.prepare("SELECT sql FROM sqlite_master WHERE type='table' AND name=?").get(table);
  if (!sql.includes(from)) throw new Error(`migration: ${table} does not have the expected CHECK`);
  const indexes = db.prepare("SELECT sql FROM sqlite_master WHERE type='index' AND tbl_name=? AND sql IS NOT NULL").all(table).map((r) => r.sql);
  const cols = db.prepare(`PRAGMA table_info(${table})`).all().map((c) => c.name).join(",");
  // after a rename SQLite keeps the name quoted ("users"), so match it either way
  db.exec(sql.replace(new RegExp(`CREATE TABLE "?${table}"?`), `CREATE TABLE ${table}__new`).replace(from, to));
  db.exec(`INSERT INTO ${table}__new(${cols}) SELECT ${cols} FROM ${table}; DROP TABLE ${table}; ALTER TABLE ${table}__new RENAME TO ${table};`);
  for (const i of indexes) db.exec(i);
}

export function openDb(dataDir) {
  const db = new DatabaseSync(path.join(dataDir, "hr.db"));
  db.exec("PRAGMA journal_mode=WAL; PRAGMA synchronous=NORMAL; PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000;");
  db.exec("CREATE TABLE IF NOT EXISTS schema_migrations(version INTEGER PRIMARY KEY, applied_at TEXT NOT NULL)");
  const done = new Set(db.prepare("SELECT version FROM schema_migrations").all().map((r) => r.version));
  // a copy of the database as it is before any change to its structure (not for a new, empty database)
  const pending = MIGRATIONS.map((m, i) => i + 1).filter((v) => !done.has(v));
  if (done.size && pending.length) {
    const dir = path.join(dataDir, "backups"); fs.mkdirSync(dir, { recursive: true });
    const file = path.join(dir, `before-migration-${pending[0]}-${new Date().toISOString().replace(/[:.]/g, "-")}.db`);
    db.exec(`VACUUM INTO '${file.replace(/'/g, "''")}'`);
    console.log(`database copied before migration ${pending.join(", ")}: ${file}`);
  }
  MIGRATIONS.forEach((m, i) => {
    const v = i + 1;
    if (done.has(v)) return;
    // table rebuilds run with foreign keys off (they must be switched outside a transaction), then are checked
    if (typeof m === "function") db.exec("PRAGMA foreign_keys=OFF; PRAGMA legacy_alter_table=ON;");
    try {
      tx(db, () => { typeof m === "function" ? m(db) : db.exec(m); db.prepare("INSERT INTO schema_migrations(version,applied_at) VALUES(?,?)").run(v, new Date().toISOString()); });
    } finally {
      if (typeof m === "function") db.exec("PRAGMA legacy_alter_table=OFF; PRAGMA foreign_keys=ON;");
    }
    if (typeof m === "function") { const bad = db.prepare("PRAGMA foreign_key_check").all(); if (bad.length) throw new Error(`migration ${v} broke ${bad.length} links`); }
  });
  return cachePrepared(db);
}

/* Prepared statements are kept and reused, by their SQL text: preparing the same SQL again for every person and every day
 * (the attendance report, the calendar) was most of their time. SQLite prepares a kept statement again by itself after a
 * change to the tables. Not kept: SQL on the backup attached as "b" (a restore detaches it afterwards). */
export const STMT_CACHE_MAX = 1000;
export function cachePrepared(db) {
  if (db.__stmtCache) return db;
  const prepare = db.prepare.bind(db), cache = new Map();
  db.prepare = (sql, ...rest) => {
    if (rest.length || /\bb\./.test(sql)) return prepare(sql, ...rest);
    let st = cache.get(sql);
    if (st) { cache.delete(sql); cache.set(sql, st); return st; } // most recently used last
    st = prepare(sql);
    cache.set(sql, st);
    if (cache.size > STMT_CACHE_MAX) cache.delete(cache.keys().next().value);
    return st;
  };
  db.__stmtCache = cache;
  return db;
}

let depth = 0;
/** Run fn inside a transaction; nested calls join the outer one. */
export function tx(db, fn) {
  if (depth > 0) return fn();
  db.exec("BEGIN IMMEDIATE");
  depth++;
  try { const out = fn(); db.exec("COMMIT"); return out; }
  catch (e) { try { db.exec("ROLLBACK"); } catch {} throw e; }
  finally { depth--; }
}

/** Run fn inside a transaction that is always rolled back (a preview: the same work, nothing kept). */
export function txDry(db, fn) {
  if (depth > 0) throw new Error("txDry inside a transaction");
  db.exec("BEGIN IMMEDIATE");
  depth++;
  try { return fn(); }
  finally { try { db.exec("ROLLBACK"); } catch {} depth--; }
}

export const nowIso = () => new Date().toISOString();

/* Settings are read very often (a monthly report reads the shift times for every person and day), so the stored text is
 * kept in memory for a moment: cleared at once when a setting is saved here, and at most 2 seconds old otherwise (a
 * restore from backup writes the table directly). A fresh copy of the value is returned each time. */
const settingsCache = new WeakMap();
const SETTINGS_TTL = 2000;
function settingsOf(db) {
  let c = settingsCache.get(db);
  if (!c || Date.now() - c.at > SETTINGS_TTL) {
    c = { at: Date.now(), map: new Map(db.prepare("SELECT key, value FROM settings").all().map((r) => [r.key, r.value])) };
    settingsCache.set(db, c);
  }
  return c.map;
}
export function getSetting(db, key, fallback = null) {
  const v = settingsOf(db).get(key);
  return v === undefined ? fallback : JSON.parse(v);
}
export function setSetting(db, key, value) {
  db.prepare("INSERT INTO settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value").run(key, JSON.stringify(value));
  settingsCache.delete(db);
}
export const clearSettingsCache = (db) => settingsCache.delete(db);
