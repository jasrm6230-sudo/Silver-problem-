/* ============================================================
   Silver Player — Audio Engine (v1.0)
   مستخرج من المشغل الفضي الفاخر v3.4
   ============================================================ */

class SilverAudioEngine {
    // ============ ثوابت ============
    static GRAPHIC_EQ_BANDS = 18;
    static EQ_MIN_DB = -12;
    static EQ_MAX_DB = 12;
    static EQ_FREQS = [
        32, 50, 80, 125, 200, 315, 500, 800, 1200,
        2000, 3150, 5000, 8000, 10000, 12500, 16000, 18000, 20000
    ];
    static NORM_TARGET_RMS = 0.125;
    static NORM_MIN_GAIN = 0.25;
    static NORM_MAX_GAIN = 4.0;

    static LIMITER_MODES = {
        safe:   { id: 'safe',   nameAr: 'آمن',    icon: '🛡️', description: 'حماية كاملة ضد التشويه',  color: '#8EE68E', config: { threshold: -1, knee: 0, ratio: 20, attack: 0.001, release: 0.1 }, bypass: false },
        medium: { id: 'medium', nameAr: 'متوسط',  icon: '⚖️', description: 'توازن بين النقاء والقوة',  color: '#E6D06A', config: { threshold: 0,  knee: 3, ratio: 8,  attack: 0.003, release: 0.15 }, bypass: false },
        raw:    { id: 'raw',    nameAr: 'خام',    icon: '💥', description: 'أقصى تضخيم بدون حماية',   color: '#FF6A6A', config: null, bypass: true }
    };
    static LIMITER_ORDER = ['safe', 'medium', 'raw'];

    constructor() {
        this.ctx = null;
        this.source = null;
        this.analyser = null;
        this.initialized = false;
        this.nodes = {};           // كل عقد Web Audio
        this.songNormCache = new Map();
        this._onStateChange = null;

        // ============ الحالة ============
        this.state = {
            eq: new Array(SilverAudioEngine.GRAPHIC_EQ_BANDS).fill(0),
            volumeEnhance: 0.7,
            boostLevel: 1.0,
            boostActive: false,
            reverb: 0.3,
            playbackRate: 1.0,

            widenerEnabled: false,
            widenerValue: 1.0,

            balanceEnabled: false,
            balanceValue: 0,
            balanceLeftTrim: 1.0,
            balanceRightTrim: 1.0,
            balanceSwapped: false,

            haasEnabled: false,
            haas: {
                delayL: 0, delayR: 18,
                dryL: 1.0, dryR: 0.0,
                wetL: 0.0, wetR: 1.0,
                invertL: false, invertR: false,
                lpf: 12000
            },

            normEnabled: true,
            normGain: 1.0,

            psychoBassAmount: 0,
            psychoBassCrossover: 120,
            crossfeedAmount: 0,

            limiterMode: 'safe'
        };
    }

    // ============================================================
    // (1) التهيئة
    // ============================================================
    async init(audioElement) {
        if (this.initialized) return;

        this.ctx = new (window.AudioContext || window.webkitAudioContext)({ latencyHint: 'playback' });
        if (this.ctx.state === 'suspended') await this.ctx.resume();

        this.source = this.ctx.createMediaElementSource(audioElement);
        this._buildChain();
        this._applyAllState();

        this.initialized = true;
    }

    async resume() {
        if (this.ctx && this.ctx.state === 'suspended') return this.ctx.resume();
    }

    async suspend() {
        if (this.ctx && this.ctx.state === 'running') return this.ctx.suspend();
    }

    isInitialized() { return this.initialized; }

