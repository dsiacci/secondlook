# Second look

**A mirror for deciding when to pause, not a measure of fatigue, stress or health.**

When you work with a coding agent, you approve its requests one after another: run this command, edit that file. After the fiftieth "yes" in an hour, your log can't tell which approvals were judgment and which were momentum. Second look adds one more signal than the log.

It is a small desk companion. With your consent, it follows your pulse and breathing through the camera with the [Presage SmartSpectra SDK](https://smartspectra.presagetech.com/docs), starting with a calm minute that becomes your reference for the session. A Claude Code hook tells it, on your machine, each time a permission prompt appears and each time a tool runs. When approvals come quickly, one after another, **and** your signals are away from your calm minute, Second look offers a short pause, or suggests reopening the last change before the next yes. You decide. It never blocks, never answers a prompt for you, and if it isn't running, Claude Code works exactly as before.

After the session, a timeline shows each approval: when it came, how long it took, where your signals were at that moment, and the pauses offered, taken or skipped. No code, no command and no diff is ever recorded: only the tool's name and the time.

> Work in progress for the DEV "Presage SmartSpectra SDK Challenge: Round Two". The pure logic, the hook and the local endpoint are in place and tested; the desktop app comes next.

## How it decides to offer a pause

Two conditions, both required:

1. **A fast run of approvals.** At least 5 approvals in a row, each given in under 5 seconds, with no more than 2 minutes between them. A slower approval, a longer gap or a pause taken ends the run.
2. **Signals away from your calm minute.** Your pulse at least 8 bpm, or your breathing at least 4 breaths per minute, away from the median of your own calm minute (in either direction).

Then the offer is made when the next permission prompt appears, and not again for 10 minutes. All of these numbers are settings, not norms: they describe a distance from where you started, nothing else.

## The Claude Code hook

`hook/second-look-hook.js` is a standalone Node script (no dependency). Claude Code runs it on three events:

| Event | When | What Second look learns |
|---|---|---|
| `PermissionRequest` | a permission prompt is about to appear | a prompt for tool X, at time t |
| `PostToolUse` | a tool has run | tool X ran (so the prompt was approved) and how long it ran |
| `PostToolUseFailure` | a tool has run and failed | same as above |

A prompt followed by its tool running is an approval; the time of the "yes" is the start of the run. Claude Code does not report a manual "no", so a prompt whose tool never runs shows as "not run".

What the hook sends to the app, over HTTP on `127.0.0.1` only: the event, the tool name, the time, the run time, and the first 8 hex characters of a SHA-256 of the Claude Code session id. Nothing else from the hook input leaves the script.

What the hook prints back to Claude Code: nothing, or, when a pause is offered, a `systemMessage` for you. **Never a permission decision.** If the app is not running, the hook exits at once; if it does not answer within 400 ms, the hook gives up. Either way it exits with code 0 and Claude Code carries on.

Settings (in a project's `.claude/settings.local.json`, or your user settings), with the path to your copy of the hook:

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

- **Camera only after consent.** The app shows what is measured, what stays on your machine and what goes to Presage before the camera starts; a visible indicator shows when it is on, and one button stops everything.
- **No image or video is recorded or sent.** The SDK computes pulse and breathing on the device; Presage's server only authenticates the API key. SDK telemetry is turned off (`enableTelemetry: false`).
- **Nothing from your Claude Code session leaves the hook** but the tool name and the time (see above). The app checks every field again and drops anything else.
- **The local endpoint listens on 127.0.0.1 only** and refuses requests a web page could send (any `Origin` header, or a missing `X-Second-Look` header).
- **Values stay in memory.** A session is saved on disk only if you ask, as numbers, tool names and outcomes, and can be deleted from the app.
- Second look is not a medical device and makes no medical claim. It never says you are tired, stressed or unwell; it shows how far your signals are from your own calm minute.

## Tests

```sh
npm test
```

The tests cover the pure logic with simulated signals and events: the calm-minute reference, offsets, the rhythm of approvals, the pause rule, the hook (what it sends, that it never prints a decision, and that it lets everything through at once when the app is down or silent), the local endpoint's refusals, and the filtering of what is kept.

## License

Apache 2.0. See [NOTICE](NOTICE) for credits.
