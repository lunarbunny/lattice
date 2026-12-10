// JSON import parsing — resolves rack references, expands port templates, and produces devices, racks, and connections.

import type { Connection, Device, PortTemplate, Rack, VlanSubConnection } from "./types";
import { isDeviceType } from "./types";
import { parseCidr } from "./cidr";

export interface ImportSummary {
  added: Device[];
  racksAdded: Rack[];
  connectionsAdded: Connection[];
  templatesAdded: PortTemplate[];
  duplicates: number;
  invalid: string[];
  /** Non-fatal field problems that were ignored */
  warnings: string[];
}

export function makeId(): string {
  try {
    if (typeof crypto !== "undefined" && crypto.randomUUID) return crypto.randomUUID();
  } catch {
    /* fall through */
  }
  return `id-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

export function rackKey(name: string, number?: string): string {
  return `${name}#${number ?? ""}`;
}

/** Resolve the rack declaration a device refers to via its rackId. */
export function resolveRack(device: Device, decls: Rack[]): Rack | null {
  if (device.rackId) {
    const byId = decls.find((r) => r.id === device.rackId);
    if (byId) return byId;
  }
  return null;
}

function optionalInt(
  value: unknown,
  field: string,
  name: string,
  warnings: string[]
): number | undefined {
  if (value == null || value === "") return undefined;
  const n = Number(value);
  if (Number.isInteger(n) && n >= 1) return n;
  warnings.push(`"${name}": ${field} must be an integer ≥ 1 — ignored`);
  return undefined;
}

/** Parse and validate the `racks` declarations of the import file. */
function parseRacks(raw: unknown, warnings: string[]): Rack[] {
  if (!Array.isArray(raw)) {
    if (raw != null) warnings.push("racks must be an array — ignored");
    return [];
  }
  const decls: Rack[] = [];
  const seen = new Set<string>();
  raw.forEach((entry, i) => {
    if (typeof entry !== "object" || entry === null || Array.isArray(entry)) {
      warnings.push(`racks[${i}] is not an object — ignored`);
      return;
    }
    const obj = entry as Record<string, unknown>;
    const id = typeof obj.id === "string" ? obj.id.trim() : "";
    if (!id) {
      warnings.push(`racks[${i}] is missing "id" — ignored`);
      return;
    }
    const name = typeof obj.name === "string" ? obj.name.trim() : "";
    if (!name) {
      warnings.push(`racks[${i}] ("${id}") is missing "name" — ignored`);
      return;
    }
    let number: string | undefined;
    if (typeof obj.number === "string") {
      if (obj.number.trim()) number = obj.number.trim();
    } else if (typeof obj.number === "number" && Number.isFinite(obj.number)) {
      number = String(obj.number);
    } else if (obj.number != null) {
      warnings.push(`"${id}": number must be a string — ignored`);
    }
    const u = Number(obj.units);
    const units = Number.isInteger(u) && u >= 1 ? u : 12;
    if (!(Number.isInteger(u) && u >= 1))
      warnings.push(`"${id}": units must be an integer ≥ 1 — defaulting to 12`);
    if (seen.has(id)) {
      warnings.push(`racks[${i}]: duplicate id "${id}" — ignored`);
      return;
    }
    seen.add(id);
    decls.push({ id, name, number, units });
  });
  return decls;
}

/** Parse and validate the `portTemplates` array of the import file. */
function parsePortTemplates(raw: unknown, warnings: string[]): PortTemplate[] {
  if (!Array.isArray(raw)) {
    if (raw != null) warnings.push("portTemplates must be an array — ignored");
    return [];
  }
  const templates: PortTemplate[] = [];
  const seen = new Set<string>();
  raw.forEach((entry, i) => {
    if (typeof entry !== "object" || entry === null || Array.isArray(entry)) {
      warnings.push(`portTemplates[${i}] is not an object — ignored`);
      return;
    }
    const obj = entry as Record<string, unknown>;
    const name = typeof obj.name === "string" ? obj.name.trim() : "";
    if (!name) {
      warnings.push(`portTemplates[${i}] is missing "name" — ignored`);
      return;
    }
    if (!Array.isArray(obj.ports) || obj.ports.length === 0) {
      warnings.push(`portTemplates[${i}] ("${name}") must have a non-empty "ports" array — ignored`);
      return;
    }
    const ports: string[] = [];
    (obj.ports as unknown[]).forEach((p, j) => {
      if (typeof p !== "string" || !p.trim()) {
        warnings.push(`portTemplates[${i}] ("${name}"): ports[${j}] must be a non-empty string — ignored`);
        return;
      }
      ports.push(p.trim());
    });
    if (ports.length === 0) return;
    if (seen.has(name.toLowerCase())) {
      warnings.push(`portTemplates[${i}]: duplicate name "${name}" — ignored`);
      return;
    }
    seen.add(name.toLowerCase());
    templates.push({ name, ports });
  });
  return templates;
}

