# Changelog

## 0.3.0-v2

- Restrict shared settings saves in operator installations to owner/operator/admin roles, verified through the permission-free `spindle.users.getRole` API using the authenticated sender. Recheck authorization inside the write queue and reject unavailable or unknown roles. User installations remain editable by ordinary users.
- Show an English/Korean administrator-only notice when a shared settings save is denied.
- Add regression coverage for denied writes, forged identity/role payloads, role revocation, lookup failures, user installations, preserved evaluations, localized notices, and built backend replies. Keep the Lumiverse 1.3.0 frontend check against secure-context-only UUID calls, including the rebuilt bundle.
- Rebuild backend and frontend distribution bundles.

## 0.3.0-v1

- Add drawer settings and entry editor, separate Auto/English/Korean interface language, bounded last scores per chat/entry, and the `world_books` permission.
