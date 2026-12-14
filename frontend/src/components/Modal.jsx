import { X } from 'lucide-react';

export default function Modal({ isOpen, onClose, title, children, footer, narrow = false, wide = false }) {
  if (!isOpen) return null;
  const sizeClass = narrow ? 'narrow' : (wide ? 'wide' : '');
  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className={`modal-box ${sizeClass}`} onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <h3>{title}</h3>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="Close modal">
            <X size={16} />
          </button>
        </div>
        <div className="modal-body">{children}</div>
        {footer && <div className="modal-footer">{footer}</div>}
      </div>
    </div>
  );
}