/** Parse and validate the `connections` array of the import file. */
function parseConnections(raw: unknown, deviceNames: Set<string>, warnings: string[]): Connection[] {
  if (!Array.isArray(raw)) {
    if (raw != null) warnings.push("connections must be an array — ignored");
    return [];
  }
  const conns: Connection[] = [];
  raw.forEach((entry, i) => {
    if (typeof entry !== "object" || entry === null || Array.isArray(entry)) {
      warnings.push(`connections[${i}] is not an object — ignored`);
      return;
    }
    const obj = entry as Record<string, unknown>;
    const srcDevice = typeof obj.srcDevice === "string" ? obj.srcDevice.trim() : "";
    const dstDevice = typeof obj.dstDevice === "string" ? obj.dstDevice.trim() : "";
    if (!srcDevice || !dstDevice) {
      warnings.push(`connections[${i}]: srcDevice and dstDevice are required — ignored`);
      return;
    }
    if (!deviceNames.has(srcDevice.toLowerCase())) {
      warnings.push(`connections[${i}]: srcDevice "${srcDevice}" does not match any device — ignored`);
      return;
    }
    if (!deviceNames.has(dstDevice.toLowerCase())) {
      warnings.push(`connections[${i}]: dstDevice "${dstDevice}" does not match any device — ignored`);
      return;
    }
    const srcPort = typeof obj.srcPort === "string" ? obj.srcPort.trim() : "";
    const dstPort = typeof obj.dstPort === "string" ? obj.dstPort.trim() : "";
    if (!srcPort || !dstPort) {
      warnings.push(`connections[${i}]: srcPort and dstPort are required — ignored`);
      return;
    }
    const mediumRaw = typeof obj.medium === "string" ? obj.medium.trim().toLowerCase() : "ethernet";
    const medium: Connection["medium"] = mediumRaw === "fibre" || mediumRaw === "fiber" ? "fibre" : "ethernet";

    // Optional IP fields
    let srcIp: string | undefined;
    let dstIp: string | undefined;
    const rawSrcIp = typeof obj.srcIp === "string" ? obj.srcIp.trim() : "";
    const rawDstIp = typeof obj.dstIp === "string" ? obj.dstIp.trim() : "";
    if (rawSrcIp) {
      const cidr = parseCidr(rawSrcIp);
      if (cidr) {
        srcIp = `${cidr.ip}/${cidr.prefix}`;
      } else {
        warnings.push(`connections[${i}]: srcIp "${rawSrcIp}" is not valid IPv4 CIDR — ignored`);
      }
    }
    if (rawDstIp) {
      const cidr = parseCidr(rawDstIp);
      if (cidr) {
        dstIp = `${cidr.ip}/${cidr.prefix}`;
      } else {
        warnings.push(`connections[${i}]: dstIp "${rawDstIp}" is not valid IPv4 CIDR — ignored`);
      }
    }

    // Optional VLAN trunk sub-connections
    let vlans: VlanSubConnection[] | undefined;
    if (Array.isArray(obj.vlans) && obj.vlans.length > 0) {
      vlans = [];
      (obj.vlans as Record<string, unknown>[]).forEach((v, vi) => {
        const vlanId = typeof v.vlanId === "number" ? v.vlanId : -1;
        if (!Number.isInteger(vlanId) || vlanId < 1 || vlanId > 4094) {
          warnings.push(`connections[${i}].vlans[${vi}]: vlanId must be an integer 1–4094 — skipped`);
          return;
        }
        let vSrcIp: string | undefined;
        let vDstIp: string | undefined;
        const rawVSrc = typeof v.srcIp === "string" ? v.srcIp.trim() : "";
        const rawVDst = typeof v.dstIp === "string" ? v.dstIp.trim() : "";
        if (rawVSrc) {
          const cidr = parseCidr(rawVSrc);
          if (cidr) vSrcIp = `${cidr.ip}/${cidr.prefix}`;
          else warnings.push(`connections[${i}].vlans[${vi}]: srcIp "${rawVSrc}" is not valid IPv4 CIDR — ignored`);
        }
        if (rawVDst) {
          const cidr = parseCidr(rawVDst);
          if (cidr) vDstIp = `${cidr.ip}/${cidr.prefix}`;
          else warnings.push(`connections[${i}].vlans[${vi}]: dstIp "${rawVDst}" is not valid IPv4 CIDR — ignored`);
        }
        const vNotes = typeof v.notes === "string" ? v.notes.trim() : "";
        vlans!.push({ vlanId, srcIp: vSrcIp, dstIp: vDstIp, notes: vNotes || undefined });
      });
      if (vlans.length === 0) vlans = undefined;
    }

    // Optional bundle fields
    const bundleId = typeof obj.bundleId === "string" && obj.bundleId.trim() ? obj.bundleId.trim() : undefined;
    const bundleProtocol = typeof obj.bundleProtocol === "string" && obj.bundleProtocol.trim() ? obj.bundleProtocol.trim() : undefined;

    conns.push({ id: makeId(), srcDevice, dstDevice, srcPort, dstPort, medium, srcIp, dstIp, vlans, bundleId, bundleProtocol });
  });
  return conns;
}

