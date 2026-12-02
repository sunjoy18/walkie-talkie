# Office Walkie

Push-to-talk over your office Wi-Fi. Works on Mac, Windows, iPhone, iPad and Android, with nothing to install on the devices. Everyone just opens a web page.

Audio stays on your local network. Nothing goes to the internet.

## How it works

One computer in the office (the **host**) runs a small server. Everyone else opens its address in their browser, enters a name, and holds the big button to talk. Everyone connected hears it. Only one person can talk at a time, like a real walkie-talkie. The **Call everyone** button plays a chime on every device, for a quick "come down here".

## 1. Set up the host (once)

Use a PC or Mac that stays on during office hours. A spare desktop or mini PC is ideal.

1. Install **Node.js 18 or newer** from nodejs.org.
2. Put this folder on the host, open a terminal in it and run:
   ```
   npm install
   npm start
   ```
3. It prints addresses like `https://192.168.1.25:8443`. That is what everyone will open.
4. Give the host a **fixed IP address**: in your router, set a DHCP reservation for it. If the IP changes, the address changes.
5. If asked, allow it through the firewall (port **8443**).

## 2. Keep it always running

Install pm2, which restarts the server automatically and starts it at boot:

```
npm install -g pm2
pm2 start server.js --name walkie
pm2 save
pm2 startup
```

Follow the one command `pm2 startup` prints.

- **Mac:** this works as is.
- **Windows:** `pm2 startup` is not supported. Instead use Task Scheduler: create a task that runs at startup with the action `node C:\path\to\OfficeWalkie\server.js`, and tick "Run whether user is logged on or not".

## 3. Join from each device

1. Connect to the office Wi-Fi.
2. Open the address from step 1.
3. The browser shows a **certificate warning**. This is expected, because the server makes its own certificate. Accept it once:
   - **Chrome / Edge:** Advanced → Proceed.
   - **Safari (Mac / iPhone):** Show Details → visit this website.
   - **Android Chrome:** Advanced → Proceed.
4. Enter your name, tap **Join channel**, and allow the microphone.
5. Hold the button to talk. On a computer you can hold the Space bar.

Tip: add the page to the home screen on phones (iPhone: Share → Add to Home Screen. Android: menu → Add to Home screen).

## Always-on: what to expect

| Device | Behaviour |
|---|---|
| Mac / Windows | Keep the page open in a browser tab or window. It receives audio even when the window is in the background. |
| Android | Works while the screen is on and the page is open. Wake lock keeps the screen on. |
| iPhone / iPad | Works while the page is open on screen. iOS suspends web pages when the screen locks or you switch apps, so you will not hear calls then. |

True background and locked-screen receiving on phones needs native apps. If you need that, say so and I can plan one, or you can look at ready-made apps like Zello.

## Limits and notes

- One shared channel for the whole office. A transmission is cut off after 60 seconds.
- Everyone must be on the **same Wi-Fi network**. Guest Wi-Fi often isolates devices and will not work.
- If the host's IP changes, the server makes a new certificate and people must accept the warning again.
- Phones keep the microphone closed except when you hold the button, so the first word on an iPhone may be slightly delayed.
- Anyone on the network who knows the address can listen and talk. If that is a concern, tell me and I can add a shared passcode.

## Troubleshooting

- **Page doesn't open:** check you are on the same Wi-Fi and the host is running (`pm2 status`). Check the firewall allows port 8443.
- **"Microphone is blocked":** allow the microphone for the page in browser site settings, then reload.
- **No sound on iPhone:** check the silent switch and volume, and that you tapped Join.
- **Others can't hear you:** make sure the status shows "Talking…" while you hold the button.

## Files

- `server.js`: the relay server
- `public/index.html`: the web app everyone opens
- `package.json`: dependencies

## Private calls

Under the status line there is a row of names. Tap **Everyone** to talk to the whole office, or tap a person to talk to only them. Only that person hears you, and the **Call** button rings only them. Several private conversations can happen at the same time. If someone is already talking to you or is busy, you will see "wait" and can try again.

The **Call** button never rings your own device.

## Passcode

Set the environment variable `WALKIE_CODE` before starting the server and everyone must enter it to join:

```
WALKIE_CODE=mysecret npm start
```

Strongly recommended if you host it online (see below).

## Deploying online (optional, free)

The simplest and most private setup is the office host described above. If you want it reachable from anywhere, or want to avoid the certificate warning, you can host it free on **Render**:

1. Push this repo to GitHub (done by the included workflow setup).
2. On render.com: New → Blueprint → pick this repo. It reads `render.yaml` and creates a free web service. Set `WALKIE_CODE` when asked.
3. In the service: Settings → Deploy Hook → copy the URL. Set **Auto-Deploy** to Off so GitHub Actions controls deploys.
4. In GitHub: repo Settings → Secrets and variables → Actions → New secret named `RENDER_DEPLOY_HOOK` with that URL.
5. Add the workflow: in GitHub open `deploy-workflow.yml`, click the pencil (edit), change the file name at the top to `.github/workflows/deploy.yml`, and commit. (A token needs the *Workflows* permission to push this file itself, so it is added by hand.)
6. From then on, every push to `main` runs tests and then deploys.

Render free plan notes: the service sleeps after 15 minutes with no HTTP or WebSocket traffic, and waking takes about a minute. The app sends a small keep-alive every 4 minutes while anyone has it open, so it stays awake during the day. 750 free hours per month covers one always-on service. Audio goes through Render's servers, so use a passcode.
