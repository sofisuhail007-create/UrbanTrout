import { NextRequest, NextResponse } from "next/server";
import { escapeHtml, sendTelegramMessage } from "@/lib/telegram";
import { requireSuperAdminAuth } from "@/lib/adminAuth";

export interface EodReportPayload {
  reportDate?: string;
  totalSoldKg?: number;
  guttedSoldKg?: number;
  nonGuttedSoldKg?: number;
  grossRevenue?: number;
  expectedRevenue?: number;
  netRealizedProfit?: number;
  profitMarginPercent?: string;
  surplusSoldKg?: number;
  surplusProfitAdded?: number;
  onlineRevenue?: number;
  onlineCount?: number;
  cashRevenue?: number;
  cashCount?: number;
  hdfcRevenue?: number;
  hdfcCount?: number;
  jkBankRevenue?: number;
  jkBankCount?: number;
  cashfreeRevenue?: number;
  cashfreeCount?: number;
  razorpayRevenue?: number;
  razorpayCount?: number;
  splitTotalRevenue?: number;
  splitCashRevenue?: number;
  splitOnlineRevenue?: number;
  splitCount?: number;
  negotiationLoss?: number;
  totalBills?: number;
  liveStockRemainingKg?: number;
  stockWorthGutted?: number;
  stockWorthNonGutted?: number;
  todayMortalityKg?: number;
  todayMortalityCost?: number;
  todayMortalityCount?: number;
  aminDailyIncentive?: number;
  aminIncentivePending?: number;
  aminSalaryMonthPaid?: number;
  aminSalaryBalanceDue?: number;
  aminBaseSalary?: number;
  activeCompensationWorker?: {
    name: string;
    dailyIncentive: number;
    incentivePending: number;
    baseSalary: number;
    salaryPaid: number;
    salaryDue: number;
    offDaysUsed: number;
    freeOffDays: number;
  };
  workerPayrollLines?: Array<{
    name: string;
    todayKm: number;
    todayMileage: number;
    pendingMileage: number;
    offDaysUsed: number;
    freeOffDays: number;
    salaryDue: number;
    proRatedBase: number;
  }>;
  creditSalesAmount?: number;
  creditSalesKg?: number;
  creditSalesCount?: number;
  allCustomersTotalCredit?: number;
  customNote?: string;
  previewOnly?: boolean;
}

