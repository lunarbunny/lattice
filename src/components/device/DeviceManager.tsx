import { useState, useMemo, useEffect } from "react";
import { useDatastore } from "../../store";
import { useToast } from "../Toast";
import { findNextRackSlot, nextAvailableDeviceName } from "../../lib/helpers";
import { resolveRack } from "../../lib/importer";
import type { Device, DeviceType } from "../../lib/types";
import { TYPE_META } from "../../lib/types";
import { Colour } from "../../lib/colours";
import { navigate } from "../../lib/router";
import { KEY_RACK_U_ORDER } from "../../lib/storage";
import ConfirmDialog from "../ConfirmDialog";
import ContextMenu from "../ContextMenu";
import DeviceEditModal from "../device/DeviceEditModal";
import HoverInfo from "../HoverInfo";
import MutableList from "../fields/MutableList";
import TypePicker from "../fields/TypePicker";
import {
  IconTrash,
  IconChevronDown,
  IconLocate,
  IconEdit,
  IconX,
  IconNotes,
  IconPlus,
  IconFibre,
  IconEthernet,
  TypeIcon,
} from "../Icons";

const PAGE_SIZE = 10;

interface DeviceFormState {
  key: string;
  name: string;
  type: DeviceType;
  model: string;
  notes: string;
  rackId: string;
  mountIndex: number | undefined;
  size: number;
  showNotes: boolean;
  customModel: boolean;
}

let entryCounter = 0;
function nextEntryKey() {
  return `dev-${++entryCounter}`;
}

const emptyForm: DeviceFormState = { key: nextEntryKey(), name: "", type: "other", model: "", notes: "", rackId: "", mountIndex: undefined, size: 1, showNotes: false, customModel: false };

interface DeviceManagerProps {
  selectedId: string | null;
  onSelectDevice: (id: string | null) => void;
}

