"use client";
/**
 * SalesOrderDocument
 *
 * Renders a traditional A4 portrait Sales Order matching the reference image:
 * two-column header (seller / voucher info), Dispatch To, Invoice To boxes,
 * goods table with tax rows, amount-in-words, bank details, and authorised
 * signatory footer.
 *
 * Also exposes a handlePdfDownload() helper that uses jsPDF + jspdf-autotable
 * to generate a downloadable PDF replicating the same layout.
 */

import { useRef } from "react";
import type { Order, Product } from "@/lib/wms";
import "./sales-order-document.css";

// ─── Company / bank config ────────────────────────────────────────────────────
// These values represent the seller's registered details.
// Update them to match your actual business registration.
export const COMPANY_CONFIG = {
  name: "Dataspan Technologies",
  address: "Pune, Maharashtra, India",
  gstin: "Not configured",
  stateName: "Maharashtra",
  stateCode: "27",
  contact: "Not configured",
  email: "Not configured",
  website: "dataspantechnologies.com",
  bank: {
    name: "Not configured",
    accountNo: "Not configured",
    branch: "Pune, Maharashtra",
    ifsc: "Not configured",
  },
} as const;

// ─── Tax rates ────────────────────────────────────────────────────────────────
const CGST_RATE = 0.09; // 9%
const SGST_RATE = 0.09; // 9%

// ─── Indian number-to-words ───────────────────────────────────────────────────
const ones = [
  "", "One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine",
  "Ten", "Eleven", "Twelve", "Thirteen", "Fourteen", "Fifteen", "Sixteen",
  "Seventeen", "Eighteen", "Nineteen",
];
const tens = [
  "", "", "Twenty", "Thirty", "Forty", "Fifty", "Sixty", "Seventy", "Eighty", "Ninety",
];

function threeDigitWords(n: number): string {
  if (n === 0) return "";
  if (n < 20) return ones[n];
  if (n < 100) return tens[Math.floor(n / 10)] + (n % 10 ? " " + ones[n % 10] : "");
  return (
    ones[Math.floor(n / 100)] +
    " Hundred" +
    (n % 100 ? " " + threeDigitWords(n % 100) : "")
  );
}

export function amountInWords(amount: number): string {
  const rupees = Math.floor(amount);
  const paise = Math.round((amount - rupees) * 100);

  if (rupees === 0 && paise === 0) return "INR Zero Only";

  const parts: string[] = [];

  const crore = Math.floor(rupees / 10_000_000);
  const lakh = Math.floor((rupees % 10_000_000) / 100_000);
  const thousand = Math.floor((rupees % 100_000) / 1_000);
  const remainder = rupees % 1_000;

  if (crore) parts.push(threeDigitWords(crore) + " Crore");
  if (lakh) parts.push(threeDigitWords(lakh) + " Lakh");
  if (thousand) parts.push(threeDigitWords(thousand) + " Thousand");
  if (remainder) parts.push(threeDigitWords(remainder));

  let result = "INR " + parts.join(" ");
  if (paise) result += " and " + threeDigitWords(paise) + " Paise";
  result += " Only";
  return result;
}