export function formatEodTelegramMessage(p: EodReportPayload): string {
  const dateStr = escapeHtml(
    String(
      p.reportDate ||
        new Date().toLocaleDateString("en-IN", {
          weekday: "long",
          year: "numeric",
          month: "short",
          day: "numeric",
          timeZone: "Asia/Kolkata",
        })
    )
  );
  const nowTime = new Date().toLocaleTimeString("en-IN", {
    hour: "2-digit",
    minute: "2-digit",
    hour12: true,
    timeZone: "Asia/Kolkata",
  });

  const totalKg = Number(p.totalSoldKg || 0).toFixed(2);
  const guttedKg = Number(p.guttedSoldKg || 0).toFixed(2);
  const nonGuttedKg = Number(p.nonGuttedSoldKg || 0).toFixed(2);
  const revenue = Number(p.grossRevenue || 0).toLocaleString("en-IN");
  const profit = Number(p.netRealizedProfit || 0).toLocaleString("en-IN");
  const margin = escapeHtml(String(p.profitMarginPercent || "0.0"));
  const cash = Number(p.cashRevenue || 0).toLocaleString("en-IN");
  const cashCount = Number(p.cashCount ?? 0) || 0;
  const online = Number(p.onlineRevenue || 0).toLocaleString("en-IN");
  const onlineCount = Number(p.onlineCount ?? 0) || 0;
  const loss = Number(p.negotiationLoss || 0).toLocaleString("en-IN");
  const bills = Number(p.totalBills ?? 0) || 0;
  const liveStock = Number(p.liveStockRemainingKg || 0).toFixed(2);
  const worthG = Number(p.stockWorthGutted || 0).toLocaleString("en-IN");
  const worthNG = Number(p.stockWorthNonGutted || 0).toLocaleString("en-IN");
  const mortKg = Number(p.todayMortalityKg || 0).toFixed(2);
  const mortCost = Number(p.todayMortalityCost || 0).toLocaleString("en-IN");
  const mortCount = Number(p.todayMortalityCount ?? 0) || 0;

  const aminIncentive = Number(p.aminDailyIncentive || 0).toLocaleString("en-IN");
  const aminPending = Number(p.aminIncentivePending || 0).toLocaleString("en-IN");
  const aminBase = Number(p.aminBaseSalary || 15000).toLocaleString("en-IN");
  const aminSalPaid = Number(p.aminSalaryMonthPaid || 0).toLocaleString("en-IN");
  const aminSalDue = Number(p.aminSalaryBalanceDue || 0).toLocaleString("en-IN");

  let msg = `🐟 <b>URBAN TROUT — VENDING CENTER EOD REPORT</b>\n`;
  msg += `📅 <b>Date:</b> ${dateStr} | <i>${nowTime}</i>\n`;
  msg += `━━━━━━━━━━━━━━━━━━━━━━━━━━━━\n\n`;

  msg += `📊 <b>TODAY'S DISPATCH &amp; SALES:</b>\n`;
  msg += `• <b>Total Weight Sold:</b> ${totalKg} Kg (${bills} bills)\n`;
  msg += `  ↳ <i>Gutted:</i> ${guttedKg} Kg | <i>Non-Gutted:</i> ${nonGuttedKg} Kg\n`;
  msg += `• <b>Gross Revenue:</b> ₹${revenue}\n`;
  msg += `• <b>Net Realized Profit:</b> <b>₹${profit}</b> (${margin}% net margin)\n`;
  if (Number(p.surplusSoldKg || 0) > 0) {
    msg += `• 🎁 <b>Procurement Surplus Sold:</b> ${Number(p.surplusSoldKg).toFixed(2)} Kg (<b>100% Whole Profit:</b> +₹${Number(p.surplusProfitAdded || 0).toLocaleString("en-IN")})\n`;
  }
  if (Number(p.negotiationLoss || 0) > 0) {
    msg += `• <b>Negotiation Discount Loss:</b> ₹${loss}\n`;
  }
  msg += `\n`;

  msg += `💳 <b>PAYMENT COLLECTION (BY CHANNEL):</b>\n`;
  msg += `• 💵 <b>Cash in Drawer:</b> ₹${cash} (${cashCount} sales / collections)\n`;
  if (Number(p.hdfcRevenue || 0) > 0) {
    msg += `• 🏦 <b>HDFC Bank (SmartHub / UPI):</b> ₹${Number(p.hdfcRevenue).toLocaleString("en-IN")} (${Number(p.hdfcCount ?? 0) || 0} txns)\n`;
  }
  if (Number(p.jkBankRevenue || 0) > 0) {
    msg += `• 🏛️ <b>JK Bank (mPay / QR):</b> ₹${Number(p.jkBankRevenue).toLocaleString("en-IN")} (${Number(p.jkBankCount ?? 0) || 0} txns)\n`;
  }
  const gatewayRev = Number(p.cashfreeRevenue || p.razorpayRevenue || 0);
  const gatewayCount = Number(p.cashfreeCount ?? p.razorpayCount ?? 0) || 0;
  if (gatewayRev > 0) {
    msg += `• ⚡ <b>Cashfree (Online / Link):</b> ₹${gatewayRev.toLocaleString("en-IN")} (${gatewayCount} txns)\n`;
  }
  if (Number(p.splitTotalRevenue || 0) > 0) {
    msg += `• 🔀 <b>Split (Cash + Online):</b> ₹${Number(p.splitTotalRevenue).toLocaleString("en-IN")} (${Number(p.splitCount ?? 0) || 0} orders · 💵 ₹${Number(p.splitCashRevenue || 0).toLocaleString("en-IN")} Cash + ⚡ ₹${Number(p.splitOnlineRevenue || 0).toLocaleString("en-IN")} Online)\n`;
  }
  if (!p.hdfcRevenue && !p.jkBankRevenue && gatewayRev <= 0 && Number(p.onlineRevenue || 0) > 0) {
    msg += `• 🌐 <b>UPI / Soundbox / Online:</b> ₹${online} (${onlineCount} orders)\n`;
  }
  if (Number(p.creditSalesAmount || 0) > 0 || Number(p.allCustomersTotalCredit || 0) > 0) {
    if (Number(p.creditSalesAmount || 0) > 0) {
      const creditCount = Number(p.creditSalesCount ?? 1) || 0;
      msg += `• 📒 <b>Credit Given (Khata):</b> ₹${Number(p.creditSalesAmount).toLocaleString("en-IN")} (${Number(p.creditSalesKg || 0).toFixed(2)} Kg · ${creditCount} customer${creditCount === 1 ? "" : "s"})\n`;
    }
    if (Number(p.allCustomersTotalCredit || 0) > 0) {
      msg += `• 👥 <b>All-Customers Khata Balance:</b> ₹${Number(p.allCustomersTotalCredit).toLocaleString("en-IN")}\n`;
    }
  }
  msg += `\n`;

  msg += `🌊 <b>LIVE AQUARIUM STATUS:</b>\n`;
  msg += `• <b>Current Live Stock Remaining:</b> <b>${liveStock} Kg</b>\n`;
  msg += `• <b>Stock Value:</b> ₹${worthG} (Gutted) | ₹${worthNG} (Non-Gutted)\n`;
  if (Number(p.todayMortalityKg || 0) > 0) {
    msg += `• ⚠️ <b>Today's Mortality / Scrap:</b> ${mortKg} Kg (${mortCount} fish · ₹${mortCost} loss)\n`;
  } else {
    msg += `• <b>Today's Mortality / Scrap:</b> 0.00 Kg (Zero loss ✓)\n`;
  }
  msg += `\n`;

  if (p.activeCompensationWorker) {
    const aw = p.activeCompensationWorker;
    msg += `👷 <b>STAFF COMPENSATION (${escapeHtml(aw.name.toUpperCase())}):</b>\n`;
    msg += `• <b>Today's Gutted Incentive (₹5/Kg):</b> ₹${Number(aw.dailyIncentive || 0).toLocaleString("en-IN")}\n`;
    msg += `• <b>Incentive Balance Due:</b> ₹${Number(aw.incentivePending || 0).toLocaleString("en-IN")}\n`;
    msg += `• <b>Monthly Salary:</b> ₹${Number(aw.baseSalary || 11000).toLocaleString("en-IN")}/mo (Offs: ${aw.offDaysUsed}/${aw.freeOffDays} | Paid: ₹${Number(aw.salaryPaid || 0).toLocaleString("en-IN")} | Due: ₹${Number(aw.salaryDue || 0).toLocaleString("en-IN")})\n`;
  } else if (Array.isArray(p.workerPayrollLines) && p.workerPayrollLines.length > 0) {
    msg += `👷 <b>ACTIVE STAFF PAYROLL &amp; DELIVERY MILEAGE:</b>\n`;
    for (const w of p.workerPayrollLines) {
      msg += `• <b>${escapeHtml(w.name)}:</b> `;
      if (w.todayKm > 0 || w.todayMileage > 0) {
        msg += `Today Deliv: ${Number(w.todayKm || 0).toFixed(1)} km (₹${Number(w.todayMileage || 0).toLocaleString("en-IN")}) | `;
      }
      msg += `Mileage Due: ₹${Number(w.pendingMileage || 0).toLocaleString("en-IN")} | Offs: ${w.offDaysUsed}/${w.freeOffDays} | Sal Due: ₹${Number(w.salaryDue || 0).toLocaleString("en-IN")} (Base: ₹${Number(w.proRatedBase || 0).toLocaleString("en-IN")})\n`;
    }
    if (Number(p.aminIncentivePending || 0) > 0 || Number(p.aminDailyIncentive || 0) > 0) {
      msg += `• <i>Mohd Amin (Archived):</i> Pending Inc: ₹${aminPending}\n`;
    }
  } else {
    msg += `👷 <b>STAFF COMPENSATION (MOHD AMIN):</b>\n`;
    msg += `• <b>Today's Gutted Incentive Earned:</b> ₹${aminIncentive}\n`;
    msg += `• <b>All-Time Incentive Pending:</b> ₹${aminPending}\n`;
    msg += `• <b>Monthly Salary:</b> ₹${aminBase}/mo (Paid: ₹${aminSalPaid} | Due: ₹${aminSalDue})\n`;
  }

  if (p.customNote && p.customNote.trim()) {
    msg += `\n📝 <b>Closing Note:</b>\n<i>${escapeHtml(p.customNote.trim())}</i>\n`;
  }

  msg += `━━━━━━━━━━━━━━━━━━━━━━━━━━━━\n`;
  msg += `📍 <i>Urban Trout Counter Auditing · Live Vending Center</i>`;

  return msg;
}

export async function POST(req: NextRequest) {
  try {
    const authError = await requireSuperAdminAuth(req);
    if (authError) return authError;

    const payload: EodReportPayload = await req.json();
    const formattedHtml = formatEodTelegramMessage(payload);

    if (payload.previewOnly) {
      return NextResponse.json({
        success: true,
        previewHtml: formattedHtml,
      });
    }

    const telegramRes = await sendTelegramMessage(formattedHtml, "HTML");

    if (!telegramRes || !telegramRes.ok) {
      return NextResponse.json(
        {
          success: false,
          error: telegramRes?.description || "Failed to dispatch Telegram message",
          previewHtml: formattedHtml,
        },
        { status: 502 }
      );
    }

    return NextResponse.json({
      success: true,
      messageId: telegramRes.result?.message_id,
      previewHtml: formattedHtml,
    });
  } catch (err: any) {
    console.error("[vending-log EOD Report Error]", err);
    return NextResponse.json(
      { success: false, error: err.message || "Failed to send EOD report" },
      { status: 500 }
    );
  }
}