    _buildChain() {
        const ctx = this.ctx;
        const n = this.nodes;
        const S = SilverAudioEngine;

        // ---------- الأساسية ----------
        n.inputGain = ctx.createGain();
        n.analyser = ctx.createAnalyser();
        n.analyser.fftSize = 2048;
        n.analyser.smoothingTimeConstant = 0.7;

        // ---------- EQ (18-band) ----------
        n.eqFilters = S.EQ_FREQS.map((freq, i) => {
            const f = ctx.createBiquadFilter();
            if (i === 0) f.type = 'lowshelf';
            else if (i === S.EQ_FREQS.length - 1) f.type = 'highshelf';
            else f.type = 'peaking';
            f.frequency.value = freq;
            f.Q.value = 0.7;
            f.gain.value = 0;
            return f;
        });

        // ---------- Psycho-Bass ----------
        n.pbInput = ctx.createGain();
        n.pbOutput = ctx.createGain();
        n.pbHarmGain = ctx.createGain();
        n.pbHarmGain.gain.value = 0;
        n.pbLowpass = ctx.createBiquadFilter();
        n.pbLowpass.type = 'lowpass';
        n.pbLowpass.frequency.value = this.state.psychoBassCrossover;
        n.pbLowpass.Q.value = 0.9;
        n.pbShaper = ctx.createWaveShaper();
        n.pbShaper.curve = this._makeTanhCurve(5);
        n.pbShaper.oversample = 'none';
        n.pbHP1 = ctx.createBiquadFilter();
        n.pbHP1.type = 'highpass'; n.pbHP1.frequency.value = 110;
        n.pbHP2 = ctx.createBiquadFilter();
        n.pbHP2.type = 'highpass'; n.pbHP2.frequency.value = 180;

        // ---------- Reverb (Convolver) ----------
        n.convolver = ctx.createConvolver();
        n.convolver.buffer = this._makeImpulseResponse(2.8, 3.5);
        n.wetGain = ctx.createGain();
        n.dryGain = ctx.createGain();
        n.mixGain = ctx.createGain();

        // ---------- Widener ----------
        n.widInput = ctx.createGain();
        n.widOutput = ctx.createGain();
        const widSplit = ctx.createChannelSplitter(2);
        const widMerge = ctx.createChannelMerger(2);
        n.widSplit = widSplit;
        n.widMerge = widMerge;
        n.widMidL = ctx.createGain(); n.widMidL.gain.value = 0.5;
        n.widMidR = ctx.createGain(); n.widMidR.gain.value = 0.5;
        n.widMidSum = ctx.createGain();
        n.widSideL = ctx.createGain(); n.widSideL.gain.value = 0.5;
        n.widSideR = ctx.createGain(); n.widSideR.gain.value = -0.5;
        n.widSideSum = ctx.createGain();
        n.widToL = ctx.createGain(); n.widToL.gain.value = 1;
        n.widToR = ctx.createGain(); n.widToR.gain.value = -1;
        n.widOutL = ctx.createGain();
        n.widOutR = ctx.createGain();

        // ---------- Crossfeed ----------
        n.cfInput = ctx.createGain();
        n.cfOutput = ctx.createGain();
        n.cfSplit = ctx.createChannelSplitter(2);
        n.cfMerge = ctx.createChannelMerger(2);
        n.cfDelayL = ctx.createDelay(0.01); n.cfDelayL.delayTime.value = 0.0003;
        n.cfDelayR = ctx.createDelay(0.01); n.cfDelayR.delayTime.value = 0.0003;
        n.cfLPFL = ctx.createBiquadFilter(); n.cfLPFL.type = 'lowpass'; n.cfLPFL.frequency.value = 700;
        n.cfLPFR = ctx.createBiquadFilter(); n.cfLPFR.type = 'lowpass'; n.cfLPFR.frequency.value = 700;
        n.cfGainL = ctx.createGain(); n.cfGainL.gain.value = 0;
        n.cfGainR = ctx.createGain(); n.cfGainR.gain.value = 0;

        // ---------- Balance ----------
        n.balSplitter = ctx.createChannelSplitter(2);
        n.balMerger = ctx.createChannelMerger(2);
        n.balOutput = ctx.createGain();
        n.balLfromL = ctx.createGain();
        n.balLfromR = ctx.createGain(); n.balLfromR.gain.value = 0;
        n.balRfromL = ctx.createGain(); n.balRfromL.gain.value = 0;
        n.balRfromR = ctx.createGain();

        // ---------- Haas ----------
        n.haasInput = ctx.createGain();
        n.haasOutput = ctx.createGain();
        n.haasSplit = ctx.createChannelSplitter(2);
        n.haasMerge = ctx.createChannelMerger(2);
        n.haasDryL = ctx.createGain();
        n.haasWetL = ctx.createGain(); n.haasWetL.gain.value = 0;
        n.haasDelayL = ctx.createDelay(0.1); n.haasDelayL.delayTime.value = 0;
        n.haasLPFL = ctx.createBiquadFilter();
        n.haasLPFL.type = 'lowpass'; n.haasLPFL.frequency.value = this.state.haas.lpf; n.haasLPFL.Q.value = 0.7;
        n.haasSumL = ctx.createGain();
        n.haasPhaseL = ctx.createGain(); n.haasPhaseL.gain.value = 1;

        n.haasDryR = ctx.createGain();
        n.haasWetR = ctx.createGain(); n.haasWetR.gain.value = 1;
        n.haasDelayR = ctx.createDelay(0.1); n.haasDelayR.delayTime.value = 0.018;
        n.haasLPFR = ctx.createBiquadFilter();
        n.haasLPFR.type = 'lowpass'; n.haasLPFR.frequency.value = this.state.haas.lpf; n.haasLPFR.Q.value = 0.7;
        n.haasSumR = ctx.createGain();
        n.haasPhaseR = ctx.createGain(); n.haasPhaseR.gain.value = 1;

        // ---------- Norm + Limiter ----------
        n.normGain = ctx.createGain();
        n.normGain.gain.value = 1;
        n.limiter = ctx.createDynamicsCompressor();

        this._routeChain();
        this._applyLimiterConfig('safe');
    }

