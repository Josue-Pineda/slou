import { useEffect, useRef, useState } from "react";
import QrScanner from "qr-scanner";

const parseQr = (text: string) => (text.startsWith("SLOU:") ? text.slice(5) : null);

// Camera runs only while this is mounted, so the iPad is not filming all day.
export default function Scanner({ onCard }: { onCard: (publicId: string) => void }) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const scanner = new QrScanner(
      videoRef.current!,
      (result) => {
        const publicId = parseQr(result.data);
        if (!publicId) return setError("Ese QR no es una tarjeta Slou. Si es la tarjeta anterior de Wallet, búscala por nombre.");
        scanner.stop();
        onCard(publicId);
      },
      { preferredCamera: "environment", highlightScanRegion: true, returnDetailedScanResult: true },
    );
    scanner.start().catch(() => setError("No se pudo abrir la cámara. En el iPad: Ajustes → Apps → Safari → Cámara → Permitir."));
    return () => scanner.destroy();
  }, [onCard]);

  return (
    <div className="scanner-box">
      <div className="scanner"><video ref={videoRef} muted playsInline /></div>
      {error ? <p className="error">{error}</p> : <p className="muted">Apunta al QR de la tarjeta de la clienta.</p>}
    </div>
  );
}
