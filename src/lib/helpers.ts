// Miscellaneous utilities — device IP lookups, link state, date formatting, name incrementing, rack slot finding.

import type { ImportSummary } from "./importer";
import type { Connection, Device, DeviceType, PrimaryIpRef, Rack, VlanSubConnection } from "./types";

export const NON_NETWORKED_TYPES: Set<DeviceType> = new Set(["power", "accessory", "patch"]);

export type DeviceLinkState = "connected" | "unlinked" | "none";

/**
 * Link state for the status dot in rack/network views.
 * - "connected" — device participates in at least one connection
 * - "unlinked" — network-capable but no connections
 * - "none" — non-networked types (power, accessory, patch)
 */
export function getDeviceLinkState(device: Device, connections: Connection[], type: DeviceType): DeviceLinkState {
  if (NON_NETWORKED_TYPES.has(type)) return "none";
  const name = device.name.toLowerCase();
  const linked = connections.some(
    (c) => c.srcDevice.toLowerCase() === name || c.dstDevice.toLowerCase() === name
  );
  return linked ? "connected" : "unlinked";
}

/**
 * Build a sublabel for a device in network/rack views.
 * - Non-networked types (power, accessory, patch) → ""
 * - Network-capable with a primary IP → the IP
 * - Network-capable with connections but no IP → ""
 * - Network-capable without connections → "no link"
 */
export function getDeviceSublabel(device: Device, connections: Connection[], type: DeviceType): string {
  if (NON_NETWORKED_TYPES.has(type)) return "";
  const ip = getPrimaryIp(device, connections);
  if (ip) return ip.replace(/\/\d+$/, "");
  return getDeviceLinkState(device, connections, type) === "connected" ? "" : "no link";
}

/** Increment a trailing number in a name, preserving zero-padding (e.g. "eth0" → "eth1", "G1/0/9" → "G1/0/10"). */
export function incrementTrailingNumber(name: string): string {
  const match = name.match(/^(.*?)(\d+)$/);
  if (!match) return name;
  const num = parseInt(match[2], 10) + 1;
  return match[1] + String(num).padStart(match[2].length, "0");
}

/**
 * Pick a name for a cloned device that is not already in use. Connections are
 * keyed by device name, so a clone reusing its source's name would inherit the
 * source's links — always give clones a fresh name.
 */
export function nextAvailableDeviceName(baseName: string, takenNames: Iterable<string>): string {
  const base = baseName.trim();
  const taken = new Set<string>();
  for (const name of takenNames) taken.add(name.trim().toLowerCase());
  let candidate = incrementTrailingNumber(base);
  if (candidate === base) candidate = `${base}-2`;
  while (taken.has(candidate.toLowerCase())) {
    const next = incrementTrailingNumber(candidate);
    candidate = next === candidate ? `${candidate}-2` : next;
  }
  return candidate;
}

