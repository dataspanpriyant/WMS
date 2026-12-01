import type { State } from "./wms";

const catalog = [
  ["Almond Milk", "Dairy", "carton", true, 145],
  ["Basmati Rice", "Grains", "kg", false, 180],
  ["Coffee Beans", "Beverages", "bag", false, 320],
  ["Dish Soap", "Household", "bottle", false, 95],
  ["Energy Bars", "Snacks", "box", true, 210],
  ["Flour", "Baking", "kg", true, 75],
  ["Green Tea", "Beverages", "box", false, 160],
  ["Honey", "Pantry", "jar", false, 240],
  ["Instant Noodles", "Grocery", "pack", true, 35],
  ["Jam", "Pantry", "jar", true, 125],
  ["Kitchen Towels", "Household", "pack", false, 110],
  ["Lentils", "Grains", "kg", false, 130],
  ["Mango Juice", "Beverages", "bottle", true, 90],
  ["Nuts Mix", "Snacks", "bag", true, 260],
  ["Olive Oil", "Pantry", "bottle", false, 390],
  ["Pasta", "Grains", "pack", false, 85],
  ["Quinoa", "Grains", "kg", false, 220],
  ["Rice Crackers", "Snacks", "pack", true, 105],
  ["Soap", "Household", "bar", false, 40],
  ["Tomato Sauce", "Pantry", "bottle", true, 115],
  ["UHT Milk", "Dairy", "carton", true, 80],
  ["Vinegar", "Pantry", "bottle", false, 70],
  ["Wholegrain Bread", "Bakery", "loaf", true, 65],
  ["Xylitol", "Pantry", "pack", false, 190],
  ["Yogurt", "Dairy", "cup", true, 55],
  ["Zucchini", "Produce", "kg", true, 60],
] as const;

const warehouses = [
  { id: "WH-PUN", name: "Pune", code: "PUN", postalCode: "411001" },
  { id: "WH-MUM", name: "Mumbai", code: "MUM", postalCode: "400001" },
  { id: "WH-NAS", name: "Nashik", code: "NAS", postalCode: "422001" },
  { id: "WH-NAG", name: "Nagpur", code: "NAG", postalCode: "440001" },
  { id: "WH-KOL", name: "Kolhapur", code: "KOL", postalCode: "416001" },
];

const suppliers = [
  { id: "SUP-001", name: "Acme Food Supply" },
  { id: "SUP-002", name: "BluePeak Wholesale" },
  { id: "SUP-003", name: "Central Goods Co." },
  { id: "SUP-004", name: "Dawn Distribution" },
  { id: "SUP-005", name: "Evergreen Products" },
];

const perishables = ["A", "E", "F", "I", "J", "M", "N", "R", "T", "U", "W", "Y", "Z"];
const expiryByLetter: Record<string, string> = {
  A: "2027-02-20", E: "2027-01-30", F: "2027-06-12", I: "2027-03-15", J: "2027-04-15",
  M: "2027-01-12", N: "2027-06-01", R: "2027-02-15", T: "2027-05-01", U: "2027-01-31",
  W: "2027-01-10", Y: "2027-01-15", Z: "2027-01-05",
};

const idOfProduct = (index: number) => `SKU-${String.fromCharCode(65 + index)}${String(index + 1).padStart(3, "0")}`;
const productLetter = (index: number) => String.fromCharCode(65 + index);
const locationId = (warehouseCode: string, index: number, bin: number) =>
  `LOC-${warehouseCode}-${productLetter(index)}-R01-B${String(bin).padStart(2, "0")}`;
const storageLotId = (warehouseCode: string, index: number) => `LOT-${warehouseCode}-${productLetter(index)}-01`;
const pickLotId = (warehouseCode: string, index: number) => `LOT-${warehouseCode}-${productLetter(index)}-02`;

