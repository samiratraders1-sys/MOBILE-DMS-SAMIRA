import { InventoryMovementType, StockPool } from "../types";

export const ALLOWED_INVENTORY_MOVEMENTS: readonly InventoryMovementType[] = [
  "Purchase",
  "Purchase Return",
  "Assignment",
  "Fresh Return",
  "Damage Return",
  "SubDB Transfer",
  "SubDB Return",
  "Supplier Return",
  "Adjustment",
] as const;

export const STOCK_POOLS: readonly StockPool[] = [
  "Fresh",
  "Reserved",
  "Damage",
  "Claim",
  "SubDB",
] as const;

// Legacy aliases kept solely for backward-compatible reading/normalizing historical records.
export type LegacyMovementType =
  | "PURCHASE"
  | "SALES"
  | "RETURN"
  | "DAMAGE"
  | "FRESH_RETURN"
  | "DAMAGE_RETURN"
  | "FREE"
  | "ADJUSTMENT"
  | "OPENING"
  | "DSR_ASSIGNMENT"
  | "SUB_DB_TRANSFER"
  | "SUPPLIER_CLAIM_RETURN";

export type MovementType = InventoryMovementType | LegacyMovementType;

export interface StockMovement {
  id: string;
  companyId?: string;
  entryKey?: string;
  productId: string;
  productName?: string;
  type: MovementType;
  stockType: StockPool;
  fromPool?: StockPool | "Supplier" | "External";
  toPool?: StockPool | "Customer" | "Supplier" | "Consumed" | "External";
  quantity: number; // Signed delta on primary affected pool (positive = in, negative = out)
  poolDeltas?: Partial<Record<StockPool, number>>;
  previousBalance?: number;
  newBalance?: number;
  referenceType?: string;
  referenceId: string;
  reason?: string;
  date: string;
  timestamp: number;
  isDamage?: boolean; // Backward-compatibility flag for Damage pool
  unitCost?: number;
  unitPrice?: number;
  createdBy?: string;
  approvedBy?: string;
}

export function isCanonicalInventoryMovement(type: string): type is InventoryMovementType {
  return (ALLOWED_INVENTORY_MOVEMENTS as readonly string[]).includes(type);
}

export function normalizeMovementType(type: string, isDamage?: boolean): InventoryMovementType {
  if (isCanonicalInventoryMovement(type)) return type;
  switch (type) {
    case "PURCHASE":
      return "Purchase";
    case "RETURN":
      return "Fresh Return";
    case "FRESH_RETURN":
      return "Fresh Return";
    case "DAMAGE":
    case "DAMAGE_RETURN":
      return "Damage Return";
    case "DSR_ASSIGNMENT":
    case "SALES":
    case "FREE":
      return "Assignment";
    case "SUB_DB_TRANSFER":
      return "SubDB Transfer";
    case "SUPPLIER_CLAIM_RETURN":
      return "Supplier Return";
    case "ADJUSTMENT":
    case "OPENING":
    default:
      return isDamage ? "Damage Return" : "Adjustment";
  }
}
