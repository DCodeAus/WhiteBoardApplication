"use client";

import { useCallback, useEffect, useRef, useState } from "react";

type Tool = "pen" | "highlighter" | "eraser";
type InputMode = "pointer" | "air";
type HandPoint = { x: number; y: number; z?: number };
type HandLandmarkerLike = {
  detectForVideo: (video: HTMLVideoElement, timestamp: number) => {
    landmarks: HandPoint[][];
  };
  close: () => void;
};

const WIDTH = 1280;
const HEIGHT = 720;
const COLORS = ["#F5F7F2", "#FFDF4D", "#FF6B5E", "#77E2C2", "#73A9FF"];
const VISION_WASM_URL = "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.35/wasm";
const HAND_MODEL_URL = "https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task";

function toolLabel(tool: Tool) {
  if (tool === "highlighter") return "Highlight";
  return tool.charAt(0).toUpperCase() + tool.slice(1);
}

function strokeBetween(
  context: CanvasRenderingContext2D,
  from: { x: number; y: number },
  to: { x: number; y: number },
  tool: Tool,
  color: string,
  size: number,
) {
  context.save();
  context.beginPath();
  context.moveTo(from.x, from.y);
  context.lineTo(to.x, to.y);
  context.lineCap = "round";
  context.lineJoin = "round";
  context.lineWidth = tool === "highlighter" ? size * 3 : tool === "eraser" ? size * 3.5 : size;
  context.strokeStyle = color;
  context.globalAlpha = tool === "highlighter" ? 0.35 : 1;
  context.globalCompositeOperation = tool === "eraser" ? "destination-out" : "source-over";
  context.stroke();
  context.restore();
}

