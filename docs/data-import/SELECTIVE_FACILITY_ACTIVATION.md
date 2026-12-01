# Selective activation of the exact five demo facilities

This runbook is preparation only. It does not grant permission to submit or approve a Facility. Each write requires a fresh, explicit user approval. Never retry a write whose result is unknown.

Exact scope: `DEMO-FAC-005 -> 6`, `DEMO-FAC-002 -> 3`, `DEMO-FAC-007 -> 7`, `DEMO-FAC-004 -> 5`, and `DEMO-FAC-018 -> 18`. The local target is `booking_v3_demo`, OID `17552`, fingerprint `692edee3a38679452446790d`.

## 1. Start the user-controlled runtimes

Use two independent Windows PowerShell 5.1 windows. Start the backend only with the guarded demo launcher documented in `backend/docs/BOOKING_V3_DEMO_ENVIRONMENT.md`, with the dedicated demo URL, expected OID, fingerprint, and both manual-session confirmations. Do not use bare `npm run dev` for the backend. Keep its PASS preflight, advisory lock, heartbeat, and manifest visible.

In the second window start the main React/Vite frontend from `frontend` with:

```powershell
$env:VITE_API_BASE_URL = 'http://localhost:3000/api/v1'
$env:VITE_BOOKING_V3_FLOW_VARIANT = 'DIRECT_OWNER_CONTACT'
npm.cmd run dev -- --host localhost --port 5173 --strictPort
```

Before any write, verify backend and frontend HTTP 200, fresh heartbeat, lock PASS, failures `0`, exact database identity, and no other live runner.

## 2. Exact-five read-only precheck

Use the APPLIED_VERIFIED result artifact for approval `43c5671d-6e34-41e5-868c-5b2d39d7a0a0`. Run from `backend`:

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\scripts\run-demo-facility-selective-cutover-readonly.ps1 `
  -ImportResultPath '.\.booking-v3-demo\demo_facility_import_43c5671d-6e34-41e5-868c-5b2d39d7a0a0.json.result.json' `
  -Precheck
```

The verifier requires all five Facilities to be DRAFT, owned by User #3, with valid core/Court/PriceRule/Policy data. It binds the APPLIED_VERIFIED import result to the independently verified Booking-create reconciliation and post-confirm artifacts, then checks the entire accepted graph in one snapshot: 44 Facilities, 144 Courts, 44 PriceRules, 44 CancellationPolicies, Bookings #1/#2, Slots #1–#4, the two Booking #2 locks, Events #1–#4, Notifications #1–#4, and no Refund. Missing or extra catalog/booking/lock/reconciliation rows are BLOCKED. The transaction always ends with explicit rollback; rollback failure is also BLOCKED.

PASS prints each exact Facility ID as `DRAFT VERIFIED` and reports `UNRESOLVED MUTATIONS: NONE_BY_EXACT_TRUSTED_GRAPH`. This classification is deliberately limited to the durable exact graph and trusted reconciliation artifacts. It does not claim that an unaudited request which left no durable database effect never occurred. A missing/stale provenance artifact, unknown classification, unexpected row, wrong state, or graph drift must remain BLOCKED. Do not delete or edit data/artifacts to force PASS, and never retry a mutation based on a failed precheck.

## 3. Owner submit, one exact ID at a time

After a separate approval for the named Facility ID, sign in as existing Owner #3 in a user-controlled Chromium session, open `/owner/facilities/<id>`, and submit once. The UI sends at most one POST. It then performs an exact-ID authoritative GET. Continue only when the UI/API confirms PENDING. If the result remains unresolved, stop and do not submit that or another Facility.

Repeat only after a new explicit approval for the next exact ID. Do not create accounts or Facilities.

## 4. Admin approve, one exact ID at a time

After a separate approval for the named PENDING Facility, sign in as the existing Admin in a separate browser context, open `/admin/facilities/<id>`, and approve once. Authoritatively refetch the same ID and continue only when ACTIVE is confirmed. Any unknown result stops the procedure without retry.

The private demo phone/Zalo must have a separate owner-controlled authorization before these records are made public. Do not print the values in logs or evidence.

## 5. Trusted post-activation evidence

For the separately activated single-facility subset `DEMO-FAC-005 -> 6`, run the same guarded verifier with the explicit subset selector. This mode requires Facility #6 ACTIVE, Facilities #3/#5/#7/#18 DRAFT, exact imported children/configuration, the complete protected historical graph, two independently rolled-back snapshots, and public API scope containing only #6 among the exact five:

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\scripts\run-demo-facility-selective-cutover-readonly.ps1 `
  -ImportResultPath '.\.booking-v3-demo\demo_facility_import_43c5671d-6e34-41e5-868c-5b2d39d7a0a0.json.result.json' `
  -ActivatedDemoId 'DEMO-FAC-005' `
  -OutputPath '.\.booking-v3-demo\selective_cutover_evidence_<new-id>.json'
```

No other single-facility selector is accepted by this task. Omitting `-ActivatedDemoId` preserves the legacy all-five ACTIVE verification.

After all exact five are independently confirmed ACTIVE, create a new evidence path and run:

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\scripts\run-demo-facility-selective-cutover-readonly.ps1 `
  -ImportResultPath '.\.booking-v3-demo\demo_facility_import_43c5671d-6e34-41e5-868c-5b2d39d7a0a0.json.result.json' `
  -OutputPath '.\.booking-v3-demo\selective_cutover_evidence_<new-id>.json'
```

This reads two independent database snapshots around local public-list/detail HTTP checks. It does not claim that HTTP and PostgreSQL share one snapshot; it instead requires their protected database fingerprints to match before and after HTTP.

## 6. Generate the main-site cutover manifest

Only with trusted PASS evidence, from `frontend` run:

```powershell
node .\scripts\generate-selective-demo-catalog-cutover.js `
  --import-result '..\backend\.booking-v3-demo\demo_facility_import_43c5671d-6e34-41e5-868c-5b2d39d7a0a0.json.result.json' `
  --evidence '..\backend\.booking-v3-demo\selective_cutover_evidence_<new-id>.json' `
  --output '.\src\generated\demoCatalogCutover.json'
```

The generator accepts only its trusted producer, exact import provenance/mappings, verified historical graph, consistent before/after database snapshots, and ACTIVE public HTTP evidence. Until this succeeds, the checked-in manifest remains `verified:false`.

## 7. Acceptance checks

Check `/facilities`, each exact `/facilities/<id>`, availability, API-derived Courts/prices/policy, placeholder rendering without FacilityImage, `/demo-catalog`, and direct demo-card redirects. Each activated mapping must appear once: the API card remains and its matching demo card is suppressed/redirected. All other demo cards stay non-bookable. Do not create a Booking as part of activation acceptance.
