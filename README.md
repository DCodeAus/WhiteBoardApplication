# Liveboard

Draw over your own camera video, with a mouse, a touchscreen, or just your
finger in the air. Liveboard is a browser-based presenter canvas: turn on your
camera, sketch and underline while you talk, then share the browser tab in
Zoom, Meet or Teams.

<!-- Screenshot or GIF of Air finger mode goes here:
![Drawing in the air with Liveboard](docs/liveboard.gif)
-->

## What it does

- Shows your camera full width (1280 x 720) with a drawing layer on top.
- **Mouse / touch mode:** draw with a mouse, finger or stylus.
- **Air finger mode:** draw by pinching your thumb and index finger together
  in front of the camera.
- Pen, highlighter and eraser tools, five ink colours and an adjustable stroke size.
- Undo and redo (last 15 steps) and a one-click clear.
- Mirror toggle, so the picture moves the way you expect.
- **Present** puts the canvas in full screen, ready to share as a tab.
- **Record** saves the canvas (video plus your microphone) as a `.webm` file
  in your downloads.

## How Air finger works

Liveboard uses Google's [MediaPipe Hand Landmarker](https://ai.google.dev/edge/mediapipe/solutions/vision/hand_landmarker)
to find one hand in each camera frame.

| Gesture | What happens |
| --- | --- |
| Show one hand to the camera | A cursor follows the tip of your index finger |
| Pinch thumb and index finger together | Draws with the current tool while you hold the pinch |
| Open the pinch | Stops drawing (the cursor keeps following) |
| Move your hand out of view | Hides the cursor |

The pinch is measured relative to the size of your hand, so it works at
different distances from the camera. The cursor is smoothed a little to cut
down on jitter. Good, even lighting makes tracking much more reliable.

## Privacy

- Your camera video and hand tracking are processed in the browser, on your
  device. The app has no backend that receives video, and nothing is uploaded.
- Recordings are only made when you press **Record**, and are saved straight to
  your own downloads folder.
- The first time you switch to Air finger, the browser downloads the MediaPipe
  runtime from the jsDelivr CDN and the hand model from Google's model storage.
  These are code and model files coming down to you; no video goes up.
- The browser asks for camera and microphone permission. The microphone is
  only used for recordings.

## Requirements

- Node.js 22.13 or newer (the repo pins Node 24 in `.nvmrc`)
- A recent desktop browser with camera access (Chrome or Edge recommended;
  Air finger uses WebAssembly and, where available, the GPU)
- A webcam

Camera access needs a secure page: `http://localhost` works for local
development, anything else must be served over HTTPS.

## Run it locally

```bash
npm ci
npm run dev
```

Open the local address shown in the terminal, press **Enable camera & mic**,
and allow access when the browser asks.

Other commands:

| Command | What it does |
| --- | --- |
| `npm run build` | Production build into `dist/` |
| `npm start` | Serves the production build locally with Wrangler |
| `npm run lint` | Lints the code with ESLint |
| `npm run typecheck` | Checks the TypeScript types |

The app is built with Next.js-style routing on [vinext](https://github.com/cloudflare/vinext),
so the build output can also be deployed as a Cloudflare Worker.

## Limitations

- Tracks one hand at a time.
- Air finger needs reasonable light and a plain-ish background; tracking pauses
  in very dark rooms.
- The first switch to Air finger needs an internet connection to fetch the
  hand model.
- Drawings are not saved between sessions. Use **Record** if you want to keep one.
- Recording uses `video/webm`, which some browsers (notably Safari) may not support.

## Licence

MIT. See [LICENSE](LICENSE).