export default function DeviceManager({ selectedId, onSelectDevice }: DeviceManagerProps) {
  const { devices, racks, connections, addDevice, updateDevice: _updateDevice, removeDevice } = useDatastore();
  const { push } = useToast();
  const [showModal, setShowModal] = useState(false);
  const [addEntries, setAddEntries] = useState<DeviceFormState[]>([{ ...emptyForm }]);
  const [clonedKey, setClonedKey] = useState<string | null>(null);
  const [sharedRackId, setSharedRackId] = useState("");
  const [editDeviceId, setEditDeviceId] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<Device | null>(null);
  const [filterRack, setFilterRack] = useState("");
  const [ctxMenu, setCtxMenu] = useState<{ x: number; y: number; device: Device } | null>(null);
  const [page, setPage] = useState(0);
  const [rackUOrder] = useState<"top" | "bottom">(() => {
    try {
      const v = localStorage.getItem(KEY_RACK_U_ORDER);
      if (v === "top" || v === "bottom") return v;
    } catch { /* ignore */ }
    return "bottom";
  });

  const filteredDevices = filterRack
    ? devices.filter((d) => d.rackId === filterRack)
    : devices;

  const totalPages = Math.max(1, Math.ceil(filteredDevices.length / PAGE_SIZE));
  const safePage = Math.min(page, totalPages - 1);
  const paginatedDevices = filteredDevices.slice(safePage * PAGE_SIZE, (safePage + 1) * PAGE_SIZE);

  const uniqueModels = useMemo(
    () => [...new Set(devices.map((d) => d.model).filter((m): m is string => !!m))].sort(),
    [devices],
  );

  const connectionCounts = useMemo(() => {
    const counts = new Map<string, { fibre: number; ethernet: number }>();
    for (const c of connections) {
      for (const name of [c.srcDevice, c.dstDevice]) {
        const key = name.toLowerCase();
        let entry = counts.get(key);
        if (!entry) { entry = { fibre: 0, ethernet: 0 }; counts.set(key, entry); }
        entry[c.medium]++;
      }
    }
    return counts;
  }, [connections]);

  const openAddModal = () => {
    setAddEntries([{ ...emptyForm }]);
    setClonedKey(null);
    setSharedRackId("");
    setShowModal(true);
  };

  const closeAddModal = () => {
    setShowModal(false);
    setAddEntries([{ ...emptyForm }]);
    setClonedKey(null);
    setSharedRackId("");
  };

  const updateAddEntry = (key: string, updater: (prev: DeviceFormState) => DeviceFormState) => {
    setAddEntries((prev) => prev.map((e) => (e.key === key ? updater(e) : e)));
  };

  const addEntry = () => {
    setAddEntries((prev) => [...prev, { ...emptyForm, key: nextEntryKey() }]);
  };

  const cloneEntry = () => {
    const newKey = nextEntryKey();
    setAddEntries((prev) => {
      const last = prev[prev.length - 1];
      const taken = [
        ...devices.map((d) => d.name),
        ...connections.flatMap((c) => [c.srcDevice, c.dstDevice]),
        ...prev.map((e) => e.name),
      ];
      const newEntry = { ...last, key: newKey, name: nextAvailableDeviceName(last.name, taken), mountIndex: undefined as number | undefined };

      const rackId = sharedRackId || last.rackId;
      if (rackId && last.mountIndex) {
        const rack = racks.find(r => r.id === rackId);
        if (rack) {
          const slot = findNextRackSlot(rack, devices, last.mountIndex, last.size, rackUOrder);
          if (slot !== null) newEntry.mountIndex = slot;
        }
      }

      return [...prev, newEntry];
    });
    setClonedKey(newKey);
  };

  useEffect(() => {
    if (!clonedKey) return;
    requestAnimationFrame(() => {
      const el = document.querySelector(`[data-entry-key="${clonedKey}"]`) as HTMLInputElement | null;
      if (el) {
        el.focus();
        el.select();
      }
      setClonedKey(null);
    });
  }, [clonedKey]);

  const removeAddEntry = (key: string) => {
    setAddEntries((prev) => prev.filter((e) => e.key !== key));
  };

  const handleAddAll = () => {
    const validEntries = addEntries.filter((e) => e.name.trim());
    if (validEntries.length === 0) { push("error", "At least one device name is required"); return; }

    const rackId = sharedRackId.trim() || undefined;
    const newIds: string[] = [];
    for (const entry of validEntries) {
      const size = Number.isInteger(entry.size) && entry.size >= 1 ? entry.size : 1;
      const mountIndex = entry.mountIndex != null && Number.isInteger(entry.mountIndex) && entry.mountIndex >= 1
        ? entry.mountIndex : undefined;
      const newDevice = addDevice({
        name: entry.name.trim(),
        type: entry.type,
        model: entry.model.trim() || undefined,
        notes: entry.showNotes ? entry.notes : "",
        rackId,
        mountIndex,
        size,
      });
      newIds.push(newDevice.id);
    }

    push("success", `Added ${newIds.length} device${newIds.length === 1 ? "" : "s"}`);
    setAddEntries([{ ...emptyForm }]);
    setSharedRackId("");
    setShowModal(false);
    if (newIds.length === 1) onSelectDevice(newIds[0]);
  };


  const confirmDelete = () => {
    if (!deleteTarget) return;
    removeDevice(deleteTarget.id);
    if (selectedId === deleteTarget.id) onSelectDevice(null);
    push("success", `Removed ${deleteTarget.name}`);
    setDeleteTarget(null);
  };

  const renderDeviceForm = (
    form: DeviceFormState,
    setForm: React.Dispatch<React.SetStateAction<DeviceFormState>>,
    onSave: () => void,
    onCancel: () => void,
    saveLabel: string,
    inModal = false,
    autoFocus = false,
    sharedRackId?: string,
    excludeDeviceId?: string,
  ) => {
    const effectiveRackId = sharedRackId !== undefined ? sharedRackId : form.rackId;
    const selectedRack = racks.find((r) => r.id === effectiveRackId);
    const rackUnits = selectedRack?.units ?? 0;

    const allSlots = (() => {
      if (!selectedRack || rackUnits === 0) return [] as { u: number; available: boolean; label: string }[];
      const size = form.size || 1;
      const occupiedMap = new Map<number, string>();
      for (const d of devices) {
        if (d.rackId !== selectedRack.id) continue;
        if (excludeDeviceId && d.id === excludeDeviceId) continue;
        if (d.mountIndex != null) {
          for (let u = d.mountIndex; u < d.mountIndex + d.size; u++) occupiedMap.set(u, d.name);
        }
      }
      const slots: { u: number; available: boolean; label: string }[] = [];
      for (let u = 1; u <= rackUnits; u++) {
        const occupant = occupiedMap.get(u);
        if (occupant) {
          slots.push({ u, available: false, label: `U${u} — ${occupant}` });
        } else {
          let fits = true;
          for (let j = 1; j < size; j++) {
            if (occupiedMap.has(u + j)) { fits = false; break; }
          }
          if (fits && u + size - 1 <= rackUnits) {
            slots.push({ u, available: true, label: size > 1 ? `U${u}–${u + size - 1}` : `U${u}` });
          } else if (!fits || u + size - 1 > rackUnits) {
            slots.push({ u, available: false, label: `U${u}` });
          }
        }
      }
      return slots;
    })();

    return (
      <div className={inModal ? "space-y-3" : "rise border-t border-linesoft/70 bg-deep/50 px-4 py-4 md:px-[70px]"}>
        <div className="space-y-3">
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label className="font-mono text-[10.5px] uppercase tracking-[0.18em] text-faint">name</label>
              <input
                data-entry-key={form.key}
                className="mt-1 w-full rounded-lg border border-line bg-surface px-3 py-1.5 text-[13px] text-txt outline-none transition-colors focus:border-brand/60"
                value={form.name}
                onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))}
                autoFocus={autoFocus}
              />
            </div>
            <div>
              <label className="font-mono text-[10.5px] uppercase tracking-[0.18em] text-faint">model</label>
              {form.customModel ? (
                <div className="mt-1 flex gap-1.5">
                  <input
                    className="w-full rounded-lg border border-line bg-surface px-3 py-1.5 text-[13px] text-txt outline-none transition-colors focus:border-brand/60"
                    value={form.model}
                    onChange={(e) => setForm((f) => ({ ...f, model: e.target.value }))}
                    placeholder="e.g. Cisco ISR 4321"
                    autoFocus
                  />
                  <button
                    type="button"
                    onClick={() => setForm((f) => ({ ...f, customModel: false, model: "" }))}
                    className="shrink-0 rounded-lg border border-line bg-surface px-2.5 text-[11px] font-semibold text-faint transition-colors hover:border-brand/30 hover:text-txt"
                  >
                    <IconChevronDown className="h-3.5 w-3.5" size={14} />
                  </button>
                </div>
              ) : (
                <select
                  className="mt-1 w-full rounded-lg border border-line bg-surface px-3 py-1.5 text-[13px] text-txt outline-none transition-colors focus:border-brand/60"
                  value={form.model}
                  onChange={(e) => {
                    if (e.target.value === "__custom__") {
                      setForm((f) => ({ ...f, customModel: true, model: "" }));
                    } else {
                      setForm((f) => ({ ...f, model: e.target.value }));
                    }
                  }}
                >
                  <option value="">None</option>
                  {uniqueModels.map((m) => (
                    <option key={m} value={m}>{m}</option>
                  ))}
                  <option value="__custom__">Custom…</option>
                </select>
              )}
            </div>
            <div className="sm:col-span-2">
              <label className="font-mono text-[10.5px] uppercase tracking-[0.18em] text-faint">type</label>
              <TypePicker value={form.type} onChange={(type) => setForm((f) => ({ ...f, type }))} />
            </div>
          </div>

          {sharedRackId === undefined && (
            <div>
              <label className="font-mono text-[10.5px] uppercase tracking-[0.18em] text-faint">rack</label>
              <div className="mt-1.5 flex flex-wrap gap-1.5">
                <button
                  type="button"
                  onClick={() => setForm((f) => ({ ...f, rackId: "", mountIndex: undefined }))}
                  className={`rounded-full border px-3 py-1 text-[12px] font-medium transition-all ${
                    !form.rackId
                      ? "border-brand/50 bg-brand/15 text-brand"
                      : "border-line bg-surface text-mute hover:border-brand/30 hover:text-txt"
                  }`}
                >
                  Unracked
                </button>
                {racks.map((r) => (
                  <button
                    key={r.id}
                    type="button"
                    onClick={() => setForm((f) => ({
                      ...f,
                      rackId: r.id,
                      mountIndex: undefined,
                    }))}
                    className={`rounded-full border px-3 py-1 text-[12px] font-medium transition-all ${
                      form.rackId === r.id
                        ? "border-brand/50 bg-brand/15 text-brand"
                        : "border-line bg-surface text-mute hover:border-brand/30 hover:text-txt"
                    }`}
                  >
                    {r.name}{r.number ? ` #${r.number}` : ""}
                  </button>
                ))}
              </div>
            </div>
          )}

          {effectiveRackId && (
            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <label className="font-mono text-[10.5px] uppercase tracking-[0.18em] text-faint">rack slot</label>
                <select
                  className="mt-1 h-9 w-full rounded-lg border border-line bg-surface px-3 font-mono text-[13px] text-txt outline-none transition-colors focus:border-brand/60"
                  value={form.mountIndex ?? ""}
                  onChange={(e) => setForm((f) => ({ ...f, mountIndex: e.target.value === "" ? undefined : Number(e.target.value) }))}
                >
                  <option value="">Auto</option>
                  {allSlots.map((s) => (
                    <option key={s.u} value={s.available ? s.u : ""} disabled={!s.available}>
                      {s.label}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="font-mono text-[10.5px] uppercase tracking-[0.18em] text-faint">size (U)</label>
                <input
                  type="number"
                  min={1}
                  className="mt-1 h-9 w-full rounded-lg border border-line bg-surface px-3 font-mono text-[13px] text-txt outline-none transition-colors focus:border-brand/60"
                  value={form.size}
                  onChange={(e) => setForm((f) => ({ ...f, size: Number(e.target.value), mountIndex: undefined }))}
                />
              </div>
            </div>
          )}

          {!form.showNotes ? (
            <button
              type="button"
              onClick={() => setForm((f) => ({ ...f, showNotes: true }))}
              className="flex items-center gap-1 rounded-md px-2 py-1 text-[11px] font-semibold text-faint transition-colors hover:bg-raised hover:text-txt"
            >
              <IconPlus className="h-3 w-3" size={12} />
              add notes
            </button>
          ) : (
            <div>
              <div className="flex items-center justify-between">
                <span className="font-mono text-[10.5px] uppercase tracking-[0.18em] text-faint">notes</span>
                <button
                  type="button"
                  onClick={() => setForm((f) => ({ ...f, showNotes: false, notes: "" }))}
                  className="rounded-md p-0.5 text-faint transition-colors hover:text-danger"
                >
                  <IconX className="h-3 w-3" size={12} />
                </button>
              </div>
              <textarea
                rows={2}
                className="mt-1.5 w-full resize-none rounded-lg border border-line bg-surface px-3 py-1.5 text-[13px] text-txt outline-none transition-colors focus:border-brand/60"
                value={form.notes}
                onChange={(e) => setForm((f) => ({ ...f, notes: e.target.value }))}
                placeholder="Optional notes…"
              />
            </div>
          )}
        </div>

        {!inModal && (
          <div className="mt-4 flex justify-end gap-2">
            <button
              onClick={onCancel}
              className="rounded-lg border border-line bg-raised/70 px-4 py-1.5 text-[12.5px] font-semibold text-mute transition-all hover:border-danger/50 hover:text-danger active:scale-[0.97]"
            >
              Cancel
            </button>
            <button
              onClick={onSave}
              className="rounded-lg bg-brand px-4 py-1.5 text-[12.5px] font-semibold text-abyss shadow-lg shadow-brand/20 transition-all hover:bg-brandsoft active:scale-[0.97]"
            >
              {saveLabel}
            </button>
          </div>
        )}
      </div>
    );
  };

  return (
    <div className="flex h-full flex-col">
      <div className="flex shrink-0 items-center justify-between border-b border-line px-3 py-2">
        <p className="font-mono text-[10px] uppercase tracking-[0.18em] text-faint">
          Devices
          <span className="ml-1.5 text-brand">{devices.length}</span>
        </p>
        <div className="flex items-center gap-2">
          {racks.length > 0 && (
            <select
              className="h-7 rounded-md border border-line bg-raised/70 px-2 text-[11.5px] text-txt outline-none transition-colors focus:border-brand/60"
              value={filterRack}
              onChange={(e) => { setFilterRack(e.target.value); setPage(0); }}
            >
              <option value="">All racks</option>
              {racks.map((r) => (
                <option key={r.id} value={r.id}>{r.name}{r.number ? ` — ${r.number}` : ""}</option>
              ))}
            </select>
          )}
          <button
            onClick={openAddModal}
            className="rounded-md p-1 text-faint transition-colors hover:bg-brand/10 hover:text-brand"
            title="Add device"
          >
            <svg viewBox="0 0 16 16" className="h-3.5 w-3.5" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
              <path d="M8 3v10M3 8h10" />
            </svg>
          </button>
        </div>
      </div>

      {/* ---- Add device modal ---- */}
      {showModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60" onClick={closeAddModal}>
          <div
            className="relative mx-4 flex max-h-[85vh] w-full max-w-lg flex-col rounded-xl border border-line bg-deep shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            {/* header */}
            <div className="flex items-center justify-between border-b border-line px-5 py-3.5">
              <h3 className="font-display text-base font-bold text-txt">
                {addEntries.length > 1 ? `New devices (${addEntries.length})` : "New device"}
              </h3>
              <button
                onClick={closeAddModal}
                className="rounded-lg p-1.5 text-faint transition-colors hover:bg-raised hover:text-txt"
              >
                <IconX className="h-4 w-4" size={16} />
              </button>
            </div>

            {/* body */}
            <div className="flex-1 overflow-y-auto p-5">
              {/* shared rack selector */}
              {racks.length > 0 && (
                <div>
                  <label className="font-mono text-[10.5px] uppercase tracking-[0.18em] text-faint">rack</label>
                  <div className="mt-1.5 flex flex-wrap gap-1.5">
                    <button
                      type="button"
                      onClick={() => {
                        setSharedRackId("");
                        setAddEntries((prev) => prev.map((e) => ({ ...e, mountIndex: undefined })));
                      }}
                      className={`rounded-full border px-3 py-1 text-[12px] font-medium transition-all ${
                        !sharedRackId
                          ? "border-brand/50 bg-brand/15 text-brand"
                          : "border-line bg-surface text-mute hover:border-brand/30 hover:text-txt"
                      }`}
                    >
                      Unracked
                    </button>
                    {racks.map((r) => (
                      <button
                        key={r.id}
                        type="button"
                        onClick={() => {
                          setSharedRackId(r.id);
                          setAddEntries((prev) => prev.map((e) => ({ ...e, mountIndex: undefined })));
                        }}
                        className={`rounded-full border px-3 py-1 text-[12px] font-medium transition-all ${
                          sharedRackId === r.id
                            ? "border-brand/50 bg-brand/15 text-brand"
                            : "border-line bg-surface text-mute hover:border-brand/30 hover:text-txt"
                        }`}
                      >
                        {r.name}{r.number ? ` #${r.number}` : ""}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {/* devices section */}
              <div className={racks.length > 0 ? "mt-5" : ""}>
                <MutableList
                  label="devices"
                  addLabel="add device"
                  onAdd={addEntry}
                  entries={addEntries}
                  onRemove={(key) => removeAddEntry(key)}
                  extraActions={
                    <button
                      type="button"
                      onClick={cloneEntry}
                      className="rounded-md px-2 py-1 text-[11px] font-semibold text-faint transition-colors hover:bg-raised hover:text-txt"
                    >
                      clone last
                    </button>
                  }
                >
                  {(entry, idx) =>
                    renderDeviceForm(
                      entry,
                      (updater) => updateAddEntry(entry.key, typeof updater === "function" ? updater : () => updater),
                      () => {},
                      () => {},
                      "",
                      true,
                      idx === 0,
                      sharedRackId,
                    )
                  }
                </MutableList>
              </div>
            </div>

            {/* footer */}
            <div className="flex justify-end gap-2 border-t border-line px-5 py-3">
              <button
                onClick={closeAddModal}
                className="rounded-lg border border-line bg-raised/70 px-4 py-1.5 text-[12.5px] font-semibold text-mute transition-all hover:border-danger/50 hover:text-danger active:scale-[0.97]"
              >
                Cancel
              </button>
              <button
                onClick={handleAddAll}
                className="rounded-lg bg-brand px-4 py-1.5 text-[12.5px] font-semibold text-abyss shadow-lg shadow-brand/20 transition-all hover:bg-brandsoft active:scale-[0.97]"
              >
                {addEntries.length > 1 ? `Create ${addEntries.length} devices` : "Create device"}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ---- Edit device modal ---- */}
      {editDeviceId && (
        <DeviceEditModal
          device={devices.find((d) => d.id === editDeviceId)!}
          onClose={() => setEditDeviceId(null)}
        />
      )}

      {/* ---- Context menu ---- */}
      {ctxMenu && (
        <ContextMenu
          x={ctxMenu.x}
          y={ctxMenu.y}
          onClose={() => setCtxMenu(null)}
          items={[
            {
              label: "Edit device",
              icon: <IconEdit className="h-3.5 w-3.5" size={14} />,
              onClick: () => setEditDeviceId(ctxMenu.device.id),
            },
            {
              label: "Locate in fabric",
              icon: <IconLocate className="h-3.5 w-3.5" size={14} />,
              onClick: () => navigate(`/?focus=${ctxMenu.device.id}`),
            },
            {
              label: "Remove",
              icon: <IconTrash className="h-3.5 w-3.5" size={14} />,
              danger: true,
              onClick: () => {
                setCtxMenu(null);
                setDeleteTarget(ctxMenu.device);
              },
            },
          ]}
        />
      )}

      {/* ---- Delete confirmation modal ---- */}
      {deleteTarget && (
        <ConfirmDialog
          title="Remove device"
          onConfirm={confirmDelete}
          onCancel={() => setDeleteTarget(null)}
          confirmLabel="Remove"
        >
          <p>Are you sure you want to remove <span className="font-semibold text-txt">{deleteTarget.name}</span>?</p>
          <p className="mt-1.5 text-danger">All connections to this device will be removed.</p>
        </ConfirmDialog>
      )}

      <div className="min-h-0 flex-1 overflow-y-auto">
        {devices.length === 0 && !showModal ? (
          <div className="flex h-full items-center justify-center rounded-xl border border-dashed border-line bg-surface/40 p-6 text-center">
            <div>
              <p className="text-[13px] text-mute">No devices yet.</p>
              <button onClick={openAddModal} className="mt-2 text-[12px] font-semibold text-brand transition-colors hover:text-brandsoft">
                Add one →
              </button>
            </div>
          </div>
        ) : filteredDevices.length === 0 ? (
          <div className="flex h-full items-center justify-center p-6 text-center">
            <p className="text-[13px] text-mute">No devices in this rack.</p>
          </div>
        ) : (
          <>
            <div className="hidden grid-cols-[minmax(0,1.6fr)_40px] items-center gap-2 border-b border-line bg-deep/60 px-4 py-2 font-mono text-[10px] uppercase tracking-[0.16em] text-faint md:grid xl:grid-cols-[minmax(0,1.6fr)_130px_minmax(0,1fr)_40px]">
              <span>device</span>
              <span className="hidden xl:block">location</span>
              <span className="hidden xl:block">model</span>
              <span>links</span>
            </div>

            {paginatedDevices.map((d) => {
              const t = d.type;
              const meta = TYPE_META[t];
              const isSel = selectedId === d.id;
              const isAutoSlot = !!d.rackId && d.mountIndex == null;
              const location = (() => {
                const r = resolveRack(d, racks);
                if (r) {
                  const rackLabel = r.number ? `${r.name}-${r.number}` : r.name;
                  const slot = d.mountIndex != null ? `U${d.mountIndex}` : "auto";
                  return `${rackLabel} · ${slot}`;
                }
                return "unracked";
              })();
              return (
                <div
                  key={d.id}
                  role="button"
                  tabIndex={0}
                  onClick={() => onSelectDevice(d.id)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" || e.key === " ") {
                      e.preventDefault();
                      onSelectDevice(d.id);
                    }
                  }}
                  onContextMenu={(e) => {
                    e.preventDefault();
                    setCtxMenu({ x: e.clientX, y: e.clientY, device: d });
                  }}
                  className={`grid cursor-pointer grid-cols-[minmax(0,1fr)_40px] items-center gap-2 border-b border-linesoft/70 px-4 py-2.5 transition-colors hover:bg-raised/50 xl:grid-cols-[minmax(0,1.6fr)_130px_minmax(0,1fr)_40px] ${
                    isSel ? "bg-brand/8 border-l-2 border-l-brand" : ""
                  }`}
                >
                  <span className="flex min-w-0 items-center gap-2.5">
                    <span
                      className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg"
                      style={{
                        color: meta.color,
                        background: `${meta.color}1a`,
                        border: `1px solid ${meta.color}38`,
                      }}
                    >
                      <TypeIcon type={t} className="h-3.5 w-3.5" size={14} />
                    </span>
                    <span className="min-w-0">
                      <span className="flex items-center gap-1.5">
                        <span className="block truncate text-[13px] font-semibold text-txt">
                          {d.name}
                        </span>
                        {d.notes && (
                          <HoverInfo
                            icon={<IconNotes className="h-3 w-3 shrink-0 text-faint" size={12} />}
                          >
                            {d.notes}
                          </HoverInfo>
                        )}
                      </span>
                      <span className="block font-mono text-[10px] text-faint">
                        {meta.label}{d.size > 1 ? ` · ${d.size}U` : ""}
                      </span>
                    </span>
                  </span>
                  <span className={`hidden truncate font-mono text-[12px] xl:block ${isAutoSlot ? "text-brand" : "text-txt"}`}>
                    {location}
                  </span>
                  <span className="hidden truncate text-[12px] text-mute xl:block">
                    {d.model || <span className="italic text-faint">—</span>}
                  </span>
                  <span className="flex flex-col items-start gap-0.5">
                    {(() => {
                      const cc = connectionCounts.get(d.name.toLowerCase());
                      const fibre = cc?.fibre ?? 0;
                      const ethernet = cc?.ethernet ?? 0;
                      if (!fibre && !ethernet) return <span className="font-mono text-[11px] text-faint/50">—</span>;
                      return (
                        <>
                          {fibre > 0 && (
                            <span className="flex items-center gap-1 font-mono text-[11px]" style={{ color: Colour.cableFibre }}>
                              <IconFibre className="h-3 w-3" size={12} />{fibre}
                            </span>
                          )}
                          {ethernet > 0 && (
                            <span className="flex items-center gap-1 font-mono text-[11px]" style={{ color: Colour.cableEthernet }}>
                              <IconEthernet className="h-3 w-3" size={12} />{ethernet}
                            </span>
                          )}
                        </>
                      );
                    })()}
                  </span>
                </div>
              );
            })}
          </>
        )}
      </div>

      {/* ---- Pagination ---- */}
      {totalPages > 1 && (
        <div className="flex shrink-0 items-center justify-between border-t border-line px-4 py-1.5">
          <button
            onClick={() => setPage((p) => Math.max(0, p - 1))}
            disabled={page === 0}
            className="rounded-md px-2 py-0.5 text-[11px] font-semibold text-mute transition-colors hover:bg-raised hover:text-txt disabled:opacity-30 disabled:hover:bg-transparent"
          >
            ← Prev
          </button>
          <span className="font-mono text-[10px] text-faint">
            Page {page + 1} of {totalPages}
          </span>
          <button
            onClick={() => setPage((p) => Math.min(totalPages - 1, p + 1))}
            disabled={page >= totalPages - 1}
            className="rounded-md px-2 py-0.5 text-[11px] font-semibold text-mute transition-colors hover:bg-raised hover:text-txt disabled:opacity-30 disabled:hover:bg-transparent"
          >
            Next →
          </button>
        </div>
      )}
    </div>
  );
}
