# Derma Mobile

Derma on a phone. It watches how a patient is lying, says when it is time to turn, calls the nurse, and checks wounds. Everything runs on the phone: photos and video are never sent anywhere.

The full version, with the TV screen and the pressure mat, is [Bedsores Detection AI System](https://github.com/akshathchamp-ops/Bedsores-Detection-AI-System).

## Open it on a phone

**https://akshathchamp-ops.github.io/derma-mobile/**

Works in Safari (iPhone, iOS 16.4 or newer) and Chrome (Android). To make it an app: Share, then **Add to Home Screen**.

First time only, the website has to be switched on: in this repository open **Settings > Pages**, choose **Deploy from a branch**, branch **main**, folder **/ (root)**, and press Save. The page is ready after a minute or two.

## What it does

- **Watch:** lying position, time until the next turn, pressure spots (green, orange, red), and advice such as "turned too far". Two soft beeps when it is time to turn.
- **Call nurse:** a loud alarm on the phone at the volume it is set to. Press the red button, wave one open hand, or say "help"; wave both hands, say "stop" or press Stop to end it. A phone number can be added in Settings, and then the alarm has a button to call it.
- **Hand cursor:** with the front camera, point one finger to move the blue circle; hold it on a button for a moment, or pinch, to press.
- **Posture:** the body's points and skeleton on the video, how far the patient is tilted, raised or twisted, and how long each spot has been lain on.
- **Wound:** hold the camera over the skin and Derma outlines open wounds by itself. Take a photo (or circle the wound with a finger) and it says whether it looks like a bedsore and which stage, and shows the colours inside it. Put a bank card next to the wound to measure the size.
- **Records:** what happened and when (turns, nurse calls), saved checks on the phone, and whether the wound is getting smaller.
- **Animals:** finds dogs, cats, horses and more, and shows the joints of the biggest one. Paws never count as hands.
- **Front or back camera:** tap the camera button on the video to switch.
- Dark mode, and it works without internet after **Settings > Save for offline**.

## Good to know

- Keep Derma open and the phone plugged in. Phones stop the camera when the screen is locked or another app is opened.
- The alarm sounds on this phone only. It does not send a message by itself.
- The wound finder can be wrong. In tests it found all 74 wound photos (it may have practised on some of them), but also flagged 18 of 128 everyday photos, such as pizza.
- "Help" and "stop" need the microphone and a 40 MB download the first time.
- The pressure mat needs the computer version.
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

## Models and licences

| What | From | Licence |
| --- | --- | --- |
| Body, hands, animals | [MediaPipe](https://ai.google.dev/edge/mediapipe) | Apache 2.0 |
| Bedsore and stage (`sore.onnx`, `stage.onnx`) | [Pressure sore classifier, MrCzaro](https://huggingface.co/MrCzaro/Pressure_sore_classifier_YOLO), converted to ONNX | MIT |
| Wound finder (`wound.onnx`) | [wound-seg-edge, Pritampy](https://github.com/Pritampy/wound-seg-edge), converted to ONNX | AGPL 3.0 |
| Voice (`voice-en.tar.gz`) | [Vosk](https://alphacephei.com/vosk/) small English model, [vosk-browser](https://github.com/ccoreilly/vosk-browser) | Apache 2.0 |
| Animal joints (`animal.onnx`) | [RTMPose, AP-10K](https://github.com/open-mmlab/mmpose/tree/main/projects/rtmpose), made smaller (8 bit) | Apache 2.0 |
| ONNX Runtime Web | [Microsoft](https://github.com/microsoft/onnxruntime) | MIT |
| Geist font | [Vercel](https://github.com/vercel/geist-font) | OFL |
