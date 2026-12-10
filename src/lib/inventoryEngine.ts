import {
  StockMovement,
  MovementType,
  ALLOWED_INVENTORY_MOVEMENTS,
  isCanonicalInventoryMovement,
  normalizeMovementType,
} from "./stockMovement";
import { InventoryMovementType, ProductStockPools, StockPool } from "../types";
import { db } from "./firebase";
import { collection, doc, runTransaction, serverTimestamp } from "firebase/firestore";

const DEMO_PRODUCTS_KEY = "demo_coll_products";
const DEMO_MOVEMENTS_KEY = "demo_coll_stockMovements";
const DEMO_LOGS_KEY = "demo_coll_activity_logs";

const isDemoModeActive = (): boolean =>
  typeof window !== "undefined" && localStorage.getItem("demo_user_session") !== null;

const sanitizeDocId = (raw: string): string =>
  raw.replace(/[^a-zA-Z0-9_-]/g, "_").slice(0, 120);

const emitLocalDbChange = (collectionName: string) => {
  if (typeof window !== "undefined") {
    window.dispatchEvent(
      new CustomEvent("local-db-change", { detail: { collectionName } })
    );
  }
};

/**
 * Extract the 5 canonical Stock Pools from a product record.
 * `Fresh` always mirrors `freshStock ?? stock ?? 0` so all existing UI reading `product.stock`
 * remains 100% consistent without requiring any UI rewrite.
 */
export const getProductStockPools = (product: any): ProductStockPools => {
  if (!product) {
    return { Fresh: 0, Reserved: 0, Damage: 0, Claim: 0, SubDB: 0 };
  }
  const fresh = Number(product.freshStock !== undefined ? product.freshStock : product.stock || 0) || 0;
  const reserved = Number(product.reservedStock || 0) || 0;
  const damage = Number(product.damageStock || 0) || 0;
  const claim = Number(product.claimStock || 0) || 0;
  const subDb = Number(product.subDbStock || 0) || 0;

  return {
    Fresh: fresh,
    Reserved: reserved,
    Damage: damage,
    Claim: claim,
    SubDB: subDb,
  };
};

/**
 * Derive all 5 pool balances deterministically from stockMovements history.
 */
export const calculateAllProductPools = (
  movements: StockMovement[],
  productId: string
): ProductStockPools => {
  const pools: ProductStockPools = {
    Fresh: 0,
    Reserved: 0,
    Damage: 0,
    Claim: 0,
    SubDB: 0,
  };

  movements
    .filter((m) => m.productId === productId)
    .forEach((m) => {
      if (m.poolDeltas) {
        (Object.keys(m.poolDeltas) as StockPool[]).forEach((pool) => {
          pools[pool] = (pools[pool] || 0) + Number(m.poolDeltas?.[pool] || 0);
        });
        return;
      }

      // Fallback for legacy movements that did not store poolDeltas
      const pool: StockPool = m.stockType || (m.isDamage ? "Damage" : "Fresh");
      pools[pool] = (pools[pool] || 0) + Number(m.quantity || 0);
    });

  return pools;
};

// Engine to calculate Fresh stock based on movements
export const calculateStock = (movements: StockMovement[], productId: string): number => {
  return calculateAllProductPools(movements, productId).Fresh;
};

// Engine to calculate Damage stock based on movements
export const calculateDamageStock = (movements: StockMovement[], productId: string): number => {
  return calculateAllProductPools(movements, productId).Damage;
};

// Engine to calculate any specific pool balance from movements
export const calculatePoolStock = (
  movements: StockMovement[],
  productId: string,
  pool: StockPool
): number => {
  return calculateAllProductPools(movements, productId)[pool];
};

// Calculate Inventory Closing Metrics: Opening + Purchases - Total Stock Out = Closing Stock
export const calculateInventoryClosingReport = (
  movements: StockMovement[],
  productId: string,
  openingStock: number = 0
) => {
  const pMovements = movements.filter((m) => m.productId === productId);

  const purchases = pMovements
    .filter((m) => {
      const norm = normalizeMovementType(m.type, m.isDamage);
      return norm === "Purchase" || norm === "Fresh Return" || norm === "SubDB Return";
    })
    .reduce((sum, m) => sum + Math.abs(Number(m.quantity || 0)), 0);

  const stockOut = pMovements
    .filter((m) => {
      const norm = normalizeMovementType(m.type, m.isDamage);
      return norm === "Assignment" || norm === "Purchase Return" || norm === "SubDB Transfer";
    })
    .reduce((sum, m) => sum + Math.abs(Number(m.quantity || 0)), 0);

  const closingStock = openingStock + purchases - stockOut;

  return { openingStock, purchases, stockOut, closingStock };
};