    _routeChain() {
        const n = this.nodes;

        // source → input → EQ chain
        this.source.connect(n.inputGain);
        let curr = n.inputGain;
        n.eqFilters.forEach(f => { curr.connect(f); curr = f; });

        // EQ → Psycho-Bass
        curr.connect(n.pbInput);
        n.pbInput.connect(n.pbOutput);          // dry pass-through
        n.pbInput.connect(n.pbLowpass);
        n.pbLowpass.connect(n.pbShaper);
        n.pbShaper.connect(n.pbHP1);
        n.pbShaper.connect(n.pbHP2);
        n.pbHP1.connect(n.pbHarmGain);
        n.pbHP2.connect(n.pbHarmGain);
        // pbHarmGain → pbOutput يتم ربطه عند زيادة الشدة في setPsychoBass

        // Psycho-Bass → Reverb mix
        n.pbOutput.connect(n.dryGain);
        n.dryGain.connect(n.mixGain);
        n.pbOutput.connect(n.convolver);
        n.convolver.connect(n.wetGain);
        n.wetGain.connect(n.mixGain);

        // Mix → Widener (Mid/Side)
        n.mixGain.connect(n.widInput);
        n.widInput.connect(n.widSplit);
        n.widSplit.connect(n.widMidL, 0);
        n.widSplit.connect(n.widMidR, 1);
        n.widMidL.connect(n.widMidSum);
        n.widMidR.connect(n.widMidSum);
        n.widSplit.connect(n.widSideL, 0);
        n.widSplit.connect(n.widSideR, 1);
        n.widSideL.connect(n.widSideSum);
        n.widSideR.connect(n.widSideSum);

        // Reconstruct: L = mid + side*w, R = mid - side*w
        n.widMidSum.connect(n.widOutL);
        n.widMidSum.connect(n.widOutR);
        n.widSideSum.connect(n.widToL);
        n.widToL.connect(n.widOutL);
        n.widSideSum.connect(n.widToR);
        n.widToR.connect(n.widOutR);
        n.widOutL.connect(n.widMerge, 0, 0);
        n.widOutR.connect(n.widMerge, 0, 1);
        n.widMerge.connect(n.widOutput);

        // Widener → Crossfeed
        n.widOutput.connect(n.cfInput);
        n.cfInput.connect(n.cfSplit);
        n.cfSplit.connect(n.cfMerge, 0, 0);
        n.cfSplit.connect(n.cfMerge, 1, 1);
        n.cfSplit.connect(n.cfDelayL, 0);
        n.cfDelayL.connect(n.cfLPFL);
        n.cfLPFL.connect(n.cfGainL);
        n.cfGainL.connect(n.cfMerge, 0, 1);
        n.cfSplit.connect(n.cfDelayR, 1);
        n.cfDelayR.connect(n.cfLPFR);
        n.cfLPFR.connect(n.cfGainR);
        n.cfGainR.connect(n.cfMerge, 0, 0);
        n.cfMerge.connect(n.cfOutput);

        // Crossfeed → Balance
        n.cfOutput.connect(n.balSplitter);
        n.balSplitter.connect(n.balLfromL, 0);
        n.balSplitter.connect(n.balLfromR, 1);
        n.balSplitter.connect(n.balRfromL, 0);
        n.balSplitter.connect(n.balRfromR, 1);
        n.balLfromL.connect(n.balMerger, 0, 0);
        n.balLfromR.connect(n.balMerger, 0, 0);
        n.balRfromL.connect(n.balMerger, 0, 1);
        n.balRfromR.connect(n.balMerger, 0, 1);
        n.balMerger.connect(n.balOutput);

        // Balance → Haas
        n.balOutput.connect(n.haasInput);
        n.haasInput.connect(n.haasSplit);

        // L path: dry + delayed → LPF → wet → sum → phase
        n.haasSplit.connect(n.haasDryL, 0);
        n.haasDryL.connect(n.haasSumL);
        n.haasSplit.connect(n.haasDelayL, 0);
        n.haasDelayL.connect(n.haasLPFL);
        n.haasLPFL.connect(n.haasWetL);
        n.haasWetL.connect(n.haasSumL);
        n.haasSumL.connect(n.haasPhaseL);
        n.haasPhaseL.connect(n.haasMerge, 0, 0);

        // R path
        n.haasSplit.connect(n.haasDryR, 1);
        n.haasDryR.connect(n.haasSumR);
        n.haasSplit.connect(n.haasDelayR, 1);
        n.haasDelayR.connect(n.haasLPFR);
        n.haasLPFR.connect(n.haasWetR);
        n.haasWetR.connect(n.haasSumR);
        n.haasSumR.connect(n.haasPhaseR);
        n.haasPhaseR.connect(n.haasMerge, 0, 1);
        n.haasMerge.connect(n.haasOutput);

        // Haas → Norm → Limiter → Analyser → Destination
        n.haasOutput.connect(n.normGain);
        n.normGain.connect(n.limiter);
        n.limiter.connect(n.analyser);
        n.analyser.connect(this.ctx.destination);
    }

