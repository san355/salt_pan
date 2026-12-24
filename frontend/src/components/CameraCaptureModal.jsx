import { useEffect, useRef, useState } from 'react';
import { Camera } from 'lucide-react';
import Modal from './Modal';

export default function CameraCaptureModal({
  isOpen,
  onClose,
  onCapture,
  title = 'Capture Live Photo',
}) {
  const videoRef = useRef(null);
  const streamRef = useRef(null);
  const [error, setError] = useState('');
  const [ready, setReady] = useState(false);

  const stopStream = () => {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
    setReady(false);
  };

  useEffect(() => {
    if (!isOpen) {
      stopStream();
      setError('');
      return undefined;
    }

    let cancelled = false;
    setError('');
    setReady(false);

    if (!navigator.mediaDevices?.getUserMedia) {
      setError('Live camera is not supported on this browser/device.');
      return undefined;
    }

    navigator.mediaDevices
      .getUserMedia({ video: { facingMode: { ideal: 'environment' } }, audio: false })
      .then((stream) => {
        if (cancelled) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }
        streamRef.current = stream;
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          videoRef.current.play().catch(() => {});
        }
        setReady(true);
      })
      .catch((err) => {
        if (!cancelled) {
          setError(err?.message || 'Camera permission denied or camera unavailable.');
        }
      });

    return () => {
      cancelled = true;
      stopStream();
    };
  }, [isOpen]);

  const handleCapture = () => {
    const video = videoRef.current;
    if (!video || !ready) return;
    const width = video.videoWidth || 1280;
    const height = video.videoHeight || 720;
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    ctx.drawImage(video, 0, 0, width, height);
    canvas.toBlob(
      (blob) => {
        if (!blob) return;
        const file = new File([blob], `camera-${Date.now()}.jpg`, { type: 'image/jpeg' });
        stopStream();
        onCapture(file);
        onClose();
      },
      'image/jpeg',
      0.88
    );
  };

  return (
    <Modal isOpen={isOpen} onClose={() => { stopStream(); onClose(); }} title={title}>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
        {error ? (
          <div style={{ padding: 14, borderRadius: 8, background: '#fef2f2', border: '1px solid #fecaca', color: '#991b1b', fontSize: 13 }}>
            {error}
          </div>
        ) : (
          <div style={{ borderRadius: 8, overflow: 'hidden', background: '#0f172a', position: 'relative' }}>
            <video
              ref={videoRef}
              autoPlay
              playsInline
              muted
              style={{ width: '100%', maxHeight: 380, objectFit: 'cover', display: 'block' }}
            />
          </div>
        )}
        <div className="flex-gap" style={{ justifyContent: 'flex-end' }}>
          <button type="button" className="btn btn-outline" onClick={() => { stopStream(); onClose(); }}>
            Cancel
          </button>
          <button type="button" className="btn btn-primary" disabled={!ready || !!error} onClick={handleCapture}>
            <Camera size={14} /> Capture Photo
          </button>
        </div>
      </div>
    </Modal>
  );
}