/**
 * Converts total pieces into "X Ctn Y Pcs" string representation
 */
export const formatCartonPcs = (totalPcs: number, packSize: number = 1): string => {
  if (!packSize || packSize <= 1) return `${totalPcs} Pcs`;
  const cartons = Math.floor(totalPcs / packSize);
  const pcs = totalPcs % packSize;
  if (cartons === 0) return `${pcs} Pcs`;
  if (pcs === 0) return `${cartons} Ctn`;
  return `${cartons} Ctn ${pcs} Pcs`;
};

export interface InventoryMovementRequest {
  productId: string;
  movementType: InventoryMovementType;
  /**
   * Quantity in pieces:
   * - For all operational movements (Purchase, Purchase Return, Assignment, Fresh Return, Damage Return, SubDB Transfer, SubDB Return, Supplier Return): positive magnitude (> 0).
   * - For Adjustment: signed delta (+ for add, - for subtract).
   */
  quantity: number;
  referenceType?: string;
  referenceId: string;
  entryKey?: string;
  /** Target pool for Adjustment, Supplier Return ('Damage'|'Claim'), or Claim transitions */
  stockType?: StockPool;
  /**
   * Context flags for multi-pool transitions:
   * - Assignment: 'RESERVE' (Fresh -> Reserved, default for Loadsheet) or 'CONSUME_FRESH' (Direct Approved POS/Sale) or 'SETTLE_RESERVED' (DSR sold quantity clearing Reserved)
   * - Fresh Return: 'FROM_RESERVED' (default for loadsheet returns: Reserved -> Fresh) or 'FROM_CUSTOMER' (Direct sales return: +Fresh)
   * - Damage Return: 'FROM_RESERVED' (loadsheet damage: Reserved -> Damage) or 'DIRECT' (+Damage)
   */
  transitionMode?:
    | "RESERVE"
    | "CONSUME_FRESH"
    | "SETTLE_RESERVED"
    | "FROM_RESERVED"
    | "FROM_CUSTOMER"
    | "DIRECT"
    | "TO_CLAIM"
    | "FROM_CLAIM";
  reason?: string;
  unitCost?: number;
  unitPrice?: number;
  date?: string;
  createdBy?: string;
  approvedBy?: string;
  /** Only true for backward-compatibility with pre-refactor open loadsheets/Shipments lacking Reserved/SubDB pool history */
  allowLegacyPoolFallback?: boolean;
  /** Only true when caller intentionally confirmed negative stock override (never used on Adjustment) */
  allowNegativeFresh?: boolean;
}

export interface AppliedMovementResult {
  movementId: string;
  productId: string;
  movementType: InventoryMovementType;
  poolsAfter: ProductStockPools;
  skippedDuplicate?: boolean;
}