    _makeTanhCurve(amount) {
        const n = 4096;
        const curve = new Float32Array(n);
        for (let i = 0; i < n; i++) {
            const x = (i / (n - 1)) * 2 - 1;
            curve[i] = Math.tanh(x * amount);
        }
        return curve;
    }

    _makeImpulseResponse(duration, decay) {
        const rate = this.ctx.sampleRate;
        const len = Math.floor(rate * duration);
        const buf = this.ctx.createBuffer(2, len, rate);
        for (let c = 0; c < 2; c++) {
            const d = buf.getChannelData(c);
            for (let i = 0; i < len; i++) {
                const t = i / rate;
                const env = Math.exp(-t * decay);
                d[i] = (Math.random() * 2 - 1) * env;
            }
        }
        return buf;
    }

    // ============================================================
    // (2) Setters
    // ============================================================
    setEQ(values) {
        if (!this.nodes.eqFilters) return;
        values.forEach((v, i) => {
            this.state.eq[i] = v;
            if (this.nodes.eqFilters[i]) this.nodes.eqFilters[i].gain.value = v;
        });
        this._fireStateChange();
    }

    setVolumeEnhance(v) {
        this.state.volumeEnhance = Math.max(0, Math.min(1, v));
        this._applyVolume();
    }

    setBoost(level) {
        this.state.boostLevel = level;
        this._applyVolume();
    }

    setBoostActive(active) {
        this.state.boostActive = active;
        this.state.boostLevel = active ? 1.8 : 1.0;
        this._applyVolume();
    }

    _applyVolume() {
        if (this.nodes.inputGain) {
            this.nodes.inputGain.gain.value = this.state.volumeEnhance * this.state.boostLevel;
        }
        this._fireStateChange();
    }

    enableWidener(enabled) {
        this.state.widenerEnabled = enabled;
        this._applyWidener();
    }

    setWidenerWidth(value) {
        this.state.widenerValue = Math.max(0, Math.min(2, value));
        this._applyWidener();
    }

    _applyWidener() {
        if (!this.nodes.widToL || !this.nodes.widToR) return;
        const w = this.state.widenerEnabled ? this.state.widenerValue : 1;
        this.nodes.widToL.gain.value = w;
        this.nodes.widToR.gain.value = -w;
        this._fireStateChange();
    }

    enableBalance(enabled) {
        this.state.balanceEnabled = enabled;
        this._applyBalance();
    }

    setBalance(leftTrim, rightTrim, balanceValue, swapped) {
        this.state.balanceLeftTrim = leftTrim / 100;
        this.state.balanceRightTrim = rightTrim / 100;
        this.state.balanceValue = balanceValue;
        this.state.balanceSwapped = swapped;
        this._applyBalance();
    }

