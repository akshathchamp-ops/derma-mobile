# Derma Mobile

Derma as a website, for phones and computers. It watches how a patient is lying, says when it is time to turn, calls the nurse, and checks wounds. All the AI runs inside the browser on your own phone or computer: photos, video and sound are never sent anywhere.

The version you install, which also has the pressure mat, is [Bedsores Detection AI System](https://github.com/akshathchamp-ops/Bedsores-Detection-AI-System).

## Open it

**https://akshathchamp-ops.github.io/derma-mobile/**

A phone gets the phone screens. A computer gets the same screens as Derma for the Mac. The link picks by itself.

## On a phone

Works in Safari (iPhone, iOS 16.4 or newer) and Chrome (Android). To make it an app: Share, then **Add to Home Screen**.

First time only, the website has to be switched on: in this repository open **Settings > Pages**, choose **Deploy from a branch**, branch **main**, folder **/ (root)**, and press Save. The page is ready after a minute or two.

## What it does on a phone

- **Watch:** lying position, time until the next turn, pressure spots (green, orange, red), and advice such as "turned too far". Two soft beeps when it is time to turn.
- **Call nurse:** a loud alarm on the phone at the volume it is set to. Press the red button, wave one open hand, or say "help"; wave both hands, say "stop" or press Stop to end it. A phone number can be added in Settings, and then the alarm has a button to call it.
- **Hand cursor:** with the front camera, point one finger to move the blue circle; hold it on a button for a moment, or pinch, to press.
- **Posture:** the body's points and skeleton on the video, how far the patient is tilted, raised or twisted, and how long each spot has been lain on.
- **Wound:** hold the camera over the skin and Derma outlines open wounds by itself. Take a photo (or circle the wound with a finger) and it says whether it looks like a bedsore and which stage, and shows the colours inside it. Put a bank card next to the wound to measure the size.
- **Records:** what happened and when (turns, nurse calls), saved checks on the phone, and whether the wound is getting smaller.
- **Animals:** finds dogs, cats, horses and more, and shows the joints of the biggest one. Paws never count as hands.
- **Front or back camera:** tap the camera button on the video to switch.
- Dark mode, and it works without internet after **Settings > Save for offline**.

## On a computer

Works in Chrome, Edge, Safari and Firefox. Open the link, press **Allow** for the camera (and the microphone, for "help" and "stop"), and click once anywhere so the alarm can make sound. The first time it downloads about 200 MB, after that it also works without internet.

- **The same screens as the Mac app:** position, turn timer, pressure spots, alerts, skeleton, zoom, full screen, dark mode, keyboard keys.
- **All the models:** body, hands, people, animals and their joints, bedsore or not, stage, wound outline, and voice. They use the graphics chip when the browser allows it.
- **Hands free:** point one finger and hold it on a button, wave to call the nurse, wave both hands to stop, or say "help" and "stop". Paws never count as hands.
- **Wounds, all the time:** nothing to press. It keeps looking, outlines a wound after a few looks at the same place, follows it while the camera moves, measures size, colours, redness and healing, and keeps looking after it is gone. If it is wrong, press **This is not a wound** and it ignores that spot for 30 minutes. A small wound has to be close to the camera, about 30 cm.
- **Screen guard:** when the camera can see the screen, the screen is hidden from the video and can be touched like a touchscreen.
- **Open wounds only:** a simpler screen, under **Settings**.
- **Gemma (optional):** the Mac app can ask Gemma what kind of wound it is. Gemma is too big for a website, so this works only with the Ollama app on the same computer. Settings shows how.

Not here: the pressure mat. Keep the tab open and visible; browsers slow down hidden tabs.

## Good to know

- Keep Derma open and the phone plugged in. Phones stop the camera when the screen is locked or another app is opened.
- The alarm sounds on this phone only. It does not send a message by itself.
- The wound finder can be wrong. In tests it found all 74 wound photos (it may have practised on some of them), but also flagged 18 of 128 everyday photos, such as pizza. The computer version, which looks by itself, is stricter: it found 67 of the 74 and flagged 6 of the 128.
- "Help" and "stop" need the microphone and a 40 MB download the first time.
- The pressure mat needs the version you install.
- Derma helps you look; it is not a doctor. Show any open wound to a nurse or doctor.

## Working on it

There is no build step. `python3 -m http.server 8000` in this folder, then open http://localhost:8000. `npm test` checks the rules against answers from the computer version.

| Folder | |
| --- | --- |
| `js/body.js` | position, pressure spots, turn timer |
| `js/hands.js` | hand cursor, waving, paws |
| `js/voice.js` | "help" and "stop" |
| `js/finder.js` | outlines from the wound finder |
| `js/wound.js` | edge, size, colours, healing |
| `js/app.js` | the screens |
| `js/worker.js` | wound and animal joint models |
| `desktop/app.js` | the computer screens |
| `desktop/engine.js` | camera, timers and state: what the Python server does on the Mac |
| `desktop/rules.js`, `pointer.js`, `guard.js` | position, timer, animals, hand cursor, screen guard |
| `desktop/*-worker.js` | body and hands, the other models, following and measuring wounds |

## Models and licences

| What | From | Licence |
| --- | --- | --- |
| Body, hands, animals | [MediaPipe](https://ai.google.dev/edge/mediapipe), changed so it sends no usage statistics | Apache 2.0 |
| People and animals on a computer (`people-animals.onnx`) | [YOLO11n-seg, Ultralytics](https://github.com/ultralytics/ultralytics), converted to ONNX | AGPL 3.0 |
| Following and measuring | [OpenCV.js](https://github.com/TechStark/opencv-js) | Apache 2.0 |
| Bedsore and stage (`sore.onnx`, `stage.onnx`) | [Pressure sore classifier, MrCzaro](https://huggingface.co/MrCzaro/Pressure_sore_classifier_YOLO), converted to ONNX | MIT |
| Wound finder (`wound.onnx`) | [wound-seg-edge, Pritampy](https://github.com/Pritampy/wound-seg-edge), converted to ONNX | AGPL 3.0 |
| Voice (`voice-en.tar.gz`) | [Vosk](https://alphacephei.com/vosk/) small English model, [vosk-browser](https://github.com/ccoreilly/vosk-browser) | Apache 2.0 |
| Animal joints (`animal.onnx`) | [RTMPose, AP-10K](https://github.com/open-mmlab/mmpose/tree/main/projects/rtmpose), made smaller (8 bit) | Apache 2.0 |
| ONNX Runtime Web | [Microsoft](https://github.com/microsoft/onnxruntime) | MIT |
| Geist font | [Vercel](https://github.com/vercel/geist-font) | OFL |
| JetBrains Mono font | [JetBrains](https://github.com/JetBrains/JetBrainsMono) | OFL |
