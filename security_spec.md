# Security Specification for Samira Traders DMS

## Data Invariants
- Global default-deny catch-all at `/databases/{database}/documents` blocks any unmatched collection.
- All standard operations require an authenticated Firebase Auth session with `email_verified == true` (except `test/connection` health check).
- Admin identity relies strictly on `/admins/{uid}` existence or verified bootstrapped admin emails (`samiratraders1@gmail.com`, `samiratraders.barguna@gmail.com` with `email_verified == true`).
- Every multi-tenant business collection enforces `companyId` isolation matching the authenticated user's `/users/{uid}.companyId` or verified admin access.
- Immutable audit/financial records (`ledger_entries`, `stockMovements`) forbid client deletion and guard against unauthorized mutation.
- User profile updates block self-assigned `role` / `roleId` privilege escalation and `companyId` tampering.

## The Dirty Dozen (Red Team Attack Payloads)
1. Unauthenticated read on `/products` -> **DENY**
2. Unauthenticated write on `/sales` -> **DENY**
3. Spoofed admin login (`email: "samiratraders1@gmail.com"` with `email_verified: false`) attempting write to `/companies/samira-traders` -> **DENY**
4. Regular user self-escalating `role: "admin"` during `/users/{uid}` create or update -> **DENY**
5. Cross-tenant query (`where("companyId", "==", "other-company")`) on `/customers` or `/ledger_entries` -> **DENY**
6. Unfiltered `list` query on `/customers` by a non-admin tenant user -> **DENY**
7. Shadow field injection (`{ uid, email, isSuperAdmin: true }`) on `/admins/{uid}` -> **DENY**
8. Resource exhaustion / ID poisoning (`docId` > 128 chars or containing invalid symbols) -> **DENY**
9. Non-admin attempt to delete `/ledger_entries/{id}` or `/stockMovements/{id}` -> **DENY**
10. Cross-tenant `companyId` mutation during `/products/{id}` update -> **DENY**
11. Unverified user creating `/ledger_entries` with negative `debit` or invalid `ledgerType` -> **DENY**
12. Reading another company's `/users/{otherUid}` PII document -> **DENY**
