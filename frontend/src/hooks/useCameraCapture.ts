import { useCallback, useEffect, useRef, useState } from 'react';
import { captureDimensions, CAPTURE_MAX_HEIGHT, CAPTURE_MAX_WIDTH } from '../lib/camera/captureDimensions';

/** Browsers describe camera failures in their own terse words; say what happened and what to do next. */
function cameraErrorMessage(error: unknown): string {
  switch (error instanceof Error ? error.name : '') {
    case 'NotAllowedError': case 'SecurityError':
      return 'Camera access is blocked. Allow the camera for this site in your browser settings, then try again.';
    case 'NotFoundError': case 'OverconstrainedError':
      return 'No camera was found. Connect a camera, then try again.';
    case 'NotReadableError': case 'AbortError':
      return 'The camera is busy. Close any other app that is using it, then try again.';
    default:
      return 'This browser can’t use the camera. Try again, or use a recent version of Chrome, Edge or Safari.';
  }
}

export function useCameraCapture({ facingMode = 'user', maxWidth = CAPTURE_MAX_WIDTH, maxHeight = CAPTURE_MAX_HEIGHT, autoStart = true }: {
  facingMode?: 'user' | 'environment'; maxWidth?: number; maxHeight?: number;
  /** Read once on mount. False leaves the camera off until `startCamera` is called. */
  autoStart?: boolean;
} = {}) {
  const [photo, setPhoto] = useState('');
  const [error, setError] = useState('');
  const [isStarting, setIsStarting] = useState(false);
  const [stream, setStream] = useState<MediaStream | null>(null);

  const streamRef = useRef<MediaStream | null>(null);
  const requestIdRef = useRef(0);
  const videoRef = useRef<HTMLVideoElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);

  const stopCamera = useCallback(() => {
    requestIdRef.current += 1;
    streamRef.current?.getTracks().forEach((track) => track.stop());
    streamRef.current = null;
    if (videoRef.current) {
      videoRef.current.pause();
      videoRef.current.srcObject = null;
    }
    setStream(null);
    setIsStarting(false);
  }, []);

  const playStream = useCallback(async (nextStream: MediaStream) => {
    const video = videoRef.current;
    if (!video) return;

    if (video.srcObject !== nextStream) {
      video.srcObject = nextStream;
    }

    if (video.readyState < 1) {
      await new Promise<void>((resolve) => {
        video.addEventListener('loadedmetadata', () => resolve(), { once: true });
      });
    }

    if (streamRef.current === nextStream) await video.play();
  }, []);

  const startCamera = useCallback(async () => {
    const requestId = requestIdRef.current + 1;
    requestIdRef.current = requestId;
    setError('');
    setIsStarting(true);
    streamRef.current?.getTracks().forEach((track) => track.stop());
    streamRef.current = null;
    if (videoRef.current) {
      videoRef.current.pause();
      videoRef.current.srcObject = null;
    }
    setStream(null);

    try {
      if (!navigator.mediaDevices?.getUserMedia) {
        throw new Error('Camera access is not supported in this browser.');
      }

      const nextStream = await navigator.mediaDevices.getUserMedia({
        audio: false,
        video: {
          facingMode: { ideal: facingMode },
          width: { ideal: maxWidth },
          height: { ideal: maxHeight }
        }
      });

      if (requestId !== requestIdRef.current) {
        nextStream.getTracks().forEach((track) => track.stop());
        return;
      }

      streamRef.current = nextStream;
      setStream(nextStream);
      try {
        await playStream(nextStream);
      } catch (error) {
        const isInterruptedPlay = error instanceof DOMException && error.name === 'AbortError';
        if (!isInterruptedPlay) throw error;
      }
    } catch (error) {
      if (requestId !== requestIdRef.current) return;
      streamRef.current?.getTracks().forEach((track) => track.stop());
      streamRef.current = null;
      if (videoRef.current) videoRef.current.srcObject = null;
      setStream(null);
      setError(cameraErrorMessage(error));
    } finally {
      if (requestId === requestIdRef.current) setIsStarting(false);
    }
  }, [playStream, facingMode, maxWidth, maxHeight]);

  const captureFrame = useCallback((frame?: ImageBitmap) => {
    const video = videoRef.current;
    const canvas = canvasRef.current;
    if (!canvas || (!frame && (!video || video.readyState < 2))) {
      setError('Camera preview is not ready yet. Wait a moment and try again.');
      return null;
    }

    const sourceWidth = (frame?.width ?? video?.videoWidth) || maxWidth;
    const sourceHeight = (frame?.height ?? video?.videoHeight) || maxHeight;
    const { width, height } = captureDimensions(sourceWidth, sourceHeight, maxWidth, maxHeight);
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext('2d');
    if (!context) {
      setError('Could not capture an image from this camera.');
      return null;
    }

    context.drawImage(frame ?? video!, 0, 0, sourceWidth, sourceHeight, 0, 0, width, height);
    const image = canvas.toDataURL('image/jpeg', 0.88);
    setError('');
    return image;
  }, [maxWidth, maxHeight]);

  const capturePhoto = useCallback(() => {
    const image = captureFrame();
    if (!image) return;
    setPhoto(image);
    stopCamera();
  }, [captureFrame, stopCamera]);

  const retakePhoto = useCallback(() => {
    setPhoto('');
    void startCamera();
  }, [startCamera]);

  const startOnMount = useRef(autoStart);
  useEffect(() => {
    if (startOnMount.current) void startCamera();
    return stopCamera;
  }, [startCamera, stopCamera]);

  return {
    videoRef,
    canvasRef,
    stream,
    photo,
    error,
    isStarting,
    startCamera,
    stopCamera,
    capturePhoto,
    captureFrame,
    retakePhoto
  };
}