export default function Home() {
  const outputRef = useRef<HTMLCanvasElement>(null);
  const inkRef = useRef<HTMLCanvasElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const sourceStreamRef = useRef<MediaStream | null>(null);
  const handLandmarkerRef = useRef<HandLandmarkerLike | null>(null);
  const animationRef = useRef<number | null>(null);
  const airAnimationRef = useRef<number | null>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const undoRef = useRef<ImageData[]>([]);
  const redoRef = useRef<ImageData[]>([]);
  const drawingRef = useRef(false);
  const lastPointRef = useRef({ x: 0, y: 0 });
  const airDrawingRef = useRef(false);
  const airPointRef = useRef<{ x: number; y: number } | null>(null);
  const airVisibleRef = useRef(false);
  const airPinchingRef = useRef(false);
  const lastVideoTimeRef = useRef(-1);
  const lastAirStatusRef = useRef("");

  const [tool, setTool] = useState<Tool>("pen");
  const [color, setColor] = useState(COLORS[1]);
  const [size, setSize] = useState(8);
  const [inputMode, setInputMode] = useState<InputMode>("pointer");
  const [cameraOn, setCameraOn] = useState(false);
  const [mirror, setMirror] = useState(true);
  const [recording, setRecording] = useState(false);
  const [showHelp, setShowHelp] = useState(false);
  const [notice, setNotice] = useState("Camera is off");
  const [airStatus, setAirStatus] = useState("Point at the camera, then pinch to draw");
  const [handModelReady, setHandModelReady] = useState(false);
  const [historyVersion, setHistoryVersion] = useState(0);

  const renderFrame = useCallback(() => {
    const output = outputRef.current;
    const ink = inkRef.current;
    const video = videoRef.current;
    if (!output || !ink || !video) return;

    const context = output.getContext("2d");
    if (!context) return;

    context.clearRect(0, 0, WIDTH, HEIGHT);
    if (video.readyState >= 2 && sourceStreamRef.current) {
      context.save();
      if (mirror) {
        context.translate(WIDTH, 0);
        context.scale(-1, 1);
      }
      context.drawImage(video, 0, 0, WIDTH, HEIGHT);
      context.restore();
    } else {
      const gradient = context.createLinearGradient(0, 0, WIDTH, HEIGHT);
      gradient.addColorStop(0, "#16201e");
      gradient.addColorStop(1, "#080b0b");
      context.fillStyle = gradient;
      context.fillRect(0, 0, WIDTH, HEIGHT);
    }

    context.drawImage(ink, 0, 0);

    if (inputMode === "air" && airVisibleRef.current && airPointRef.current) {
      const point = airPointRef.current;
      context.save();
      context.beginPath();
      context.arc(point.x, point.y, airPinchingRef.current ? 18 : 15, 0, Math.PI * 2);
      context.fillStyle = airPinchingRef.current ? color : "rgba(12, 22, 19, 0.48)";
      context.fill();
      context.lineWidth = 4;
      context.strokeStyle = airPinchingRef.current ? "#ffffff" : color;
      context.stroke();
      context.beginPath();
      context.arc(point.x, point.y, 4, 0, Math.PI * 2);
      context.fillStyle = "#ffffff";
      context.fill();
      context.restore();
    }
    animationRef.current = requestAnimationFrame(renderFrame);
  }, [color, inputMode, mirror]);

  useEffect(() => {
    animationRef.current = requestAnimationFrame(renderFrame);
    return () => {
      if (animationRef.current) cancelAnimationFrame(animationRef.current);
    };
  }, [renderFrame]);

  useEffect(() => {
    return () => {
      sourceStreamRef.current?.getTracks().forEach((track) => track.stop());
      handLandmarkerRef.current?.close();
    };
  }, []);

  useEffect(() => {
    if (inputMode !== "air" || !cameraOn || !handModelReady || !handLandmarkerRef.current) {
      airVisibleRef.current = false;
      airDrawingRef.current = false;
      if (airAnimationRef.current) cancelAnimationFrame(airAnimationRef.current);
      return;
    }

    let cancelled = false;
    const updateStatus = (message: string) => {
      if (lastAirStatusRef.current !== message) {
        lastAirStatusRef.current = message;
        setAirStatus(message);
      }
    };

    const trackHand = () => {
      if (cancelled) return;
      const video = videoRef.current;
      const landmarker = handLandmarkerRef.current;
      const canvas = inkRef.current;
      const context = canvas?.getContext("2d");

      if (video && landmarker && context && video.readyState >= 2 && video.currentTime !== lastVideoTimeRef.current) {
        lastVideoTimeRef.current = video.currentTime;
        try {
          const result = landmarker.detectForVideo(video, performance.now());
          const hand = result.landmarks[0];
          if (hand) {
            const indexTip = hand[8];
            const thumbTip = hand[4];
            const wrist = hand[0];
            const middleKnuckle = hand[9];
            const rawPoint = {
              x: (mirror ? 1 - indexTip.x : indexTip.x) * WIDTH,
              y: indexTip.y * HEIGHT,
            };
            const previous = airPointRef.current;
            const point = previous
              ? { x: previous.x * 0.55 + rawPoint.x * 0.45, y: previous.y * 0.55 + rawPoint.y * 0.45 }
              : rawPoint;
            const pinchDistance = Math.hypot(indexTip.x - thumbTip.x, indexTip.y - thumbTip.y);
            const handScale = Math.max(0.08, Math.hypot(wrist.x - middleKnuckle.x, wrist.y - middleKnuckle.y));
            const pinching = pinchDistance < handScale * 0.38;

            airPointRef.current = point;
            airVisibleRef.current = true;
            airPinchingRef.current = pinching;

            if (pinching) {
              if (!airDrawingRef.current) {
                saveUndoState();
                airDrawingRef.current = true;
              } else if (previous) {
                strokeBetween(context, previous, point, tool, color, size);
              }
              updateStatus("Pinching: drawing now");
            } else {
              airDrawingRef.current = false;
              updateStatus("Finger found, pinch to draw");
            }
          } else {
            airVisibleRef.current = false;
            airDrawingRef.current = false;
            airPointRef.current = null;
            updateStatus("Show one hand to the camera");
          }
        } catch {
          airVisibleRef.current = false;
          airDrawingRef.current = false;
          updateStatus("Hand tracking paused. Try moving into better light");
        }
      }
      airAnimationRef.current = requestAnimationFrame(trackHand);
    };

    airAnimationRef.current = requestAnimationFrame(trackHand);
    return () => {
      cancelled = true;
      if (airAnimationRef.current) cancelAnimationFrame(airAnimationRef.current);
    };
  }, [cameraOn, color, handModelReady, inputMode, mirror, size, tool]);

  async function startCamera(): Promise<boolean> {
    if (sourceStreamRef.current) return true;
    if (!navigator.mediaDevices?.getUserMedia) {
      setNotice("Camera access is not supported in this browser");
      return false;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { width: { ideal: WIDTH }, height: { ideal: HEIGHT }, facingMode: "user" },
        audio: true,
      });
      sourceStreamRef.current = stream;
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        await videoRef.current.play();
      }
      setCameraOn(true);
      setNotice("Camera and microphone ready");
      return true;
    } catch {
      setNotice("Camera permission was not granted");
      return false;
    }
  }

  function stopCamera() {
    sourceStreamRef.current?.getTracks().forEach((track) => track.stop());
    sourceStreamRef.current = null;
    if (videoRef.current) videoRef.current.srcObject = null;
    setCameraOn(false);
    setNotice("Camera is off");
    airVisibleRef.current = false;
    airDrawingRef.current = false;
  }

  function canvasPoint(event: React.PointerEvent<HTMLCanvasElement>) {
    const canvas = inkRef.current!;
    const bounds = canvas.getBoundingClientRect();
    return {
      x: ((event.clientX - bounds.left) / bounds.width) * WIDTH,
      y: ((event.clientY - bounds.top) / bounds.height) * HEIGHT,
    };
  }

  function saveUndoState() {
    const canvas = inkRef.current;
    const context = canvas?.getContext("2d");
    if (!canvas || !context) return;
    undoRef.current.push(context.getImageData(0, 0, WIDTH, HEIGHT));
    if (undoRef.current.length > 15) undoRef.current.shift();
    redoRef.current = [];
    setHistoryVersion((version) => version + 1);
  }

  function beginDrawing(event: React.PointerEvent<HTMLCanvasElement>) {
    if (inputMode !== "pointer") return;
    saveUndoState();
    drawingRef.current = true;
    event.currentTarget.setPointerCapture(event.pointerId);
    lastPointRef.current = canvasPoint(event);
  }

  function draw(event: React.PointerEvent<HTMLCanvasElement>) {
    if (inputMode !== "pointer" || !drawingRef.current) return;
    const canvas = inkRef.current;
    const context = canvas?.getContext("2d");
    if (!canvas || !context) return;
    const point = canvasPoint(event);

    strokeBetween(context, lastPointRef.current, point, tool, color, size);
    lastPointRef.current = point;
  }

  function endDrawing() {
    drawingRef.current = false;
  }

  function undo() {
    const context = inkRef.current?.getContext("2d");
    const previous = undoRef.current.pop();
    if (!context || !previous) return;
    redoRef.current.push(context.getImageData(0, 0, WIDTH, HEIGHT));
    context.putImageData(previous, 0, 0);
    setHistoryVersion((version) => version + 1);
  }

  function redo() {
    const context = inkRef.current?.getContext("2d");
    const next = redoRef.current.pop();
    if (!context || !next) return;
    undoRef.current.push(context.getImageData(0, 0, WIDTH, HEIGHT));
    context.putImageData(next, 0, 0);
    setHistoryVersion((version) => version + 1);
  }

  function clearInk() {
    const canvas = inkRef.current;
    const context = canvas?.getContext("2d");
    if (!canvas || !context) return;
    saveUndoState();
    context.clearRect(0, 0, WIDTH, HEIGHT);
  }

  async function selectInputMode(mode: InputMode) {
    if (mode === "pointer") {
      setInputMode("pointer");
      airVisibleRef.current = false;
      airDrawingRef.current = false;
      setNotice(cameraOn ? "Mouse and touch drawing ready" : "Camera is off");
      return;
    }

    setInputMode("air");
    setAirStatus("Starting camera…");
    const cameraReady = cameraOn || await startCamera();
    if (!cameraReady) {
      setAirStatus("Camera access is required for Air finger");
      return;
    }

    if (handLandmarkerRef.current) {
      setHandModelReady(true);
      setAirStatus("Show one hand to the camera");
      setNotice("Air finger ready, pinch to draw");
      return;
    }

    try {
      setAirStatus("Loading hand tracking…");
      setNotice("Preparing Air finger…");
      const { FilesetResolver, HandLandmarker } = await import("@mediapipe/tasks-vision");
      const vision = await FilesetResolver.forVisionTasks(VISION_WASM_URL);
      const options = {
        baseOptions: { modelAssetPath: HAND_MODEL_URL, delegate: "GPU" as const },
        runningMode: "VIDEO" as const,
        numHands: 1,
        minHandDetectionConfidence: 0.55,
        minHandPresenceConfidence: 0.55,
        minTrackingConfidence: 0.55,
      };
      try {
        handLandmarkerRef.current = await HandLandmarker.createFromOptions(vision, options) as HandLandmarkerLike;
      } catch {
        handLandmarkerRef.current = await HandLandmarker.createFromOptions(vision, {
          ...options,
          baseOptions: { modelAssetPath: HAND_MODEL_URL },
        }) as HandLandmarkerLike;
      }
      setHandModelReady(true);
      setAirStatus("Show one hand to the camera");
      setNotice("Air finger ready, pinch to draw");
    } catch {
      setAirStatus("Air finger could not load. Use Mouse / touch");
      setNotice("Hand tracking could not be loaded");
    }
  }

  async function present() {
    if (!cameraOn) await startCamera();
    try {
      await stageRef.current?.requestFullscreen();
      setNotice("Presenting: share this tab in your video call");
    } catch {
      setNotice("Use your browser menu to enter full screen");
    }
  }

  function toggleRecording() {
    const output = outputRef.current;
    if (!output) return;
    if (recording && recorderRef.current) {
      recorderRef.current.stop();
      setRecording(false);
      setNotice("Recording saved");
      return;
    }
    if (!("MediaRecorder" in window)) {
      setNotice("Recording is not supported in this browser");
      return;
    }

    const stream = output.captureStream(30);
    sourceStreamRef.current?.getAudioTracks().forEach((track) => stream.addTrack(track));
    const chunks: Blob[] = [];
    const recorder = new MediaRecorder(stream, { mimeType: "video/webm" });
    recorder.ondataavailable = (event) => event.data.size && chunks.push(event.data);
    recorder.onstop = () => {
      const url = URL.createObjectURL(new Blob(chunks, { type: "video/webm" }));
      const link = document.createElement("a");
      link.href = url;
      link.download = `presenter-session-${new Date().toISOString().slice(0, 10)}.webm`;
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    };
    recorder.start();
    recorderRef.current = recorder;
    setRecording(true);
    setNotice("Recording in progress");
  }

  return (
    <main className="app-shell">
      <header className="topbar">
        <div className="brand-block">
          <span className="brand-mark" aria-hidden="true"><i /><i /><i /></span>
          <div>
            <p className="eyebrow">Presenter canvas</p>
            <h1>Liveboard</h1>
          </div>
        </div>

        <div className="status-pill" role="status">
          <span className={cameraOn ? "status-dot active" : "status-dot"} />
          {notice}
        </div>

        <div className="header-actions">
          <button className="ghost-button" onClick={() => setShowHelp(true)}>How to share</button>
          <button className="primary-button" onClick={present}><span className="play-icon">▶</span> Present</button>
        </div>
      </header>

      <section className="workspace">
        <aside className="tool-rail" aria-label="Drawing tools">
          <div className="tool-group">
            {(["pen", "highlighter", "eraser"] as Tool[]).map((item) => (
              <button
                key={item}
                className={`tool-button ${tool === item ? "selected" : ""}`}
                aria-pressed={tool === item}
                onClick={() => setTool(item)}
              >
                <span className={`tool-glyph ${item}`} aria-hidden="true" />
                <span>{toolLabel(item)}</span>
              </button>
            ))}
          </div>

          <div className="rail-divider" />

          <div className="color-grid" aria-label="Ink colors">
            {COLORS.map((item) => (
              <button
                key={item}
                className={`color-swatch ${color === item ? "selected" : ""}`}
                style={{ "--swatch": item } as React.CSSProperties}
                aria-label={`Use ${item} ink`}
                aria-pressed={color === item}
                onClick={() => { setColor(item); if (tool === "eraser") setTool("pen"); }}
              />
            ))}
          </div>

          <label className="size-control">
            <span>Stroke</span>
            <input
              type="range"
              min="3"
              max="22"
              value={size}
              onChange={(event) => setSize(Number(event.target.value))}
              aria-label="Stroke size"
            />
          </label>
        </aside>

        <div className="stage-column">
          <div className="stage-frame" ref={stageRef}>
            <video ref={videoRef} muted playsInline aria-hidden="true" />
            <canvas ref={outputRef} width={WIDTH} height={HEIGHT} className="output-canvas" />
            <canvas
              ref={inkRef}
              width={WIDTH}
              height={HEIGHT}
              className={`ink-canvas ${inputMode === "air" ? "air-mode" : ""}`}
              aria-label="Draw over the presenter video"
              onPointerDown={beginDrawing}
              onPointerMove={draw}
              onPointerUp={endDrawing}
              onPointerCancel={endDrawing}
              onPointerLeave={endDrawing}
            />

            <div className="input-mode-control" role="group" aria-label="Drawing input">
              <span className="input-label">Input</span>
              <button
                className={inputMode === "pointer" ? "active" : ""}
                aria-pressed={inputMode === "pointer"}
                onClick={() => void selectInputMode("pointer")}
              >
                <span className="mouse-glyph" aria-hidden="true" /> Mouse / touch
              </button>
              <button
                className={inputMode === "air" ? "active" : ""}
                aria-pressed={inputMode === "air"}
                onClick={() => void selectInputMode("air")}
              >
                <span className="finger-glyph" aria-hidden="true">☝</span> Air finger
              </button>
            </div>

            {!cameraOn && (
              <div className="camera-empty">
                <div className="camera-orbit"><span className="camera-shape" /></div>
                <p className="empty-kicker">Your stage is ready</p>
                <h2>Bring your ideas on camera.</h2>
                <p>Sketch, underline, and explain while your audience watches.</p>
                <button className="camera-button" onClick={startCamera}>Enable camera &amp; mic</button>
                <small>Nothing is sent or saved unless you choose to record.</small>
              </div>
            )}

            <div className="stage-badge"><span /> 1280 × 720</div>
            {recording && <div className="recording-badge"><span /> REC</div>}
            {inputMode === "air" && <div className="air-hint"><span className={airPinchingRef.current ? "pinching" : ""} /> {airStatus}</div>}
          </div>

          <div className="transport-bar">
            <div className="transport-group">
              <button onClick={undo} disabled={!undoRef.current.length} aria-label="Undo">↶</button>
              <button onClick={redo} disabled={!redoRef.current.length} aria-label="Redo">↷</button>
              <button className="clear-button" onClick={clearInk}>Clear canvas</button>
            </div>
            <div className="transport-group right">
              <button className={mirror ? "toggle active" : "toggle"} onClick={() => setMirror((value) => !value)} aria-pressed={mirror}>
                <span className="toggle-track"><i /></span> Mirror
              </button>
              <button onClick={cameraOn ? stopCamera : startCamera}>{cameraOn ? "Camera off" : "Camera on"}</button>
              <button className={recording ? "record-button active" : "record-button"} onClick={toggleRecording}>
                <span /> {recording ? "Stop" : "Record"}
              </button>
            </div>
          </div>
        </div>
      </section>

      <footer>
        <p><kbd>Tip</kbd> {inputMode === "air" ? "Hold your palm toward the camera and pinch thumb to index finger to draw." : "Use a mouse, finger on a touchscreen, or stylus to draw."}</p>
        <p>All processing happens on this device.</p>
      </footer>

      {showHelp && (
        <div className="dialog-backdrop" role="presentation" onMouseDown={() => setShowHelp(false)}>
          <section className="share-dialog" role="dialog" aria-modal="true" aria-labelledby="share-title" onMouseDown={(event) => event.stopPropagation()}>
            <button className="dialog-close" onClick={() => setShowHelp(false)} aria-label="Close">×</button>
            <p className="eyebrow">Three quick steps</p>
            <h2 id="share-title">Put Liveboard in your call</h2>
            <ol>
              <li><span>1</span><div><strong>Enable your camera</strong><p>Check your framing and choose your ink.</p></div></li>
              <li><span>2</span><div><strong>Press Present</strong><p>Liveboard fills the screen and hides distractions.</p></div></li>
              <li><span>3</span><div><strong>Share this browser tab</strong><p>In Zoom, Meet, or Teams, choose Share screen → this tab or window.</p></div></li>
            </ol>
            <button className="primary-button wide" onClick={() => { setShowHelp(false); void present(); }}>Ready to present</button>
          </section>
        </div>
      )}

      <span hidden>{historyVersion}</span>
    </main>
  );
}
