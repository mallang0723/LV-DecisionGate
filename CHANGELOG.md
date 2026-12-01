# Changelog

## 0.3.0-v3

- Load the first connection and world-book pages during drawer setup. Previously, loading depended on a tab-switch activation event, leaving the initial `Page 1 · Total 0` visible when that event was missed or unavailable. Pagination remains fixed at 50 items with the same authenticated connection request at every viewport size.
- Keep all three settings checkboxes beside their labels at narrow widths, including “Keep require entries on evaluation failure” / “판단 실패 시 require 항목 유지”. Long labels wrap beside the checkbox.
- Add regression coverage for initialization without activation, delayed activation during loading, pagination, and disposal. Rebuild distribution bundles and retain the Lumiverse 1.3.0 frontend compatibility check.

## 0.3.0-v2

- Restrict shared settings saves in operator installations to owner/operator/admin roles, verified through the permission-free `spindle.users.getRole` API using the authenticated sender. Recheck authorization inside the write queue and reject unavailable or unknown roles. User installations remain editable by ordinary users.
- Show an English/Korean administrator-only notice when a shared settings save is denied.
- Add regression coverage for denied writes, forged identity/role payloads, role revocation, lookup failures, user installations, preserved evaluations, localized notices, and built backend replies. Keep the Lumiverse 1.3.0 frontend check against secure-context-only UUID calls, including the rebuilt bundle.
- Rebuild backend and frontend distribution bundles.

## 0.3.0-v1

- Add drawer settings and entry editor, separate Auto/English/Korean interface language, bounded last scores per chat/entry, and the `world_books` permission.