    _applyBalance() {
        const n = this.nodes;
        if (!n.balLfromL) return;
        const now = this.ctx.currentTime;

        if (!this.state.balanceEnabled) {
            n.balLfromL.gain.setTargetAtTime(1, now, 0.02);
            n.balLfromR.gain.setTargetAtTime(0, now, 0.02);
            n.balRfromL.gain.setTargetAtTime(0, now, 0.02);
            n.balRfromR.gain.setTargetAtTime(1, now, 0.02);
            return;
        }

        let balL = 1, balR = 1;
        if (this.state.balanceValue < 0) balR = 1 + this.state.balanceValue / 100;
        else if (this.state.balanceValue > 0) balL = 1 - this.state.balanceValue / 100;

        const finalL = this.state.balanceLeftTrim * Math.max(0, balL);
        const finalR = this.state.balanceRightTrim * Math.max(0, balR);

        if (this.state.balanceSwapped) {
            n.balLfromL.gain.setTargetAtTime(0, now, 0.02);
            n.balLfromR.gain.setTargetAtTime(finalL, now, 0.02);
            n.balRfromL.gain.setTargetAtTime(finalR, now, 0.02);
            n.balRfromR.gain.setTargetAtTime(0, now, 0.02);
        } else {
            n.balLfromL.gain.setTargetAtTime(finalL, now, 0.02);
            n.balLfromR.gain.setTargetAtTime(0, now, 0.02);
            n.balRfromL.gain.setTargetAtTime(0, now, 0.02);
            n.balRfromR.gain.setTargetAtTime(finalR, now, 0.02);
        }
        this._fireStateChange();
    }

    enableHaas(enabled) {
        this.state.haasEnabled = enabled;
        this._applyHaas();
    }

    setHaasState(newState) {
        Object.assign(this.state.haas, newState);
        this._applyHaas();
    }

    _applyHaas() {
        const n = this.nodes;
        if (!n.haasDryL) return;
        const now = this.ctx.currentTime;
        const t = 0.03;
        const s = this.state.haas;

        if (!this.state.haasEnabled) {
            n.haasDryL.gain.setTargetAtTime(1, now, t);
            n.haasDryR.gain.setTargetAtTime(1, now, t);
            n.haasWetL.gain.setTargetAtTime(0, now, t);
            n.haasWetR.gain.setTargetAtTime(0, now, t);
            n.haasPhaseL.gain.setTargetAtTime(1, now, t);
            n.haasPhaseR.gain.setTargetAtTime(1, now, t);
            this._fireStateChange();
            return;
        }

        n.haasDryL.gain.setTargetAtTime(s.dryL, now, t);
        n.haasDryR.gain.setTargetAtTime(s.dryR, now, t);
        n.haasWetL.gain.setTargetAtTime(s.wetL, now, t);
        n.haasWetR.gain.setTargetAtTime(s.wetR, now, t);
        n.haasDelayL.delayTime.setTargetAtTime(s.delayL / 1000, now, t);
        n.haasDelayR.delayTime.setTargetAtTime(s.delayR / 1000, now, t);
        n.haasLPFL.frequency.setTargetAtTime(s.lpf, now, t);
        n.haasLPFR.frequency.setTargetAtTime(s.lpf, now, t);
        n.haasPhaseL.gain.setTargetAtTime(s.invertL ? -1 : 1, now, t);
        n.haasPhaseR.gain.setTargetAtTime(s.invertR ? -1 : 1, now, t);
        this._fireStateChange();
    }

    applyHaasPreset(name) {
        const presets = {
            haasR: { delayL: 0, delayR: 18, dryL: 1.0, dryR: 0.0, wetL: 0.0, wetR: 1.0, invertL: false, invertR: false },
            haasL: { delayL: 18, delayR: 0, dryL: 0.0, dryR: 1.0, wetL: 1.0, wetR: 0.0, invertL: false, invertR: false },
            sym:   { delayL: 8, delayR: 14, dryL: 0.7, dryR: 0.7, wetL: 0.5, wetR: 0.5, invertL: false, invertR: false }
        };
        if (presets[name]) {
            Object.assign(this.state.haas, presets[name]);
            this._applyHaas();
        }
    }

    setPsychoBass(amount) {
        this.state.psychoBassAmount = Math.max(0, Math.min(1, amount));
        const n = this.nodes;
        if (!n.pbHarmGain) return;
        try { n.pbHarmGain.disconnect(); } catch (_) {}
        if (this.state.psychoBassAmount > 0) {
            n.pbHarmGain.gain.setTargetAtTime(0.9 * this.state.psychoBassAmount, this.ctx.currentTime, 0.05);
            n.pbHarmGain.connect(n.pbOutput);
        }
        this._fireStateChange();
    }

