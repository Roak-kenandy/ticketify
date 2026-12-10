import moment from "moment";

export type TechnicianPresenceState = "online" | "busy" | "offline";

export type TechnicianPresenceSource = {
  presence?: "ONLINE" | "BUSY" | "OFFLINE" | string | null;
  availability?: boolean;
};

export function resolveTechnicianPresence(
  tech: TechnicianPresenceSource | null | undefined,
): TechnicianPresenceState {
  if (tech?.presence === "ONLINE") {
    return "online";
  }
  if (tech?.presence === "BUSY") {
    return "busy";
  }
  if (tech?.presence === "OFFLINE") {
    return "offline";
  }
  return tech?.availability ? "online" : "offline";
}

export type TrackingState = {
  last_seen_at?: string | null;
  is_moving?: boolean | null;
  motion_since?: string | null;
  battery_level?: number | null;
  is_charging?: boolean | null;
  /** False after the phone posts an explicit stop. Absent on older payloads, which keep the silence rules. */
  sharing?: boolean | null;
};

/**
 * A moving phone sends about every 15 s, so a minute of silence means it is not reaching the server.
 * A stationary phone does not. Android often holds those posts for several minutes, and the
 * stationary window below is what keeps an Available technician on the map.
 */
export const TRACKING_RULES = {
  movingSilenceMs: 3 * 60 * 1000,
  stationarySilenceMs: 15 * 60 * 1000,
  /** A few missed 15 s posts: Wi-Fi and mobile data are both gone, or the phone is off the network. */
  connectionSilenceMs: 60 * 1000,
  lowBatteryPercent: 20,
};

export type TrackingSignal =
  | { kind: "off_shift" }
  | { kind: "moving"; heardAt: number }
  | { kind: "stopped"; heardAt: number; since: number | null }
  | { kind: "no_signal"; heardAt: number | null }
  | { kind: "no_connection"; heardAt: number }
  | { kind: "sharing_off"; heardAt: number | null };

function toMs(value?: string | null): number {
  return value ? Date.parse(value) : NaN;
}

export function trackingSignal(
  presence: TechnicianPresenceState,
  device: TrackingState | null | undefined,
  lastPointAt?: string | null,
  now = Date.now(),
): TrackingSignal {
  if (presence === "offline") {
    return { kind: "off_shift" };
  }
  const heard = [toMs(device?.last_seen_at), toMs(lastPointAt)].filter(Number.isFinite);
  if (device?.sharing === false) {
    return { kind: "sharing_off", heardAt: heard.length ? Math.max(...heard) : null };
  }
  if (!heard.length) {
    return { kind: "no_signal", heardAt: null };
  }
  const heardAt = Math.max(...heard);
  const silence = now - heardAt;
  // Only a phone that is actually moving is expected every 15 s. A parked phone stays
  // Available through the longer stationary window.
  if (device?.is_moving === true && silence > TRACKING_RULES.connectionSilenceMs) {
    return { kind: "no_connection", heardAt };
  }
  const stationary = device?.is_moving === false;
  if (silence <= TRACKING_RULES.movingSilenceMs) {
    return stationary
      ? { kind: "stopped", heardAt, since: Number.isFinite(toMs(device?.motion_since)) ? toMs(device?.motion_since) : null }
      : { kind: "moving", heardAt };
  }
  // Moving phones (and older app builds that never report motion) send every minute or faster.
  if (device?.is_moving !== true && silence <= TRACKING_RULES.stationarySilenceMs) {
    const since = toMs(device?.motion_since);
    return { kind: "stopped", heardAt, since: stationary && Number.isFinite(since) ? since : null };
  }
  return { kind: "no_signal", heardAt };
}

/** One-line description for markers, the list and the details panel; null when off shift. */
export function describeSignal(signal: TrackingSignal): string | null {
  switch (signal.kind) {
    case "moving":
      return `Moving · updated ${moment(signal.heardAt).fromNow()}`;
    case "stopped":
      return signal.since
        ? `Stopped since ${moment(signal.since).format("h:mm A")} (${moment(signal.since).fromNow(true)})`
        : `Stopped · updated ${moment(signal.heardAt).fromNow()}`;
    case "no_signal":
      return signal.heardAt
        ? `No location signal · last seen ${moment(signal.heardAt).fromNow()}`
        : "No location signal";
    case "no_connection":
      return `No Wi-Fi or mobile data · last update ${moment(signal.heardAt).format("h:mm A")}`;
    case "sharing_off":
      return signal.heardAt
        ? `Location sharing off · ${moment(signal.heardAt).fromNow()}`
        : "Location sharing off";
    default:
      return null;
  }
}

export function isSignalStale(signal: TrackingSignal): boolean {
  return signal.kind === "no_signal" || signal.kind === "sharing_off" || signal.kind === "no_connection";
}

export function isLowBattery(device: TrackingState | null | undefined): boolean {
  return (
    typeof device?.battery_level === "number" &&
    device.battery_level <= TRACKING_RULES.lowBatteryPercent &&
    device.is_charging !== true
  );
}

export const PRESENCE_UI: Record<
  TechnicianPresenceState,
  {
    markerColor: string;
    label: string;
    dotClass: string;
    textClass: string;
    pulseClass: string;
    badge: "success" | "warning" | "outline";
  }
> = {
  online: {
    markerColor: "#10b981",
    label: "Available",
    dotClass: "bg-emerald-500",
    textClass: "text-emerald-600 dark:text-emerald-400",
    pulseClass: "bg-emerald-500",
    badge: "success",
  },
  busy: {
    markerColor: "#f59e0b",
    label: "Busy",
    dotClass: "bg-amber-500",
    textClass: "text-amber-600 dark:text-amber-400",
    pulseClass: "bg-amber-500",
    badge: "warning",
  },
  offline: {
    markerColor: "#94a3b8",
    label: "Offline",
    dotClass: "bg-slate-400",
    textClass: "text-muted-foreground",
    pulseClass: "bg-slate-400",
    badge: "outline",
  },
};
