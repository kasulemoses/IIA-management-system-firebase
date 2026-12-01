"use client";

import { useEffect, useRef, useState } from "react";

/** The browser's built-in QR reader where it exists (Chrome on Android and macOS); not yet in TypeScript's DOM types. */
interface BarcodeDetectorLike { detect(source: HTMLVideoElement): Promise<{ rawValue: string }[]> }
declare global {
  interface Window {
    BarcodeDetector?: { new(options: { formats: string[] }): BarcodeDetectorLike; getSupportedFormats(): Promise<string[]> };
  }
}

type Reader = (video: HTMLVideoElement) => Promise<string | null>;

/** Uses the built-in reader when available, otherwise decodes frames with jsQR so every phone works. */
async function createReader(): Promise<Reader> {
  const Detector = window.BarcodeDetector;
  if (Detector && (await Detector.getSupportedFormats().catch((): string[] => [])).includes("qr_code")) {
    const detector = new Detector({ formats: ["qr_code"] });
    return async video => (await detector.detect(video))[0]?.rawValue ?? null;
  }
  const { default: jsQR } = await import("jsqr");
  const canvas = document.createElement("canvas");
  const context = canvas.getContext("2d", { willReadFrequently: true })!;
  return async video => {
    const scale = Math.min(1, 640 / Math.max(video.videoWidth, video.videoHeight));
    canvas.width = Math.round(video.videoWidth * scale);
    canvas.height = Math.round(video.videoHeight * scale);
    context.drawImage(video, 0, 0, canvas.width, canvas.height);
    const image = context.getImageData(0, 0, canvas.width, canvas.height);
    return jsQR(image.data, image.width, image.height, { inversionAttempts: "dontInvert" })?.data ?? null;
  };
}

function cameraMessage(error: unknown): string {
  const name = (error as { name?: string })?.name;
  if (name === "NotAllowedError") return "Camera access was refused. Allow the camera for this site in the browser settings, or type or search instead.";
  if (name === "NotFoundError" || name === "OverconstrainedError") return "No camera was found on this device. Use a handheld scanner, or search by name.";
  return "The camera could not be started. Use a handheld scanner, or search by name.";
}

const repeatAfterMs = 4000;

/**
 * Keeps scanning until closed, so a queue can move without tapping between
 * people. The same code is ignored for a few seconds after it is read.
 */
export function QrCamera({ paused, onScan }: { paused: boolean; onScan: (text: string) => void }) {
  const video = useRef<HTMLVideoElement>(null);
  const [error, setError] = useState("");
  const [ready, setReady] = useState(false);
  const latest = useRef({ paused, onScan });
  useEffect(() => { latest.current = { paused, onScan }; });

  useEffect(() => {
    let stopped = false;
    let stream: MediaStream | undefined;
    let timer: ReturnType<typeof setTimeout>;
    let last = { text: "", at: 0 };

    async function start() {
      if (!navigator.mediaDevices?.getUserMedia) throw Object.assign(new Error(), { name: "Insecure" });
      stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: "environment" }, audio: false });
      if (stopped) return;
      const element = video.current!;
      element.srcObject = stream;
      await element.play();
      const read = await createReader();
      setReady(true);
      const tick = async () => {
        if (stopped) return;
        if (!latest.current.paused && element.readyState >= 2) {
          const text = await read(element).catch(() => null);
          const now = Date.now();
          if (text && (text !== last.text || now - last.at > repeatAfterMs)) {
            last = { text, at: now };
            latest.current.onScan(text);
          }
        }
        timer = setTimeout(tick, 200);
      };
      void tick();
    }

    start().catch(e => { if (!stopped) setError(cameraMessage(e)); });
    return () => {
      stopped = true;
      clearTimeout(timer);
      stream?.getTracks().forEach(track => track.stop());
    };
  }, []);

  if (error) return <p role="alert" className="mt-3">{error}</p>;
  return <div className="mt-3">
    <video ref={video} muted playsInline aria-label="Camera view for scanning tickets" className="aspect-[4/3] w-full max-w-md rounded-lg bg-stone-900 object-cover" />
    <p className="mt-2 text-sm text-stone-600">{ready ? "Hold the ticket's QR code inside the frame." : "Starting the camera…"}</p>
  </div>;
}
