'use client';
import Icon from './icons';

export function SegmentedMeter({
  label,
  valueText,
  ratio,
  ticks = 16,
  tone
}: {
  label: string;
  valueText: string;
  ratio: number;
  ticks?: number;
  tone?: 'green' | 'amber' | 'red' | 'cyan';
}) {
  const clamped = Math.max(0, Math.min(1, Number.isFinite(ratio) ? ratio : 0));
  const filled = Math.round(clamped * ticks);
  const resolvedTone = tone || (clamped >= 0.95 ? 'green' : clamped >= 0.7 ? 'amber' : 'red');

  return (
    <div className="seg-meter-row">
      <div className="seg-meter-head">
        <span className="seg-meter-label">{label}</span>
        <span className="seg-meter-val">{valueText}</span>
      </div>
      <div className="seg-meter" role="img" aria-label={`${label}: ${valueText}`}>
        {Array.from({ length: ticks }, (_, i) => (
          <span
            key={i}
            className={`seg-tick ${i < filled ? `filled tone-${resolvedTone}` : ''}`}
          />
        ))}
      </div>
    </div>
  );
}

export type TrackNode = {
  id: string;
  index: number;
  bookmarked: boolean;
  inferred: boolean;
  fragmentStart: boolean;
  fragment: boolean;
  hasReplyResource: boolean;
};

export function NodeTrack({
  nodes,
  activeId,
  onSelect
}: {
  nodes: TrackNode[];
  activeId?: string;
  onSelect: (id: string) => void;
}) {
  if (nodes.length <= 1) return null;
  return (
    <div className="node-track" role="navigation" aria-label="Thread sequence">
      <span className="node-track-label">Thread · {nodes.length}</span>
      <div className="node-track-items">
        {nodes.map((node, i) => (
          <span key={node.id} style={{ display: 'inline-flex', alignItems: 'center' }}>
            {i > 0 ? <span className={`node-connector ${node.fragmentStart ? 'gap' : ''}`} aria-hidden="true" /> : null}
            <button
              type="button"
              className={`node-btn ${node.bookmarked ? 'is-bookmarked' : ''} ${node.inferred ? 'is-inferred' : ''} ${node.fragment ? 'is-fragment' : ''} ${activeId === node.id ? 'is-current' : ''}`}
              title={`Jump to post ${node.index + 1}${node.bookmarked ? ' (bookmarked)' : ''}${node.fragmentStart ? ' (fragment gap)' : ''}${node.hasReplyResource ? ' (has resource)' : ''}`}
              onClick={() => onSelect(node.id)}
            >
              <span className="node-dot">{node.index + 1}</span>
              {node.hasReplyResource ? <span className="node-pip">·</span> : null}
            </button>
          </span>
        ))}
      </div>
    </div>
  );
}

export function ImageLightbox({
  asset,
  onClose
}: {
  asset: { src: string; alt?: string; mime?: string; hash?: string };
  onClose: () => void;
}) {
  return (
    <div
      className="image-scrim"
      role="dialog"
      aria-label="Zoomed image"
      aria-modal="true"
      onClick={onClose}
    >
      <button
        type="button"
        className="icon-button"
        aria-label="Close image"
        onClick={onClose}
      >
        <Icon name="close" size={16} />
      </button>
      <div className="image-lightbox-frame" onClick={e => e.stopPropagation()}>
        <img src={asset.src} alt={asset.alt || 'Archived image enlarged'} />
      </div>
    </div>
  );
}
