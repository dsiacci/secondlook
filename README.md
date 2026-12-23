# Second look

**A mirror for deciding when to pause, not a measure of fatigue, stress or health.**

When you work with a coding agent, you approve its requests one after another: run this command, edit that file. After the fiftieth "yes" in an hour, your log can't tell which approvals were judgment and which were momentum. Second look adds one more signal than the log.

It is a small desk companion. With your consent, it follows your pulse and breathing through the camera with the [Presage SmartSpectra SDK](https://smartspectra.presagetech.com/docs), starting with a calm minute that becomes your reference for the session. A Claude Code hook tells it, on your machine, each time a permission prompt appears and each time a tool runs. When approvals come quickly, one after another, **and** your signals are away from your calm minute, Second look offers a short pause, or suggests reopening the last change before the next yes. You decide. It never blocks, never answers a prompt for you, and if it isn't running, Claude Code works exactly as before.

After the session, a timeline shows each approval: when it came, how long it took, where your signals were at that moment, and the pauses offered, taken or skipped. No code, no command and no diff is ever recorded.

> Built for the DEV "Presage SmartSpectra SDK Challenge: Round Two".

## Run it

You need Node.js 22.12 or later and a Presage API key (free developer account at [physiology.presagetech.com](https://physiology.presagetech.com)). The SDK runs on macOS (Apple Silicon), Linux (x64, arm64) and Windows (x64).

```sh
git clone https://github.com/dsiacci/secondlook.git
cd secondlook
npm install
npm start            # Electron downloads its binary on the first start
```

### Your Presage key

Second look reads the key from `PRESAGE_API_KEY`, or from the first line of `~/.config/second-look/presage.key` (keep it private: `chmod 600`). It never writes, shows or logs the key; the SDK uses it to authenticate with Presage, which counts the measuring time against your plan. On macOS, the system asks once for camera access.

### Connect Claude Code

Add the hook to the project you work on (this writes `.claude/settings.local.json` in that folder, keeping any hooks already there):

```sh
node scripts/hook-settings.js --apply /path/to/your/project
```

Then start Claude Code from that same folder, in manual mode:

```sh
cd /path/to/your/project
claude --permission-mode manual
```

Both matter. Started from a parent folder, Claude Code doesn't load the hook, and Second look keeps saying "waiting for the hook". In auto mode, where recent versions start, a model reviews the actions instead of you: there are few or no prompts to approve, so there is nothing to count. `node scripts/hook-settings.js --remove /path/to/your/project` takes the hook out again; `node scripts/hook-settings.js` alone prints the settings, if you prefer to add them by hand (see below).

### Try it without a camera or without Claude Code

- **Simulated signals**: on the first screen, "Try with simulated signals" runs the whole app with no camera (labelled "simulated" everywhere). `npm run start:simulated` starts in that mode only.
- **A fake agent**: `npm run fake-agent` sends the same events the hook sends: three slow approvals, then a fast run. `npm run fake-agent -- --fast 8` sends eight quick ones.

## What you see

1. **Consent.** What is measured, what stays on your machine, what goes to Presage, what comes from Claude Code, how to stop. The camera starts only after you tick the box. Three checks below: the SDK, your key, the hook endpoint.
2. **Your calm minute.** Sixty seconds, the way you sit while you work. The camera preview is blurred by default (hide, blur, show), with framing hints from the SDK. The median of that minute becomes your reference for the session.
3. **The companion.** A narrow window to keep beside your terminal: the current run of quick approvals, where your pulse and breathing are compared with your calm minute, whether you are near it or away, the last prompts with the time each "yes" took, and whether the hook is connected.
4. **The offer.** When the rule holds, a card: what happened ("6 approvals in a row, about 2 s each, while your pulse is 11 bpm above your calm minute"), and two choices: take a minute (a slow breathing cadence, 4 s in, 6 s out, which you can leave at any time) or not now. The window comes forward without taking the focus, and a silent notification appears.
5. **The timeline.** At the end: every approval with the time it took, the runs, your pulse and breathing compared with your calm minute, the pauses offered, taken or skipped, and the prompts whose tool never ran.

## How it decides to offer a pause

Two conditions, both required:

1. **A fast run of approvals.** At least 5 approvals in a row, each given in under 5 seconds, with no more than 2 minutes between them. A slower approval, a longer gap or a pause taken ends the run.
2. **Signals away from your calm minute.** Your pulse at least 8 bpm, or your breathing at least 4 breaths per minute, away from the median of your own calm minute (in either direction).

Then the offer is made when the next permission prompt appears, and not again for 10 minutes. All of these numbers are settings, not norms: they describe a distance from where you started, nothing else.

They can be changed at start with environment variables, for instance to rehearse: `SECOND_LOOK_MIN_STREAK=3 SECOND_LOOK_PULSE_AWAY=4 npm start` (also `SECOND_LOOK_QUICK_SECONDS`, `SECOND_LOOK_BREATHING_AWAY`, `SECOND_LOOK_COOLDOWN_MINUTES`).

## The Claude Code hook

`hook/second-look-hook.js` is a standalone Node script (no dependency). Claude Code runs it on three events:

| Event | When | What Second look learns |
|---|---|---|
| `PermissionRequest` | a permission prompt is about to appear | a prompt for tool X, at time t |
| `PostToolUse` | a tool has run | tool X ran (so the prompt was approved) and how long it ran |
| `PostToolUseFailure` | a tool has run and failed | same as above |

A prompt followed by its tool running is an approval; the time of the "yes" is the start of the run. Claude Code does not report a manual "no", so a prompt whose tool never runs shows as "not run".

What the hook sends to the app, over HTTP on `127.0.0.1` only: the event, the tool name, the time, the run time, and the first 8 hex characters of a SHA-256 of the Claude Code session id. Nothing else from the hook input leaves the script.

What the hook prints back to Claude Code: nothing. **No permission decision, no message.** The offer shows in the window and as a notification, never in the terminal. If the app is not running, the hook exits at once; if it does not answer within 400 ms, the hook gives up. Either way it exits with code 0 and Claude Code carries on.

The settings that `scripts/hook-settings.js` writes (in a project's `.claude/settings.local.json`; they also work in your user settings), with the path to your copy of the hook:

```json
{
  "hooks": {
    "PermissionRequest": [{ "hooks": [{ "type": "command", "command": "node /path/to/second-look/hook/second-look-hook.js", "timeout": 2 }] }],
    "PostToolUse": [{ "hooks": [{ "type": "command", "command": "node /path/to/second-look/hook/second-look-hook.js", "timeout": 2 }] }],
    "PostToolUseFailure": [{ "hooks": [{ "type": "command", "command": "node /path/to/second-look/hook/second-look-hook.js", "timeout": 2 }] }]
  }
}
```

The port defaults to 47390; set `SECOND_LOOK_PORT` to change it (for the app and the hook).

## Consent and data handling

- **Camera only after consent.** The app shows what is measured, what stays on your machine and what goes to Presage before the camera starts; a visible indicator shows when it is on, pauses included, and one button stops everything.
- **No image or video is recorded or sent.** The SDK computes pulse and breathing on the device; Presage's servers check the API key and count the measuring time against your plan; they get no image and no measured value. SDK telemetry is turned off (`enableTelemetry: false`).
- **No command, file, diff or prompt leaves the hook**: only the type of event, the tool name, the time, the run time and a short hash of the session id (see above). The app checks every field again and drops anything else.
- **The local endpoint listens on 127.0.0.1 only** and refuses requests a web page could send (any `Origin` header, or a missing `X-Second-Look` header).
- **Values stay in memory.** A session is saved on disk only if you ask (in the app's data folder, readable by you only), as numbers, tool names and outcomes, and can be deleted from the app.
- **The offer is the only thing shown outside the window**: a silent system notification with the sentence of the offer (it mentions how far your pulse or breathing is from your calm minute). Nothing goes back to Claude Code. Notifications can be turned off in your system settings.
- Second look is not a medical device and makes no medical claim. It never says you are tired, stressed or unwell; it shows how far your signals are from your own calm minute.

## Tests

```sh
npm test
```

The tests cover the pure logic with simulated signals and events: the calm-minute reference, offsets, the rhythm of approvals, the pause rule, a whole session, the hook (what it sends, that it never prints a decision, and that it lets everything through at once when the app is down or silent), the local endpoint's refusals, the filtering of what is kept, the hook settings and the key. Nothing is tested against the real camera or Presage's server.

## How it is built

- `src/core/`: the logic, with no Electron in it (calm-minute reference, offsets, approvals, pause rule, session, what may be kept).
- `src/main/`: the Electron main process: the window, the SDK's IPC binding, the hook endpoint, the key, saved sessions. The camera permission is refused until you consent, and only granted to the app's own page.
- `src/renderer/`: the page, bundled with esbuild. The SDK runs here (`@smartspectra/node-sdk/renderer`) and asks for three metrics only: the chest movement trace, the breathing rate and the pulse rate. No HRV, no face landmarks, no expressions.
- `hook/`: the Claude Code hook, standalone.

Reading a diff happens in silence, which suits the breathing measure (it does not work while you talk). The SDK averages the pulse over about 12 seconds and the breathing over about 30, so the companion shows where you were over the last 15 and 30 seconds, not a beat-by-beat value.

## License

Apache 2.0. See [NOTICE](NOTICE) for credits.
