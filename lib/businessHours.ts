/**
 * Business Hours Utility — Urban Trout
 * Operating schedule: Open Daily (Monday to Sunday, including Fridays), 9:00 AM – 8:00 PM IST (Asia/Kolkata, UTC+5:30).
 * Supports manual closure, active farm maintenance, and force-open overrides via Admin Panel settings.
 */

export interface StoreSettingsOverrides {
  /** If true, the store is manually closed for a break or emergency */
  storeManuallyClosed?: boolean;
  /** If true, the farm/vending center is put into active maintenance mode on any day */
  farmMaintenanceActive?: boolean;
  /** Retained for backwards compatibility — Urban Trout is now open 7 days a week including Fridays */
  allowFridayOrders?: boolean;
  /** If true, forces the store to appear open 24/7 (for testing or emergency override) */
  forceStoreOpen?: boolean;
}

export interface BusinessHoursInfo {
  isOpen: boolean;
  /** Legacy flag retained for compatibility (always false under 7-day operations) */
  isFridayMaintenance: boolean;
  /** True when the store is closed for manual or active farm maintenance */
  isFarmMaintenance?: boolean;
  /** True when Friday ordering is permitted (always true under 7-day operations) */
  allowFridayOrders?: boolean;
  /** Reason for closure: friday_maintenance | farm_maintenance | outside_hours | manual | undefined */
  closedReason?: "friday_maintenance" | "farm_maintenance" | "outside_hours" | "manual";
  /** Human-readable next open time, e.g. "today at 9:00 AM" or "tomorrow at 9:00 AM" */
  nextOpenLabel: string;
  /** ISO string of exact next open timestamp */
  nextOpenISO: string;
  /** Current IST hour (0–23) */
  currentISTHour: number;
  /** Current IST minutes */
  currentISTMinute: number;
  /** Current IST Day of week (0 = Sun, 1 = Mon, ..., 5 = Fri, 6 = Sat) */
  currentISTDay: number;
}

const OPEN_HOUR = 9;   // 9:00 AM
const CLOSE_HOUR = 20; // 8:00 PM

/**
 * Returns current IST date (UTC + 5h30m) info.
 * Open 7 days a week (Mon–Sun, 9:00 AM – 8:00 PM IST) with support for
 * active farm maintenance, manual closure, and force-open overrides.
 * Works server-side (Node.js) and client-side.
 */
export function getBusinessHoursInfo(
  now?: Date,
  overrides?: StoreSettingsOverrides
): BusinessHoursInfo {
  const utcMs = (now ?? new Date()).getTime();
  // IST = UTC + 5 hours 30 minutes
  const istOffsetMs = (5 * 60 + 30) * 60 * 1000;
  const istMs = utcMs + istOffsetMs;
  const istDate = new Date(istMs);

  const currentISTDay = istDate.getUTCDay(); // 0 = Sun, 1 = Mon, ..., 4 = Thu, 5 = Fri, 6 = Sat
  const currentISTHour = istDate.getUTCHours();
  const currentISTMinute = istDate.getUTCMinutes();

  // Permanently open 7 days a week including Fridays
  const allowFridayOrders = true;
  const farmMaintenanceActive = Boolean(overrides?.farmMaintenanceActive);
  const storeManuallyClosed = Boolean(overrides?.storeManuallyClosed);
  const forceStoreOpen = Boolean(overrides?.forceStoreOpen);

  const isFridayMaintenance = false;
  const isWithinOperatingHours = currentISTHour >= OPEN_HOUR && currentISTHour < CLOSE_HOUR;

  let isOpen = false;
  let closedReason: "friday_maintenance" | "farm_maintenance" | "outside_hours" | "manual" | undefined;
  let nextOpenISO = "";
  let nextOpenLabel = "";

  if (forceStoreOpen) {
    isOpen = true;
    closedReason = undefined;
    nextOpenISO = "";
    nextOpenLabel = "";
  } else if (storeManuallyClosed) {
    isOpen = false;
    closedReason = "manual";
    nextOpenISO = "";
    nextOpenLabel = "when we reopen";
  } else if (farmMaintenanceActive) {
    isOpen = false;
    closedReason = "farm_maintenance";
    nextOpenISO = "";
    nextOpenLabel = "when maintenance completes";
  } else if (!isWithinOperatingHours) {
    isOpen = false;
    closedReason = "outside_hours";

    if (currentISTHour < OPEN_HOUR) {
      // Before 9 AM on any day -> opens today at 9:00 AM IST
      const nextOpen = new Date(istMs);
      nextOpen.setUTCHours(OPEN_HOUR, 0, 0, 0);
      nextOpenISO = new Date(nextOpen.getTime() - istOffsetMs).toISOString();
      nextOpenLabel = "today at 9:00 AM";
    } else {
      // After 8 PM -> opens tomorrow at 9:00 AM IST
      const nextOpen = new Date(istMs);
      nextOpen.setUTCDate(nextOpen.getUTCDate() + 1);
      nextOpen.setUTCHours(OPEN_HOUR, 0, 0, 0);
      nextOpenISO = new Date(nextOpen.getTime() - istOffsetMs).toISOString();
      nextOpenLabel = "tomorrow at 9:00 AM";
    }
  } else {
    // Within operating hours (9 AM - 8 PM IST), not farm maintenance, not manually closed
    isOpen = true;
    closedReason = undefined;
    nextOpenISO = "";
    nextOpenLabel = "";
  }

  return {
    isOpen,
    isFridayMaintenance,
    isFarmMaintenance: farmMaintenanceActive,
    allowFridayOrders,
    closedReason,
    nextOpenLabel,
    nextOpenISO,
    currentISTHour,
    currentISTMinute,
    currentISTDay,
  };
}
