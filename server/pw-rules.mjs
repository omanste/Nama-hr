/* The password rule (every place a password is chosen: the set-password and reset links, My profile › Security, the
 * first sign-in change, a temporary password typed by Admin, the activation link):
 *   - 10 characters or more (200 at most);
 *   - not the person's company e-mail (or its part before @), staff ID or a word of their name;
 *   - not a common password: a short list, and the usual words (password, qwerty, nama, oman…) with digits and signs added.
 * Admin-role accounts keep the earlier rule (8+ characters): server/auth.mjs checkPasswordFor. */
import { HttpError } from "./http.mjs";

export const PW_MIN = 10;
const COMMON = new Set(`password password1 password12 password123 password1234 passw0rd p@ssw0rd p@ssword 123456789 1234567890 12345678910
 0123456789 1111111111 0000000000 1234512345 1q2w3e4r5t 1q2w3e4r5t6y qwertyuiop qwerty1234 qwerty12345 qwerty123456 asdfghjkl1 zxcvbnm123
 abc1234567 abcd123456 abcdefghij iloveyou12 welcome123 welcome1234 letmein123 changeme12 changeme123 admin12345 admin123456 administrator
 nama123456 nama@12345 nama2026!! nama@2026! namahr2026 nama-2026! oman123456 oman@12345 muscat1234 muscat2026 sultanate1 football12
 1234567890a a123456789 aa12345678 q1w2e3r4t5 iloveyou123 princess12 sunshine12 trustno1!! superman12 dragon1234 monkey1234 master1234`
  .split(/\s+/).filter(Boolean));
// the word left once digits and signs are taken away
const WORDS = new Set(["password", "passwort", "qwerty", "qwertyuiop", "asdfgh", "asdfghjkl", "zxcvbnm", "abc", "abcd", "abcdef", "admin", "administrator",
  "welcome", "letmein", "changeme", "iloveyou", "nama", "namahr", "oman", "muscat", "hr", "user", "login", "test", "secret", "default"]);

const reject = (message) => Object.assign(new HttpError(400, "weak_password", message), { field: "password" });

/** Throws weak_password when `next` breaks the rule. who: { email, emp_no, name_ar, name_en, username } — what it must not be. */
export function checkNewPassword(next, who = null) {
  if (typeof next !== "string" || next.length < PW_MIN) throw reject(`The password must be at least ${PW_MIN} characters`);
  if (next.length > 200) throw reject("The password is too long");
  const low = next.toLowerCase();
  const letters = low.replace(/[^a-z\u0600-\u06ff]/g, "");
  if (COMMON.has(low) || WORDS.has(letters) || /^(.)\1+$/.test(low) || /^\d+$/.test(low) && isRun(low)) throw reject("This password is too common — choose another");
  if (who) {
    const parts = [];
    const email = String(who.email || "").toLowerCase();
    if (email) parts.push(email, email.split("@")[0]);
    for (const x of [who.emp_no, who.username]) if (x) { const s = String(x).toLowerCase(); parts.push(s, s.replace(/[^a-z0-9]/g, "")); }
    for (const n of [who.name_en, who.name_ar]) for (const w of String(n || "").toLowerCase().split(/[\s\-_.]+/)) if (w.length >= 4) parts.push(w);
    if (parts.some((p) => p.length >= 3 && (low === p || (p.length >= 4 && low.includes(p))))) throw reject("The password must not contain your e-mail, staff ID or name");
  }
}
// 1234567890 / 9876543210 / 2468…: digits only and evenly stepped
function isRun(s) {
  const d = [...s].map(Number), step = d[1] - d[0];
  return Math.abs(step) <= 2 && d.every((x, i) => i === 0 || (x - d[i - 1] + 10) % 10 === (step + 10) % 10);
}