function resolvePoolTransitions(
  req: InventoryMovementRequest,
  currentPools: ProductStockPools
): {
  primaryPool: StockPool;
  signedQuantity: number;
  poolDeltas: Partial<Record<StockPool, number>>;
  fromPool: StockPool | "Supplier" | "External";
  toPool: StockPool | "Customer" | "Supplier" | "Consumed" | "External";
} {
  if (!isCanonicalInventoryMovement(req.movementType)) {
    throw new Error(
      `Invalid inventory movement type '${req.movementType}'. Allowed types: ${ALLOWED_INVENTORY_MOVEMENTS.join(", ")}`
    );
  }

  const rawQty = Number(req.quantity);
  if (isNaN(rawQty) || rawQty === 0) {
    throw new Error(`Invalid movement quantity for product ${req.productId}: ${req.quantity}`);
  }

  const absQty = Math.abs(rawQty);

  switch (req.movementType) {
    case "Purchase":
      return {
        primaryPool: "Fresh",
        signedQuantity: absQty,
        poolDeltas: { Fresh: absQty },
        fromPool: "Supplier",
        toPool: "Fresh",
      };

    case "Purchase Return":
      return {
        primaryPool: "Fresh",
        signedQuantity: -absQty,
        poolDeltas: { Fresh: -absQty },
        fromPool: "Fresh",
        toPool: "Supplier",
      };

    case "Assignment": {
      const mode = req.transitionMode || "RESERVE";
      if (mode === "SETTLE_RESERVED") {
        // Settle previously reserved van loadsheet stock cleanly
        const reservedDeduct = req.allowLegacyPoolFallback
          ? Math.min(currentPools.Reserved, absQty)
          : absQty;
        return {
          primaryPool: "Reserved",
          signedQuantity: -reservedDeduct,
          poolDeltas: reservedDeduct > 0 ? { Reserved: -reservedDeduct } : {},
          fromPool: "Reserved",
          toPool: "Customer",
        };
      }
      if (mode === "CONSUME_FRESH") {
        return {
          primaryPool: "Fresh",
          signedQuantity: -absQty,
          poolDeltas: { Fresh: -absQty },
          fromPool: "Fresh",
          toPool: "Customer",
        };
      }
      // Default 'RESERVE': Loadsheet assignment moves Fresh -> Reserved
      return {
        primaryPool: "Reserved",
        signedQuantity: absQty,
        poolDeltas: { Fresh: -absQty, Reserved: absQty },
        fromPool: "Fresh",
        toPool: "Reserved",
      };
    }

    case "Fresh Return": {
      const mode = req.transitionMode || "FROM_RESERVED";
      if (mode === "FROM_CUSTOMER") {
        return {
          primaryPool: "Fresh",
          signedQuantity: absQty,
          poolDeltas: { Fresh: absQty },
          fromPool: "External",
          toPool: "Fresh",
        };
      }
      const reservedDrain = req.allowLegacyPoolFallback
        ? Math.min(currentPools.Reserved, absQty)
        : absQty;
      const poolDeltas: Partial<Record<StockPool, number>> = { Fresh: absQty };
      if (reservedDrain > 0) poolDeltas.Reserved = -reservedDrain;
      return {
        primaryPool: "Fresh",
        signedQuantity: absQty,
        poolDeltas,
        fromPool: "Reserved",
        toPool: "Fresh",
      };
    }

    case "Damage Return": {
      const mode = req.transitionMode || "DIRECT";
      const poolDeltas: Partial<Record<StockPool, number>> = { Damage: absQty };
      if (mode === "FROM_RESERVED") {
        const reservedDrain = req.allowLegacyPoolFallback
          ? Math.min(currentPools.Reserved, absQty)
          : absQty;
        if (reservedDrain > 0) poolDeltas.Reserved = -reservedDrain;
      }
      return {
        primaryPool: "Damage",
        signedQuantity: absQty,
        poolDeltas,
        fromPool: mode === "FROM_RESERVED" ? "Reserved" : "External",
        toPool: "Damage",
      };
    }

    case "SubDB Transfer":
      return {
        primaryPool: "SubDB",
        signedQuantity: absQty,
        poolDeltas: { Fresh: -absQty, SubDB: absQty },
        fromPool: "Fresh",
        toPool: "SubDB",
      };

    case "SubDB Return": {
      const subDbDrain = req.allowLegacyPoolFallback
        ? Math.min(currentPools.SubDB, absQty)
        : absQty;
      const poolDeltas: Partial<Record<StockPool, number>> = { Fresh: absQty };
      if (subDbDrain > 0) poolDeltas.SubDB = -subDbDrain;
      return {
        primaryPool: "Fresh",
        signedQuantity: absQty,
        poolDeltas,
        fromPool: "SubDB",
        toPool: "Fresh",
      };
    }

    case "Supplier Return": {
      if (req.transitionMode === "TO_CLAIM") {
        const dmgDrain = req.allowLegacyPoolFallback
          ? Math.min(currentPools.Damage, absQty)
          : absQty;
        return {
          primaryPool: "Claim",
          signedQuantity: absQty,
          poolDeltas: dmgDrain > 0 ? { Damage: -dmgDrain, Claim: absQty } : { Claim: absQty },
          fromPool: "Damage",
          toPool: "Claim",
        };
      }
      const srcPool: StockPool = req.stockType === "Claim" || req.transitionMode === "FROM_CLAIM" ? "Claim" : "Damage";
      const drain = req.allowLegacyPoolFallback
        ? Math.min(currentPools[srcPool], absQty)
        : absQty;
      return {
        primaryPool: srcPool,
        signedQuantity: -drain,
        poolDeltas: drain > 0 ? { [srcPool]: -drain } : {},
        fromPool: srcPool,
        toPool: "Supplier",
      };
    }

    case "Adjustment": {
      if (!req.reason || !req.reason.trim()) {
        throw new Error("Stock Adjustment requires an explicit audit reason.");
      }
      const targetPool: StockPool = req.stockType || "Fresh";
      return {
        primaryPool: targetPool,
        signedQuantity: rawQty,
        poolDeltas: { [targetPool]: rawQty },
        fromPool: rawQty < 0 ? targetPool : "External",
        toPool: rawQty > 0 ? targetPool : "Consumed",
      };
    }
  }
}