export function notifyImport(
  res: { error?: string; summary?: ImportSummary },
  push: (kind: "success" | "warning" | "error", title: string, detail?: string) => void,
  label: string
) {
  if (res.error || !res.summary) {
    push("error", `Import failed — ${label}`, res.error ?? "Unknown error");
    return;
  }
  const s = res.summary;
  const bits: string[] = [];
  if (s.duplicates > 0) bits.push(`${s.duplicates} duplicate${s.duplicates === 1 ? "" : "s"} skipped`);
  if (s.invalid.length > 0) bits.push(`${s.invalid.length} invalid entr${s.invalid.length === 1 ? "y" : "ies"}`);
  if (s.warnings.length > 0) bits.push(`${s.warnings.length} warning${s.warnings.length === 1 ? "" : "s"}`);
  const detail = bits.length > 0 ? bits.join(" · ") : undefined;
  const templateBit =
    s.templatesAdded.length > 0
      ? ` and ${s.templatesAdded.length} port template${s.templatesAdded.length === 1 ? "" : "s"}`
      : "";
  if (s.added.length > 0) {
    const rackBit =
      s.racksAdded.length > 0
        ? ` and ${s.racksAdded.length} rack${s.racksAdded.length === 1 ? "" : "s"}`
        : "";
    const connBit =
      s.connectionsAdded.length > 0
        ? ` and ${s.connectionsAdded.length} connection${s.connectionsAdded.length === 1 ? "" : "s"}`
        : "";
    push(
      "success",
      `Imported ${s.added.length} device${s.added.length === 1 ? "" : "s"}${rackBit}${templateBit}${connBit} from ${label}`,
      detail
    );
  } else if (s.racksAdded.length > 0) {
    push(
      "success",
      `Registered ${s.racksAdded.length} rack${s.racksAdded.length === 1 ? "" : "s"}${templateBit} from ${label}`,
      detail
    );
  } else if (s.templatesAdded.length > 0) {
    push(
      "success",
      `Registered ${s.templatesAdded.length} port template${s.templatesAdded.length === 1 ? "" : "s"} from ${label}`,
      detail
    );
  } else if (s.duplicates > 0) {
    push("warning", `Nothing new from ${label}`, "Every device was already in the registry.");
  } else {
    push("warning", `No devices imported from ${label}`, detail);
  }
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** dd/MMM/yyyy, e.g. "22 Aug 2026" */
export function formatDate(ts: number): string {
  const d = new Date(ts);
  return `${String(d.getDate()).padStart(2, "0")} ${MONTHS[d.getMonth()]} ${d.getFullYear()}`;
}

export function timeAgo(ts: number): string {
  const diff = Date.now() - ts;
  const min = Math.floor(diff / 60000);
  if (min < 1) return "just now";
  if (min < 60) return `${min}m ago`;
  const h = Math.floor(min / 60);
  if (h < 24) return `${h}h ago`;
  const d = Math.floor(h / 24);
  return `${d}d ago`;
}

/**
 * Get the IP address for a device on a specific connection.
 * Returns the IP on the device's side, or undefined if none.
 */
export function getConnectionIp(device: Device, conn: Connection): string | undefined {
  const name = device.name.toLowerCase();
  if (conn.srcDevice.toLowerCase() === name) return conn.srcIp;
  if (conn.dstDevice.toLowerCase() === name) return conn.dstIp;
  return undefined;
}

/** Resolve a device's primaryIp ref to its device-side IP, or undefined when the ref dangles. */
function resolvePrimaryRef(device: Device, connections: Connection[]): string | undefined {
  const ref = device.primaryIp;
  if (!ref) return undefined;
  const name = device.name.toLowerCase();
  const port = ref.port.toLowerCase();
  for (const c of connections) {
    const isSrc = c.srcDevice.toLowerCase() === name && c.srcPort.toLowerCase() === port;
    const isDst = c.dstDevice.toLowerCase() === name && c.dstPort.toLowerCase() === port;
    if (!isSrc && !isDst) continue;
    if (ref.vlanId != null) {
      const v = c.vlans?.find((x) => x.vlanId === ref.vlanId);
      const ip = v ? (isSrc ? v.srcIp : v.dstIp) : undefined;
      if (ip) return ip;
    } else {
      const ip = isSrc ? c.srcIp : c.dstIp;
      if (ip) return ip;
    }
  }
  return undefined;
}

/** Whether the device's primaryIp ref resolves to an IP on one of its connections. */
export function isPrimaryExplicit(device: Device, connections: Connection[]): boolean {
  return resolvePrimaryRef(device, connections) !== undefined;
}

/**
 * Connection ids carrying the device's explicit primary mark: the connection the
 * primaryIp ref resolves on, plus every bundle sibling involving this device.
 * Bundles may span different peers (e.g. dual-homed active-passive NIC teaming),
 * so membership follows bundleId alone. Empty when the ref is absent or dangles.
 */
export function getPrimaryConnectionIds(device: Device, connections: Connection[]): Set<string> {
  const ids = new Set<string>();
  const ref = device.primaryIp;
  if (!ref || resolvePrimaryRef(device, connections) === undefined) return ids;
  const name = device.name.toLowerCase();
  const port = ref.port.toLowerCase();
  const match = connections.find(
    (c) =>
      (c.srcDevice.toLowerCase() === name && c.srcPort.toLowerCase() === port) ||
      (c.dstDevice.toLowerCase() === name && c.dstPort.toLowerCase() === port)
  );
  if (!match) return ids;
  ids.add(match.id);
  if (match.bundleId) {
    for (const c of connections) {
      if (c.bundleId !== match.bundleId) continue;
      if (c.srcDevice.toLowerCase() === name || c.dstDevice.toLowerCase() === name) ids.add(c.id);
    }
  }
  return ids;
}

/**
 * Resolve a device's primary IP.
 * 1. If its primaryIp ref resolves to a device-side IP (cable-level or VLAN SVI), return that
 * 2. Otherwise fall back to the first connection-level IP, then the first VLAN SVI IP
 * 3. Return undefined if no connections have IPs for this device
 */
export function getPrimaryIp(device: Device, connections: Connection[]): string | undefined {
  const explicit = resolvePrimaryRef(device, connections);
  if (explicit) return explicit;

  const name = device.name.toLowerCase();
  let firstIp: string | undefined;
  let firstVlanIp: string | undefined;
  for (const c of connections) {
    const isSrc = c.srcDevice.toLowerCase() === name;
    const isDst = c.dstDevice.toLowerCase() === name;
    if (!isSrc && !isDst) continue;
    const ip = isSrc ? c.srcIp : c.dstIp;
    if (ip && !firstIp) firstIp = ip;
    for (const v of c.vlans ?? []) {
      const vIp = isSrc ? v.srcIp : v.dstIp;
      if (vIp && !firstVlanIp) firstVlanIp = vIp;
    }
  }
  return firstIp ?? firstVlanIp;
}

/* ---- Legacy primary-flag migration ---- */

/** Primary flags as stored before they moved to Device.primaryIp. */
export interface LegacyPrimaryFlags {
  srcIsPrimary?: boolean;
  dstIsPrimary?: boolean;
}
export type FlaggedConnection = Omit<Connection, "id" | "vlans" | "medium"> &
  LegacyPrimaryFlags & { medium?: Connection["medium"]; vlans?: (VlanSubConnection & LegacyPrimaryFlags)[] };

/**
 * Move legacy per-connection primary flags onto devices as primaryIp refs.
 * First flagged IP wins per device: cable-level before VLAN SVI. Mutates both arrays.
 */
export function migratePrimaryFlags(
  devices: { name: string; primaryIp?: PrimaryIpRef }[],
  connections: FlaggedConnection[],
): void {
  for (const d of devices) {
    if (d.primaryIp) continue;
    const name = d.name.toLowerCase();
    let ref: PrimaryIpRef | undefined;
    for (const c of connections) {
      const isSrc = c.srcDevice.toLowerCase() === name;
      const isDst = c.dstDevice.toLowerCase() === name;
      if (!isSrc && !isDst) continue;
      const ip = isSrc ? c.srcIp : c.dstIp;
      const flagged = isSrc ? c.srcIsPrimary : c.dstIsPrimary;
      if (ip && flagged) {
        ref = { port: isSrc ? c.srcPort : c.dstPort };
        break;
      }
    }
    if (!ref) {
      for (const c of connections) {
        const isSrc = c.srcDevice.toLowerCase() === name;
        const isDst = c.dstDevice.toLowerCase() === name;
        if (!isSrc && !isDst) continue;
        for (const v of c.vlans ?? []) {
          const ip = isSrc ? v.srcIp : v.dstIp;
          const flagged = isSrc ? v.srcIsPrimary : v.dstIsPrimary;
          if (ip && flagged) {
            ref = { port: isSrc ? c.srcPort : c.dstPort, vlanId: v.vlanId };
            break;
          }
        }
        if (ref) break;
      }
    }
    if (ref) d.primaryIp = ref;
  }
  for (const c of connections) {
    delete c.srcIsPrimary;
    delete c.dstIsPrimary;
    for (const v of c.vlans ?? []) {
      delete v.srcIsPrimary;
      delete v.dstIsPrimary;
    }
  }
}

/**
 * Get all IPs for a device from its connections, including VLAN SVI IPs.
 */
export function getDeviceIps(device: Device, connections: Connection[]): string[] {
  const name = device.name.toLowerCase();
  const ips: string[] = [];
  for (const c of connections) {
    const isSrc = c.srcDevice.toLowerCase() === name;
    const isDst = c.dstDevice.toLowerCase() === name;
    if (isSrc && c.srcIp) ips.push(c.srcIp);
    if (isDst && c.dstIp) ips.push(c.dstIp);
    for (const v of c.vlans ?? []) {
      if (isSrc && v.srcIp) ips.push(v.srcIp);
      if (isDst && v.dstIp) ips.push(v.dstIp);
    }
  }
  return ips;
}

export function findNextRackSlot(
  rack: Rack,
  devices: Device[],
  mountIndex: number,
  size: number,
  rackUOrder: "top" | "bottom",
): number | null {
  const occupied = new Set<number>();
  for (const dev of devices) {
    if (dev.rackId !== rack.id || !dev.mountIndex) continue;
    for (let u = dev.mountIndex; u < dev.mountIndex + dev.size; u++) occupied.add(u);
  }

  const trySlot = (u: number): number | null => {
    for (let k = 0; k < size; k++) {
      if (occupied.has(u + k)) return null;
    }
    return u + size - 1 <= rack.units ? u : null;
  };

  if (rackUOrder === "bottom") {
    for (let u = mountIndex - 1; u >= 1; u--) {
      const result = trySlot(u);
      if (result !== null) return result;
    }
    for (let u = mountIndex + size; u + size - 1 <= rack.units; u++) {
      const result = trySlot(u);
      if (result !== null) return result;
    }
  } else {
    for (let u = mountIndex + size; u + size - 1 <= rack.units; u++) {
      const result = trySlot(u);
      if (result !== null) return result;
    }
    for (let u = mountIndex - 1; u >= 1; u--) {
      const result = trySlot(u);
      if (result !== null) return result;
    }
  }
  return null;
}