// ─── Helpers ──────────────────────────────────────────────────────────────────
function fmt(n: number) {
  return n.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

function fmtDate(iso?: string) {
  if (!iso) return "—";
  try {
    return new Date(iso).toLocaleDateString("en-IN", {
      day: "2-digit", month: "short", year: "numeric",
    });
  } catch {
    return iso;
  }
}

// ─── Props ────────────────────────────────────────────────────────────────────
export interface SalesOrderDocumentProps {
  order: Order;
  products: Product[];
  onClose: () => void;
}

// ─── PDF download (client-side, no server round-trip) ────────────────────────
export async function handlePdfDownload(
  order: Order,
  products: Product[],
) {
  const { jsPDF } = await import("jspdf");
  const autoTable = (await import("jspdf-autotable")).default;

  const doc = new jsPDF({ orientation: "portrait", unit: "mm", format: "a4" });
  const marginL = 14, marginR = 14, pageW = 210;
  const contentW = pageW - marginL - marginR;
  let y = 14;

  // Title
  doc.setFontSize(13);
  doc.setFont("helvetica", "bold");
  doc.text("SALES ORDER", pageW / 2, y, { align: "center" });
  y += 7;

  // Seller block + Voucher block
  doc.setFontSize(8);
  doc.setFont("helvetica", "bold");
  doc.text(COMPANY_CONFIG.name, marginL, y);
  doc.setFont("helvetica", "normal");
  const sellerLines = [
    COMPANY_CONFIG.address,
    `GSTIN/UIN  : ${COMPANY_CONFIG.gstin}`,
    `State Name : ${COMPANY_CONFIG.stateName}, Code : ${COMPANY_CONFIG.stateCode}`,
    `Contact    : ${COMPANY_CONFIG.contact}`,
    `E-Mail     : ${COMPANY_CONFIG.email}`,
    COMPANY_CONFIG.website,
  ];
  sellerLines.forEach((line, i) => { doc.text(line, marginL, y + 5 + i * 4.5); });

  const rCol = marginL + contentW / 2 + 2;
  doc.setFont("helvetica", "bold");
  doc.text("Voucher No.", rCol, y);
  doc.setFont("helvetica", "normal");
  doc.text(order.id, rCol + 30, y);
  doc.setFont("helvetica", "bold");
  doc.text("Dated", rCol + 60, y);
  doc.setFont("helvetica", "normal");
  doc.text(fmtDate(order.createdAt), rCol + 75, y);

  y += 5;
  doc.text("Mode/Terms of Payment", rCol, y);
  doc.text(order.shippingMethod || "—", rCol + 50, y);

  y += 4.5;
  doc.text("Buyer's Ref./Order No.", rCol, y);
  doc.text(order.id, rCol + 50, y);

  y += 4.5;
  doc.text("Despatch through", rCol, y);
  doc.text(order.courier || "—", rCol + 50, y);

  y += 4.5;
  doc.text("Destination", rCol, y);
  doc.text(order.shippingCity || "—", rCol + 50, y);

  y += 4.5;
  doc.text("Terms of Delivery", rCol, y);
  doc.text(order.delivery || "—", rCol + 50, y);

  y += 10;

  // Dispatch To / Invoice To
  const halfW = contentW / 2 - 2;
  autoTable(doc, {
    startY: y,
    margin: { left: marginL, right: marginR },
    tableWidth: halfW,
    head: [["Despatch To"]],
    body: [
      [order.shippingAddress || order.customer],
      [order.shippingCity || ""],
    ],
    styles: { fontSize: 8, cellPadding: 1.5 },
    headStyles: { fillColor: [255, 255, 255], textColor: [0, 0, 0], fontStyle: "bold", lineWidth: 0.3 },
    bodyStyles: { fillColor: [255, 255, 255], textColor: [0, 0, 0], lineWidth: 0.3 },
    theme: "grid",
  });

  autoTable(doc, {
    startY: y,
    margin: { left: marginL + halfW + 4, right: marginR },
    tableWidth: halfW,
    head: [["Invoice To"]],
    body: [
      [order.customer],
      [order.shippingAddress || ""],
      [order.shippingCity || ""],
    ],
    styles: { fontSize: 8, cellPadding: 1.5 },
    headStyles: { fillColor: [255, 255, 255], textColor: [0, 0, 0], fontStyle: "bold", lineWidth: 0.3 },
    bodyStyles: { fillColor: [255, 255, 255], textColor: [0, 0, 0], lineWidth: 0.3 },
    theme: "grid",
  });

  y = (doc as unknown as { lastAutoTable: { finalY: number } }).lastAutoTable.finalY + 6;

  // Goods table
  const lines = order.lines?.length
    ? order.lines
    : [{ product: order.product, qty: order.qty, picked: order.picked, packed: 0 }];

  let subtotal = 0;
  let totalQty = 0;
  const tableBody = lines.map((line, i) => {
    const prod = products.find((p) => p.id === line.product);
    const rate = prod?.price ?? 0;
    const amount = rate * line.qty;
    subtotal += amount;
    totalQty += line.qty;
    return [
      String(i + 1),
      prod?.name || line.product,
      "", // HSN/SAC – not stored
      "3 Days", // Due On – indicative
      `${line.qty} ${prod?.unit || "Nos"}`,
      fmt(rate),
      prod?.unit || "Nos",
      fmt(amount),
    ];
  });

  const cgst = subtotal * CGST_RATE;
  const sgst = subtotal * SGST_RATE;
  const grandTotal = subtotal + cgst + sgst;

  autoTable(doc, {
    startY: y,
    margin: { left: marginL, right: marginR },
    head: [["Sl.\nNo.", "Description of Goods", "HSN/SAC", "Due on", "Quantity", "Rate", "per", "Amount"]],
    body: [
      ...tableBody,
      ["", "", "", "", "", "Central Tax", "", fmt(cgst)],
      ["", "", "", "", "", "State Tax", "", fmt(sgst)],
      ["", "", "", "", `${totalQty} Nos`, "Total", "", `₹ ${fmt(grandTotal)}`],
    ],
    styles: { fontSize: 8, cellPadding: 2, lineWidth: 0.3, lineColor: [0, 0, 0] },
    headStyles: { fillColor: [255, 255, 255], textColor: [0, 0, 0], fontStyle: "bold" },
    bodyStyles: { fillColor: [255, 255, 255], textColor: [0, 0, 0] },
    columnStyles: {
      0: { cellWidth: 8, halign: "center" },
      2: { cellWidth: 18, halign: "center" },
      3: { cellWidth: 18, halign: "center" },
      4: { cellWidth: 20, halign: "right" },
      5: { cellWidth: 24, halign: "right" },
      6: { cellWidth: 12, halign: "center" },
      7: { cellWidth: 24, halign: "right" },
    },
    theme: "grid",
  });

  y = (doc as unknown as { lastAutoTable: { finalY: number } }).lastAutoTable.finalY + 4;

  // Amount in words
  doc.setFontSize(8);
  doc.setFont("helvetica", "normal");
  doc.text("Amount Chargeable (in words)", marginL, y);
  doc.text("E. & O.E.", pageW - marginR, y, { align: "right" });
  y += 5;
  doc.setFont("helvetica", "bold");
  doc.text(amountInWords(grandTotal), marginL, y);

  y += 14;

  // Bank details + signatory
  const bankX = marginL + contentW / 2 + 2;
  doc.setFont("helvetica", "bold");
  doc.text("Company's Bank Details", bankX, y);
  y += 5;
  doc.setFont("helvetica", "normal");
  doc.text(`Bank Name     :  ${COMPANY_CONFIG.bank.name}`, bankX, y); y += 4.5;
  doc.text(`A/c No.           :  ${COMPANY_CONFIG.bank.accountNo}`, bankX, y); y += 4.5;
  doc.text(`Branch            :  ${COMPANY_CONFIG.bank.branch}`, bankX, y); y += 4.5;
  doc.text(`Branch & IFS Code :  ${COMPANY_CONFIG.bank.ifsc}`, bankX, y); y += 10;
  doc.setFont("helvetica", "bold");
  doc.text(`for ${COMPANY_CONFIG.name}`, bankX, y); y += 14;
  doc.setFont("helvetica", "normal");
  doc.text("Authorised Signatory", bankX, y);

  y += 10;

  // Footer
  doc.setFont("helvetica", "italic");
  doc.setFontSize(7.5);
  doc.text("This is a Computer Generated Document", pageW / 2, y, { align: "center" });

  doc.save(`SalesOrder-${order.id}.pdf`);
}

// ─── React component ──────────────────────────────────────────────────────────
export default function SalesOrderDocument({ order, products, onClose }: SalesOrderDocumentProps) {
  const printRef = useRef<HTMLDivElement>(null);

  const lines = order.lines?.length
    ? order.lines
    : [{ product: order.product, qty: order.qty, picked: order.picked, packed: 0 }];

  let subtotal = 0;
  let totalQty = 0;
  const lineItems = lines.map((line, i) => {
    const prod = products.find((p) => p.id === line.product);
    const rate = prod?.price ?? 0;
    const amount = rate * line.qty;
    subtotal += amount;
    totalQty += line.qty;
    return { i: i + 1, prod, rate, amount, line };
  });

  const cgst = subtotal * CGST_RATE;
  const sgst = subtotal * SGST_RATE;
  const grandTotal = subtotal + cgst + sgst;

  return (
    <div className="so-modal-backdrop">
      {/* ── Toolbar (screen-only) ── */}
      <div className="so-toolbar no-print">
        <span className="so-toolbar-title">Sales Order — {order.id}</span>
        <div className="so-toolbar-actions">
          <button
            className="so-btn so-btn-secondary"
            onClick={() => window.print()}
          >
            🖨 Print
          </button>
          <button
            className="so-btn so-btn-primary"
            onClick={() => handlePdfDownload(order, products)}
          >
            ⬇ Download PDF
          </button>
          <button
            className="so-btn so-btn-ghost"
            aria-label="Close"
            onClick={onClose}
          >
            ✕
          </button>
        </div>
      </div>

      {/* ── A4 document ── */}
      <div className="so-page-wrap">
        <div className="so-document" ref={printRef} id="so-print-root">

          {/* ── Title ── */}
          <div className="so-title">SALES ORDER</div>

          {/* ── Header: Seller | Voucher ── */}
          <table className="so-header-table so-border">
            <tbody>
              <tr>
                {/* Left — Seller */}
                <td className="so-seller-cell so-border-right">
                  <p className="so-company-name">{COMPANY_CONFIG.name}</p>
                  <p>{COMPANY_CONFIG.address}</p>
                  <p>GSTIN/UIN : {COMPANY_CONFIG.gstin}</p>
                  <p>State Name : {COMPANY_CONFIG.stateName}, Code : {COMPANY_CONFIG.stateCode}</p>
                  <p>Contact : {COMPANY_CONFIG.contact}</p>
                  <p>E-Mail : {COMPANY_CONFIG.email}</p>
                  <p>{COMPANY_CONFIG.website}</p>
                </td>

                {/* Right — Voucher grid */}
                <td className="so-voucher-cell">
                  <table className="so-voucher-grid">
                    <tbody>
                      <tr>
                        <td className="so-label so-border-right so-border-bottom">Voucher No.</td>
                        <td className="so-value so-border-right so-border-bottom">{order.id}</td>
                        <td className="so-label so-border-right so-border-bottom">Dated</td>
                        <td className="so-value so-border-bottom">{fmtDate(order.createdAt)}</td>
                      </tr>
                      <tr>
                        <td className="so-label so-border-right so-border-bottom" colSpan={2}>Mode/Terms of Payment</td>
                        <td className="so-value so-border-bottom" colSpan={2}>{order.shippingMethod || "—"}</td>
                      </tr>
                      <tr>
                        <td className="so-label so-border-right so-border-bottom" colSpan={2}>Buyer&apos;s Ref./Order No.</td>
                        <td className="so-label so-border-right so-border-bottom">Other Reference(s)</td>
                        <td className="so-value so-border-bottom">—</td>
                      </tr>
                      <tr>
                        <td className="so-value so-border-right so-border-bottom" colSpan={2}>{order.id}</td>
                        <td className="so-label so-border-right so-border-bottom">Despatch through</td>
                        <td className="so-value so-border-bottom">{order.courier || "—"}</td>
                      </tr>
                      <tr>
                        <td className="so-label so-border-right so-border-bottom" colSpan={2}>Destination</td>
                        <td className="so-label so-border-right so-border-bottom" colSpan={2}>{order.shippingCity || "—"}</td>
                      </tr>
                      <tr>
                        <td className="so-label so-border-right" colSpan={2}>Terms of Delivery</td>
                        <td className="so-value so-bold" colSpan={2}>{order.delivery || "—"}</td>
                      </tr>
                    </tbody>
                  </table>
                </td>
              </tr>
            </tbody>
          </table>

          {/* ── Dispatch To / Invoice To ── */}
          <table className="so-address-table so-border">
            <tbody>
              <tr>
                <td className="so-addr-cell so-border-right">
                  <p className="so-section-label">Despatch To</p>
                  <p className="so-company-name">{order.customer}</p>
                  {order.shippingAddress && <p>{order.shippingAddress}</p>}
                  {order.shippingCity && <p>{order.shippingCity}</p>}
                  {order.shippingPostalCode && <p>{order.shippingPostalCode}</p>}
                </td>
                <td className="so-addr-cell">
                  <p className="so-section-label">Invoice to</p>
                  <p className="so-company-name">{order.customer}</p>
                  {order.shippingAddress && <p>{order.shippingAddress}</p>}
                  {order.shippingCity && <p>{order.shippingCity}</p>}
                  {order.shippingPostalCode && <p>{order.shippingPostalCode}</p>}
                </td>
              </tr>
            </tbody>
          </table>

          {/* ── Goods table ── */}
          <table className="so-goods-table so-border">
            <thead>
              <tr>
                <th className="so-th so-col-sl">Sl.<br />No.</th>
                <th className="so-th so-col-desc">Description of Goods</th>
                <th className="so-th so-col-hsn">HSN/SAC</th>
                <th className="so-th so-col-due">Due on</th>
                <th className="so-th so-col-qty">Quantity</th>
                <th className="so-th so-col-rate">Rate</th>
                <th className="so-th so-col-per">per</th>
                <th className="so-th so-col-amt">Amount</th>
              </tr>
            </thead>
            <tbody>
              {lineItems.map(({ i, prod, rate, amount, line }) => (
                <tr key={i}>
                  <td className="so-td so-center">{i}</td>
                  <td className="so-td so-bold">{prod?.name || line.product}</td>
                  <td className="so-td so-center">—</td>
                  <td className="so-td so-center">—</td>
                  <td className="so-td so-right">{line.qty} {prod?.unit || "Nos"}</td>
                  <td className="so-td so-right">{fmt(rate)}</td>
                  <td className="so-td so-center">{prod?.unit || "Nos"}</td>
                  <td className="so-td so-right">{fmt(amount)}</td>
                </tr>
              ))}

              {/* Spacer row */}
              <tr className="so-spacer-row">
                <td colSpan={7} className="so-td" />
                <td className="so-td so-right">{fmt(subtotal)}</td>
              </tr>

              {/* CGST */}
              <tr>
                <td colSpan={5} className="so-td" />
                <td colSpan={2} className="so-td so-right so-tax-label">Central Tax</td>
                <td className="so-td so-right">{fmt(cgst)}</td>
              </tr>

              {/* SGST */}
              <tr>
                <td colSpan={5} className="so-td" />
                <td colSpan={2} className="so-td so-right so-tax-label">State Tax</td>
                <td className="so-td so-right">{fmt(sgst)}</td>
              </tr>

              {/* Total */}
              <tr className="so-total-row">
                <td colSpan={3} className="so-td" />
                <td className="so-td so-bold so-right">Total</td>
                <td className="so-td so-bold so-right">{totalQty} Nos</td>
                <td colSpan={2} className="so-td" />
                <td className="so-td so-bold so-right">₹ {fmt(grandTotal)}</td>
              </tr>
            </tbody>
          </table>

          {/* ── Amount in words ── */}
          <div className="so-words-row so-border">
            <div className="so-words-label">Amount Chargeable (in words)</div>
            <div className="so-eoe">E. &amp; O.E.</div>
            <div className="so-words-value">{amountInWords(grandTotal)}</div>
          </div>

          {/* ── Bank details + Signatory ── */}
          <div className="so-bottom-section so-border">
            <div className="so-bank-details">
              <p className="so-section-label">Company&apos;s Bank Details</p>
              <p><span className="so-label-col">Bank Name</span><span> : </span><span>{COMPANY_CONFIG.bank.name}</span></p>
              <p><span className="so-label-col">A/c No.</span><span> : </span><span>{COMPANY_CONFIG.bank.accountNo}</span></p>
              <p><span className="so-label-col">Branch</span><span> : </span><span>{COMPANY_CONFIG.bank.branch}</span></p>
              <p><span className="so-label-col">Branch &amp; IFS Code</span><span> : </span><span>{COMPANY_CONFIG.bank.ifsc}</span></p>
            </div>
            <div className="so-signatory">
              <p className="so-for-label">for {COMPANY_CONFIG.name}</p>
              <div className="so-sig-space" />
              <p className="so-sig-label">Authorised Signatory</p>
            </div>
          </div>

          {/* ── Footer ── */}
          <div className="so-doc-footer so-border">
            This is a Computer Generated Document
          </div>

        </div>{/* /so-document */}
      </div>{/* /so-page-wrap */}
    </div>
  );
}
