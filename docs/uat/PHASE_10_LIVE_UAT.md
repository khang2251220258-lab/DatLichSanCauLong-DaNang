# Phase 10 live UAT checklist

All rows start LIVE_UAT_PENDING. Use an approved isolated target and synthetic accounts. For mutations, obtain separate approval and capture fixture identifiers before each test. Record environment, role, viewport, expected and actual result, timestamps, and redacted screenshots.

| ID | Role | Action and expected result | Type |
|---|---|---|---|
| U10-01 | Guest | Search by name, district, time and sort across pages. Open detail, images, price and availability. Preview catalog is visibly simulated and cannot book. | Read |
| U10-02 | Guest | Open protected Customer, Owner and Admin pages. No protected payload appears. | Read |
| U10-03 | Customer | Register a synthetic account, sign in through the Customer portal, view/edit allowed profile, sign out, then check reset only through approved test delivery. | Mutation |
| U10-04 | Customer | Accept exact published terms and create a single booking. Repeat read recovery with UUID after a controlled ambiguous response. Confirm no fixed deposit. | Mutation |
| U10-05 | Customer | Quote four recurring occurrences, accept terms and create. Change terms between quote and confirmation for a separate fixture. Conflict in one occurrence blocks the entire request. | Mutation |
| U10-06 | Owner | Sign in through Owner portal and switch assigned Facilities. Check opening hours, courts, pricing, terms and conflict feedback. Verify non-owned IDs are unavailable. | Read |
| U10-07 | Owner/Customer | Confirm and reject separate synthetic bookings; cancel eligible pending/confirmed requests and one occurrence/whole series as appropriate. Confirm only intended slot locks are released. | Mutation |
| U10-08 | Owner | Block and unblock a free court interval; protected interval returns conflict. Booking attempt over a block returns conflict. | Mutation |
| U10-09 | Owner | Check analytics timezone and bounds, filters, status totals and prior period against fixture oracle. Check inactive and blocked capacity and foreign court rejection. | Read |
| U10-10 | Admin | Create synthetic Customer/Owner, edit permitted fields, lock/revoke/unlock, confirm invalid cross-role portals and reject deletion with dependencies. | Mutation |
| U10-11 | Admin/Owner | Assign new Facility in DRAFT, Owner configures, Admin approves. Verify appearance and availability only after required eligibility checks. | Mutation |
| U10-12 | Admin | Run analytics with current/previous period. Exclude classified synthetic/preview data. Verify the TERMS_V2 booking detail has no management controls. | Read |
| U10-13 | Customer/Owner | Open notifications, confirm correct role/booking links. Mark one and then all as read, reread and verify persisted states. | Read and separately approved mutation |
| U10-14 | All | At 1280x800 and 375x812 verify no document overflow, reachable CTAs, visible keyboard focus and controlled table/heatmap scroll. Include 768x1024 tablet. | Read |

Before concluding, review unexpected 401/403/422/500, console errors, screenshot privacy, and source/target identity. Local browser mocks and unit tests belong to offline evidence. Live sessions and business writes need the approved UAT runtime.
