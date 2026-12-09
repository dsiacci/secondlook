'use strict';

// Where the signals come from: the Presage SmartSpectra SDK with the camera,
// or a simulation for trying the app without one. Both hand the app samples
// in the same shape: {pulse: [...], breathing: [...]}.

const {
  SmartSpectraSDK,
  ProcessingStatus,
  ValidationCode,
  MetricType,
} = require('@smartspectra/node-sdk/renderer');
const { decodeMetrics } = require('@smartspectra/node-sdk/messages');
const { readPayload } = require('../core/metrics');

// The metrics Second look asks for, chosen by hand: the chest movement trace
// (which the breathing rate is computed from), the breathing rate and the
// pulse rate. Nothing else is computed: no HRV, no face landmarks, no
// expressions, no apnea detection.
const METRICS = [MetricType.CHEST_BREATHING, MetricType.BREATHING_RATE, MetricType.PULSE_RATE];

const STATUS = Object.fromEntries(Object.entries(ProcessingStatus).map(([k, v]) => [v, k.replace(/^k/, '')]));

// Plain-language hints for the SDK's framing feedback.
const HINTS = {
  [ValidationCode.kOk]: ['ok', 'Good framing. Stay still and breathe as usual.'],
  [ValidationCode.kNoFaceFound]: ['warn', 'No face found. Face the camera.'],
  [ValidationCode.kMultipleFacesFound]: ['warn', 'More than one face in view. Only one person at a time.'],
  [ValidationCode.kFaceNotCentered]: ['warn', 'Move to the center of the picture.'],
  [ValidationCode.kFaceSizeOutOfRange]: ['warn', 'Move a little closer or further away.'],
  [ValidationCode.kTooDark]: ['warn', 'Too dark. More light on your face helps.'],
  [ValidationCode.kTooBright]: ['warn', 'Too bright. Avoid a light behind you or right in front of the camera.'],
  [ValidationCode.kChestNotVisible]: ['warn', 'Your upper chest should be in view too, for the breathing.'],
  [ValidationCode.kCameraTuning]: ['warn', 'The camera is adjusting…'],
  [ValidationCode.kFrameRateTooLow]: ['warn', 'The camera is too slow. Close other apps using it.'],
  [ValidationCode.kExcessiveMotion]: ['warn', 'Too much movement. Settle and stay still.'],
  [ValidationCode.kFaceTooClose]: ['warn', 'A little further from the camera.'],
  [ValidationCode.kFaceTooFar]: ['warn', 'A little closer to the camera.'],
  [ValidationCode.kFaceTooHigh]: ['warn', 'Lower the camera or yourself a little.'],
  [ValidationCode.kFaceTooLow]: ['warn', 'Raise the camera or yourself a little.'],
  [ValidationCode.kFaceNotForward]: ['warn', 'Face the camera.'],
};

/**
 * @typedef {object} Handlers
 * @property {(samples: {pulse: object[], breathing: object[]}) => void} onSamples
 * @property {(stream: MediaStream) => void} onStream
 * @property {(level: string, text: string) => void} onHint
 * @property {(status: string) => void} onStatus
 * @property {(message: string) => void} onError
 */

class PresageSource {
  /** @param {Handlers} h */
  constructor(h) {
    this.h = h;
    this.sdk = null;
    this.kind = 'camera';
  }

  async start() {
    const apiKey = await window.secondLook.presageKey();
    if (!apiKey) throw new Error('No Presage API key found. See "Your Presage key" in the README.');
    const sdk = new SmartSpectraSDK({
      apiKey,
      requestedMetrics: METRICS,
      enableTelemetry: false, // no usage summary goes to Presage
    });
    this.sdk = sdk;
    sdk.on('streamAvailable', (stream) => this.h.onStream(stream));
    sdk.on('metrics', (buf) => {
      let samples;
      try {
        samples = readPayload(decodeMetrics(buf));
      } catch {
        return; // a payload that does not decode is skipped
      }
      this.h.onSamples(samples);
    });
    sdk.on('validationStatus', (code, _ts, hint) => {
      const [level, text] = HINTS[code] || ['warn', hint || 'Adjusting…'];
      this.h.onHint(level, text);
    });
    sdk.on('processingStatus', (s) => this.h.onStatus(STATUS[s] || String(s)));
    sdk.on('error', (code, message) => this.h.onError(`Presage SDK error ${code}: ${message}`));
    await sdk.start();
  }

  /** Nothing to tell the camera. */
  nudge() {}

  async stop() {
    const sdk = this.sdk;
    this.sdk = null;
    if (!sdk) return;
    try {
      await sdk.stop();
    } catch {
      /* already stopped */
    }
    try {
      sdk.destroy();
    } catch {
      /* already gone */
    }
  }
}

/**
 * Simulated signals that react a little like a person might: steady at
 * first, a slow climb while approvals come fast, settling again during a
 * pause. Clearly labelled "simulated" in the app.
 */
class SimulatedSource {
  constructor(h) {
    this.h = h;
    this.kind = 'simulated';
    this.load = 0;
    this.pausing = false;
    this.timer = null;
    this.last = null;
    this.started = null;
  }

  /** The app tells the simulation what just happened. */
  nudge(event) {
    if (event.type === 'approval') this.load = Math.min(1, this.load + (event.decisionMs < 3000 ? 0.15 : 0.03));
    if (event.type === 'pause-start') this.pausing = true;
    if (event.type === 'pause-end') this.pausing = false;
  }

  async start() {
    this.h.onStatus('Running');
    this.h.onHint('ok', 'Simulated signals: the camera is not used.');
    this.last = Date.now();
    this.started = this.last;
    const wander = (t) => 1.4 * Math.sin(t / 23000) + 0.7 * Math.sin(t / 7100);
    this.timer = setInterval(() => {
      const now = Date.now();
      const dt = (now - this.last) / 1000;
      this.last = now;
      this.load *= Math.exp(-dt / (this.pausing ? 25 : 150)); // settles back, faster during a pause
      const noise = () => (Math.random() - 0.5) * 1.2;
      const warm = now - this.started >= 30000;
      this.h.onSamples({
        pulse: [{ t: now, value: 67 + 16 * this.load + wander(now) + noise(), confidence: 90, stable: true }],
        breathing: [{ t: now, value: 13 + 6 * this.load + noise() * 0.4, confidence: warm ? 90 : 0, stable: warm }],
      });
    }, 1000);
  }

  async stop() {
    clearInterval(this.timer);
    this.timer = null;
  }
}

module.exports = { PresageSource, SimulatedSource, METRICS };
