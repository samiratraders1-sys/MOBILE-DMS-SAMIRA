# SAMIRA DMS PRO — Authoritative Target Architecture Blueprint

> **Status**: Authoritative Architecture (Overrides any previous architecture docs in this repository)
> **Constraint**: Preserve existing UI, existing screens, and existing PWA. Do NOT create a new application or redesign UI.

---

## 1. System Vision
- **Zero Calculation Error**
- **Zero Stock Mismatch**
- **Single Source of Truth**
- **Universal Ledger**
- **Full Audit Trail**
- **Transaction Driven Architecture**

---

## 2. Core Engines (8 Engines)
1. **Transaction Engine**
2. **Inventory Engine**
3. **Ledger Engine**
4. **Claim Engine**
5. **Collection Engine**
6. **Accounting Engine**
7. **Approval Engine**
8. **Reporting Engine**

---

## 3. Accounting Principles
- **Single Source of Truth**: Customer Due, Cash, Inventory, Claims, and Supplier Balance must exist in only one source.
- **Read-Only Reporting**: Reports **never** calculate ad-hoc business math; reports read only from:
  - Ledger (`ledger_entries`)
  - Inventory Movements (`stockMovements` / `inventory_movements`)
  - Approved Transactions

---

## 4. Universal Ledger (`ledger_entries`)
One unified `ledger_entries` system. All ledgers must be derived **only** from `ledger_entries`:
- Customer Ledger
- Supplier Ledger
- DSR Ledger
- Manager Ledger
- Cash Ledger
- Claim Ledger
- Expense Ledger

---

## 5. Inventory Engine Rules
### Stock Types
- `Fresh`
- `Reserved`
- `Damage`
- `Claim`
- `SubDB`

### Allowed Inventory Mutation Events (No Manual Stock Editing)
Inventory changes **only** through:
1. `Purchase`
2. `Purchase Return`
3. `Assignment`
4. `Fresh Return`
5. `Damage Return`
6. `SubDB Transfer`
7. `SubDB Return`
8. `Supplier Return`
9. `Stock Adjustment`

---

## 6. Claim Engine Rules
### Claim Types
- Damage Claim
- Free Claim
- Discount Claim
- Trade Offer Claim
- Price Support Claim
- Transport Claim
- SubDB Claim

### Accounting Treatment
- **Claims are receivable assets.**
- **Claims are NOT profit.**
- **Only Claim Shortage is loss.**

---

## 7. Collection Flow
```
Customer → Collector → Manager → Admin → Bank
```

---

## 8. Profit Formula
```
Regular Sales Profit
+ SubDB Profit
+ Bonus
+ Incentive
+ Other Income
- Expenses
- Claim Shortage
- Bad Debt
= Net Profit
```

---

## 9. Investment Formula
```
Assets - Liabilities = Investment
```
### Assets
- Cash
- Inventory
- Customer Due
- DSR Due
- Manager Due
- Claims Receivable
- Deposits
- Fixed Assets

---

## 10. Approval Flow
```
Draft → Submitted → Verified → Approved → Posted
```
- **No inventory posting before approval.**
- **No ledger posting before approval.**

---

## 11. Delete Policy
- **Delete forbidden.**
- Only allowed corrective actions:
  - `Reverse`
  - `Cancel`
  - `Adjustment`

---

## 12. Reference Stack Note
- Target architecture blueprint references: PostgreSQL, Prisma, NestJS, React, Capacitor (current applet runtime uses React, Vite, Express, Capacitor, and Firebase Firestore — refactor the client/server business engines cleanly without breaking the existing UI/PWA).

---

## 13. Refactoring Scope (Mission)
Refactor **only**:
- Inventory Engine
- Ledger Engine
- Settlement Engine
- Claim Engine
- Collection Engine
- Reporting Engine
- Accounting Engine