    setPsychoBassCrossover(hz) {
        this.state.psychoBassCrossover = Math.max(60, Math.min(200, hz));
        if (this.nodes.pbLowpass) {
            this.nodes.pbLowpass.frequency.setTargetAtTime(this.state.psychoBassCrossover, this.ctx.currentTime, 0.05);
        }
        this._fireStateChange();
    }

    setCrossfeed(amount) {
        this.state.crossfeedAmount = Math.max(0, Math.min(1, amount));
        const g = 0.35 * this.state.crossfeedAmount;
        if (this.nodes.cfGainL && this.nodes.cfGainR) {
            this.nodes.cfGainL.gain.setTargetAtTime(g, this.ctx.currentTime, 0.05);
            this.nodes.cfGainR.gain.setTargetAtTime(g, this.ctx.currentTime, 0.05);
        }
        this._fireStateChange();
    }

    setReverb(amount) {
        this.state.reverb = Math.max(0, Math.min(1, amount));
        if (this.nodes.wetGain && this.nodes.dryGain) {
            this.nodes.wetGain.gain.value = 1.2 * this.state.reverb;
            this.nodes.dryGain.gain.value = 0.8;
        }
        this._fireStateChange();
    }

    setNormalization(enabled) {
        this.state.normEnabled = enabled;
        if (!this.nodes.normGain || !this.ctx) return;
        if (!enabled) {
            this.state.normGain = 1;
            this.nodes.normGain.gain.setTargetAtTime(1, this.ctx.currentTime, 0.1);
        } else {
            this.nodes.normGain.gain.setTargetAtTime(this.state.normGain, this.ctx.currentTime, 0.1);
        }
        this._fireStateChange();
    }

    setLimiterMode(mode) {
        if (!SilverAudioEngine.LIMITER_MODES[mode]) mode = 'safe';
        this.state.limiterMode = mode;
        this._applyLimiterConfig(mode);
        this._fireStateChange();
    }

    _applyLimiterConfig(mode) {
        const n = this.nodes;
        if (!n.limiter || !n.normGain || !n.analyser) return;
        const info = SilverAudioEngine.LIMITER_MODES[mode];
        const now = this.ctx.currentTime;

        try { n.normGain.disconnect(); } catch (_) {}
        try { n.limiter.disconnect(); } catch (_) {}

        if (info.bypass) {
            n.normGain.connect(n.analyser);
        } else {
            const cfg = info.config;
            n.limiter.threshold.setTargetAtTime(cfg.threshold, now, 0.05);
            n.limiter.knee.setTargetAtTime(cfg.knee, now, 0.05);
            n.limiter.ratio.setTargetAtTime(cfg.ratio, now, 0.05);
            n.limiter.attack.setTargetAtTime(cfg.attack, now, 0.05);
            n.limiter.release.setTargetAtTime(cfg.release, now, 0.05);
            n.normGain.connect(n.limiter);
            n.limiter.connect(n.analyser);
        }
    }

    cycleLimiterMode() {
        const order = SilverAudioEngine.LIMITER_ORDER;
        const idx = order.indexOf(this.state.limiterMode);
        const next = order[(idx + 1) % order.length];
        this.setLimiterMode(next);
        return next;
    }

    setPlaybackRate(rate, audioElement) {
        this.state.playbackRate = rate;
        if (audioElement) audioElement.playbackRate = rate;
    }

    // ============================================================
    // (3) تحميل الصوت + Normalization
    // ============================================================
    async loadAudioBuffer(url) {
        try {
            const res = await fetch(url);
            const arrayBuffer = await res.arrayBuffer();
            const decodeCtx = this.ctx || new OfflineAudioContext(1, 1, 44100);
            const buffer = await decodeCtx.decodeAudioData(arrayBuffer.slice(0));

            const normGain = this._computeNormGain(buffer);
            this.songNormCache.set(url, normGain);

            if (this.state.normEnabled && this.nodes.normGain && this.ctx) {
                this.state.normGain = normGain;
                this.nodes.normGain.gain.setTargetAtTime(normGain, this.ctx.currentTime, 0.1);
            }

            return { buffer, normGain };
        } catch (err) {
            console.warn('تعذر تحميل الموجة:', err);
            return null;
        }
    }