/**
 * Atomic ERP Inventory Transaction Engine
 * Updates product stock pools (Fresh, Reserved, Damage, Claim, SubDB) AND logs immutable
 * stockMovements entries atomically inside a single Firestore transaction (or atomic Demo Mode store).
 * Enforces strictly 9 movement types and prevents negative stock pool corruption.
 */
export const applyInventoryMovements = async (
  requests: InventoryMovementRequest[]
): Promise<AppliedMovementResult[]> => {
  const validRequests = requests.filter((r) => Number(r.quantity) !== 0);
  if (validRequests.length === 0) return [];

  const companyId =
    (typeof window !== "undefined" && localStorage.getItem("companyId")) || "samira-traders";
  const nowIso = new Date().toISOString();
  const nowTs = Date.now();

  if (isDemoModeActive()) {
    const rawProducts = localStorage.getItem(DEMO_PRODUCTS_KEY);
    const productsList: any[] = rawProducts ? JSON.parse(rawProducts) : [];

    const rawMovements = localStorage.getItem(DEMO_MOVEMENTS_KEY);
    const movementsList: StockMovement[] = rawMovements ? JSON.parse(rawMovements) : [];

    const workingPools = new Map<string, { index: number; pools: ProductStockPools; product: any }>();
    const results: AppliedMovementResult[] = [];
    const newMovements: StockMovement[] = [];

    for (const req of validRequests) {
      if (req.entryKey && movementsList.some((m) => m.entryKey === req.entryKey)) {
        const idx = productsList.findIndex((p) => p.id === req.productId);
        const existingPools = getProductStockPools(idx >= 0 ? productsList[idx] : undefined);
        results.push({
          movementId: `sm_${sanitizeDocId(req.entryKey)}`,
          productId: req.productId,
          movementType: req.movementType,
          poolsAfter: existingPools,
          skippedDuplicate: true,
        });
        continue;
      }

      let state = workingPools.get(req.productId);
      if (!state) {
        const idx = productsList.findIndex((p) => p.id === req.productId);
        if (idx < 0) {
          throw new Error(`Product not found in inventory (ID: ${req.productId})`);
        }
        state = {
          index: idx,
          pools: getProductStockPools(productsList[idx]),
          product: productsList[idx],
        };
        workingPools.set(req.productId, state);
      }

      const resolved = resolvePoolTransitions(req, state.pools);
      const nextPools: ProductStockPools = { ...state.pools };

      (Object.keys(resolved.poolDeltas) as StockPool[]).forEach((pool) => {
        const delta = Number(resolved.poolDeltas[pool] || 0);
        const nextVal = (nextPools[pool] || 0) + delta;
        if (nextVal < 0) {
          if (pool === "Fresh" && req.allowNegativeFresh) {
            nextPools[pool] = nextVal;
          } else {
            throw new Error(
              `অপর্যাপ্ত ${pool} স্টক (${state!.product.name || req.productId}): বর্তমান ${nextPools[pool]}, প্রয়োজন ${Math.abs(delta)}`
            );
          }
        } else {
          nextPools[pool] = nextVal;
        }
      });

      const movId = req.entryKey
        ? `sm_${sanitizeDocId(req.entryKey)}`
        : `sm_${nowTs}_${Math.random().toString(36).slice(2, 8)}`;

      const movementDoc: StockMovement = {
        id: movId,
        companyId,
        ...(req.entryKey ? { entryKey: req.entryKey } : {}),
        productId: req.productId,
        productName: state.product.name || "",
        type: req.movementType,
        stockType: resolved.primaryPool,
        fromPool: resolved.fromPool,
        toPool: resolved.toPool,
        quantity: resolved.signedQuantity,
        poolDeltas: resolved.poolDeltas,
        previousBalance: state.pools[resolved.primaryPool],
        newBalance: nextPools[resolved.primaryPool],
        referenceType: req.referenceType || req.movementType.toLowerCase().replace(/\s+/g, "_"),
        referenceId: req.referenceId,
        ...(req.reason ? { reason: req.reason } : {}),
        date: req.date || nowIso,
        timestamp: nowTs,
        isDamage: resolved.primaryPool === "Damage",
        unitCost: Number(req.unitCost ?? state.product.cost ?? 0) || 0,
        unitPrice: Number(req.unitPrice ?? state.product.price ?? 0) || 0,
        createdBy: req.createdBy || "system",
        ...(req.approvedBy ? { approvedBy: req.approvedBy } : {}),
      };

      state.pools = nextPools;
      newMovements.push(movementDoc);
      results.push({
        movementId: movId,
        productId: req.productId,
        movementType: req.movementType,
        poolsAfter: nextPools,
      });
    }

    if (newMovements.length > 0) {
      workingPools.forEach((st) => {
        productsList[st.index] = {
          ...productsList[st.index],
          stock: st.pools.Fresh,
          freshStock: st.pools.Fresh,
          reservedStock: st.pools.Reserved,
          damageStock: st.pools.Damage,
          claimStock: st.pools.Claim,
          subDbStock: st.pools.SubDB,
          updatedAt: nowIso,
        };
      });
      localStorage.setItem(DEMO_PRODUCTS_KEY, JSON.stringify(productsList));
      localStorage.setItem(
        DEMO_MOVEMENTS_KEY,
        JSON.stringify([...newMovements, ...movementsList])
      );

      // Write audit log for Adjustments
      const adjustmentMovs = newMovements.filter((m) => m.type === "Adjustment");
      if (adjustmentMovs.length > 0) {
        const rawLogs = localStorage.getItem(DEMO_LOGS_KEY);
        const logs = rawLogs ? JSON.parse(rawLogs) : [];
        adjustmentMovs.forEach((adj) => {
          logs.unshift({
            id: `log_${adj.id}`,
            actionType: "stock_adjustment",
            userEmail: adj.createdBy || "system",
            details: `স্টক সমন্বয় (${adj.stockType}): ${adj.productName || adj.productId} | পরিমাণ: ${adj.quantity} | কারণ: ${adj.reason || "Adjustment"}`,
            createdAt: nowIso,
          });
        });
        localStorage.setItem(DEMO_LOGS_KEY, JSON.stringify(logs));
      }

      emitLocalDbChange("products");
      emitLocalDbChange("stockMovements");
    }

    return results;
  }

  if (!db) {
    throw new Error("Firestore database is not initialized");
  }

  return await runTransaction(db, async (transaction) => {
    const uniqueProdIds = Array.from(new Set(validRequests.map((r) => r.productId)));
    const uniqueEntryKeys = Array.from(
      new Set(validRequests.map((r) => r.entryKey).filter((k): k is string => Boolean(k)))
    );

    // Phase 1: All Reads FIRST inside Firestore transaction
    const productSnaps = await Promise.all(
      uniqueProdIds.map(async (pId) => {
        const ref = doc(db, "products", pId);
        const snap = await transaction.get(ref);
        return { pId, ref, snap };
      })
    );

    const idempotencySnaps = await Promise.all(
      uniqueEntryKeys.map(async (key) => {
        const movId = `sm_${sanitizeDocId(key)}`;
        const ref = doc(db, "stockMovements", movId);
        const snap = await transaction.get(ref);
        return { key, movId, ref, exists: snap.exists() };
      })
    );

    const existingKeySet = new Set(
      idempotencySnaps.filter((s) => s.exists).map((s) => s.key)
    );

    const workingState = new Map<
      string,
      { ref: any; data: any; pools: ProductStockPools }
    >();
    for (const ps of productSnaps) {
      if (!ps.snap.exists()) {
        throw new Error(`Product not found in Firestore (ID: ${ps.pId})`);
      }
      const data = ps.snap.data();
      workingState.set(ps.pId, {
        ref: ps.ref,
        data,
        pools: getProductStockPools(data),
      });
    }

    // Phase 2: Compute pool deltas & validate anti-negative invariants
    const writes: Array<{
      movRef: any;
      movementDoc: StockMovement;
    }> = [];
    const results: AppliedMovementResult[] = [];
    const dirtyProductIds = new Set<string>();

    for (const req of validRequests) {
      const state = workingState.get(req.productId)!;

      if (req.entryKey && existingKeySet.has(req.entryKey)) {
        results.push({
          movementId: `sm_${sanitizeDocId(req.entryKey)}`,
          productId: req.productId,
          movementType: req.movementType,
          poolsAfter: state.pools,
          skippedDuplicate: true,
        });
        continue;
      }

      const resolved = resolvePoolTransitions(req, state.pools);
      const nextPools: ProductStockPools = { ...state.pools };

      (Object.keys(resolved.poolDeltas) as StockPool[]).forEach((pool) => {
        const delta = Number(resolved.poolDeltas[pool] || 0);
        const nextVal = (nextPools[pool] || 0) + delta;
        if (nextVal < 0) {
          if (pool === "Fresh" && req.allowNegativeFresh) {
            nextPools[pool] = nextVal;
          } else {
            throw new Error(
              `অপর্যাপ্ত ${pool} স্টক (${state.data.name || req.productId}): বর্তমান ${nextPools[pool]}, প্রয়োজন ${Math.abs(delta)}`
            );
          }
        } else {
          nextPools[pool] = nextVal;
        }
      });

      const movRef = req.entryKey
        ? doc(db, "stockMovements", `sm_${sanitizeDocId(req.entryKey)}`)
        : doc(collection(db, "stockMovements"));

      const movementDoc: StockMovement = {
        id: movRef.id,
        companyId,
        ...(req.entryKey ? { entryKey: req.entryKey } : {}),
        productId: req.productId,
        productName: state.data.name || "",
        type: req.movementType,
        stockType: resolved.primaryPool,
        fromPool: resolved.fromPool,
        toPool: resolved.toPool,
        quantity: resolved.signedQuantity,
        poolDeltas: resolved.poolDeltas,
        previousBalance: state.pools[resolved.primaryPool],
        newBalance: nextPools[resolved.primaryPool],
        referenceType: req.referenceType || req.movementType.toLowerCase().replace(/\s+/g, "_"),
        referenceId: req.referenceId,
        ...(req.reason ? { reason: req.reason } : {}),
        date: req.date || nowIso,
        timestamp: nowTs,
        isDamage: resolved.primaryPool === "Damage",
        unitCost: Number(req.unitCost ?? state.data.cost ?? 0) || 0,
        unitPrice: Number(req.unitPrice ?? state.data.price ?? 0) || 0,
        createdBy: req.createdBy || "system",
        ...(req.approvedBy ? { approvedBy: req.approvedBy } : {}),
      };

      state.pools = nextPools;
      dirtyProductIds.add(req.productId);
      writes.push({ movRef, movementDoc });
      if (req.entryKey) existingKeySet.add(req.entryKey);
      results.push({
        movementId: movRef.id,
        productId: req.productId,
        movementType: req.movementType,
        poolsAfter: nextPools,
      });
    }

    // Phase 3: Atomic Writes
    dirtyProductIds.forEach((pId) => {
      const st = workingState.get(pId)!;
      transaction.update(st.ref, {
        stock: st.pools.Fresh,
        freshStock: st.pools.Fresh,
        reservedStock: st.pools.Reserved,
        damageStock: st.pools.Damage,
        claimStock: st.pools.Claim,
        subDbStock: st.pools.SubDB,
        updatedAt: serverTimestamp(),
      });
    });

    writes.forEach(({ movRef, movementDoc }) => {
      transaction.set(movRef, movementDoc);
      if (movementDoc.type === "Adjustment") {
        const logRef = doc(collection(db, "activity_logs"));
        transaction.set(logRef, {
          companyId: movementDoc.companyId || companyId,
          actionType: "stock_adjustment",
          userEmail: movementDoc.createdBy || "system",
          details: `স্টক সমন্বয় (${movementDoc.stockType}): ${movementDoc.productName || movementDoc.productId} | পরিমাণ: ${movementDoc.quantity} | কারণ: ${movementDoc.reason || "Adjustment"}`,
          createdAt: serverTimestamp(),
        });
      }
    });

    return results;
  });
};

