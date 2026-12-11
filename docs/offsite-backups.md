# Off-site backups — setting up the destinations

Settings › Backup (Admin) sends backups on a schedule to storage outside the portal's server. The steps below are also
shown on the page («How to set it up»). Keys, passwords and sign-ins are sealed with the server's master key
(`AI_SECRET`, or the file `DATA_DIR/.ai-master`) and never shown again; a database copied to another server carries no
usable key, so they are entered again there.

## Backblaze B2 (recommended)
1. Buckets › Create a Bucket — **Private**, e.g. `nama-hr-backups`. Note its **Endpoint** (`s3.<region>.backblazeb2.com`).
2. Lifecycle settings: «Keep only the last version», so copies the portal deletes are really removed.
3. Application Keys › Add a New Application Key — **this bucket only**, Read and Write. Copy the `keyID` and the
   `applicationKey` (shown once).
4. In the portal: Add destination › Backblaze B2, paste them, Save, Test.

## S3-compatible (Amazon S3, Wasabi, Cloudflare R2, MinIO)
- A private bucket and an access key limited to it (upload, list, delete).
- Endpoint: Amazon `https://s3.<region>.amazonaws.com` (turn «Path-style» off); Wasabi `https://s3.<region>.wasabisys.com`;
  R2 `https://<account-id>.r2.cloudflarestorage.com` with region `auto`; MinIO its own https address.

## SFTP
- A user on the server just for backups, with its own folder; a password or a private key (OpenSSH or PEM).
- On the first good Test the server's host-key fingerprint (`SHA256:…`) is saved. If it ever changes, uploads stop until
  the destination is checked and saved again with the new server details.

## Google Drive
1. console.cloud.google.com › new project › APIs & Services › Library › **Google Drive API** › Enable.
2. OAuth consent screen: fill it in, then **Publishing status: In production** (in «Testing» Google ends the sign-in
   after 7 days). The scope used is `drive.file`: the portal sees only the files and folder it made.
3. Credentials › Create OAuth client ID › **Web application** › Authorized redirect URI: the address shown on the page,
   `https://<portal>/api/admin/offsite/oauth/callback`.
4. Paste the client ID and secret, Save, then **Connect** and sign in with the account that keeps the backups.

## OneDrive
1. portal.azure.com › Microsoft Entra ID › App registrations › New registration. Redirect URI: **Web**, the address
   shown on the page.
2. Certificates & secrets › New client secret — copy the **Value**; note its expiry and renew it before then.
3. API permissions › Microsoft Graph › Delegated: `Files.ReadWrite`, `offline_access`.
4. Paste the Application (client) ID and the secret; Tenant `common` (or your tenant ID for a single-tenant app). Save,
   then **Connect**.

## How runs work
- A schedule runs once for each scheduled time (Muscat). A schedule saved after today's time first runs at the next one.
- A failed run is tried once more a minute later; the system Admin gets a notification (in the portal, and by e-mail /
  WhatsApp when those are on).
- After a good upload, the oldest copies **made by that schedule** beyond «Copies to keep» are deleted there.
- Files are built in `DATA_DIR/backups` and deleted once sent. The nightly local copy is unchanged.
- To restore: download the file from the storage, then use «Restore from a backup» (.db) or Admin › HR backup (.zip).
- A full restore keeps this server's off-site destinations and schedules as they are.
