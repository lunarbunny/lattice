import { useState } from "react";
import PortTemplateManager from "./PortTemplateManager";
import PortTemplateEditModal from "./PortTemplateEditModal";
import { IconPlus, IconX } from "../Icons";

interface PortTemplateManagerModalProps {
  onClose: () => void;
}

export default function PortTemplateManagerModal({ onClose }: PortTemplateManagerModalProps) {
  const [showEditor, setShowEditor] = useState(false);

  return (
    <>
      <div
        className="fixed inset-0 z-50 flex items-center justify-center bg-black/60"
        onClick={onClose}
      >
        <div
          className="relative mx-4 flex h-[70vh] w-full max-w-lg flex-col rounded-xl border border-line bg-deep shadow-2xl"
          onClick={(e) => e.stopPropagation()}
        >
          <div className="flex items-center justify-between border-b border-line px-5 py-3.5">
            <h3 className="font-display text-lg font-bold text-txt">Port Templates</h3>
            <div className="flex items-center gap-1">
              <button
                onClick={() => setShowEditor(true)}
                title="New template"
                aria-label="New template"
                className="rounded-lg p-1.5 text-faint transition-colors hover:bg-brand/10 hover:text-brand"
              >
                <IconPlus className="h-4 w-4" size={16} />
              </button>
              <button
                onClick={onClose}
                aria-label="Close"
                className="rounded-lg p-1.5 text-faint transition-colors hover:bg-raised hover:text-txt"
              >
                <IconX className="h-4 w-4" size={16} />
              </button>
            </div>
          </div>

          <div className="min-h-0 flex-1">
            <PortTemplateManager onNewTemplate={() => setShowEditor(true)} hideHeader />
          </div>
        </div>
      </div>

      {showEditor && <PortTemplateEditModal onClose={() => setShowEditor(false)} />}
    </>
  );
}