// Dedicated Helper Wrappers for each of the 9 Allowed Inventory Movement Types
export const recordPurchaseStock = (
  items: Array<{ productId: string; quantity: number; unitCost?: number; unitPrice?: number }>,
  referenceId: string,
  meta?: { date?: string; createdBy?: string; entryKeyPrefix?: string }
) =>
  applyInventoryMovements(
    items.map((it, idx) => ({
      productId: it.productId,
      movementType: "Purchase",
      quantity: Math.abs(Number(it.quantity)),
      referenceType: "purchase",
      referenceId,
      entryKey: meta?.entryKeyPrefix ? `${meta.entryKeyPrefix}:pur:${it.productId}:${idx}` : undefined,
      unitCost: it.unitCost,
      unitPrice: it.unitPrice,
      date: meta?.date,
      createdBy: meta?.createdBy,
    }))
  );

export const recordPurchaseReturnStock = (
  items: Array<{ productId: string; quantity: number; unitCost?: number }>,
  referenceId: string,
  meta?: { date?: string; createdBy?: string; reason?: string; allowNegativeFresh?: boolean }
) =>
  applyInventoryMovements(
    items.map((it) => ({
      productId: it.productId,
      movementType: "Purchase Return",
      quantity: Math.abs(Number(it.quantity)),
      referenceType: "purchase_return",
      referenceId,
      reason: meta?.reason,
      unitCost: it.unitCost,
      date: meta?.date,
      createdBy: meta?.createdBy,
      allowNegativeFresh: meta?.allowNegativeFresh,
    }))
  );