export function freshSampleState(): State {
  const products = catalog.map(([name, category, unit], index) => {
    const letter = productLetter(index);
    const expiryTracking = perishables.includes(letter);
    return {
      id: idOfProduct(index),
      name,
      category,
      barcode: String(100001 + index),
      minimum: 12 + (index % 5) * 3,
      price: catalog[index][4],
      promotion: "",
      unit,
      productType: expiryTracking ? "Perishable" as const : "Non-perishable" as const,
      expiryTracking,
      serialTracking: false,
    };
  });

  const locations: State["locations"] = [];
  const lots: State["lots"] = [];
  const rackGrids: NonNullable<State["rackGrids"]> = [];
  const layoutBlocks: NonNullable<State["layoutBlocks"]> = [];
  const layoutSections: NonNullable<State["layoutSections"]> = [];

  for (const [warehouseIndex, warehouse] of warehouses.entries()) {
    for (let productIndex = 0; productIndex < catalog.length; productIndex += 1) {
      const letter = productLetter(productIndex);
      const product = products[productIndex];
      const section = "R01-S01";
      const expiry = product.expiryTracking
        ? new Date(`${expiryByLetter[letter]}T00:00:00.000Z`).toISOString().slice(0, 10)
        : "2099-12-31";
      const storageId = locationId(warehouse.code, productIndex, 1);
      const pickId = locationId(warehouse.code, productIndex, 2);

      locations.push(
        {
          id: storageId,
          name: `Shelf ${letter} - Bin 01 - ${warehouse.name}`,
          warehouse: warehouse.id,
          capacity: 180,
          kind: "Storage",
          zone: letter,
          rack: "R01",
          section,
          row: 1,
          column: 1,
          shelf: 1,
          assignedProduct: product.id,
        },
        {
          id: pickId,
          name: `Shelf ${letter} - Bin 02 - ${warehouse.name}`,
          warehouse: warehouse.id,
          capacity: 60,
          kind: "Pick face",
          zone: letter,
          rack: "R01",
          section,
          row: 1,
          column: 2,
          shelf: 1,
          assignedProduct: product.id,
        },
      );

      const storageQty = 64 + ((productIndex * 7 + warehouseIndex * 11) % 31);
      const pickQty = 10 + ((productIndex + warehouseIndex * 3) % 12);
      lots.push(
        {
          id: storageLotId(warehouse.code, productIndex),
          product: product.id,
          batch: `BAT-${warehouse.code}-${letter}-01`,
          expiry: product.expiryTracking ? expiry : "2099-12-31",
          location: storageId,
          warehouse: warehouse.id,
          qty: storageQty,
          reserved: 0,
          putAwayBy: "operator",
          putAwayAt: "2026-11-29T10:00:00.000Z",
        },
        {
          id: pickLotId(warehouse.code, productIndex),
          product: product.id,
          batch: `BAT-${warehouse.code}-${letter}-02`,
          expiry: product.expiryTracking ? expiry : "2099-12-31",
          location: pickId,
          warehouse: warehouse.id,
          qty: pickQty,
          reserved: 0,
          putAwayBy: "operator",
          putAwayAt: "2026-11-29T10:15:00.000Z",
        },
      );

      rackGrids.push({ warehouse: warehouse.id, zone: letter, rack: "R01", section, rows: 1, columns: 2, capacity: 240 });
      layoutSections.push({ warehouse: warehouse.id, zone: letter, rack: "R01", section, rows: 1, columns: 2, rowNumbers: [1], removedRows: [], removedColumns: [] });
      const gridX = 20 + (productIndex % 5) * 310;
      const gridY = 20 + Math.floor(productIndex / 5) * 225;
      layoutBlocks.push(
        { warehouse: warehouse.id, zone: letter, x: gridX, y: gridY, width: 292, height: 205 },
        { warehouse: warehouse.id, zone: letter, rack: "R01", x: 12, y: 35, width: 266, height: 148 },
      );
    }
  }

  const purchaseOrders: State["purchaseOrders"] = [];
  const receipts: State["receipts"] = [];
  for (const [warehouseIndex, warehouse] of warehouses.entries()) {
    for (const [receiptIndex, productIndex] of [warehouseIndex, (warehouseIndex + 5) % catalog.length].entries()) {
      const product = products[productIndex];
      const letter = productLetter(productIndex);
      const poId = `PO-${warehouse.code}-${String(receiptIndex + 1).padStart(3, "0")}`;
      const receiptId = `RCV-${warehouse.code}-${String(receiptIndex + 1).padStart(3, "0")}`;
      const supplier = suppliers[(warehouseIndex + receiptIndex) % suppliers.length];
      const qty = receiptIndex === 0 ? 30 : 50;
      const receivedQty = receiptIndex === 0 ? qty : 30;
      const expiry = product.expiryTracking ? expiryByLetter[letter] : "2099-12-31";
      const batch = `BAT-${warehouse.code}-${letter}-RCV${receiptIndex + 1}`;
      const putAwayLocation = locationId(warehouse.code, productIndex, 1);
      const awaitingPutAway = receiptIndex === 1;

      purchaseOrders.push({
        id: poId,
        supplier: supplier.id,
        product: product.id,
        qty,
        lines: [{ product: product.id, qty, receivedQty }],
        warehouse: warehouse.id,
        status: receiptIndex === 0 ? "Received" : "Partially received",
        receivedQty,
        invoiceReference: `INV-${warehouse.code}-${String(receiptIndex + 1).padStart(3, "0")}`,
        invoiceAmount: qty * product.price,
        invoiceTax: Math.round(qty * product.price * 0.18),
        createdAt: "2026-11-28T08:00:00.000Z",
        sentAt: "2026-11-28T09:00:00.000Z",
      });

      receipts.push({
        id: receiptId,
        supplier: supplier.id,
        product: product.id,
        expected: qty,
        received: receivedQty,
        damaged: 0,
        accepted: receivedQty,
        batch,
        expiry,
        status: awaitingPutAway ? "Awaiting put away" : "Stored",
        grn: `GRN-${warehouse.code}-${String(receiptIndex + 1).padStart(3, "0")}`,
        note: awaitingPutAway ? "Inbound replenishment awaiting shelf put-away" : "Inbound replenishment checked and put away",
        warehouse: warehouse.id,
        receivingLocation: awaitingPutAway ? "RECEIVING" : putAwayLocation,
        purchaseOrder: poId,
        manufacturingDate: product.expiryTracking ? "2026-11-01" : undefined,
        putAwayBy: awaitingPutAway ? undefined : "operator",
        putAwayAt: awaitingPutAway ? undefined : "2026-11-29T11:00:00.000Z",
      });

      lots.push({
        id: `LOT-RCV-${warehouse.code}-${String(receiptIndex + 1).padStart(3, "0")}`,
        product: product.id,
        receiptId,
        batch,
        expiry,
        location: awaitingPutAway ? "RECEIVING" : putAwayLocation,
        warehouse: warehouse.id,
        qty: receivedQty,
        reserved: 0,
        putAwayBy: awaitingPutAway ? undefined : "operator",
        putAwayAt: awaitingPutAway ? undefined : "2026-11-29T11:00:00.000Z",
      });
    }
  }

  const orders: State["orders"] = [];
  const orderStatuses = ["Reserved", "Picked", "Packed", "Dispatched"] as const;
  for (const [warehouseIndex, warehouse] of warehouses.entries()) {
    for (const [orderIndex, status] of orderStatuses.entries()) {
      const productIndex = (warehouseIndex * 4 + orderIndex) % catalog.length;
      const product = products[productIndex];
      const letter = productLetter(productIndex);
      const lot = lots.find((item) => item.id === storageLotId(warehouse.code, productIndex))!;
      const qty = 4 + orderIndex * 2 + (warehouseIndex % 3);
      const orderId = `ORD-${warehouse.code}-${String(orderIndex + 1).padStart(3, "0")}`;
      const picked = status === "Reserved" ? 0 : qty;
      const packed = status === "Packed" || status === "Dispatched" ? qty : 0;
      const dispatched = status === "Dispatched";

      if (dispatched) lot.qty -= qty;
      else lot.reserved += qty;

      orders.push({
        id: orderId,
        customer: `${warehouse.name} Market ${orderIndex + 1}`,
        product: product.id,
        qty,
        picked,
        allocations: [{ lot: lot.id, product: product.id, qty }],
        status,
        assignee: "operator",
        weight: Number((1.2 + qty * 0.35).toFixed(1)),
        dimensions: status === "Packed" || dispatched ? "30 x 22 x 18 cm" : "",
        material: status === "Packed" || dispatched ? "Corrugated carton" : "",
        courier: dispatched ? "Blue Dart" : "",
        tracking: dispatched ? `TRK-${warehouse.code}-${String(orderIndex + 1).padStart(3, "0")}` : "",
        delivery: dispatched ? "In transit" : "",
        orderType: "Customer Order",
        warehouse: warehouse.id,
        lines: [{ product: product.id, qty, picked, packed }],
        createdBy: "admin",
        createdAt: `2026-11-${String(26 + orderIndex).padStart(2, "0")}T08:00:00.000Z`,
        pickedBy: picked ? "Alex Chen" : undefined,
        pickedAt: picked ? "2026-11-30T09:00:00.000Z" : undefined,
        packedBy: packed ? "Morgan Lee" : undefined,
        packedAt: packed ? "2026-11-30T10:00:00.000Z" : undefined,
        dispatchedBy: dispatched ? "Jordan Miller" : undefined,
        dispatchedAt: dispatched ? "2026-11-30T11:00:00.000Z" : undefined,
        shippingAddress: `${orderIndex + 1} Sample Market Road`,
        shippingCity: warehouse.name,
        shippingPostalCode: warehouse.postalCode,
        shippingMethod: dispatched ? "Standard" : undefined,
      });
    }
  }

  const stores = warehouses.map((warehouse, index) => ({ id: `STORE-${warehouse.code}`, name: `${warehouse.name} Store ${index + 1}` }));
  const storeStock: State["storeStock"] = [];
  stores.forEach((store, storeIndex) => {
    for (let offset = 0; offset < 8; offset += 1) {
      const product = products[(storeIndex * 5 + offset) % products.length];
      storeStock.push({ store: store.id, product: product.id, qty: 12 + ((storeIndex + offset) % 19) });
    }
  });

  const transfers: State["transfers"] = warehouses.map((source, index) => {
    const destination = warehouses[(index + 1) % warehouses.length];
    const product = products[(index * 3) % products.length];
    return {
      id: `TRF-${source.code}-${String(index + 1).padStart(3, "0")}`,
      source: source.id,
      destination: destination.id,
      lines: [{ product: product.id, qty: 12 + index }],
      status: "Requested",
      requestedBy: "operator",
      requestedAt: "2026-11-30T12:00:00.000Z",
      dispatchedAt: "",
      receivedAt: "",
      sourceType: "Warehouse",
      destinationType: "Warehouse",
      sourceWarehouse: source.id,
      destinationWarehouse: destination.id,
    };
  });

  const returns: State["returns"] = orders.filter((order) => order.status === "Dispatched").slice(0, 5).map((order, index) => ({
    id: `RET-${order.id.slice(4)}`,
    order: order.id,
    product: order.product,
    qty: 1,
    disposition: index % 2 ? "Restock" : "Inspection pending",
    reason: index % 2 ? "Sample return - packaging intact" : "Sample return - inspection required",
    returnReference: `RMA-${order.id.slice(4)}`,
    inspectionNote: index % 2 ? "Ready for restock after inspection" : "Awaiting quality inspection",
  }));

  const receivingSessions: State["receivingSessions"] = warehouses.map((warehouse, index) => ({
    id: `RCV-SESSION-${warehouse.code}-001`,
    supplier: suppliers[index % suppliers.length].id,
    warehouse: warehouse.id,
    receivingLocation: "RECEIVING",
    expected: [{ product: products[(index + 5) % products.length].id, qty: 24 }],
    scanned: [],
    confirmed: false,
    step: "Scan",
    scannedBy: "operator",
    scannedAt: "2026-12-01T08:00:00.000Z",
  }));

  const eslDevices: NonNullable<State["eslDevices"]> = warehouses.flatMap((warehouse, warehouseIndex) =>
    [0, 1].map((offset) => {
      const productIndex = (warehouseIndex * 2 + offset) % products.length;
      return {
        id: `ESL-${warehouse.code}-${String(offset + 1).padStart(3, "0")}`,
        name: `${products[productIndex].name} Shelf Label`,
        serial: `ESL-HW-${warehouse.code}-${String(offset + 1).padStart(3, "0")}`,
        status: offset === 0 ? "Online" as const : "Low battery" as const,
        battery: offset === 0 ? 92 : 28,
        warehouse: warehouse.id,
        location: locationId(warehouse.code, productIndex, 2),
        product: products[productIndex].id,
        lastSyncAt: "2026-12-01T08:30:00.000Z",
      };
    }),
  );

  const posTerminals: NonNullable<State["posTerminals"]> = warehouses.map((warehouse, index) => ({
    id: `POS-${warehouse.code}-001`,
    name: `${warehouse.name} POS Terminal 01`,
    serial: `POS-HW-${warehouse.code}-001`,
    status: "Online",
    warehouse: warehouse.id,
    store: stores[index].id,
    lastSyncAt: "2026-12-01T08:30:00.000Z",
  }));

  const events: State["events"] = [
    ...receipts.map((receipt) => ({ id: `EVT-${receipt.id}`, at: "2026-12-01T08:00:00.000Z", actor: "Alex Chen", action: "receipt", reference: receipt.id, detail: `${receipt.product} sample receipt recorded in ${receipt.warehouse}` })),
    ...orders.map((order) => ({ id: `EVT-${order.id}`, at: order.createdAt || "2026-12-01T08:00:00.000Z", actor: order.createdBy || "admin", action: order.status.toLowerCase(), reference: order.id, detail: `${order.status} ${order.qty} units of ${order.product} for ${order.customer}` })),
  ];

  return {
    settings: { receivingDefaultShelfLifeDays: 365, dataProfile: "wms-sample-2026-12-v1" },
    products,
    warehouses: warehouses.map(({ id, name }) => ({ id, name })),
    locations: [...locations].sort((left, right) => (left.name || left.id).localeCompare(right.name || right.id, "en", { numeric: true, sensitivity: "base" })),
    suppliers,
    users: [],
    lots: [...lots].sort((left, right) => products.findIndex((product) => product.id === left.product) - products.findIndex((product) => product.id === right.product) || left.warehouse!.localeCompare(right.warehouse!)),
    receipts: [...receipts].sort((left, right) => products.findIndex((product) => product.id === left.product) - products.findIndex((product) => product.id === right.product)),
    orders,
    approvals: [],
    returns,
    events,
    syncs: warehouses.map((warehouse, index) => ({
      id: `SYNC-${warehouse.code}-001`, system: "ERP", key: `SAMPLE-${warehouse.code}-001`, status: "Completed",
      detail: `Catalog and stock sync completed for ${warehouse.name}`, at: "2026-12-01T08:30:00.000Z", attempts: 1 + (index % 2),
    })),
    connectors: [
      { system: "ERP", owner: "ERP owns products, suppliers, purchase and sales orders; WMS owns warehouse stock", direction: "Inbound masters / orders; outbound stock movements", frequency: "Manual import and export", enabled: false },
      { system: "POS", owner: "POS owns store sales; WMS owns warehouse fulfillment and return inspection", direction: "Inbound sales and customer returns; store stock updates", frequency: "Manual import and export", enabled: false },
      { system: "ESL", owner: "ERP owns prices and promotions; WMS supplies shelf stock", direction: "Outbound price, promotion and shelf stock feed", frequency: "Manual export", enabled: false },
    ],
    purchaseOrders: [...purchaseOrders].sort((left, right) => products.findIndex((product) => product.id === left.product) - products.findIndex((product) => product.id === right.product)),
    storeStock: [...storeStock].sort((left, right) => left.store.localeCompare(right.store) || products.findIndex((product) => product.id === left.product) - products.findIndex((product) => product.id === right.product)),
    stores,
    transfers,
    receivingSessions,
    sampleProducts: [],
    eslDevices,
    posTerminals,
    rackGrids,
    layoutBlocks,
    layoutSections,
  };
}
