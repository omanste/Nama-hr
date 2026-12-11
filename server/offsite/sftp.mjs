/* SFTP for off-site backups (ssh2). The server's host key is pinned on first contact (its SHA256 fingerprint, as
 * `ssh-keygen -lf` shows it); if it ever changes, uploads stop until Admin checks and tests again. */
import crypto from "node:crypto";
import path from "node:path/posix";
import { Client } from "ssh2";
import { StoreError } from "./s3.mjs";

export const fingerprint = (key) => "SHA256:" + crypto.createHash("sha256").update(key).digest("base64").replace(/=+$/, "");

/** opts: { host, port, username, password, privateKey, passphrase, folder, hostFp } → a store; .seenFp after connect */
export async function sftpStore(opts) {
  const conn = new Client();
  let seenFp = null;
  const sftp = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => { conn.end(); reject(new StoreError(`No answer from ${opts.host}:${opts.port}`, "network")); }, 20000);
    conn.on("ready", () => conn.sftp((e, s) => { clearTimeout(timer); if (e) { conn.end(); reject(new StoreError(`SFTP is not available on this server: ${e.message}`, "store")); } else resolve(s); }));
    conn.on("error", (e) => {
      clearTimeout(timer);
      if (opts.hostFp && seenFp && seenFp !== opts.hostFp) return reject(new StoreError(`The server's host key changed (now ${seenFp}). Check with whoever runs the server, then remove and re-enter the destination.`, "host_key"));
      reject(new StoreError(e.level === "client-authentication" ? "The username, password or key was refused" : `Can't connect to ${opts.host}: ${e.code || e.message}`, e.level === "client-authentication" ? "auth" : "network"));
    });
    conn.connect({ host: opts.host, port: opts.port || 22, username: opts.username, password: opts.password || undefined,
      privateKey: opts.privateKey || undefined, passphrase: opts.passphrase || undefined, readyTimeout: 20000,
      hostVerifier: (key) => { seenFp = fingerprint(key); return !opts.hostFp || opts.hostFp === seenFp; } });
  });
  const dir = "/" === (opts.folder || "")[0] ? opts.folder : (opts.folder || ".");
  const p = (fn, ...a) => new Promise((res, rej) => sftp[fn](...a, (e, v) => (e ? rej(e) : res(v))));
  // the folder, made if missing (each level)
  if (dir !== ".") {
    let cur = dir.startsWith("/") ? "/" : "";
    for (const part of dir.split("/").filter(Boolean)) {
      cur = cur ? path.join(cur, part) : part;
      try { await p("stat", cur); } catch { try { await p("mkdir", cur); } catch (e) { conn.end(); throw new StoreError(`Can't make the folder ${cur}: ${e.message}`, "store"); } }
    }
  }
  const remote = (name) => (dir === "." ? name : path.join(dir, name));
  const wrap = (f) => async (...a) => { try { return await f(...a); } catch (e) { throw e instanceof StoreError ? e : new StoreError(e.message, "store"); } };
  return {
    seenFp,
    put: wrap(async (name, file) => {
      const tmp = remote(name + ".part");
      await p("fastPut", file, tmp);
      try { await p("unlink", remote(name)); } catch { /* not there */ }
      await p("rename", tmp, remote(name));
    }),
    list: wrap(async (namePrefix) => (await p("readdir", dir)).filter((f) => f.filename.startsWith(namePrefix) && !f.filename.endsWith(".part"))
      .map((f) => ({ name: f.filename, size: f.attrs.size, time: new Date(f.attrs.mtime * 1000).toISOString() }))),
    del: wrap(async (item) => { await p("unlink", remote(item.name)); }),
    close() { conn.end(); },
  };
}