export const recordAssignmentStock = (
  items: Array<{ productId: string; quantity: number; unitCost?: number; unitPrice?: number }>,
  referenceId: string,
  mode: "RESERVE" | "CONSUME_FRESH" | "SETTLE_RESERVED" = "RESERVE",
  meta?: {
    referenceType?: string;
    date?: string;
    createdBy?: string;
    entryKeyPrefix?: string;
    reason?: string;
    allowNegativeFresh?: boolean;
    allowLegacyPoolFallback?: boolean;
  }
) =>
  applyInventoryMovements(
    items.map((it, idx) => ({
      productId: it.productId,
      movementType: "Assignment",
      transitionMode: mode,
      quantity: Math.abs(Number(it.quantity)),
      referenceType: meta?.referenceType || (mode === "RESERVE" ? "loadsheet" : "sale"),
      referenceId,
      entryKey: meta?.entryKeyPrefix
        ? `${meta.entryKeyPrefix}:assign:${it.productId}:${idx}`
        : undefined,
      reason: meta?.reason,
      unitCost: it.unitCost,
      unitPrice: it.unitPrice,
      date: meta?.date,
      createdBy: meta?.createdBy,
      allowNegativeFresh: meta?.allowNegativeFresh,
      allowLegacyPoolFallback: meta?.allowLegacyPoolFallback,
    }))
  );

