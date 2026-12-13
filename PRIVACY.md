# Privacy and local data

Updated November 4, 2026, for the native migration and workflow follow-up.

## Local storage

Sentra has no application-account service or automatic telemetry uploader in this implementation. Accounts, preferences, saved server history, migration backups, and explicitly captured network metadata are stored locally. Roblox also writes its own logs independently of Sentra.

The account payload is encrypted with AES-256-GCM. Without a master password, a key is protected by macOS Keychain or Windows DPAPI. With a PIN/master password, Argon2id derives the key. Startup preferences and vault lockout metadata are readable without unlocking. An unlocked application necessarily holds decrypted credentials in memory; encryption does not protect against malware running as the same OS user.

Migration preserves original files before conversion. Those backups retain their original security properties and may contain plaintext cookies or legacy ciphertext. User-selected exports, screenshots, clipboard contents, crash reports, and third-party application logs are outside the account vault. Protect and remove them deliberately when no longer needed.

## Network destinations

- Roblox APIs receive the account credential needed for an authenticated operation. Roblox webviews receive cookies only for the selected account; they have no Sentra native permissions.
- Roblox's CDN supplies avatars, assets, version metadata, and managed Player packages. Network peers see the device's IP address.
- Rolimons is contacted by the associated public catalog/player-information views. Roblox cookies are not attached to these requests.
- Public IP/location lookups use the explicitly allowed `ipwho.is` or `ipapi.co` endpoints when the relevant workflow requests them.
- Server region lookup runs only after selecting Locate or Locate regions. It obtains server connection information from Roblox, then sends the server IP to `ipapi.co` over HTTPS, without a Roblox credential. Results are approximate and cached in memory for 15 minutes; pausing lookup stops scheduling further requests after pending requests finish.
- Optional Discord Rich Presence communicates with the locally running Discord application, which can publish the chosen activity through Discord. Privacy/minimal mode reduces the activity detail. Discord webhook alerts are not implemented in this migration.
- Optional custom fonts load a stylesheet from `fonts.googleapis.com` and font files from `fonts.gstatic.com`. These services see the device's IP address. Sentra's default Geist and JetBrains Mono fonts are bundled and do not need a Google Fonts request.
- A user-selected external link opens the system browser and is governed by that site's policies. Automatic application updates are disabled until a Sentra-owned signed feed is configured.

Authenticated native HTTP is restricted to approved HTTPS destinations, rejects arbitrary credential headers, and strips secrets from diagnostic request metadata. Remote account webviews cannot invoke native account, filesystem, or process commands.

## Diagnostics and disclosure

Diagnostic export is explicit, bounded, and redacted. Network capture is opt-in and records metadata rather than request/response bodies or cookies. Redaction is not a guarantee that a report contains no identifying information: review reports before sharing them. The raw Roblox log viewer can show identifying information from Roblox's own files.

Revealing/exporting cookies and passwords is an explicit action. Treat copied cookies as passwords. Clipboard-history exclusion and automatic clipboard expiry from RoALT are not implemented here; clear the clipboard yourself when appropriate. Locking the vault clears account queries, native credential caches, and authenticated webviews, but cannot revoke a credential already copied elsewhere.

## Test mode

`SENTRA_TEST_MODE=1` requires an absolute `SENTRA_DATA_DIR`. It uses a local test key and private renderer storage rather than the normal OS key and browser profile. Test data is not production-secure storage. Never place real credentials in an isolated verification directory.
