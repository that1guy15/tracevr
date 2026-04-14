# TraceVR

Project reference images onto real-world surfaces through your Meta Quest headset and trace them with real art tools.

## What is TraceVR?

TraceVR is a free app that lets you overlay any image onto your desk, canvas, or wall using your Meta Quest's passthrough cameras. You see the image floating in front of you while you trace it with real pencils, markers, or paint. No subscriptions, no app store -- just open a link in your Quest browser and start tracing.

## Requirements

- **macOS** (any recent version)
- **Node.js 18 or newer** -- download from [nodejs.org](https://nodejs.org/). Pick the LTS version and run the installer.
- **Meta Quest 2, 3, 3S, or Pro**
- **Quest and Mac on the same Wi-Fi network**

## Quick Setup (5 minutes)

1. **Download the project** -- click the green **Code** button on GitHub and choose **Download ZIP**, then unzip it. Or if you use git: `git clone` the repo.

2. **Open Terminal** -- find it in Applications > Utilities > Terminal.

3. **Go to the project folder** -- type `cd ` (with a space after it), then drag the TraceVR folder onto the Terminal window and press Enter.

4. **Run setup** -- paste this and press Enter:
   ```
   bash setup.sh
   ```
   This installs dependencies and creates a security certificate. It takes about 30 seconds.

5. **Start the server** -- paste this and press Enter:
   ```
   npm start
   ```
   You will see a URL like `https://192.168.1.42:3443` -- this is the address you open on your Quest.

6. **Open on your Quest** -- put on your headset, open the **Meta Quest Browser**, and type in the URL from step 5. You will see a certificate warning the first time -- tap **Advanced**, then **Proceed to site**. This is normal and only happens once.

## Using TraceVR

### Uploading Images

You have three ways to get images into TraceVR:

- **Upload a file** -- tap the upload area and pick an image from your device
- **Paste a URL** -- enter any image URL and TraceVR will fetch it
- **Image library** -- previously uploaded images are saved and ready to reuse

PNG, JPG, WebP, SVG, and GIF formats are all supported.

### Adjusting Your Image

Before entering AR, you can fine-tune your image:

- **Crop** -- select a region or use aspect ratio presets (1:1, 4:3, 16:9, etc.)
- **Opacity** -- make the image semi-transparent so you can see your surface underneath
- **Scale** -- set the real-world size in meters
- **Brightness / Contrast** -- tweak for better visibility
- **Invert** -- flip dark and light (useful for dark images on white paper)
- **Outline mode** -- extract just the edges of the image for clean tracing lines

### AR Tracing Mode

When your image is ready, tap **Enter AR Tracing Mode**. Your Quest will switch to passthrough view with the image floating in front of you. Use the controllers to position, resize, and lock the image in place, then trace away.

When you are happy with the position, **pin the image** (right trigger) so it stays locked while you work.

### Controller Reference

| Input | Left Controller | Right Controller |
|-------|----------------|-----------------|
| **Thumbstick** | Move image up/down/left/right | X: Rotate, Y: Push/pull depth |
| **Trigger** | Hold for fine-adjustment mode (slower) | Pin / Unpin image |
| **Grip** | Reset image to center | Hold + Stick Y to scale up/down |
| **X / A Button** | Toggle outline mode | Undo last move |
| **Y / B Button** | Cycle opacity (25/50/75/100%) | Open settings panel |

See the controller diagrams in the app's Launch AR section for a visual reference.

## Troubleshooting

**"AR button is greyed out"**
Your Quest browser may not support WebXR on this page. Make sure you are using the **Meta Quest Browser** (not Firefox or another browser) and that you are accessing TraceVR over **HTTPS** (the URL starts with `https://`).

**Certificate warning on Quest**
This is expected. TraceVR uses a self-signed certificate for the secure connection that WebXR requires. Tap **Advanced** then **Proceed to site**. You only need to do this once.

**Image won't load from URL**
Some websites block other servers from downloading their images (called CORS). Try saving the image to your computer first, then uploading the file directly.

**My IP address changed**
If your Mac gets a new IP (common after restarting your router), run:
```
bash setup.sh --regenerate-cert
```
Then restart the server with `npm start` and use the new URL shown.

**Image drifts after pinning**
This can happen on Quest 2 due to less accurate tracking. Try working in a well-lit room and avoid large, featureless surfaces (blank walls). Quest 3 handles this much better.

**Battery draining fast**
Passthrough AR is demanding on the Quest. Keep your headset plugged in for long tracing sessions, or take breaks to let it cool down.

## Quest 2 vs Quest 3

Both work with TraceVR, but there are differences:

- **Quest 3/3S** has color passthrough, so you see your workspace in full color. Tracking is more stable and the image stays pinned more reliably.
- **Quest 2** has grayscale passthrough, which works fine for tracing but makes it harder to see your art materials. The image may drift slightly over long sessions.

If you have a Quest 3, you will have the best experience. Quest 2 is still very usable for most tracing work.

## License

TraceVR is free and open source, released under the [MIT License](LICENSE).