export const recordFreshReturnStock = (
  items: Array<{ productId: string; quantity: number; unitCost?: number; unitPrice?: number }>,
  referenceId: string,
  mode: "FROM_RESERVED" | "FROM_CUSTOMER" = "FROM_RESERVED",
  meta?: {
    referenceType?: string;
    date?: string;
    createdBy?: string;
    entryKeyPrefix?: string;
    allowLegacyPoolFallback?: boolean;
  }
) =>
  applyInventoryMovements(
    items.map((it, idx) => ({
      productId: it.productId,
      movementType: "Fresh Return",
      transitionMode: mode,
      quantity: Math.abs(Number(it.quantity)),
      referenceType: meta?.referenceType || (mode === "FROM_RESERVED" ? "settlement" : "sales_return"),
      referenceId,
      entryKey: meta?.entryKeyPrefix
        ? `${meta.entryKeyPrefix}:freshret:${it.productId}:${idx}`
        : undefined,
      unitCost: it.unitCost,
      unitPrice: it.unitPrice,
      date: meta?.date,
      createdBy: meta?.createdBy,
      allowLegacyPoolFallback: meta?.allowLegacyPoolFallback ?? mode === "FROM_RESERVED",
    }))
  );

export const recordDamageReturnStock = (
  items: Array<{ productId: string; quantity: number; unitCost?: number; unitPrice?: number; reason?: string }>,
  referenceId: string,
  mode: "FROM_RESERVED" | "DIRECT" = "FROM_RESERVED",
  meta?: {
    referenceType?: string;
    date?: string;
    createdBy?: string;
    entryKeyPrefix?: string;
    allowLegacyPoolFallback?: boolean;
  }
) =>
  applyInventoryMovements(
    items.map((it, idx) => ({
      productId: it.productId,
      movementType: "Damage Return",
      transitionMode: mode,
      quantity: Math.abs(Number(it.quantity)),
      referenceType: meta?.referenceType || "damage_return",
      referenceId,
      entryKey: meta?.entryKeyPrefix
        ? `${meta.entryKeyPrefix}:dmgret:${it.productId}:${idx}`
        : undefined,
      reason: it.reason,
      unitCost: it.unitCost,
      unitPrice: it.unitPrice,
      date: meta?.date,
      createdBy: meta?.createdBy,
      allowLegacyPoolFallback: meta?.allowLegacyPoolFallback ?? mode === "FROM_RESERVED",
    }))
  );

export const recordSubDbTransferStock = (
  items: Array<{ productId: string; quantity: number; unitCost?: number; unitPrice?: number }>,
  referenceId: string,
  meta?: { date?: string; createdBy?: string; allowNegativeFresh?: boolean }
) =>
  applyInventoryMovements(
    items.map((it) => ({
      productId: it.productId,
      movementType: "SubDB Transfer",
      quantity: Math.abs(Number(it.quantity)),
      referenceType: "subdb_shipment",
      referenceId,
      unitCost: it.unitCost,
      unitPrice: it.unitPrice,
      date: meta?.date,
      createdBy: meta?.createdBy,
      allowNegativeFresh: meta?.allowNegativeFresh,
    }))
  );