/**
 * Validate an imported JSON payload.
 * Expected shape:
 * {
 *   racks:         [{ id, name, number?, units }],
 *   devices:       [{ name, ip, notes?, model?, rackId?, mountIndex?, size?, portTemplate? }],
 *   connections:   [{ srcDevice, dstDevice, srcPort, dstPort, medium? }],
 *   portTemplates: [{ name, ports }]
 * }
 * A bare array is still accepted as a devices-only payload.
 */
export function parseImportPayload(
  text: string,
  source: string,
  existing: Device[],
  existingRacks: Rack[] = [],
  existingTemplates: PortTemplate[] = []
): { error?: string; summary?: ImportSummary } {
  let payload: unknown;
  try {
    payload = JSON.parse(text);
  } catch (e) {
    return {
      error: `Invalid JSON — ${e instanceof Error ? e.message : "could not parse file"}`,
    };
  }

  const warnings: string[] = [];
  let rackDecls: Rack[] = [];
  let templatesAdded: PortTemplate[] = [];
  let deviceList: unknown;
  let connectionsRaw: unknown;

  if (Array.isArray(payload)) {
    warnings.push("Legacy payload: expected { racks, devices } — treated as devices-only");
    deviceList = payload;
  } else if (typeof payload === "object" && payload !== null) {
    const root = payload as Record<string, unknown>;
    rackDecls = parseRacks(root.racks, warnings);
    templatesAdded = parsePortTemplates(root.portTemplates, warnings);
    deviceList = root.devices;
    connectionsRaw = root.connections;
    if (!Array.isArray(deviceList)) {
      return {
        error: "Unexpected format — \"devices\" must be an array of device objects.",
      };
    }
  } else {
    return {
      error: "Unexpected format — expected { racks, devices } with a devices array.",
    };
  }
  if (!Array.isArray(deviceList)) deviceList = [];

  const knownRackIds = new Set<string>([
    ...existingRacks.map((r) => r.id),
    ...rackDecls.map((r) => r.id),
  ]);
  // Merge new declarations over existing ones (same id → newer wins).
  const mergedDecls = [...existingRacks];
  for (const r of rackDecls) {
    const i = mergedDecls.findIndex((e) => e.id === r.id);
    if (i >= 0) mergedDecls[i] = r;
    else mergedDecls.push(r);
  }

  const seen = new Set(
    existing.map((d) => d.name.trim().toLowerCase())
  );
  const added: Device[] = [];
  const invalid: string[] = [];
  let duplicates = 0;
  const now = Date.now();

  (deviceList as unknown[]).forEach((entry, i) => {
    if (typeof entry !== "object" || entry === null || Array.isArray(entry)) {
      invalid.push(`entry #${i + 1} is not an object`);
      return;
    }
    const obj = entry as Record<string, unknown>;
    const name = typeof obj.name === "string" ? obj.name.trim() : "";
    if (!name) {
      invalid.push(`entry #${i + 1} is missing "name"`);
      return;
    }
    // IP on devices is deprecated — IPs now live on connections
    if (obj.ip != null && obj.ip !== "") {
      warnings.push(`"${name}": "ip" on devices is deprecated — assign IPs to connections instead`);
    }
    const key = name.toLowerCase();
    if (seen.has(key)) {
      duplicates++;
      return;
    }
    seen.add(key);

    // Rack reference — must point at a declared rack id (this file or already registered).
    let rackId: string | undefined;
    if (typeof obj.rackId === "string") {
      const trimmed = obj.rackId.trim();
      if (trimmed) {
        if (knownRackIds.has(trimmed)) rackId = trimmed;
        else warnings.push(`"${name}": rackId "${trimmed}" does not match any declared rack`);
      }
    } else if (obj.rackId != null) {
      warnings.push(`"${name}": rackId must be a string — ignored`);
    }
    if (obj.rackName != null || obj.rackNumber != null) {
      warnings.push(
        `"${name}": rackName/rackNumber are no longer supported — link the device with "rackId" instead`
      );
    }

    // type: explicit classification; unset or invalid falls back to "other"
    let type: Device["type"] = "other";
    if (obj.type != null && obj.type !== "") {
      if (isDeviceType(obj.type)) type = obj.type;
      else warnings.push(`"${name}": type must be one of router, firewall, switch, server, patch, other — defaulting to other`);
    }

    // model: secondary metadata, treated like notes
    let model: string | undefined;
    if (typeof obj.model === "string") {
      if (obj.model.trim()) model = obj.model.trim();
    } else if (obj.model != null) {
      warnings.push(`"${name}": model must be a string — ignored`);
    }

    const mountIndex = optionalInt(obj.mountIndex, "mountIndex", name, warnings);

    // size: how many U the device occupies, defaults to 1
    let size = 1;
    if (obj.size != null && obj.size !== "") {
      const n = Number(obj.size);
      if (Number.isInteger(n) && n >= 1) size = n;
      else warnings.push(`"${name}": size must be an integer ≥ 1 — defaulting to 1U`);
    }

    // Port template reference — must point at a template declared in this file or already registered.
    let portTemplate: string | undefined;
    if (typeof obj.portTemplate === "string") {
      const trimmed = obj.portTemplate.trim();
      if (trimmed) {
        const key = trimmed.toLowerCase();
        const match =
          templatesAdded.find((t) => t.name.toLowerCase() === key) ??
          existingTemplates.find((t) => t.name.toLowerCase() === key);
        if (match) portTemplate = match.name;
        else warnings.push(`"${name}": portTemplate "${trimmed}" does not match any port template`);
      }
    } else if (obj.portTemplate != null) {
      warnings.push(`"${name}": portTemplate must be a string — ignored`);
    }

    // Primary IP reference — a local port, optionally with a VLAN ID for an SVI
    let primaryIp: Device["primaryIp"];
    if (typeof obj.primaryIp === "object" && obj.primaryIp !== null && !Array.isArray(obj.primaryIp)) {
      const p = obj.primaryIp as Record<string, unknown>;
      if (typeof p.port === "string" && p.port.trim()) {
        let vlanId: number | undefined;
        if (p.vlanId != null) {
          const n = Number(p.vlanId);
          if (Number.isInteger(n) && n >= 1 && n <= 4094) vlanId = n;
          else warnings.push(`"${name}": primaryIp.vlanId must be an integer 1–4094 — ignored`);
        }
        primaryIp = { port: p.port.trim(), vlanId };
      } else {
        warnings.push(`"${name}": primaryIp.port must be a non-empty string — ignored`);
      }
    } else if (obj.primaryIp != null) {
      warnings.push(`"${name}": primaryIp must be an object { port, vlanId? } — ignored`);
    }

    added.push({
      id: makeId(),
      name,
      type,
      primaryIp,
      notes:
        typeof obj.notes === "string"
          ? obj.notes
          : obj.notes == null
            ? ""
            : String(obj.notes),
      model,
      rackId,
      mountIndex,
      size,
      isGateway: obj.isGateway === true ? true : undefined,
      portTemplate,
      source,
      importedAt: now,
    });
  });

  const deviceNames = new Set<string>([
    ...existing.map((d) => d.name.trim().toLowerCase()),
    ...added.map((d) => d.name.trim().toLowerCase()),
  ]);
  const connectionsAdded = parseConnections(connectionsRaw, deviceNames, warnings);

  return { summary: { added, racksAdded: rackDecls, connectionsAdded, templatesAdded, duplicates, invalid, warnings } };
}