    _computeNormGain(audioBuffer) {
        const S = SilverAudioEngine;
        try {
            const data = audioBuffer.getChannelData(0);
            const sampleRate = audioBuffer.sampleRate;
            const winSize = Math.max(1, Math.floor(sampleRate * 0.4));
            let sumSq = 0, count = 0;
            const totalWins = Math.floor(data.length / winSize);
            const stride = Math.max(1, Math.floor(totalWins / 200));

            for (let w = 0; w < totalWins; w += stride) {
                const start = w * winSize;
                let s = 0;
                for (let j = 0; j < winSize; j++) {
                    const v = data[start + j];
                    s += v * v;
                }
                const rms = Math.sqrt(s / winSize);
                if (rms > 0.0005) { sumSq += rms * rms; count++; }
            }
            const avgRms = count > 0 ? Math.sqrt(sumSq / count) : 0.001;
            const gain = S.NORM_TARGET_RMS / avgRms;
            return Math.max(S.NORM_MIN_GAIN, Math.min(S.NORM_MAX_GAIN, gain));
        } catch (_) {
            return 1;
        }
    }

    applyNormForSong(src) {
        if (!this.nodes.normGain || !this.ctx) return this.state.normGain;
        const now = this.ctx.currentTime;

        if (!this.state.normEnabled) {
            this.state.normGain = 1;
            this.nodes.normGain.gain.setTargetAtTime(1, now, 0.1);
            return 1;
        }

        if (src && this.songNormCache.has(src)) {
            const gain = this.songNormCache.get(src);
            this.state.normGain = gain;
            this.nodes.normGain.gain.setTargetAtTime(gain, now, 0.1);
            return gain;
        }

        this.state.normGain = 1;
        this.nodes.normGain.gain.setTargetAtTime(1, now, 0.1);
        return 1;
    }

    getCachedNormGain(src) {
        return src ? (this.songNormCache.get(src) ?? null) : null;
    }

    extractWaveformPeaks(audioBuffer, points = 200) {
        const data = audioBuffer.getChannelData(0);
        const step = Math.max(1, Math.floor(data.length / points));
        const peaks = new Array(points);
        for (let i = 0; i < points; i++) {
            let max = 0;
            const start = i * step;
            const end = Math.min(start + step, data.length);
            for (let j = start; j < end; j++) {
                const v = Math.abs(data[j]);
                if (v > max) max = v;
            }
            peaks[i] = max;
        }
        const gMax = Math.max(0.001, ...peaks);
        return peaks.map(p => p / gMax);
    }

    // ============================================================
    // (4) Analysis & Test
    // ============================================================
    getAnalyser() { return this.nodes.analyser; }

    getFrequencyData() {
        if (!this.nodes.analyser) return null;
        const arr = new Uint8Array(this.nodes.analyser.frequencyBinCount);
        this.nodes.analyser.getByteFrequencyData(arr);
        return arr;
    }

    playBalanceTestTone(side) {
        if (!this.ctx || !this.nodes.balSplitter) return false;
        if (this.ctx.state === 'suspended') this.ctx.resume().catch(() => {});

        const osc = this.ctx.createOscillator();
        const env = this.ctx.createGain();
        const mrg = this.ctx.createChannelMerger(2);
        const now = this.ctx.currentTime;

        osc.type = 'sine';
        osc.frequency.value = 660;
        env.gain.setValueAtTime(0.0001, now);
        env.gain.linearRampToValueAtTime(0.35, now + 0.04);
        env.gain.setValueAtTime(0.35, now + 0.38);
        env.gain.linearRampToValueAtTime(0.0001, now + 0.50);

        if (side === 'left') env.connect(mrg, 0, 0);
        else env.connect(mrg, 0, 1);

        mrg.connect(this.nodes.balSplitter);
        osc.connect(env);
        osc.start(now);
        osc.stop(now + 0.55);
        osc.onended = () => {
            try { env.disconnect(); mrg.disconnect(); } catch (_) {}
        };
        return true;
    }