export const recordSubDbReturnStock = (
  items: Array<{ productId: string; quantity: number; unitCost?: number; unitPrice?: number }>,
  referenceId: string,
  meta?: { date?: string; createdBy?: string; allowLegacyPoolFallback?: boolean }
) =>
  applyInventoryMovements(
    items.map((it) => ({
      productId: it.productId,
      movementType: "SubDB Return",
      quantity: Math.abs(Number(it.quantity)),
      referenceType: "subdb_return",
      referenceId,
      unitCost: it.unitCost,
      unitPrice: it.unitPrice,
      date: meta?.date,
      createdBy: meta?.createdBy,
      allowLegacyPoolFallback: meta?.allowLegacyPoolFallback ?? true,
    }))
  );

export const recordSupplierReturnStock = (
  items: Array<{ productId: string; quantity: number; unitCost?: number }>,
  referenceId: string,
  meta?: {
    stockType?: "Damage" | "Claim";
    transitionMode?: "TO_CLAIM" | "FROM_CLAIM";
    date?: string;
    createdBy?: string;
    reason?: string;
    allowLegacyPoolFallback?: boolean;
  }
) =>
  applyInventoryMovements(
    items.map((it) => ({
      productId: it.productId,
      movementType: "Supplier Return",
      stockType: meta?.stockType || "Damage",
      transitionMode: meta?.transitionMode,
      quantity: Math.abs(Number(it.quantity)),
      referenceType: "supplier_return",
      referenceId,
      reason: meta?.reason,
      unitCost: it.unitCost,
      date: meta?.date,
      createdBy: meta?.createdBy,
      allowLegacyPoolFallback: meta?.allowLegacyPoolFallback ?? true,
    }))
  );

export const recordStockAdjustment = (params: {
  productId: string;
  stockType?: StockPool;
  quantityDelta: number;
  reason: string;
  referenceId?: string;
  createdBy?: string;
  approvedBy?: string;
  date?: string;
}) => {
  if (!params.reason || !params.reason.trim()) {
    throw new Error("Stock Adjustment requires an audit reason.");
  }
  if (Number(params.quantityDelta) === 0 || isNaN(Number(params.quantityDelta))) {
    return Promise.resolve([]);
  }
  return applyInventoryMovements([
    {
      productId: params.productId,
      movementType: "Adjustment",
      stockType: params.stockType || "Fresh",
      quantity: Number(params.quantityDelta),
      referenceType: "stock_adjustment",
      referenceId: params.referenceId || params.productId,
      reason: params.reason.trim(),
      createdBy: params.createdBy || "system",
      approvedBy: params.approvedBy,
      date: params.date,
    },
  ]);
};

/**
 * Legacy-compatible single-call helper — normalizes legacy MovementType strings strictly
 * onto the 9 canonical InventoryMovementTypes and executes atomically via `applyInventoryMovements`.
 * Rejects unlogged manual stock edits.
 */
export const recordStockMovement = async (
  productId: string,
  type: MovementType,
  quantity: number,
  referenceId: string,
  isDamage: boolean = false,
  unitCost: number = 0,
  unitPrice: number = 0
) => {
  const numQty = Number(quantity || 0);
  if (!numQty) return;

  const canonical = normalizeMovementType(type, isDamage);
  const transitionMode =
    type === "SALES" || type === "FREE"
      ? "CONSUME_FRESH"
      : type === "DSR_ASSIGNMENT"
      ? "RESERVE"
      : canonical === "Fresh Return"
      ? "FROM_CUSTOMER"
      : canonical === "Damage Return"
      ? "DIRECT"
      : undefined;

  await applyInventoryMovements([
    {
      productId,
      movementType: canonical,
      transitionMode,
      stockType: isDamage ? "Damage" : "Fresh",
      quantity: canonical === "Adjustment" ? numQty : Math.abs(numQty),
      referenceId,
      reason: canonical === "Adjustment" ? `Normalized ${type} adjustment` : undefined,
      unitCost,
      unitPrice,
      allowLegacyPoolFallback: true,
      allowNegativeFresh: false,
    },
  ]);
};

// Get movement history for a product
export const getProductMovementHistory = (movements: StockMovement[], productId: string) => {
  return movements
    .filter((m) => m.productId === productId)
    .sort((a, b) => (b.timestamp || 0) - (a.timestamp || 0));
};
