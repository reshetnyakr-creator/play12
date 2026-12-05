/* Play12 Playback UX v0.3. AudioContext.currentTime is the only running clock. */
(function (global) {
  "use strict";

  const DYNAMIC_GAIN = { pp: .5, p: .6, mp: .7, mf: .8, f: .9, ff: 1 };
  const METRONOME_GAIN = [0, .12, .25, .45, .75, 1.15, 1.65];
  const LOOP_EMPTY_ROUNDS = 2;
  const PRACTICE_TIMING = Object.freeze({ earlyToleranceMs:150, lateToleranceMs:200, perfectEarlyMs:-50, perfectLateMs:80 });
  const CHORD_WINDOW_MS = 150;
  const EPSILON = 1e-7;
  const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
  const practiceScheduleEnd = (normalHorizon, expectedStart) =>
    Number.isFinite(expectedStart) ? Math.min(normalHorizon, expectedStart - EPSILON) : normalHorizon;
  const findPracticeEvent = (events, position, loop = null) => events.find(expected =>
    !expected.completed &&
    expected.start >= position - EPSILON &&
    (!loop || (expected.start >= loop.start - EPSILON && expected.start < loop.end - EPSILON))
  ) || null;
  const classifyPracticeTiming = deltaMs => {
    if (deltaMs < -PRACTICE_TIMING.earlyToleranceMs) return "too_early";
    if (deltaMs < PRACTICE_TIMING.perfectEarlyMs) return "early_ok";
    if (deltaMs <= PRACTICE_TIMING.perfectLateMs) return "perfect";
    if (deltaMs <= PRACTICE_TIMING.lateToleranceMs) return "late_ok";
    return "too_late_waited";
  };
  // Retry the same unresolved musical moment on subsequent quarter-note beats.
  const practiceBeatWindow = (expectedTime, now, bpm) => {
    const interval = 60 / bpm;
    const nearest = Math.max(0, Math.round((now - expectedTime) / interval));
    const candidates = [nearest, nearest - 1, nearest + 1].filter(attempt => attempt >= 0).map(attempt => {
      const when = expectedTime + attempt * interval;
      const deltaMs = (now - when) * 1000;
      return {when, attempt, deltaMs, accepted: deltaMs >= -PRACTICE_TIMING.earlyToleranceMs - EPSILON && deltaMs <= PRACTICE_TIMING.lateToleranceMs + EPSILON};
    });
    return candidates.find(window => window.accepted) || candidates[0];
  };
  const preCountPlan = (round, position) => {
    const offset = Math.max(0, position - (round.measureStart ?? round.start))+(round.metricPhase??0);
    const strongStart = !round.implicit && offset < EPSILON;
    const measures = strongStart ? 2 : 1;
    const quarters = measures * (round.nominalMeasureQuarters??round.measureQuarters) + offset;
    const pulse=round.metricBeats?round.pulseQ:round.beatQuarters;
    return {measures, quarters, beats:pulse?Math.ceil(quarters/pulse-EPSILON):0, pickup: !!round.implicit || offset > EPSILON};
  };
  const effectiveMidiPitch = (sourceMidiPitch, referenceZeroNote, runtimeZeroNote) =>
    sourceMidiPitch + runtimeZeroNote - referenceZeroNote;

  const bpmMaximum = global.__PLAY12_MAIN__ ? 240 : 300;

  class PlaybackClock {
    constructor(audioContext, bpm, position = 0, tempoMap = null, originalBpm = bpm, pulseUnit = null) {
      this.context = audioContext;
      this.bpm = bpm;
      this.anchorQuarter = position;
      this.anchorAudioTime = audioContext.currentTime;
      this.running = false;
      this.ceiling = Infinity;
      this.originalBpm = originalBpm;
      this.pulseUnit = pulseUnit;
      this.sourceTempo = [];
      this.tempo = [];
      for (const entry of tempoMap || []) {
        if (!Number.isFinite(entry.at) || !(entry.bpm>0)) continue;
        const previous = this.sourceTempo.at(-1);
        if (previous && entry.at<=previous.at) continue;
        this.sourceTempo.push({at:entry.at,bpm:entry.bpm});
      }
      this.setTempoMap(bpm,bpm === originalBpm);
    }
    setTempoMap(bpm, original) {
      const offset=original?0:bpm-this.originalBpm;
      const unit = this.pulseUnit ?? 1;
      this.tempo=[];
      for(const entry of this.sourceTempo){
        const previous=this.tempo.at(-1);
        const mappedBpm = entry.bpm + offset;
        const effectiveBpm = global.__PLAY12_MAIN__ ? clamp(mappedBpm, 20 * unit, bpmMaximum * unit) :
          original && this.pulseUnit != null ? entry.bpm : Math.max(20 * unit, mappedBpm);
        this.tempo.push({at:entry.at,bpm:effectiveBpm,
          seconds:previous?previous.seconds+(entry.at-previous.at)*60/previous.bpm:0});
      }
    }
    originalBpmAt(quarter) {
      return this.sourceTempo[this.tempoIndex(quarter,'at')]?.bpm ?? this.originalBpm;
    }
    tempoOffset() { return this.originalTempoSelected ? 0 : this.bpm-this.originalBpm; }
    effectiveBpmAt(quarter) {
      return this.tempo[this.tempoIndex(quarter,'at')]?.bpm ?? (this.originalTempoSelected?Math.max(20,this.originalBpm):this.bpm);
    }
    tempoIndex(point, field) {
      let lo=0, hi=this.tempo.length;
      while(lo<hi){
        const mid=(lo+hi)>>>1;
        if(this.tempo[mid][field]<=point)lo=mid+1;
        else hi=mid;
      }
      return Math.max(0,lo-1);
    }
    scoreSeconds(quarter) {
      const entry=this.tempo[this.tempoIndex(quarter,'at')];
      return entry.seconds+(quarter-entry.at)*60/entry.bpm;
    }
    secondsBetween(start,end) {
      return this.tempo.length ?
        (this.scoreSeconds(end)-this.scoreSeconds(start)) :
        (end-start)*60/this.effectiveBpmAt(start);
    }
    advanceBySeconds(start,seconds) {
      if(!this.tempo.length)return start+seconds*this.effectiveBpmAt(start)/60;
      const at=this.scoreSeconds(start)+seconds;
      const entry=this.tempo[this.tempoIndex(at,'seconds')];
      return entry.at+(at-entry.seconds)*entry.bpm/60;
    }
    get position() {
      if (!this.running) return this.anchorQuarter;
      return Math.min(this.ceiling, Math.max(this.anchorQuarter, this.advanceBySeconds(this.anchorQuarter,this.context.currentTime-this.anchorAudioTime)));
    }
    start(position = this.anchorQuarter, audioTime = this.context.currentTime) {
      this.anchorQuarter = position;
      this.anchorAudioTime = audioTime;
      this.running = true;
    }
    pause(position = this.position) {
      this.anchorQuarter = position;
      this.anchorAudioTime = this.context.currentTime;
      this.running = false;
    }
    seek(position) {
      const wasRunning = this.running;
      this.anchorQuarter = position;
      this.anchorAudioTime = this.context.currentTime;
      this.running = wasRunning;
    }
    setBpm(bpm, original = false) {
      const now = this.position;
      const scheduledAnchor=this.running&&this.anchorAudioTime>this.context.currentTime;
      this.bpm = bpm;
      this.originalTempoSelected=original;
      this.setTempoMap(bpm,original);
      this.anchorQuarter = now;
      if(!scheduledAnchor)this.anchorAudioTime = this.context.currentTime;
    }
    quarterToAudioTime(quarter) {
      return this.anchorAudioTime + this.secondsBetween(this.anchorQuarter,quarter);
    }
    setCeiling(quarter = Infinity) {
      this.ceiling = quarter;
    }
  }

  class WebAudioEngine {
    constructor(context, stage) {
      this.context = context;
      this.stage = stage;
      this.sources = new Set();
      // Transport resets own scheduled audio, while MIDI releases own their live voices.
      this.midiSources = new WeakSet();
      this.voices = new Map();
      this.noteKeys = new Set();
      this.beatKeys = new Set();
      this.pendingBeatVisuals = [];
      this.master = context.createGain();
      this.master.gain.value = .18;
      this.master.connect(context.destination);
      this.robotGain = context.createGain();
      this.robotGain.connect(this.master);
      this.metronomeGain = context.createGain();
      this.metronomeGain.gain.value = METRONOME_GAIN[4] * 2;
      this.metronomeGain.connect(this.master);
    }
    track(source) {
      this.sources.add(source);
      source.addEventListener("ended", () => this.sources.delete(source), { once: true });
    }
    stopAll(at = this.context.currentTime, preserveRobot = false, preserveMusical = false) {
      const retainedSources = new Set();
      for (const [key, voice] of this.voices) {
        if ((preserveRobot && key.startsWith("robot:")) || (preserveMusical && voice.startedAt <= at && voice.endsAt > at)) voice.oscillators.forEach(source => retainedSources.add(source));
      }
      for (const source of this.sources) {
        if (this.midiSources.has(source) || retainedSources.has(source)) continue;
        try { source.stop(at); } catch (_) {}
        this.sources.delete(source);
      }
      for (const [key, voice] of this.voices) if (!voice.oscillators.some(source => this.midiSources.has(source) || retainedSources.has(source))) this.voices.delete(key);
      this.noteKeys.clear();
      this.beatKeys.clear();
      this.pendingBeatVisuals.length = 0;
      this.stage.dataset.activeAudioSources = String(this.sources.size);
    }
    scheduleStopAt(at) {
      for (const source of this.sources) {
        if (this.midiSources.has(source)) continue;
        try { source.stop(at); } catch (_) {}
      }
      this.stage.dataset.scheduledStopAudioTime = String(at);
    }
    scheduleNote(event, when, durationQuarters, bpm, physicalSeconds = null) {
      const key = `${event.id}@${event.start}`;
      if (this.noteKeys.has(key)) return;
      this.noteKeys.add(key);
      const seconds = physicalSeconds ?? durationQuarters * 60 / bpm;
      const duration = event.arpeggio ? seconds : Math.max(.035, seconds);
      this.noteOn(key, event.midi, event.dynamic, when, when + duration);
      this.noteOff(key, when + duration, true, true);
      this.stage.dataset.lastScheduledNote = event.id;
      this.stage.dataset.lastScheduledNoteAudioTime = String(when);
      this.stage.dataset.activeAudioSources = String(this.sources.size);
    }
    noteOn(key, midi, dynamic = "mf", when = this.context.currentTime, decayAt = null, output = this.master, liveMidi = false) {
      if (this.voices.has(key)) this.noteOff(key, when);
      const gain = this.context.createGain();
      const level = DYNAMIC_GAIN[dynamic] || .8;
      gain.gain.setValueAtTime(.0001, when);
      gain.gain.exponentialRampToValueAtTime(.34 * level, when + (decayAt == null ? .012 : Math.min(.012,(decayAt-when)/2)));
      if (decayAt != null) gain.gain.exponentialRampToValueAtTime(.0001, decayAt);
      gain.connect(output);
      const oscillators = [];
      for (const [type, ratio, amount] of [["triangle", 1, 1], ["sine", 2, .16]]) {
        const oscillator = this.context.createOscillator();
        const partial = this.context.createGain();
        oscillator.type = type;
        oscillator.frequency.value = 440 * Math.pow(2, (midi - 69) / 12) * ratio;
        partial.gain.value = amount;
        oscillator.connect(partial).connect(gain);
        oscillator.start(when);
        this.track(oscillator);
        if (liveMidi) this.midiSources.add(oscillator);
        oscillators.push(oscillator);
      }
      this.voices.set(key, { gain, oscillators, startedAt: when, endsAt: decayAt });
      this.stage.dataset.activeAudioSources = String(this.sources.size);
    }
    noteOff(key, when = this.context.currentTime, preserveScheduledEnvelope = false, retainUntilEnd = false) {
      const voice = this.voices.get(key);
      if (!voice) return;
      const releaseEnd = when + (preserveScheduledEnvelope ? .025 : .035);
      if (!preserveScheduledEnvelope) {
        voice.gain.gain.cancelScheduledValues(when);
        voice.gain.gain.setValueAtTime(Math.max(.0001, voice.gain.gain.value), when);
        voice.gain.gain.exponentialRampToValueAtTime(.0001, releaseEnd);
      }
      for (const oscillator of voice.oscillators) { try { oscillator.stop(releaseEnd); } catch (_) {} }
      if (retainUntilEnd && !voice.endTracked) {
        voice.endTracked = true;
        voice.oscillators[0].addEventListener("ended", () => {
          if (this.voices.get(key) === voice) this.voices.delete(key);
        }, { once: true });
      } else if (!retainUntilEnd) this.voices.delete(key);
    }
    scheduleClick(key, when, accent) {
      if (this.beatKeys.has(key)) return;
      this.beatKeys.add(key);
      const oscillator = this.context.createOscillator();
      const gain = this.context.createGain();
      oscillator.type = "sine";
      oscillator.frequency.value = accent ? 1320 : 920;
      gain.gain.setValueAtTime(accent ? .34 : .19, when);
      gain.gain.exponentialRampToValueAtTime(.0001, when + .045);
      oscillator.connect(gain).connect(this.metronomeGain);
      oscillator.start(when);
      oscillator.stop(when + .05);
      this.track(oscillator);
      this.pendingBeatVisuals.push({ key, when, accent });
      this.pendingBeatVisuals.sort((a, b) => a.when - b.when);
      this.stage.dataset.lastScheduledBeat = key;
      this.stage.dataset.lastScheduledBeatAudioTime = String(when);
    }
    flushBeatVisuals(now, callback) {
      while (this.pendingBeatVisuals.length && this.pendingBeatVisuals[0].when <= now + .008) {
        callback(this.pendingBeatVisuals.shift());
      }
    }
    setMetronomeLevel(level) {
      const safeLevel = clamp(Math.round(Number(level) || 0), 0, 6);
      this.metronomeGain.gain.setValueAtTime(METRONOME_GAIN[safeLevel] * 2, this.context.currentTime);
      this.stage.dataset.metronomeVolume = String(safeLevel);
    }
  }

  class Controller {
    constructor(options) {
      Object.assign(this, options);
      if (!Number.isInteger(options.referenceZeroNote) || !Number.isInteger(options.runtimeZeroNote)) {
        throw new Error("Playback requires integer referenceZeroNote and runtimeZeroNote");
      }
      this.referenceZeroNote = options.referenceZeroNote;
      this.runtimeZeroNote = options.runtimeZeroNote;
      this.transposeDelta = this.runtimeZeroNote - this.referenceZeroNote;
      const AudioContext = global.AudioContext || global.webkitAudioContext;
      this.audioContext = new AudioContext();
      this.metricEnabled=options.rounds.some(r=>r.metricBeats);
      this.metricBeats=this.metricEnabled?options.rounds.flatMap(r=>r.metricBeats??[]):[];
      const pulseUnits=new Set(options.rounds.map(r=>r.pulseQ??null));
      this.tempoDisplayUnit=this.metricEnabled&&pulseUnits.size===1?(options.rounds[0].pulseQ??1):1;
      this.tempoDisplayName=this.metricEnabled&&(pulseUnits.size!==1||pulseUnits.has(null))?'QPM':'BPM';
      const initialBpm = global.__PLAY12_MAIN__
        ? clamp(options.originalTempo, 20 * this.tempoDisplayUnit, bpmMaximum * this.tempoDisplayUnit)
        : options.initialBpm;
      this.clock = new PlaybackClock(this.audioContext, initialBpm, 0, options.tempoMap, options.originalTempo,this.metricEnabled?this.tempoDisplayUnit:null);
      if(options.useOriginalTempo)this.clock.setBpm(initialBpm,true);
      this.fermataHolds=options.fermataHolds??[];
      this.scoreBeatPositions=this.fermataHolds.length ? options.rounds.flatMap(r=>r.beatsAt??[]) : [];
      this.audio = new WebAudioEngine(this.audioContext, this.stage);
      this.audio.setMetronomeLevel(this.metronomeVolumeInput?.value ?? 4);
      if (this.metronomeButton) {
        // Separate sources, same AudioContext and BPM: musical transport can wait/stop independently.
        this.metronomeAudio = new WebAudioEngine(this.audioContext, this.stage);
        this.metronomeBeatCounter = 0;
        this.syncTempoControls();
        this.setMetronome(this.metronomeInput.checked, false);
      }
      this.inputNotes = new Map();
      this.noteListeners = new Set();
      this.stateListeners = new Set();
      this.audioResumePromise = Promise.resolve();
      if (this.pianoView) this.pianoView.mount.addEventListener("pointerup", () => {
        this.unlockAudio();
      }, { capture: true });
      if (this.pianoView) this.pianoView.setVirtualNoteHandlers({
        noteOn: (midi, pointerId) => this.handleNoteOn(midi, 100, "mouse", pointerId),
        noteOff: (midi, pointerId) => this.handleNoteOff(midi, "mouse", pointerId)
      });
      this.preRollPrep = null;
      this.countIn = null;
      this.pauseTarget = null;
      this.loopGap = null;
      this.lastPulseIndex = null;
      this.loopWrapCount = 0;
      this.emptySignature = this.emptyMain ? {beatQuarters:1, beats:4, measureQuarters:4} : null;
      const signature = this.rounds[0] ?? this.emptySignature;
      this.beatQuarters = signature.beatQuarters;
      this.beatsPerMeasure = signature.beats;
      this.measureQuarters = signature.measureQuarters;
      this.lastPlaybackPosition = null;
      this.robotEvents = new Map();
      this.practiceSettings = { practiceLeftHandEnabled: true, practiceRightHandEnabled: true, oneSkillMode: false, activeSkillId: null };
      this.practicePaused = true;
      this.practiceEvents = [];
      this.completedEmptyPracticeRounds = new Set();
      this.practiceTimingStrict = true;
      this.expectedPracticeEvent = null;
      this.waitingForInput = null;
      this.playline.addEventListener("play12:modulemove", () => this.syncDraggedPlayMode());
      this.bindControls();
      this.replaceSvg(this.svg);
      this.coreResizeObserver = new ResizeObserver(() => {
        cancelAnimationFrame(this.coreResizeFrame);
        this.coreResizeFrame = requestAnimationFrame(() => this.layoutCoreGeometry());
      });
      this.coreResizeObserver.observe(this.stage);
      if (this.pianoView?.mount) this.coreResizeObserver.observe(this.pianoView.mount);
      this.paint(0);
      this.updateControls();
      this.frame = requestAnimationFrame(() => this.tick());
    }
    unlockAudio() {
      if (this.audioContext.state === "running") return Promise.resolve(true);
      // Touch activation may arrive on release, after note-on already requested resume.
      this.audioResumePromise = this.audioContext.resume().then(() => {
        const running = this.audioContext.state === "running";
        if (running) delete this.stage.dataset.audioResumeError;
        return running;
      }, error => {
        this.stage.dataset.audioResumeError = error.message;
        return false;
      });
      return this.audioResumePromise;
    }
    handleNoteOn(midiNote, velocity = 100, source = "mouse", token = midiNote) {
      const key = `${source}:${token}`;
      this.handleNoteOff(midiNote, source, token);
      const intent = { midi: midiNote, velocity, source, started: false, released: false };
      this.inputNotes.set(key, intent);
      for (const listener of this.noteListeners) listener({ type: "note-on", midiNote, velocity, source });
      if (source === "mouse" || source === "midi") this.acceptPracticeInput(midiNote);
      this.syncInputVisual(source);
      const start = async () => {
        if (!await this.unlockAudio()) {
          if (this.inputNotes.get(key) === intent) {
            this.inputNotes.delete(key);
            this.syncInputVisual(source);
          }
          return;
        }
        if (this.inputNotes.get(key) !== intent) return;
        this.audio.noteOn(key, midiNote, "mf", this.audioContext.currentTime, null, undefined, source === "midi");
        intent.started = true;
        this.stage.dataset.lastInputNoteOn = `${source}:${midiNote}:${velocity}`;
        if (intent.released) {
          this.audio.noteOff(key, this.audioContext.currentTime + .06);
          this.inputNotes.delete(key);
        }
      };
      start().catch(error => {
        this.stage.dataset.inputAudioError = error.message;
        console.error(`${source} piano note-on failed`, error);
      });
    }
    handleNoteOff(midiNote, source = "mouse", token = midiNote) {
      const key = `${source}:${token}`;
      const intent = this.inputNotes.get(key);
      if (!intent) return;
      intent.released = true;
      if (intent.started) {
        this.audio.noteOff(key, this.audioContext.currentTime);
        this.inputNotes.delete(key);
      }
      this.syncInputVisual(source);
      this.stage.dataset.lastInputNoteOff = `${source}:${midiNote}`;
    }
    addNoteListener(listener) {
      this.noteListeners.add(listener);
      return () => this.noteListeners.delete(listener);
    }
    snapshot() {
      const position = this.clock.position;
      return {
        state: this.stage.dataset.state || "paused",
        position,
        bpm: this.clock.bpm,
        running: this.clock.running,
        ended: position >= this.totalQuarters - EPSILON && !this.clock.running
      };
    }
    addStateListener(listener) {
      this.stateListeners.add(listener);
      listener(this.snapshot());
      return () => this.stateListeners.delete(listener);
    }
    emitState() {
      const snapshot = this.snapshot();
      for (const listener of this.stateListeners) listener(snapshot);
    }
    setRuntimeZeroNote(midiNote) {
      if (!Number.isInteger(midiNote)) throw new Error(`Invalid runtime zero MIDI note: ${midiNote}`);
      if (midiNote === this.runtimeZeroNote) return;
      this.resetRobotNotes();
      this.runtimeZeroNote = midiNote;
      this.transposeDelta = this.runtimeZeroNote - this.referenceZeroNote;
      for (const event of this.events) {
        event.midi = effectiveMidiPitch(event.sourceMidi, this.referenceZeroNote, this.runtimeZeroNote);
        if (event.group) event.group.dataset.effectiveMidi = String(event.midi);
      }
      Object.assign(this.stage.dataset, {
        referenceZeroNote: String(this.referenceZeroNote),
        runtimeZeroNote: String(this.runtimeZeroNote),
        transposeDelta: String(this.transposeDelta)
      });
      if (this.practiceEnabled()) {
        for (const expected of this.practiceEvents) { expected.matchedPitches.clear(); expected.candidateStartedAt = null; expected.candidateBeatTime = null; }
        this.armPracticeGate(this.clock.position);
      }
      this.paint(this.displayPosition ?? this.clock.position);
      if (this.clock.running) {
        this.audio.stopAll();
        for (const [key, intent] of this.inputNotes) {
          if (intent.released || intent.source === "midi") continue;
          this.audio.noteOn(key, intent.midi, "mf", this.audioContext.currentTime);
          intent.started = true;
        }
        this.lastPlaybackPosition = this.clock.position - EPSILON;
        this.scheduleAhead();
      }
    }
    syncInputVisual(source) {
      if (!this.pianoView) return;
      const midis = [...this.inputNotes.values()].filter(note => note.source === source && !note.released).map(note => note.midi);
      this.pianoView.setActiveMidis(midis, source);
    }
    firstEventAt(position) {
      let low = 0, high = this.eventsByStart.length;
      while (low < high) {
        const mid = Math.floor((low + high) / 2);
        if (this.eventsByStart[mid].start < position) low = mid + 1;
        else high = mid;
      }
      return low;
    }
    replaceSvg(svg) {
      this.preCountView?.clear();
      this.preCountView = null;
      this.resetRobotNotes();
      this.svg = svg;
      this.totalQuarters = Number(svg.dataset.totalQuarters) - this.timelineOffset;
      this.stepQuarters = Number(svg.dataset.stepQuarters);
      this.cellHeight = Number(svg.dataset.cellHeight);
      this.originY = Number(svg.dataset.timelineOriginY);
      this.events = [...svg.querySelectorAll("g[data-event-id]")].map(group => {
        const sourceMidi = Number(group.dataset.midi);
        const midi = effectiveMidiPitch(sourceMidi, this.referenceZeroNote, this.runtimeZeroNote);
        group.dataset.sourceMidi = String(sourceMidi);
        group.dataset.effectiveMidi = String(midi);
        return {
          group, id: group.dataset.eventId, start: Number(group.dataset.globalStartQuarters) - this.timelineOffset,
          duration: Number(group.dataset.durationQuarters), hand: group.dataset.hand, sourceMidi, midi, dynamic: group.dataset.dynamic
        };
      });
      if (this.musicSchedule) {
        const groups = new Map(this.events.map(e => [e.id, e.group]));
        this.events = this.musicSchedule.map(e => ({ ...e, group: groups.get(e.id), midi: effectiveMidiPitch(e.sourceMidi, this.referenceZeroNote, this.runtimeZeroNote) }));
      }
      this.eventsById = new Map(this.events.map(event => [event.id, event]));
      this.mountedEvents = this.events.filter(event => event.group);
      this.eventsByStart = [...this.events].sort((a, b) => a.start - b.start);
      this.longestEvent = this.events.reduce((max, event) => Math.max(max, event.duration), 0);
      this.longestMeasure = this.rounds.reduce((max, round) => Math.max(max, round.measureQuarters), 0);
      this.previousPaintPosition = null;
      this.buildPracticeEvents();
      Object.assign(this.stage.dataset, {
        referenceZeroNote: String(this.referenceZeroNote),
        runtimeZeroNote: String(this.runtimeZeroNote),
        transposeDelta: String(this.transposeDelta)
      });
      this.stage.dataset.gridResolution = this.gridResolutionInput ? this.gridResolutionInput.value : "1/16";
      this.stage.dataset.stepQuarters = String(this.stepQuarters);
      this.layoutCoreGeometry();
    }
    updateScoreWindow(position, height, anchor = position) {
      const q=position+this.timelineOffset;
      const span=this.svg.projectTime
        ? this.svg.unprojectTime(this.svg.projectTime(q)+height)-q
        : height / this.cellHeight * this.stepQuarters;
      if (!this.svg.ensureScoreWindow?.(q, span, anchor + this.timelineOffset)) return;
      this.bindMountedEvents();
    }
    replaceGridSvg(svg) {
      this.preCountView?.clear();
      this.preCountView = null;
      this.svg = svg;
      this.stepQuarters = Number(svg.dataset.stepQuarters);
      this.cellHeight = Number(svg.dataset.cellHeight);
      this.originY = Number(svg.dataset.timelineOriginY);
      this.stage.dataset.gridResolution = this.gridResolutionInput.value;
      this.stage.dataset.stepQuarters = String(this.stepQuarters);
      this.previousPaintPosition = null;
      this.bindMountedEvents();
      this.layoutCoreGeometry();

      const position = this.displayPosition ?? this.clock.position;
      this.paint(position);
      if (this.countIn) {
        const {selected, plan, signature} = this.countIn;
        this.preCountView = global.Play12PreCountView?.create({
          svg, selected, plan, signature, stepQuarters: this.stepQuarters,
          cellHeight: this.cellHeight, originY: this.originY, timelineOffset: this.timelineOffset
        });
        this.paint(position);
      }
    }
    bindMountedEvents() {
      for (const event of this.mountedEvents) event.group = null;
      this.mountedEvents = [];
      for (const group of this.svg.querySelectorAll("g[data-event-id]")) {
        const event = this.eventsById.get(group.dataset.eventId);
        if (!event) continue;
        event.group = group;
        group.dataset.sourceMidi = String(event.sourceMidi);
        group.dataset.effectiveMidi = String(event.midi);
        group.style.visibility = this.preRollSelected != null && event.start < this.preRollSelected - EPSILON ? "hidden" : "";
        event.paintedState = event.paintedExpected = event.paintedOpacity = undefined;
        this.mountedEvents.push(event);
      }
      this.onScoreWindowChange?.();
    }
    layoutCoreGeometry() {
      if (!this.svg?.isConnected || !this.pianoView?.mount?.isConnected) return;
      const lineOverhang = Number(this.svg.querySelector(".play12-cell").getAttribute("width"));
      const localWorkspace = this.stage.parentElement?.classList.contains('music-workspace');
      const scoreWidth = localWorkspace ? parseFloat(this.svg.style.width) : this.svg.getBoundingClientRect().width;
      const noteFieldWidth = Number(this.svg.dataset.noteFieldWidth) || scoreWidth;
      const compactPlayer = this.stage.closest(".mvp-playback-host");
      const proportional = this.stage.closest(".is-proportional");
      const shellPadding = proportional ? 0 : 7;
      const compactNavigator = this.tempoNavigator && (global.innerWidth<=375||['phone-portrait','tablet-landscape'].includes(global.Play12Responsive?.state));
      this.roundBoard?.syncProgressPresentation?.();
      const progressRailWidth = this.stage.classList?.contains?.('has-round-progress') ? 32 : 0;
      const navigatorCount = Number(Boolean(this.roundNavigator)) + Number(Boolean(this.tempoNavigator));
      // Tutorial keeps its right-hand round labels on narrow screens. Reserve the
      // same total gutter as Main's left-hand labels when sizing the shared slot.
      const lessonGutter = this.tutorialProgress && !proportional
        ? Number(this.svg.dataset.roundMarkerGap) - Number(this.svg.dataset.rightRoundMarkerGutter)
        : 0;
      const scoreAndProgress = scoreWidth + progressRailWidth;
      const blockSlotWidth = (this.playline.querySelector?.("#playback-grid")?.offsetHeight || 30) + 8;
      // Keep controls at the previous rendered size while the notation uses the width recovered from both rails.
      const controlScale = proportional ? scoreAndProgress / (scoreAndProgress + navigatorCount * (67 - blockSlotWidth)) : 1;
      const navigatorWidth = proportional ? blockSlotWidth * controlScale : compactNavigator ? 30 : 44;
      if (compactPlayer) {
        const unifiedBoardWidth = scoreAndProgress + lessonGutter + shellPadding * 2 + (this.roundNavigator ? navigatorWidth : 0) + (this.tempoNavigator ? navigatorWidth : 0);
        this.stage.style.width = `${unifiedBoardWidth}px`;
        if(localWorkspace)this.stage.parentElement.style.width=`${unifiedBoardWidth}px`;
        this.stage.dataset.playerShellPadding = String(shellPadding);
        if (proportional) {
          this.stage.style.setProperty("--main-navigator-width", `${navigatorWidth}px`);
          this.stage.style.setProperty("--main-control-scale", String(controlScale));
          this.playline.style.setProperty("--main-control-scale", String(controlScale));
        }
        this.stage.style.setProperty('--mvp-score-start',`${shellPadding+(this.tempoNavigator?navigatorWidth:0)}px`);
        this.stage.style.setProperty('--mvp-score-width',`${scoreWidth + lessonGutter}px`);
        this.stage.style.setProperty('--mvp-progress-rail-width',`${progressRailWidth}px`);
        document.documentElement?.style.setProperty('--mvp-unified-board-width', `${unifiedBoardWidth}px`);
        this.playline.style.setProperty("--mvp-note-field-width", `${noteFieldWidth}px`);
      }
      const stageRect = this.stage.getBoundingClientRect();
      const pianoRect = this.pianoView.mount.getBoundingClientRect();
      const scoreLeft = compactPlayer
        ? shellPadding + (this.tempoNavigator ? navigatorWidth : 0)
        : pianoRect.left - stageRect.left + (pianoRect.width - scoreWidth) / 2;
      this.svg.parentElement.style.left = `${scoreLeft}px`;
      if (proportional) {
        this.playline.style.setProperty('--main-count-axis', `${(scoreLeft + Number(this.svg.dataset.countAxisFromLeft)) / controlScale}px`);
      }
      if (compactPlayer) {
        const scoreRect = this.svg.getBoundingClientRect();
        const center = `${global.Play12TrainingShell ? global.Play12TrainingShell.anchorX(this.stage,scoreRect,progressRailWidth) : (scoreRect.left + scoreRect.right + progressRailWidth) / 2}px`;
        this.playline.style.setProperty("--mvp-note-field-center-x", center);
        document.documentElement?.style.setProperty("--mvp-note-field-center-x", center);
        this.stage.closest('.play12-onboarding')?.style?.setProperty('--mvp-note-field-center-x', center);
      }
      const executionHeight = Math.max(0, this.executionY());
      this.stage.style.setProperty('--mvp-score-viewport-height',`${executionHeight}px`);
      // Extend the clipped score one physical pixel under the opaque zone.
      // This hides fractional-transform antialias seams without exposing past music.
      this.svg.parentElement.style.height = `${executionHeight + 1}px`;
      // Round markers sit at the left edge of the score viewport.
      this.svg.parentElement.style.overflow = "visible";
      this.svg.parentElement.style.clipPath = proportional ? "inset(0 -5px 0 0)" : "inset(0 0 0 -5px)";
      if (compactPlayer && (document.body.classList.contains("play12-onboarding-listen") || document.body.classList.contains("play12-training-shell"))) {
        const shell = this.stage.querySelector(".unified-playback-block");
        if (shell) shell.style.height = `${executionHeight + 1}px`;
      }
      if (this.playline.dataset.dragPositioned !== "true") {
        this.playline.style.left = `${compactPlayer ? 0 : scoreLeft - lineOverhang}px`;
        this.playline.style.right = "auto";
      }
      this.playline.style.width = `${compactPlayer ? noteFieldWidth + shellPadding * 2 : noteFieldWidth + lineOverhang * 2}px`;
      this.playline.style.height = `${Number(this.svg.dataset.playlineHeight)||this.cellHeight}px`;
      this.pulse.style.left = `${compactPlayer ? 0 : scoreLeft - lineOverhang}px`;
      this.pulse.style.right = "auto";
      this.pulse.style.width = `${compactPlayer ? noteFieldWidth + shellPadding * 2 : noteFieldWidth + lineOverhang * 2}px`;
      const zoneRect = this.playline.getBoundingClientRect();
      const zoneBorder = parseFloat(getComputedStyle(this.playline).borderLeftWidth) || 0;
      const cells = this.svg.querySelectorAll(".play12-cell");
      this.progressStartX = cells[0].getBoundingClientRect().left - zoneRect.left - zoneBorder;
      this.progressEndX = cells[9].getBoundingClientRect().right - zoneRect.left - zoneBorder;
      if (localWorkspace || this.playline.closest('.mvp-control-row')) {
        this.progressStartX = 16; this.progressEndX = (localWorkspace ? parseFloat(this.stage.style.width) : zoneRect.width) - 16;
      }
      this.stage.dataset.playlineOverhang = String(lineOverhang);
      this.stage.dataset.noteFieldWidth = String(noteFieldWidth);
      this.stage.dataset.musicContentWidth = String(scoreWidth + progressRailWidth);
      this.roundNavigator?.layout();
      this.tempoNavigator?.layout();
      this.stage.dataset.progressStartX = String(this.progressStartX);
      this.stage.dataset.progressEndX = String(this.progressEndX);
      this.paint(this.displayPosition ?? this.clock.position);
    }
    syncDraggedPlayMode() {
      if(this.stage.parentElement?.classList.contains('music-workspace')){this.layoutCoreGeometry();return;}
      if (!this.svg?.parentElement) return;
      this.svg.parentElement.style.height = `${this.executionY() + 1}px`;
      const zoneRect = this.playline.getBoundingClientRect();
      const zoneBorder = parseFloat(getComputedStyle(this.playline).borderLeftWidth) || 0;
      const cells = this.svg.querySelectorAll(".play12-cell");
      this.progressStartX = cells[0].getBoundingClientRect().left - zoneRect.left - zoneBorder;
      this.progressEndX = cells[9].getBoundingClientRect().right - zoneRect.left - zoneBorder;
      this.paint(this.displayPosition ?? this.clock.position);
    }
    executionY() {
      if(this.stage.parentElement?.classList.contains('music-workspace'))return this.stage.offsetHeight;
      return this.playline.getBoundingClientRect().top - this.stage.getBoundingClientRect().top;
    }
    signatureAt(position) {
      if (this.emptyMain) return this.emptySignature;
      return this.rounds.find(round => position >= round.start - EPSILON && position < round.end - EPSILON) || this.rounds[this.rounds.length - 1];
    }
    resetRobotNotes() {
      for (const [id, state] of this.robotEvents || []) {
        if (state.status === "active") this.audio.noteOff(`robot:${id}`);
      }
      this.robotEvents?.clear();
    }
    expireRobotNotes() {
      for (const state of this.robotEvents.values()) {
        if (state.status === "active" && this.audioContext.currentTime >= state.endsAt) state.status = "completed";
      }
    }
    syncRobotNotes(position) {
      this.expireRobotNotes();
      if (!this.practiceEnabled()) return;
      if (this.metronomeAudio && this.metronomeInput.checked && this.audioContext.currentTime < this.clock.anchorAudioTime) return;
      const loop = this.currentLoop();
      for (const event of this.events) {
        if (loop && (event.start < loop.start - EPSILON || event.start >= loop.end - EPSILON)) continue;
        if (this.isUserPracticeEvent(event) || this.robotEvents.has(event.id)) continue;
        if (position >= event.start + event.duration - EPSILON) {
          this.robotEvents.set(event.id, { status: "completed" });
        } else if (position >= event.start - EPSILON && this.musicAudioInput.checked) {
          const when = this.audioContext.currentTime;
          const start = this.isAutomaticPracticeEvent(event) ? Math.max(event.start,position) : event.start;
          const endsAt = when + this.clock.secondsBetween(start,event.start+event.duration);
          this.audio.noteOn(`robot:${event.id}`, event.midi, event.dynamic, when, endsAt, this.audio.robotGain);
          this.audio.noteOff(`robot:${event.id}`, endsAt, true, true);
          this.robotEvents.set(event.id, { status: "active", endsAt });
        }
      }
    }
    isAutomaticPracticeEvent(event) {
      const auto = this.automaticPracticeRange;
      return !!auto && (event.midi < auto.min || event.midi > auto.max);
    }
    isUserPracticeEvent(event) {
      if (this.isAutomaticPracticeEvent(event)) return false;
      return event.hand === "L" ? this.practiceSettings.practiceLeftHandEnabled : this.practiceSettings.practiceRightHandEnabled;
    }
    getPracticeSettings() {
      return { practiceModeEnabled: !!this.practiceModeInput?.checked, ...this.practiceSettings };
    }
    setPracticeSettings(settings) {
      if (settings.practiceModeEnabled === true && this.practiceRangeBlocked) return false;
      const next = { ...this.practiceSettings, ...settings };
      if (!next.practiceLeftHandEnabled && !next.practiceRightHandEnabled) return false;
      this.practiceSettings = {
        practiceLeftHandEnabled: next.practiceLeftHandEnabled,
        practiceRightHandEnabled: next.practiceRightHandEnabled,
        oneSkillMode: false, activeSkillId: null
      };
      if (typeof settings.practiceModeEnabled === "boolean") this.practiceModeInput.checked = settings.practiceModeEnabled;
      this.buildPracticeEvents();
      this.changePracticeMode();
      return true;
    }
    buildPracticeEvents() {
      const slices = new Map();
      for (const event of this.events) {
        if (!this.isUserPracticeEvent(event)) continue;
        const key = event.start.toFixed(7);
        if (!slices.has(key)) slices.set(key, { start: event.start, events: [], completed: false, matchedPitches: new Set(), candidateStartedAt: null, expectedAudioTime: null, timingDeltaMs: null, timingClass: null });
        slices.get(key).events.push(event);
      }
      this.practiceEvents = [...slices.values()].sort((a, b) => a.start - b.start);
    }
    practiceEnabled() {
      return !this.tutorialListen && !!this.practiceModeInput?.checked;
    }
    preparePractice(position) {
      this.completedEmptyPracticeRounds.clear();
      for (const expected of this.practiceEvents) {
        expected.completed = expected.start < position - EPSILON;
        expected.matchedPitches.clear();
        expected.candidateStartedAt = null;
        expected.candidateBeatTime = null;
        expected.expectedAudioTime = null;
        expected.timingDeltaMs = null;
        expected.timingClass = null;
      }
      this.waitingForInput = null;
      this.armPracticeGate(position);
    }
    setPracticeTimingStrict(strict = true) {
      this.practiceTimingStrict = strict !== false;
      this.stage.dataset.practiceTimingStrict = String(this.practiceTimingStrict);
    }
    completeEmptyPracticeRounds(from, to) {
      if (!this.practiceEnabled() || !(to > from + EPSILON)) return;
      this.rounds.forEach((round, index) => {
        const number = index + 1;
        if (this.completedEmptyPracticeRounds.has(number) || from >= round.end - EPSILON || to < round.end - EPSILON) return;
        const expected = this.practiceEvents.filter(event => event.start >= round.start - EPSILON && event.start < round.end - EPSILON);
        if (expected.length) return;
        this.completedEmptyPracticeRounds.add(number);
        global.dispatchEvent(new CustomEvent('play12:practice-event-complete', {detail:{position:round.end,round:number,roundComplete:true,expectedCount:0,emptyRound:true,source:'system'}}));
      });
    }
    armPracticeGate(position) {
      if (!this.practiceEnabled()) {
        this.expectedPracticeEvent = null;
        this.clock.setCeiling(Infinity);
        return null;
      }
      const loop = this.currentLoop();
      this.expectedPracticeEvent = findPracticeEvent(this.practiceEvents, position, loop);
      this.clock.setCeiling(this.expectedPracticeEvent?.start ?? Infinity);
      if (this.expectedPracticeEvent) {
        if (this.clock.running) this.expectedPracticeEvent.expectedAudioTime = this.clock.quarterToAudioTime(this.expectedPracticeEvent.start);
        this.stage.dataset.expectedEventStart = String(this.expectedPracticeEvent.start);
        this.stage.dataset.expectedPitches = [...new Set(this.expectedPracticeEvent.events.map(event => event.midi))].sort((a,b)=>a-b).join(",");
      }
      return this.expectedPracticeEvent;
    }
    enterPracticeWait(expected = this.expectedPracticeEvent) {
      if (!expected || expected.completed || this.waitingForInput === expected) return;
      if (!Number.isFinite(expected.expectedAudioTime)) expected.expectedAudioTime = this.clock.quarterToAudioTime(expected.start);
      this.clock.pause(expected.start);
      this.clock.setCeiling(expected.start);
      this.audio.stopAll(this.audioContext.currentTime, true);
      this.waitingForInput = expected;
      this.syncRobotNotes(expected.start);
      this.stage.dataset.practiceState = "waiting_for_input";
      this.stage.dataset.waitingSinceAudioTime = String(this.audioContext.currentTime);
      this.updateControls();
      this.paint(expected.start);
    }
    clearPracticeCandidate() {
      const expected = this.waitingForInput || this.expectedPracticeEvent;
      if (expected) { expected.matchedPitches.clear(); expected.candidateStartedAt = null; expected.candidateBeatTime = null; }
    }
    expirePracticeCandidate() {
      const expected = this.waitingForInput || this.expectedPracticeEvent;
      if (expected?.candidateStartedAt != null && (this.audioContext.currentTime - expected.candidateStartedAt) * 1000 > CHORD_WINDOW_MS + EPSILON) this.clearPracticeCandidate();
    }
    acceptPracticeInput(midiNote) {
      this.expirePracticeCandidate();
      const expected = this.waitingForInput || this.expectedPracticeEvent;
      if (!this.practiceEnabled() || !expected || this.practicePaused) return false;
      const expectedPitches = new Set(expected.events.map(event => event.midi));
      if (!expectedPitches.has(midiNote)) {
        this.stage.dataset.lastPracticeInput = `wrong:${midiNote}`;
        global.dispatchEvent(new CustomEvent('play12:practice-wrong-input', {detail: {
          midi: midiNote,
          expectedStart: expected.start,
          position: this.clock.position,
          source: 'user'
        }}));
        return false;
      }
      let timingDeltaMs;
      let acceptedBeatTime = null;
      if (this.waitingForInput || this.countIn) {
        const expectedAudioTime = Number.isFinite(expected.expectedAudioTime) ? expected.expectedAudioTime : this.audioContext.currentTime;
        timingDeltaMs = (this.audioContext.currentTime - expectedAudioTime) * 1000;
      } else {
        timingDeltaMs = this.clock.secondsBetween(expected.start,this.clock.position)*1000;
      }
      if (this.practiceTimingStrict && this.metronomeAudio && this.metronomeInput.checked && (!this.metricEnabled||this.signatureAt(expected.start).pulseQ)) {
        const base = expected.expectedAudioTime ?? this.clock.quarterToAudioTime(expected.start);
        const candidateDelta = (this.audioContext.currentTime - expected.candidateBeatTime) * 1000;
        const window = expected.candidateBeatTime != null && candidateDelta >= -150 - EPSILON && candidateDelta <= 200 + EPSILON
          ? {when: expected.candidateBeatTime, deltaMs: candidateDelta, attempt: Math.round((expected.candidateBeatTime - base) * this.practicePulseBpm(expected.start) / 60), accepted: true}
          : practiceBeatWindow(base, this.audioContext.currentTime, this.practicePulseBpm(expected.start));
        timingDeltaMs = window.deltaMs;
        this.stage.dataset.practiceBeatWindowAudioTime = String(window.when);
        this.stage.dataset.practiceBeatAttempt = String(window.attempt);
        if (!window.accepted) {
          this.clearPracticeCandidate();
          this.stage.dataset.lastPracticeInput = `outside_window:${midiNote}:${timingDeltaMs.toFixed(2)}`;
          global.dispatchEvent(new CustomEvent('play12:practice-input-rejected',{detail:{reason:'outside-window',position:expected.start,source:'user'}}));
          return false;
        }
        // All chord contacts must belong to this same window, independently of spread.
        if (expected.candidateBeatTime != null && Math.abs(expected.candidateBeatTime - window.when) > EPSILON) this.clearPracticeCandidate();
        expected.candidateBeatTime = window.when;
        acceptedBeatTime = window.when;
      }
      if (this.practiceTimingStrict && timingDeltaMs < -PRACTICE_TIMING.earlyToleranceMs - EPSILON) {
        this.stage.dataset.lastPracticeInput = `too_early:${midiNote}:${timingDeltaMs.toFixed(2)}`;
        global.dispatchEvent(new CustomEvent('play12:practice-input-rejected',{detail:{reason:'too-early',position:expected.start,source:'user'}}));
        return false;
      }
      if (expectedPitches.size > 1 && expected.candidateStartedAt == null) expected.candidateStartedAt = this.audioContext.currentTime;
      expected.matchedPitches.add(midiNote);
      this.stage.dataset.lastPracticeInput = `correct:${midiNote}:${timingDeltaMs.toFixed(2)}`;
      if ([...expectedPitches].some(pitch => !expected.matchedPitches.has(pitch))) return true;
      expected.completed = true;
      expected.timingDeltaMs = timingDeltaMs;
      expected.timingClass = classifyPracticeTiming(timingDeltaMs);
      expected.confirmedAtAudioTime = this.audioContext.currentTime;
      this.stage.dataset.lastPracticeTimingDeltaMs = timingDeltaMs.toFixed(2);
      this.stage.dataset.lastPracticeTimingClass = expected.timingClass;
      this.stage.dataset.lastCompletedPracticeEventStart = String(expected.start);
      const roundIndex = Math.max(0, this.rounds.findIndex(round => expected.start >= round.start - EPSILON && expected.start < round.end - EPSILON));
      const round = this.rounds[roundIndex];
      const roundEvents = this.practiceEvents.filter(candidate => candidate.start >= round.start - EPSILON && candidate.start < round.end - EPSILON);
      global.dispatchEvent(new CustomEvent('play12:practice-event-complete', {detail: {
        position: expected.start,
        round: roundIndex + 1,
        roundComplete: roundEvents.length > 0 && roundEvents.every(candidate => candidate.completed),
        expectedCount: roundEvents.length,
        source: 'user'
      }}));
      const frozenTime = expected.start;
      if (this.waitingForInput) {
        this.waitingForInput = null;
        this.clock.setCeiling(Infinity);
        // In free practice, waiting at a note does not advance musical time.
        const resumeAudioTime = this.metronomeInput.checked
          ? acceptedBeatTime ?? expected.expectedAudioTime
          : expected.confirmedAtAudioTime;
        this.clock.start(frozenTime, Number.isFinite(resumeAudioTime) ? resumeAudioTime : this.audioContext.currentTime);
        this.armPracticeGate(frozenTime + EPSILON * 2);
        this.lastPlaybackPosition = frozenTime;
        this.stage.dataset.practiceState = "playing";
        this.scheduleAhead();
        this.updateControls();
      } else {
        this.armPracticeGate(frozenTime + EPSILON * 2);
        this.scheduleAhead();
      }
      return true;
    }
    changePracticeMode() {
      this.resetRobotNotes();
      const position = this.clock.position;
      const wasActive = this.clock.running || !!this.waitingForInput;
      this.audio.stopAll();
      this.practicePaused = !wasActive;
      if (this.practiceEnabled()) {
        this.preparePractice(position);
        if (wasActive) this.clock.start(position, this.metronomeAudio && this.metronomeInput.checked ? this.nextGridStart(position) : this.audioContext.currentTime);
        if (this.clock.running) {
          this.audio.stopAll();
          this.stage.dataset.practiceState = "playing";
          if (this.expectedPracticeEvent?.start <= position + EPSILON) this.enterPracticeWait();
          else this.scheduleAhead();
        } else {
          this.stage.dataset.practiceState = "armed";
          this.updateControls();
        }
      } else {
        this.audio.stopAll();
        const wasWaiting = !!this.waitingForInput;
        this.waitingForInput = null;
        this.expectedPracticeEvent = null;
        this.clock.setCeiling(Infinity);
        this.stage.dataset.practiceState = "off";
        if (wasWaiting) this.clock.start(position, this.metronomeAudio && this.metronomeInput.checked ? this.nextGridStart(position) : this.audioContext.currentTime);
        if (this.clock.running) this.scheduleAhead();
        this.updateControls();
      }
    }
    bindControls() {
      this.playButton.addEventListener("click", () => this.play());
      this.pauseButton.addEventListener("click", () => this.requestPause());
      this.restartButton.addEventListener("click", () => this.restart());
      this.previousRoundButton.addEventListener("click", () => this.moveRound(-1));
      this.nextRoundButton.addEventListener("click", () => this.moveRound(1));
      this.bpmInput.addEventListener("change", () => this.changeBpm());
      this.bpmInput.addEventListener("blur", () => this.changeBpm());
      this.bpmInput.addEventListener("keydown", event => {
        if (event.key === 'Enter') { event.preventDefault(); this.changeBpm(); this.bpmInput.blur(); }
        if (event.key === 'Escape') { this.bpmInput.value = String(this.clock.bpm); this.bpmInput.blur(); }
      });
      this.bpmMinus?.addEventListener('click', () => this.adjustBpm(-10));
      this.bpmPlus?.addEventListener('click', () => this.adjustBpm(10));
      this.metronomeButton?.addEventListener('click', () => this.setMetronome(!this.metronomeInput.checked));
      if (this.metronomeButton) document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'hidden' && this.metronomeInput.checked) this.setMetronome(false);
      });
      document.addEventListener("click", () => {
        if ((this.clock.running || this.countIn || this.waitingForInput || this.metronomeInput.checked) && this.audioContext.state !== "running") this.unlockAudio();
      }, { capture: true });
      this.loopInput.addEventListener("change", () => { this.audio.stopAll(); this.stage.dataset.loopEnabled = String(this.loopInput.checked); });
      this.loopGapInput?.addEventListener("change", () => {
        localStorage.setItem("play12.loop-gap", this.loopGapInput.value);
        this.stage.dataset.loopGap = this.loopGapInput.value;
      });
      this.metronomeVolumeInput?.addEventListener("change", () => {
        this.audio.setMetronomeLevel(this.metronomeVolumeInput.value);
        localStorage.setItem("play12.metronome-volume", this.metronomeVolumeInput.value);
      });
      this.practiceModeInput?.addEventListener("change", () => this.changePracticeMode());
      document.addEventListener("keydown", event => {
        const target = event.target;
        const interactive = target?.isContentEditable || target?.closest?.("input,select,textarea,[contenteditable]:not([contenteditable='false']),[role='textbox'],[role='combobox']");
        const onboarding = document.getElementById?.('play12-onboarding');
        const musicalScreen = !onboarding || onboarding.hidden || onboarding.dataset.playbackShortcutsEnabled === 'true';
        if (musicalScreen && (event.code === "KeyP" || event.key?.toLowerCase() === "p") && !event.repeat && !event.ctrlKey && !event.metaKey && !event.altKey && !event.defaultPrevented && !interactive) {
          event.preventDefault();
          this.clock.running || this.countIn || this.waitingForInput ? this.requestPause() : this.play();
        }
      });
    }
    async play() {
      if (this.clock.running || this.countIn || this.waitingForInput) return;
      if (this.audioContext.state !== "running" && !await this.unlockAudio()) return;
      if (this.clock.running || this.countIn || this.waitingForInput) return;
      this.beforeTutorialPlay?.();
      if (this.clock.position >= this.totalQuarters - EPSILON) {
        this.clock.pause(0);
        if (this.practiceEnabled()) this.preparePractice(0);
      }
      const activeLoop = this.currentLoop();
      if (activeLoop && (this.clock.position < activeLoop.start - EPSILON || this.clock.position >= activeLoop.end - EPSILON)) {
        this.clock.pause(activeLoop.start);
        if (this.practiceEnabled()) this.preparePractice(activeLoop.start);
      }
      this.pauseTarget = null;
      this.audio.stopAll(this.audioContext.currentTime, this.practiceEnabled(), true);
      this.audio.robotGain.gain.setValueAtTime(1, this.audioContext.currentTime);
      const selected = this.clock.position;
      if (this.practiceEnabled()) {
        this.practicePaused = false;
        this.armPracticeGate(selected);
      }
      if (this.preCountEnabled()) {
        this.beginPreCount(selected);
      } else {
        const startAt = this.metronomeAudio && this.metronomeInput.checked ? this.nextGridStart(selected) : this.audioContext.currentTime;
        this.startMusicalAttempt(selected, startAt, false);
      }
      this.updateControls();
    }
    startMusicalAttempt(selected, audioTime, afterPreCount = false) {
      this.clock.start(selected, audioTime);
      this.armPracticeGate(selected);
      global.dispatchEvent(new CustomEvent('play12:musical-attempt-start', {detail:{
        position:selected, audioTime, afterPreCount, loop:!!this.currentLoop(), bpm:this.clock.bpm
      }}));
      if (this.practiceEnabled() && this.expectedPracticeEvent?.start <= selected + EPSILON) {
        this.enterPracticeWait();
        return;
      }
      this.lastPlaybackPosition = selected - EPSILON;
      if(this.metricEnabled)this.scheduleMetronome();
      this.restoreContinuousNotes(selected,audioTime);
      this.scheduleAhead();
      this.updateControls();
    }
    restoreContinuousNotes(position,audioTime) {
      if(this.practiceEnabled()||!this.musicAudioInput.checked)return;
      const limit=this.currentLoop()?.end??this.totalQuarters;
      for(const event of this.eventsByStart){
        if(event.start>=position-EPSILON)break;
        if(!event.continuous)continue;
        const end=Math.min(event.start+event.duration,limit);
        if(end<=position)continue;
        this.audio.scheduleNote(event,audioTime,end-position,this.clock.bpm,this.clock.secondsBetween(position,end));
      }
    }
    preCountEnabled() {
      return !this.tutorialListen && this.countInInput.checked && (!this.metricEnabled||Boolean(this.signatureAt(this.clock.position).pulseQ)) &&
        (!this.roundBoard || (!this.roundBoard.root.hidden && !this.roundBoard.root.inert));
    }
    beginPreCount(selected, cycleAt = null) {
      const signature = this.signatureAt(selected);
      const elapsedHolds=(this.fermataHolds||[]).reduce((sum,h)=>sum+Math.max(0,
        Math.min(selected,h.end)-Math.max(signature.start,h.start)),0);
      const plan = preCountPlan(signature, selected-elapsedHolds);
      const startAt = cycleAt ?? (this.metronomeAudio && this.metronomeInput.checked ? this.nextGridStart(signature.measureStart ?? signature.start) : this.audioContext.currentTime + .025);
      this.clock.pause(selected);
      this.countIn = {selected, signature, plan, startedAt: startAt, endsAt: startAt + plan.quarters * 60 / this.clock.effectiveBpmAt(selected)};
      this.stage.dataset.countInSelectedPosition = String(selected);
      this.stage.dataset.countInBeats = String(plan.beats);
      this.stage.dataset.countInMeasureQuarters = String(signature.measureQuarters);
      this.stage.dataset.countInEndsAudioTime = String(this.countIn.endsAt);
      this.stage.dataset.countInMeasures = String(plan.measures);
      this.stage.dataset.countInMusicScheduled = 'false';
      this.updateScoreWindow(selected, this.executionY(), selected + signature.measureQuarters);
      this.setPreRollVisibility(selected, true);
      this.preCountView = global.Play12PreCountView?.create({svg:this.svg,selected,plan,signature,stepQuarters:this.stepQuarters,cellHeight:this.cellHeight,originY:this.originY,timelineOffset:this.timelineOffset});
      this.paint(selected-plan.quarters);
      this.scheduleCountIn();
      this.schedulePlaybackAnchor(selected, this.countIn.endsAt);
      this.updateControls();
    }
    setPreRollVisibility(selected, active) {
      if (!active) { this.preCountView?.clear(); this.preCountView = null; }
      this.preRollSelected = active ? selected : null;
      for (const event of this.mountedEvents) {
        event.group.style.visibility = active && event.start < selected - EPSILON ? "hidden" : "";
      }
    }
    clearNoteOnEffects() {
      for (const event of this.mountedEvents) event.group.classList.remove("is-note-on-event");
    }
    scheduleCountIn(fromTime = -Infinity) {
      const {signature,selected,plan,startedAt}=this.countIn;
      if(signature.metricBeats){
        this.stage.dataset.countInClickCount=String(plan.beats);
        const source=this.metronomeAudio??this.audio;
        const pulse=signature.pulseQ;
        if(!pulse||!this.metronomeInput.checked)return;
        const perCycle=Math.round(signature.nominalMeasureQuarters/pulse);
        for(let i=0;i<plan.beats;i++){
          const when=startedAt+i*pulse*60/this.clock.effectiveBpmAt(selected);
          if(when>=fromTime)source.scheduleClick(`metric-count-in-${startedAt}-${i}`,when,i%perCycle===0);
        }
        return;
      }
      const beatSeconds = this.countIn.signature.beatQuarters * 60 / this.clock.effectiveBpmAt(this.countIn.selected);
      this.stage.dataset.countInClickCount = String((this.countIn.plan?.beats ?? this.countIn.signature.beats));
      for (let i = 0; i < (this.countIn.plan?.beats ?? this.countIn.signature.beats); i++) {
        if (this.countIn.startedAt+i*beatSeconds>=fromTime && this.metronomeInput.checked && !this.metronomeAudio) this.audio.scheduleClick(`count-in-${this.countIn.startedAt}-${i}`, this.countIn.startedAt + i * beatSeconds, i === 0);
      }
    }
    schedulePlaybackAnchor(selected, audioTime) {
      const practiceLimit = this.practiceEnabled() && this.expectedPracticeEvent ? this.expectedPracticeEvent.start : Infinity;
      const loop = this.currentLoop();
      const loopLimit = loop?.end ?? Infinity;
      if (this.practiceEnabled() && this.expectedPracticeEvent) {
        this.expectedPracticeEvent.expectedAudioTime = audioTime + this.clock.secondsBetween(selected,this.expectedPracticeEvent.start);
      }
      const horizon = practiceScheduleEnd(Math.min(this.clock.advanceBySeconds(selected,.15), loopLimit), practiceLimit);
      for (const event of this.events) {
        if (this.practiceEnabled()) continue;
        if (Number.isFinite(practiceLimit) && event.start >= practiceLimit - EPSILON) continue;
        if (event.start >= loopLimit - EPSILON) continue;
        if (event.start < selected - EPSILON || event.start > horizon + EPSILON) continue;
        if (this.musicAudioInput.checked) {
          const when = audioTime + this.clock.secondsBetween(selected,event.start);
          const end = Math.min(event.start + event.duration, loopLimit);
          this.audio.scheduleNote(event, when, end - event.start, this.clock.bpm,
            this.clock.secondsBetween(event.start, end));
          this.stage.dataset.countInMusicScheduled = "future-only";
          this.stage.dataset.firstPlaybackAudioTime = String(when);
        }
      }
      const signature = this.signatureAt(selected);
      if(this.metricEnabled&&this.metronomeInput.checked&&this.metronomeAudio&&selected<loopLimit-EPSILON){
        const index=this.nextMetricBeat(selected),beat=this.metricBeats[index];
        if(beat&&Math.abs(beat.q-selected)<=EPSILON)this.scheduleMetricBeat(beat,index,audioTime,audioTime);
      }
      if ((this.metronomeInput.checked && !this.metronomeAudio) && selected < loopLimit - EPSILON && (!Number.isFinite(practiceLimit) || selected < practiceLimit - EPSILON)) {
        this.audio.scheduleClick(`playback-anchor-${audioTime}`, audioTime, Math.abs(selected - signature.start) < EPSILON);
      }
    }
    requestPause() {
      if(this.clock.running) this.onTutorialPause?.();
      if (this.practiceEnabled()) global.dispatchEvent(new CustomEvent('play12:practice-interruption', {detail:{action:'pause'}}));
      this.clearPracticeCandidate();
      if (this.practiceEnabled() && (this.clock.running || this.waitingForInput) && !this.countIn && !this.loopGap) {
        this.clock.pause();
        this.audio.stopAll(this.audioContext.currentTime, true);
        this.audio.robotGain.gain.setValueAtTime(0, this.audioContext.currentTime);
        this.roundBoard?.suggestRepeatAtPause?.(this.clock.position);
        this.practicePaused = true;
        this.waitingForInput = null;
        this.pauseTarget = null;
        this.stage.dataset.practiceState = "paused";
        this.updateControls();
        this.paint(this.clock.position);
        return;
      }
      if (this.loopGap) {
        this.pauseImmediate(this.clock.position);
        this.roundBoard?.suggestRepeatAtPause?.(this.clock.position);
        return;
      }
      if (this.waitingForInput) {
        this.roundBoard?.suggestRepeatAtPause?.(this.clock.position);
        this.waitingForInput = null;
        this.expectedPracticeEvent = null;
        this.clock.setCeiling(Infinity);
        this.stage.dataset.practiceState = "paused";
        this.updateControls();
        return;
      }
      if (this.preRollPrep || this.countIn) {
        this.audio.stopAll();
        const selected = this.preRollPrep ? this.preRollPrep.selected : this.countIn.selected;
        this.preRollPrep = null;
        this.countIn = null;
        this.stage.classList.remove("is-preroll-prep");
        this.setPreRollVisibility(selected, false);
        this.clearNoteOnEffects();
        this.roundBoard?.suggestRepeatAtPause?.(selected);
        this.paint(selected);
        this.updateControls();
        return;
      }
      if (!this.clock.running || this.pauseTarget != null) return;
      const now = this.clock.position;
      this.pauseTarget = Math.ceil((now + EPSILON) / this.stepQuarters) * this.stepQuarters;
      const stopAt = this.clock.quarterToAudioTime(this.pauseTarget);
      this.audio.scheduleStopAt(stopAt);
      this.stage.dataset.pauseTarget = String(this.pauseTarget);
      this.updateControls();
    }
    pauseImmediate(position = this.clock.position) {
      this.resetRobotNotes();
      this.audio.stopAll();
      this.preRollPrep = null;
      this.countIn = null;
      this.pauseTarget = null;
      this.loopGap = null;
      this.setLoopGapVisibility(false);
      this.waitingForInput = null;
      this.expectedPracticeEvent = null;
      this.clock.setCeiling(Infinity);
      this.clock.pause(clamp(position, 0, this.totalQuarters));
      this.practicePaused = true;
      if (this.practiceEnabled()) this.preparePractice(this.clock.position);
      this.displayPosition = this.clock.position;
      this.lastPlaybackPosition = null;
      this.stage.classList.remove("is-preroll-prep");
      this.setPreRollVisibility(this.clock.position, false);
      this.clearNoteOnEffects();
      this.updateControls();
      this.paint(this.displayPosition);
    }
    restart() {
      this.onTutorialSeek?.();
      if (this.practiceEnabled()) global.dispatchEvent(new CustomEvent('play12:practice-interruption', {detail:{action:'restart'}}));
      this.resetRobotNotes();
      this.audio.stopAll();
      this.preRollPrep = null;
      this.countIn = null;
      this.pauseTarget = null;
      this.loopGap = null;
      this.setLoopGapVisibility(false);
      this.waitingForInput = null;
      this.expectedPracticeEvent = null;
      this.clock.setCeiling(Infinity);
      const restartPosition = this.currentLoop()?.start ?? 0;
      this.clock.pause(restartPosition);
      this.practicePaused = true;
      if (this.practiceEnabled()) this.preparePractice(restartPosition);
      this.setPreRollVisibility(restartPosition, false);
      this.displayPosition = restartPosition;
      this.lastPulseIndex = null;
      this.lastPlaybackPosition = null;
      delete this.stage.dataset.lastPulseQuarter;
      delete this.stage.dataset.lastPulseStrong;
      delete this.stage.dataset.lastContactEvent;
      delete this.stage.dataset.lastContactQuarter;
      for (const effect of this.stage.querySelectorAll(".playback-note-contact")) effect.remove();
      this.clearNoteOnEffects();
      this.updateControls();
      this.paint(this.displayPosition);
      if (this.preCountEnabled()) this.play();
    }
    seek(position) {
      this.onTutorialSeek?.();
      this.pauseImmediate(clamp(Number(position) || 0, 0, this.totalQuarters));
    }
    moveRound(direction) {
      this.onTutorialSeek?.();
      const q = this.clock.position;
      let index = this.rounds.findIndex(round => q >= round.start - EPSILON && q < round.end - EPSILON);
      if (index < 0) index = this.rounds.length - 1;
      this.pauseImmediate(this.rounds[clamp(index + direction, 0, this.rounds.length - 1)].start);
    }
    commandAvailable(action) {
      if (this.emptyMain) return false;
      if (this.roundNavigator && ['previous-round','next-round'].includes(action)) return this.roundNavigator.canMove(action==='previous-round'?-1:1);
      if (action === 'previous-round') return !!this.roundBoard?.navigate && !this.roundBoard.root?.hidden && !this.roundBoard.root?.inert && !this.roundBoard.root?.querySelector?.('#round-previous')?.disabled;
      if (action === 'next-round') return !!this.roundBoard?.navigate && !this.roundBoard.root?.hidden && !this.roundBoard.root?.inert && !this.roundBoard.root?.querySelector?.('#round-next')?.disabled;
      const button = {metronome:this.metronomeButton,'bpm-down':this.bpmMinus,'bpm-up':this.bpmPlus,play:this.playButton,pause:this.pauseButton,restart:this.restartButton}[action];
      return !!button && !button.disabled;
    }
    runCommand(action) {
      if (!this.commandAvailable(action)) return false;
      if (this.roundNavigator && ['previous-round','next-round'].includes(action)) return this.roundNavigator.move(action==='previous-round'?-1:1);
      if (action === 'previous-round') this.roundBoard.navigate(-1);
      else if (action === 'next-round') this.roundBoard.navigate(1);
      else ({metronome:this.metronomeButton,'bpm-down':this.bpmMinus,'bpm-up':this.bpmPlus,play:this.playButton,pause:this.pauseButton,restart:this.restartButton}[action]).click();
      return true;
    }
    syncTempoControls() {
      this.bpmInput.value = String(this.clock.bpm / (global.__PLAY12_MAIN__ ? this.tempoDisplayUnit : 1));
      this.bpmInput.classList.remove('is-original-tempo');
      this.syncTempoReference();
      this.stage.dataset.bpm = String(this.clock.bpm);
      this.stage.dataset.originalTempo = String(this.originalTempo ?? this.clock.bpm);
    }
    syncTempoReference() {
      if(!this.tempoNavigator)return;
      const position=this.countIn?.selected??this.clock.position;
      const unit=this.tempoDisplayUnit??1;
      this.tempoNavigator.update?.(this.clock.effectiveBpmAt(position)/unit,this.clock.originalBpmAt(position)/unit,this.clock.tempoOffset()===0);
    }
    practicePulseBpm(position) {
      return this.clock.effectiveBpmAt(position)/(this.signatureAt(position).pulseQ??1);
    }
    saveTempoSettings() {
      if (!this.tempoStorageKey) return;
      try { localStorage.setItem(this.tempoStorageKey, JSON.stringify({bpm: this.clock.bpm, original: this.clock.originalTempoSelected, enabled: this.metronomeInput.checked})); } catch (_) {}
    }
    setMetronome(enabled, interaction = true) {
      this.metronomeInput.checked = enabled;
      this.metronomeButton.setAttribute('aria-pressed', String(enabled));
      // The BPM label and lamp remain fixed inside the toggle; only its active state changes.
      clearInterval(this.metronomeTimer);
      this.metronomeAudio.stopAll();
      this.tempoBeatAnchor = null;
      this.beatLamp?.classList.remove('is-beat', 'is-accent');
      this.stage.dataset.metronomeEnabled = String(enabled);
      this.syncMetronomeIndicator();
      if (enabled) {
        if (interaction) this.unlockAudio();
        this.nextMetronomeBeat = this.clock.running
          ? this.clock.quarterToAudioTime(this.metricEnabled?(this.metricBeats[this.nextMetricBeat(this.clock.position)]?.q??this.clock.position):Math.ceil(this.clock.position - EPSILON))
          : this.audioContext.currentTime + .025;
        this.metronomePhaseTime = this.nextMetronomeBeat;
        const expected = this.waitingForInput || this.expectedPracticeEvent;
        if (expected) {
          this.clearPracticeCandidate();
          expected.expectedAudioTime = this.clock.running ? this.clock.quarterToAudioTime(expected.start) : this.nextGridStart(expected.start);
        }
        this.metronomeTimer = setInterval(() => this.scheduleMetronome(), 25);
        if(this.metricEnabled&&this.countIn)this.scheduleCountIn(this.audioContext.currentTime);
        if(this.metricEnabled&&this.loopGap)this.scheduleLoopGapMetronome(this.clock.position);
        this.scheduleMetronome();
      }
      this.saveTempoSettings();
      if (interaction) global.dispatchEvent(new CustomEvent('play12:metronome-change', {detail: {enabled}}));
    }
    nextGridStart(position = 0) {
      const signature=this.signatureAt(position), pulse=signature.pulseQ??1;
      const interval=60*pulse/this.clock.effectiveBpmAt(position);
      const phase = this.metronomePhaseTime ?? this.nextMetronomeBeat ?? this.audioContext.currentTime;
      const pulses=signature.metricBeats?(position-signature.start+(signature.metricPhase??0))/pulse:position;
      const fraction=pulses-Math.floor(pulses);
      const origin = phase + fraction * interval;
      return origin + Math.max(0, Math.ceil((this.audioContext.currentTime + .025 - origin) / interval)) * interval;
    }
    metronomeRunning() {
      return Boolean(this.clock.running||this.countIn||this.loopGap||
        (this.waitingForInput&&!this.practicePaused));
    }
    syncMetronomeIndicator(){
      if(!this.tempoNavigator)return;
      const active=this.metronomeRunning();
      if(!active&&this.metronomeWasRunning){
        this.metronomeAudio.stopAll();
        this.tempoBeatAnchor=null;
        this.nextMetronomeBeat=this.audioContext.currentTime+.025;
      }
      this.metronomeWasRunning=active;
      this.tempoNavigator.metronome(this.metronomeInput.checked,active);
    }
    nextMetricBeat(position) {
      let low=0,high=this.metricBeats.length;
      while(low<high){
        const middle=(low+high)>>>1;
        if(this.metricBeats[middle].q<position-EPSILON)low=middle+1;
        else high=middle;
      }
      return low;
    }
    scheduleMetricBeat(beat,index,anchor,when) {
      const key=`metric-${anchor}-${index}`;
      if(this.metronomeAudio.beatKeys.has(key))return;
      this.metronomeAudio.scheduleClick(key,when,beat.accent==='PRIMARY');
      this.stage.dataset.metronomeBeatCounter=String(++this.metronomeBeatCounter);
      this.metronomePhaseTime=when;
      this.nextMetronomeBeat=when+60/this.practicePulseBpm(beat.q);
    }
    scheduleMetricClicks(now) {
      if(this.countIn||this.loopGap)return;
      const anchor=this.clock.anchorAudioTime;
      if(this.tempoBeatAnchor!==anchor){
        this.tempoBeatAnchor=anchor;
        this.nextScoreBeat=this.nextMetricBeat(this.clock.anchorQuarter);
      }
      const limit=this.currentLoop()?.end??this.totalQuarters;
      const gated=this.practiceEnabled()?this.expectedPracticeEvent?.start??Infinity:Infinity;
      while(this.nextScoreBeat<this.metricBeats.length){
        const beat=this.metricBeats[this.nextScoreBeat];
        if(beat.q>=limit-EPSILON||beat.q>gated+EPSILON)break;
        const when=this.clock.quarterToAudioTime(beat.q);
        if(when>now+.25)break;
        this.nextScoreBeat++;
        if(when<now-.06)continue;
        this.scheduleMetricBeat(beat,this.nextScoreBeat-1,anchor,Math.max(now,when));
      }
    }
    scheduleMetronome() {
      if (!this.metronomeAudio || !this.metronomeInput.checked || this.audioContext.state !== 'running') return;
      if(this.tempoNavigator&&!this.metronomeRunning())return;
      const now = this.audioContext.currentTime;
      if(this.metricEnabled && (this.countIn||this.loopGap||this.clock.running)){
        this.scheduleMetricClicks(now);
        return;
      }
      if(this.metricEnabled&&!this.signatureAt(this.clock.position).pulseQ)return;
      if(this.clock.running&&this.clock.tempo.length){
        const anchor=this.clock.anchorAudioTime;
        if(this.tempoBeatAnchor!==anchor){
          this.metronomeAudio.stopAll();
          this.tempoBeatAnchor=anchor;
          this.nextScoreBeat=this.scoreBeatPositions.length ? 0 : Math.ceil(this.clock.position-EPSILON);
        }
        const position=this.clock.position-EPSILON;
        const mapped=this.scoreBeatPositions;
        if(mapped.length){
          while(this.nextScoreBeat<mapped.length&&mapped[this.nextScoreBeat]<position)this.nextScoreBeat++;
        }else this.nextScoreBeat=Math.max(this.nextScoreBeat,Math.ceil(position));
        const nextBeat=()=>mapped.length ? mapped[this.nextScoreBeat]??Infinity : this.nextScoreBeat;
        while(Number.isFinite(nextBeat())&&this.clock.quarterToAudioTime(nextBeat())<=now+.1){
          const when=this.clock.quarterToAudioTime(nextBeat());
          this.nextScoreBeat++;
          this.metronomeAudio.scheduleClick(`steady-${++this.metronomeBeatCounter}`,when,false);
          this.stage.dataset.metronomeBeatCounter=String(this.metronomeBeatCounter);
          this.metronomePhaseTime=when;
        }
        this.metronomeAudio.beatKeys.clear();
        this.nextMetronomeBeat=Number.isFinite(nextBeat())?this.clock.quarterToAudioTime(nextBeat()):now+60/this.clock.effectiveBpmAt(this.clock.position);
        return;
      }
      this.tempoBeatAnchor=null;
      const interval = 60 / this.practicePulseBpm(this.clock.position);
      // After tab suspension skip elapsed beats instead of emitting a burst.
      if (this.nextMetronomeBeat < now - interval) this.nextMetronomeBeat += Math.ceil((now - this.nextMetronomeBeat) / interval) * interval;
      while (this.nextMetronomeBeat <= now + .1) {
        this.metronomeAudio.scheduleClick(`steady-${++this.metronomeBeatCounter}`, this.nextMetronomeBeat, false);
        this.stage.dataset.metronomeBeatCounter = String(this.metronomeBeatCounter);
        this.nextMetronomeBeat += interval;
      }
      // Unique keys never need to accumulate for this monotonic scheduler.
      this.metronomeAudio.beatKeys.clear();
    }
    changeBpm(interaction = false) {
      const raw = this.bpmInput.value.trim();
      if(/^\d+$/.test(raw)&&Number(raw)>=20&&Number(raw)<=bpmMaximum)this.setUserBpm(Number(raw)*(this.tempoDisplayUnit??1),interaction);
      else this.syncTempoControls();
    }
    setUserBpm(value, interaction = true) {
      const original=value===null;
      const unit=this.tempoDisplayUnit??1;
      const bpm=original
        ? global.__PLAY12_MAIN__ ? clamp(this.clock.originalBpm,20*unit,bpmMaximum*unit) : this.clock.originalBpm
        : value;
      if(!Number.isFinite(bpm)||!original&&(bpm<20*unit||bpm>bpmMaximum*unit))return;
      if(bpm===this.clock.bpm&&original===Boolean(this.clock.originalTempoSelected)){
        if(interaction)global.dispatchEvent(new CustomEvent('play12:tempo-change'));
        return;
      }
      const nowAudio=this.audioContext.currentTime;
      const position=this.clock.position;
      const previousBpm=this.clock.effectiveBpmAt(position);
      const remaining=new Map();
      for(const [key,voice] of this.audio.voices){
        if(voice.startedAt<=nowAudio&&voice.endsAt>nowAudio)
          remaining.set(key,this.clock.advanceBySeconds(position,voice.endsAt-nowAudio));
      }
      this.audio.stopAll(nowAudio, false, true);
      this.clock.setBpm(bpm,original);
      const effective=this.clock.effectiveBpmAt(position);
      if(this.countIn){
        const count=this.countIn;
        const progress=Math.max(0,nowAudio-count.startedAt)*previousBpm/60;
        if(nowAudio>=count.startedAt)count.startedAt=nowAudio-progress*60/effective;
        count.endsAt=count.startedAt+count.plan.quarters*60/effective;
        this.stage.dataset.countInEndsAudioTime=String(count.endsAt);
        this.scheduleCountIn(nowAudio);
        this.schedulePlaybackAnchor(count.selected,count.endsAt);
      }else if(this.loopGap)this.scheduleLoopGapMetronome(position);
      // Retime only the remaining audio duration; waiting for an answer never extends a note.
      for (const [key, voice] of this.audio.voices) {
        if (voice.startedAt > nowAudio || !(voice.endsAt > nowAudio)) continue;
        const end=remaining.get(key);
        if(end==null)continue;
        voice.endsAt=nowAudio+this.clock.secondsBetween(position,end);
        this.audio.noteKeys.add(key);
        const robot = key.startsWith('robot:') ? this.robotEvents.get(key.slice(6)) : null;
        if (robot) robot.endsAt = voice.endsAt;
        const gain = voice.gain.gain;
        if (gain.cancelAndHoldAtTime) gain.cancelAndHoldAtTime(nowAudio);
        else { gain.cancelScheduledValues(nowAudio); gain.setValueAtTime(Math.max(.0001, gain.value), nowAudio); }
        gain.exponentialRampToValueAtTime(.0001, voice.endsAt);
        this.audio.noteOff(key, voice.endsAt, true, true);
      }
      if (this.clock.running && !this.loopGap) this.scheduleAhead();
      if (this.metronomeAudio && this.metronomeInput.checked) {
        const now = this.audioContext.currentTime;
        const next = this.metronomeAudio.pendingBeatVisuals.find(beat => beat.when >= now)?.when ?? this.nextMetronomeBeat;
        this.metronomeAudio.stopAll();
        this.tempoBeatAnchor=null;
        if(this.metricEnabled&&this.countIn)this.scheduleCountIn(nowAudio);
        if(this.metricEnabled&&this.loopGap)this.scheduleLoopGapMetronome(position);
        this.nextMetronomeBeat = now + Math.max(0, next - now) * previousBpm / effective;
        this.metronomePhaseTime = this.nextMetronomeBeat;
        const expected = this.waitingForInput || this.expectedPracticeEvent;
        if (expected) {
          this.clearPracticeCandidate();
          expected.expectedAudioTime = this.clock.running ? this.clock.quarterToAudioTime(expected.start) : now + (expected.expectedAudioTime - now) * previousBpm / effective;
        }
        this.scheduleMetronome();
      }
      this.syncTempoControls();
      this.saveTempoSettings();
      if(interaction)global.dispatchEvent(new CustomEvent('play12:tempo-change',{detail:{changed:true}}));
    }
    adjustBpm(delta) {
      const unit=this.tempoDisplayUnit??1;
      this.setUserBpm(clamp(this.clock.bpm+Number(delta||0)*unit,20*unit,bpmMaximum*unit));
    }
    setLoopGapVisibility(active) {
      this.stage.classList.toggle("is-loop-gap", active);
    }
    scheduleLoopGapMetronome(fromQuarter) {
      if (!this.loopGap || !this.metronomeInput.checked) return;
      const { start, end, signature } = this.loopGap;
      if(signature.metricBeats){
        const source=this.metronomeAudio??this.audio;
        const pulse=signature.pulseQ;
        if(!pulse)return;
        for(let i=0,q=start;q<end-EPSILON;i++,q=start+i*pulse){
          if(q>fromQuarter+EPSILON)source.scheduleClick(`metric-gap-${this.loopWrapCount}-${i}`,this.clock.quarterToAudioTime(q),i===0);
        }
        return;
      }
      if(this.metronomeAudio)return;
      const firstBeat = Math.max(0, Math.ceil((fromQuarter - start + EPSILON) / signature.beatQuarters));
      for (let index = firstBeat; index < signature.beats * LOOP_EMPTY_ROUNDS; index++) {
        const quarter = start + index * signature.beatQuarters;
        if (quarter >= end - EPSILON) break;
        this.audio.scheduleClick(`loop-gap-${this.loopWrapCount}-${index}`, this.clock.quarterToAudioTime(quarter), index % signature.beats === 0);
      }
    }
    startLoopGap(loop) {
      this.audio.stopAll();
      const signature = this.signatureAt(loop.end - EPSILON);
      const start = loop.end;
      const end = start + signature.measureQuarters * LOOP_EMPTY_ROUNDS;
      this.loopGap = { loop, signature, rounds: LOOP_EMPTY_ROUNDS, start, end };
      this.clock.setCeiling(end);
      this.clock.start(start, this.audioContext.currentTime);
      this.lastPlaybackPosition = start;
      this.setLoopGapVisibility(true);
      this.paint(loop.start - signature.measureQuarters * LOOP_EMPTY_ROUNDS);
      this.scheduleLoopGapMetronome(start - EPSILON * 2);
      this.stage.dataset.loopGapState = "empty-round";
      this.stage.dataset.loopGapStart = String(start);
      this.stage.dataset.loopGapEnd = String(end);
      this.stage.dataset.loopGapRounds = String(LOOP_EMPTY_ROUNDS);
      this.updateControls();
    }
    finishLoopCycle(loop) {
      const cycleAt = this.clock.quarterToAudioTime(this.loopGap?.end ?? loop.end);
      this.resetRobotNotes();
      this.audio.stopAll();
      this.loopGap = null;
      this.setLoopGapVisibility(false);
      this.clock.setCeiling(Infinity);
      if (this.practiceEnabled()) this.preparePractice(loop.start);
      this.loopWrapCount += 1;
      this.stage.dataset.loopWrapCount = String(this.loopWrapCount);
      const publishCompletedLoop = () => global.dispatchEvent(new CustomEvent('play12:practice-loop-complete', {detail: {
        practice: this.practiceEnabled(),
        from: Number(this.loopStartInput.value),
        to: Number(this.loopEndInput.value),
        wrapCount: this.loopWrapCount
      }}));
      if (this.preCountEnabled()) { this.beginPreCount(loop.start, cycleAt); publishCompletedLoop(); return; }
      this.schedulePlaybackAnchor(loop.start, cycleAt);
      this.stage.dataset.loopGapState = "off";
      publishCompletedLoop();
      this.startMusicalAttempt(loop.start, cycleAt, false);
      this.paint(loop.start);
      this.pulseAt(loop.start);
    }
    currentLoop() {
      if (this.tutorialListen || this.tutorialWholePiece || !this.rounds.length || !this.loopInput.checked || this.roundBoard?.root.hidden || this.roundBoard?.root.inert) return null;
      const startIndex = Number(this.loopStartInput.value);
      const endIndex = Math.max(startIndex, Number(this.loopEndInput.value));
      return { start: this.rounds[startIndex].start, end: this.rounds[endIndex].end };
    }
    scheduleAhead() {
      if (!this.clock.running) return;
      const nowQ = this.clock.position;
      this.syncRobotNotes(nowQ);
      const loop = this.currentLoop();
      const practiceLimit = this.practiceEnabled() && this.expectedPracticeEvent ? this.expectedPracticeEvent.start : Infinity;
      const hardEnd = Math.min(loop ? loop.end : this.totalQuarters, this.pauseTarget == null ? Infinity : this.pauseTarget, practiceLimit);
      const horizon = practiceScheduleEnd(Math.min(hardEnd, this.clock.advanceBySeconds(nowQ,.15)), practiceLimit);
      for (let i = this.practiceEnabled() ? this.eventsByStart.length : this.firstEventAt(nowQ - EPSILON); i < this.eventsByStart.length; i++) {
        const event = this.eventsByStart[i];
        if (event.start >= hardEnd - EPSILON || event.start > horizon + EPSILON) break;
        if (Number.isFinite(practiceLimit) && event.start >= practiceLimit - EPSILON) continue;
        if (event.start + EPSILON < nowQ || event.start > horizon + EPSILON) continue;
        if (this.musicAudioInput.checked) {
          const end=Math.min(event.start+event.duration,hardEnd);
          this.audio.scheduleNote(event,this.clock.quarterToAudioTime(event.start),end-event.start,
            this.clock.bpm,this.clock.secondsBetween(event.start,end));
        }
      }
      if ((this.metronomeInput.checked && !this.metronomeAudio)) {
        const first = Math.ceil((nowQ + this.timelineOffset - EPSILON) / this.beatQuarters);
        const last = Math.floor((horizon + this.timelineOffset + EPSILON) / this.beatQuarters);
        for (let i = first; i <= last; i++) {
          const q = i * this.beatQuarters - this.timelineOffset;
          if (Number.isFinite(practiceLimit) && q >= practiceLimit - EPSILON) continue;
          this.audio.scheduleClick(`beat-${i}`, this.clock.quarterToAudioTime(q), ((i % this.beatsPerMeasure) + this.beatsPerMeasure) % this.beatsPerMeasure === 0);
        }
      }
    }
    pulseAt(position) {
      const index = Math.floor((position + this.timelineOffset + EPSILON) / this.stepQuarters);
      if (index === this.lastPulseIndex) return;
      this.lastPulseIndex = index;
      const q = index * this.stepQuarters - this.timelineOffset;
      if(this.fermataHolds?.some(h=>h.start<=q&&q<h.end))return;
      const round = this.signatureAt(q);
      const strong = Math.abs(q - round.start) < this.stepQuarters / 3;
      this.pulse.classList.remove("is-pulsing", "is-strong");
      void this.pulse.offsetWidth;
      this.pulse.classList.add("is-pulsing");
      if (strong) this.pulse.classList.add("is-strong");
      this.stage.dataset.lastPulseQuarter = String(q);
      this.stage.dataset.lastPulseStrong = String(strong);
    }
    formatTime(seconds) {
      const value = Math.max(0, Math.floor(seconds + EPSILON));
      return `${String(Math.floor(value / 60)).padStart(2, "0")}:${String(value % 60).padStart(2, "0")}`;
    }
    updateProgress(position) {
      const q = clamp(position, 0, this.totalQuarters);
      const progress = this.totalQuarters ? q / this.totalQuarters : 0;
      if (this.progressHead) this.progressHead.style.left = `${this.progressStartX + progress * (this.progressEndX - this.progressStartX)}px`;
      this.timecode.textContent = `${this.formatTime(this.clock.secondsBetween(0,q))} / ${this.formatTime(this.clock.secondsBetween(0,this.totalQuarters))}`;
      this.stage.dataset.progress = String(progress);
      const roundPosition=this.countIn?.selected ?? this.loopGap?.loop.start ?? q;
      this.roundNavigator?.update(roundPosition);
      this.roundBoard?.update(roundPosition);
    }
    triggerContacts(from, to) {
      if (from == null || to < from) return;
      const contacts = [];
      for (let i = this.firstEventAt(from - EPSILON); i < this.eventsByStart.length && this.eventsByStart[i].start <= to + EPSILON; i++) contacts.push(this.eventsByStart[i]);
      if (!contacts.length) return;
      this.playline.classList.remove("is-note-on");
      void this.playline.offsetWidth;
      this.playline.classList.add("is-note-on");
      for (const {group} of contacts) {
        if (!group) continue;
        group.classList.remove("is-note-on-event");
        void group.getBoundingClientRect();
        group.classList.add("is-note-on-event");
        setTimeout(() => group.classList.remove("is-note-on-event"), 230);
      }
      this.stage.dataset.lastContactEvent = contacts.map(event => event.id).join(",");
      this.stage.dataset.lastContactQuarter = String(contacts[0].start);
    }
    paint(position) {
      this.displayPosition = position;
      const playlineY = this.executionY();
      this.updateScoreWindow(position, playlineY, this.countIn?.selected ?? position);
      // SVG coordinates retain the score's global pickup padding; playback time
      // is normalized so the first sounding event is q=0.
      const q=position+this.timelineOffset;
      const distance=this.countIn && this.preCountView?.project
        ? this.preCountView.project(q)
        : this.svg.projectTime?.(q) ?? q / this.stepQuarters * this.cellHeight;
      const scoreY = playlineY - this.originY + distance;
      this.svg.style.transform = `translateY(${scoreY + Number(this.svg.dataset.windowShiftY || 0)}px)`;
      this.stage.dataset.musicalPosition = String(this.clock.position);
      this.stage.dataset.displayPosition = String(position);
      const soundingMidis = [];
      const measureQuarters = this.signatureAt(position).measureQuarters;
      const sounding = this.clock.running && !this.countIn && !this.preRollPrep && !this.loopGap;
      // Older notes are already at the minimum opacity; future notes are unchanged.
      // Include the previous window so seeks and loop wraps update both sides.
      const previous = this.previousPaintPosition;
      const first = previous == null ? 0 : this.firstEventAt(Math.min(previous, position) - this.longestEvent - 4 * this.longestMeasure);
      const end = previous == null ? Infinity : Math.max(previous, position) + EPSILON;
      this.previousPaintPosition = position;
      for (let i = first; i < this.eventsByStart.length && this.eventsByStart[i].start <= end; i++) {
        const event = this.eventsByStart[i];
        let state = "upcoming", opacity = 1;
        const expected = !!this.waitingForInput?.events.includes(event);
        if (sounding && position >= event.start && position < event.start + event.duration) {
          state = "active";
          soundingMidis.push(event.midi);
        }
        else if (position >= event.start + event.duration) {
          const age = position - event.start - event.duration;
          state = age <= measureQuarters ? "played" : "faded";
          if (state === "played") opacity = .72;
          if (state === "faded") opacity = Math.max(.06, 1 - (age - measureQuarters) / (3 * measureQuarters));
        }
        if (!event.group) continue;
        if (event.paintedExpected !== expected) {
          event.group.classList.toggle("is-practice-expected", expected);
          event.paintedExpected = expected;
        }
        if (event.paintedState !== state) {
          event.group.dataset.noteState = state;
          event.group.classList.toggle("is-active", state === "active");
          event.group.classList.toggle("is-played", state === "played");
          event.group.classList.toggle("is-faded", state === "faded");
          event.paintedState = state;
        }
        if (event.paintedOpacity !== opacity) {
          event.group.style.opacity = String(opacity);
          event.paintedOpacity = opacity;
        }
      }
      if (this.pianoView) this.pianoView.setActiveMidis(this.practiceEnabled() ? [] : soundingMidis, "playback");
      this.updateProgress(this.clock.position);
      this.positionOutput.value = `${position < 0 ? "Подводка" : "Позиция"}: ${position.toFixed(2)} q`;
      this.emitState();
    }
    updateControls() {
      this.syncMetronomeIndicator();
      const busy = this.clock.running || !!this.preRollPrep || !!this.countIn || !!this.waitingForInput || !!this.loopGap;
      this.playButton.disabled = this.emptyMain || busy;
      this.pauseButton.disabled = !busy || this.pauseTarget != null;
      this.stage.dataset.state = this.preRollPrep ? "pre-roll-prep" : this.countIn ? "count-in" : this.loopGap ? "loop-gap" : this.waitingForInput ? "waiting_for_input" : this.pauseTarget != null ? "pause-queued" : this.clock.running ? "playing" : "paused";
      const playing = this.clock.running && this.clock.position < this.totalQuarters - EPSILON;
      const paused = this.stage.dataset.state === 'paused' && this.clock.position > EPSILON && this.clock.position < this.totalQuarters - EPSILON;
      this.playButton.classList.toggle('is-transport-active', playing);
      this.pauseButton.classList.toggle('is-transport-active', paused);
      this.playButton.setAttribute('aria-pressed', String(playing));
      this.pauseButton.setAttribute('aria-pressed', String(paused));
      if (this.preRollPrep) this.positionOutput.value = `Подготовка · позиция ${this.preRollPrep.selected.toFixed(2)} q`;
      else if (this.countIn) this.positionOutput.value = `Count-in · позиция ${this.countIn.selected.toFixed(2)} q`;
      else if (this.loopGap) this.positionOutput.value = "Loop · пустой такт";
      else if (this.waitingForInput) this.positionOutput.value = `Practice · ожидается ${this.stage.dataset.expectedPitches}`;
      else if (this.pauseTarget != null) this.positionOutput.value = `Pause на ${this.pauseTarget.toFixed(2)} q`;
      this.emitState();
    }
    flashBeatLamp(beat) {
      if(this.metronomeInput.checked&&this.metronomeRunning())this.tempoNavigator?.pulse();
      if (!this.beatLamp) return;
      this.beatLamp.classList.remove("is-beat", "is-accent");
      void this.beatLamp.offsetWidth;
      this.beatLamp.classList.add("is-beat");
      this.roundBoard?.pulse();
      if (beat.accent) this.beatLamp.classList.add("is-accent");
      this.stage.dataset.lastBeatLampKey = beat.key;
      this.stage.dataset.lastBeatLampAudioTime = String(beat.when);
    }
    tick() {
      this.syncTempoReference();
      this.expireRobotNotes();
      this.expirePracticeCandidate();
      const rhythmicExpected = this.waitingForInput || this.expectedPracticeEvent;
      if (rhythmicExpected && !this.practicePaused && this.metronomeAudio && this.metronomeInput.checked && (!this.metricEnabled||this.signatureAt(rhythmicExpected.start).pulseQ) && Number.isFinite(rhythmicExpected.expectedAudioTime)) {
        const window = practiceBeatWindow(rhythmicExpected.expectedAudioTime, this.audioContext.currentTime, this.practicePulseBpm(rhythmicExpected.start));
        this.stage.dataset.practiceTimingWindow = window.accepted ? 'open' : 'closed';
        this.stage.dataset.practiceBeatWindowAudioTime = String(window.when);
      } else this.stage.dataset.practiceTimingWindow = this.practicePaused ? 'paused' : 'free';
      this.metronomeAudio?.flushBeatVisuals(this.audioContext.currentTime, beat => this.flashBeatLamp(beat));
      this.audio.flushBeatVisuals(this.audioContext.currentTime, beat => this.flashBeatLamp(beat));
      if (this.preRollPrep) {
        if (this.audioContext.currentTime >= this.preRollPrep.endsAt) {
          this.preRollPrep = null;
          this.stage.classList.remove("is-preroll-prep");
          this.updateControls();
        }
      } else if (this.countIn) {
        const progress = clamp((this.audioContext.currentTime - this.countIn.startedAt) / (this.countIn.endsAt - this.countIn.startedAt), 0, 1);
        const visual = this.countIn.selected - this.countIn.plan.quarters * (1 - progress);
        this.paint(visual);
        this.pulseAt(visual);
        if (progress >= 1) {
          const selected = this.countIn.selected;
          const startAt = this.countIn.endsAt;
          this.countIn = null;
          this.setPreRollVisibility(selected, false);
          this.startMusicalAttempt(selected, startAt, true);
          if (this.waitingForInput) {
            this.frame = requestAnimationFrame(() => this.tick());
            return;
          }
        }
      } else if (this.loopGap) {
        const q = this.clock.position;
        const visualPosition = this.loopGap.loop.start - this.loopGap.signature.measureQuarters * this.loopGap.rounds + (q - this.loopGap.start);
        this.paint(visualPosition);
        this.pulseAt(q);
        this.positionOutput.value = "Loop · пустой такт";
        if (q >= this.loopGap.end - EPSILON) this.finishLoopCycle(this.loopGap.loop);
      } else if (this.clock.running) {
        let q = this.clock.position;
        const loop = this.currentLoop();
        this.completeEmptyPracticeRounds(this.lastPlaybackPosition ?? q, Math.min(q, loop?.end ?? q));
        if (this.practiceEnabled() && this.expectedPracticeEvent && q >= this.expectedPracticeEvent.start - EPSILON) {
          this.enterPracticeWait();
        } else if (this.pauseTarget != null && q >= this.pauseTarget - EPSILON) {
          q = this.pauseTarget;
          this.clock.pause(q);
          this.roundBoard?.suggestRepeatAtPause?.(q);
          this.audio.stopAll();
          this.pauseTarget = null;
          this.clearNoteOnEffects();
          this.paint(q);
          this.pulseAt(q);
          this.updateControls();
        } else if (loop && q >= loop.end - EPSILON) {
          if (this.loopGapInput?.value === "empty-round") this.startLoopGap(loop);
          else this.finishLoopCycle(loop);
        } else if (q >= this.totalQuarters) {
          this.pauseImmediate(this.totalQuarters);
        } else {
          this.paint(q);
          this.pulseAt(q);
          this.triggerContacts(this.lastPlaybackPosition, q);
          this.lastPlaybackPosition = q;
          this.scheduleAhead();
        }
      }
      this.frame = requestAnimationFrame(() => this.tick());
    }
  }

  // Main's approved UI cycle; legacy renderer resolution support remains unchanged.
  const MAIN_GRIDS = Object.freeze(['1/4','1/8','1/16']);
  const mainGridState = current => {
    const index=Math.max(0,MAIN_GRIDS.indexOf(current)),grid=MAIN_GRIDS[index];
    return {grid,multiplier:Number(grid.split('/')[1])/4,next:MAIN_GRIDS[(index+1)%MAIN_GRIDS.length]};
  };
  const nextGridResolution = (current, recommended) => {
    const options = ['1/4', '1/8', '1/16', '1/32', '1/64'];
    const minimum = options.includes(recommended) ? recommended : options[0];
    const next = options[options.indexOf(current) + 1];
    return next && options.indexOf(next) >= options.indexOf(minimum) ? next : minimum;
  };

  global.Play12Playback = { preCountPlan, practiceBeatWindow, nextGridResolution, mainGridState, start: options => new Controller(options), effectiveMidiPitch, practiceScheduleEnd, findPracticeEvent, classifyPracticeTiming, PRACTICE_TIMING, LOOP_EMPTY_ROUNDS, PlaybackClock };
})(window);

