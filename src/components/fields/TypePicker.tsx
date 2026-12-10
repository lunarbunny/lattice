import type { DeviceType } from "../../lib/types";
import { TYPE_META, TYPE_ORDER } from "../../lib/types";
import { TypeIcon } from "../Icons";

export default function TypePicker({ value, onChange }: { value: DeviceType; onChange: (type: DeviceType) => void }) {
  return (
    <div className="mt-1 flex gap-1.5">
      {TYPE_ORDER.map((t) => {
        const selected = value === t;
        return (
          <button
            key={t}
            type="button"
            title={TYPE_META[t].label}
            aria-label={TYPE_META[t].label}
            aria-pressed={selected}
            onClick={() => onChange(t)}
            className={`flex h-9 w-9 items-center justify-center rounded-lg border transition-colors ${
              selected ? "border-brand/50 bg-brand/15" : "border-line bg-surface hover:border-brand/30"
            }`}
            style={{ color: TYPE_META[t].color }}
          >
            <TypeIcon type={t} size={18} />
          </button>
        );
      })}
    </div>
  );
}