    // ============================================================
    // (5) Serialization
    // ============================================================
    serialize() {
        return {
            eq: [...this.state.eq],
            volumeEnhance: this.state.volumeEnhance,
            boostLevel: this.state.boostLevel,
            boostActive: this.state.boostActive,
            reverb: this.state.reverb,
            playbackRate: this.state.playbackRate,
            widenerEnabled: this.state.widenerEnabled,
            widenerValue: this.state.widenerValue,
            balanceEnabled: this.state.balanceEnabled,
            balanceValue: this.state.balanceValue,
            balanceLeftTrim: this.state.balanceLeftTrim,
            balanceRightTrim: this.state.balanceRightTrim,
            balanceSwapped: this.state.balanceSwapped,
            haasEnabled: this.state.haasEnabled,
            haas: { ...this.state.haas },
            normEnabled: this.state.normEnabled,
            psychoBassAmount: this.state.psychoBassAmount,
            psychoBassCrossover: this.state.psychoBassCrossover,
            crossfeedAmount: this.state.crossfeedAmount,
            limiterMode: this.state.limiterMode
        };
    }

    deserialize(data) {
        if (!data) return;
        const s = data;

        if (Array.isArray(s.eq) && s.eq.length === SilverAudioEngine.GRAPHIC_EQ_BANDS) {
            this.state.eq = [...s.eq];
        }
        if (typeof s.volumeEnhance === 'number') this.state.volumeEnhance = s.volumeEnhance;
        if (typeof s.boostLevel === 'number') this.state.boostLevel = s.boostLevel;
        if (typeof s.boostActive === 'boolean') this.state.boostActive = s.boostActive;
        if (typeof s.reverb === 'number') this.state.reverb = s.reverb;
        if (typeof s.playbackRate === 'number') this.state.playbackRate = s.playbackRate;
        if (typeof s.widenerEnabled === 'boolean') this.state.widenerEnabled = s.widenerEnabled;
        if (typeof s.widenerValue === 'number') this.state.widenerValue = s.widenerValue;
        if (typeof s.balanceEnabled === 'boolean') this.state.balanceEnabled = s.balanceEnabled;
        if (typeof s.balanceValue === 'number') this.state.balanceValue = s.balanceValue;
        if (typeof s.balanceLeftTrim === 'number') this.state.balanceLeftTrim = s.balanceLeftTrim;
        if (typeof s.balanceRightTrim === 'number') this.state.balanceRightTrim = s.balanceRightTrim;
        if (typeof s.balanceSwapped === 'boolean') this.state.balanceSwapped = s.balanceSwapped;
        if (typeof s.haasEnabled === 'boolean') this.state.haasEnabled = s.haasEnabled;
        if (s.haas && typeof s.haas === 'object') Object.assign(this.state.haas, s.haas);
        if (typeof s.normEnabled === 'boolean') this.state.normEnabled = s.normEnabled;
        if (typeof s.psychoBassAmount === 'number') this.state.psychoBassAmount = s.psychoBassAmount;
        if (typeof s.psychoBassCrossover === 'number') this.state.psychoBassCrossover = s.psychoBassCrossover;
        if (typeof s.crossfeedAmount === 'number') this.state.crossfeedAmount = s.crossfeedAmount;
        if (typeof s.limiterMode === 'string' && SilverAudioEngine.LIMITER_MODES[s.limiterMode]) {
            this.state.limiterMode = s.limiterMode;
        }
    }

    _applyAllState() {
        this.setEQ(this.state.eq);
        this._applyVolume();
        this.setReverb(this.state.reverb);
        this._applyWidener();
        this._applyBalance();
        this._applyHaas();
        this.setNormalization(this.state.normEnabled);
        this.setPsychoBass(this.state.psychoBassAmount);
        this.setPsychoBassCrossover(this.state.psychoBassCrossover);
        this.setCrossfeed(this.state.crossfeedAmount);
        this.setLimiterMode(this.state.limiterMode);
    }

    // ============================================================
    // (6) Getters & Callbacks
    // ============================================================
    getState() { return JSON.parse(JSON.stringify(this.state)); }
    getEQValues() { return [...this.state.eq]; }
    getHaasState() { return { ...this.state.haas }; }
    getLimiterMode() { return this.state.limiterMode; }
    getEQFreqs() { return SilverAudioEngine.EQ_FREQS; }
    getLimiterInfo() { return SilverAudioEngine.LIMITER_MODES; }
    getLimiterOrder() { return SilverAudioEngine.LIMITER_ORDER; }
    getEQConstants() {
        return {
            min: SilverAudioEngine.EQ_MIN_DB,
            max: SilverAudioEngine.EQ_MAX_DB,
            bands: SilverAudioEngine.GRAPHIC_EQ_BANDS
        };
    }

    onStateChange(cb) { this._onStateChange = cb; }
    _fireStateChange() {
        if (this._onStateChange) this._onStateChange();
    }
}

window.SilverAudioEngine = SilverAudioEngine;
