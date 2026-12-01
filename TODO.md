# TODO

## Updates form

- 2026-09-23: Archived Updates need a status filter in the activity list (`and=status=archived`).
- 2026-09-23: CSS nit: spacing of the new Update form rows.
- 2026-09-24: the Update image picker loads full-size originals as thumbnails (update-image-picker.component.html); there is no thumbnail service yet.
- 2026-11-27 eagle-admin: F10 branch feat/f10-document-intake e417868c is reviewd-approved and local only; no push until Daniel has seen A2, A3 and A4 locally and DEMI intake is live on test.
- 2026-11-27 eagle-admin: notification document rows cannot open a detail screen: no `project-notification-documents/detail/:docId` route in app-routing.module.ts, and project-notification-document-table-rows.component.ts:59 guard always fails (toast). Predates F10; needs a route and a screen.
- 2026-12-01 eagle-admin: F10 Amendment 10: T2b steps 4 to 6 (notification upload, comment with attachment, Update record) each need Daniel's go; Daniel decides at the screen review whether the Upload & Publish button ships. Branch feat/f10-document-intake stays local.
- 2026-11-04 eagle-admin: project delete has no UI action (only `ProjectService.delete()` exists, nothing calls it) and All Projects shows DEMI-deleted rows unmarked; decide: add a Delete action and a deleted marker or filter, or leave as is.
- 2026-10-03 eagle-admin: prod OpenShift `eagle-admin` objects stay (Daniel 2026-11-04: scale to 0, never delete); Deployment at 0, Route `eagle-admin-direct`, ConfigMap, imagestreams kept as rollback. Remove line once DEMI admin reads are prod and rollback window agreed.
- 2026-10-03 eagle-admin: CSP `img-src` blocked-uri `about` on the admin matrix page, source not in src or deps (harmless); pin it via DevTools `source-file`.
- 2026-10-01 eagle-admin: no 2025 Act form; still hard-codes 2002 and 2018.
- 2026-10-15 eagle-admin: vc project filter: waits on Daniel's option choice (default: do not build); comment-period keyword box stays hidden.
- 2026-11-06 eagle-admin: 34 Track-only test rows (no `eagleId`) lack EPD and region, so Save is refused ("You must select an EPD"); decide whether staff fill them in or the form relaxes for Track-only rows.
- 2026-11-06 eagle-admin: delete dead `PROJECT_STATUS` (`src/app/shared/utils/constants.ts:384`) and its two unused component properties (`form-tab-2002.component.ts:94`, `form-tab-2018.component.ts:109`); nothing has read it since 4ca7f2af5 removed the status dropdown.
- 2026-11-24 eagle-admin: before `/api/search` is rerouted from eagle-api to DEMI, confirm prod eagle-admin no longer calls `dataset=Item`, `User` or `Group` (prod build is `origin/main` from 2026-01-14 and still does; `develop` does not).
