import { Image, X } from "lucide-react";
import type { Asset } from "../lib/types";

type AssetPickerModalProps = {
  assets: Asset[];
  isOpen: boolean;
  title: string;
  emptyText: string;
  onClose: () => void;
  onSelect: (asset: Asset) => void;
  onUpload?: () => void;
};

export function AssetPickerModal({
  assets,
  isOpen,
  title,
  emptyText,
  onClose,
  onSelect,
  onUpload
}: AssetPickerModalProps) {
  if (!isOpen) return null;

  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true">
      <section className="floating-detail asset-picker-modal">
        <div className="detail-title">
          <div>
            <h2>{title}</h2>
          </div>
          <div className="button-row">
            {onUpload && (
              <button className="ghost-button" type="button" onClick={onUpload}>
                <Image size={16} /> 本地上传
              </button>
            )}
            <button className="icon-button" onClick={onClose} title="关闭">
              <X size={17} />
            </button>
          </div>
        </div>

        <div className="asset-picker-grid">
          {assets.map((asset) => (
            <button className="asset-card-button" key={asset.id} onClick={() => onSelect(asset)}>
              <img className="asset-thumb" src={asset.url} alt={asset.name} />
              <strong>{asset.name}</strong>
              <span>{Math.round(asset.size / 1024)} KB</span>
            </button>
          ))}
          {assets.length === 0 && (
            <div className="empty-state compact">
              <Image size={24} />
              <p>{emptyText}</p>
            </div>
          )}
        </div>
      </section>
    </div>
  );
}
