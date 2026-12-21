/* 好友房实时语音聊天（WebRTC Mesh Audio + Cloudflare Realtime TURN 中继 + Perfect Negotiation 防撞车） */
(function () {
  const MJ = window.MJ;

  const STUN_FALLBACK = {
    iceServers: [
      { urls: ["stun:stun.cloudflare.com:3478", "stun:stun.cloudflare.com:443", "stun:stun.l.google.com:19302"] },
    ],
    iceTransportPolicy: "all",
  };
  const ICE_CACHE_TURN_MS = 2 * 3600 * 1000; // TURN 凭证 4h 有效，2h 后自动续签
  const ICE_CACHE_FALLBACK_MS = 30 * 1000;

  MJ.Voice = class VoiceChat {
    constructor(game, callbacks) {
      this.game = game;
      this.cb = callbacks || {};
      this.peers = new Map(); // srvSeat -> { pc, polite, makingOffer, ignoreOffer, pendingCandidates, retries, restartTimer }
      this.sigQueues = new Map(); // srvSeat -> Promise chain
      this.audios = new Map(); // srvSeat -> HTMLAudioElement
      this.analysers = new Map(); // srvSeat -> { analyser, buf }
      this.localStream = null;
      this.audioCtx = null;
      this.micOn = false;
      this.speakerOn = true;
      this.speaking = new Set(); // srvSeat set
      this.vadIv = null;
      this.closed = false;
      this.iceConfig = null;
      this.iceExpiresAt = 0;
      this.icePromise = null;
      this.turnActive = false;
      this.startVAD();
    }

    supported() {
      return typeof RTCPeerConnection !== "undefined" && !!(navigator.mediaDevices && navigator.mediaDevices.getUserMedia);
    }

    async loadIceConfig(force = false) {
      if (!force && this.iceConfig && Date.now() < this.iceExpiresAt) {
        return this.iceConfig;
      }
      if (this.icePromise) return this.icePromise;
      this.icePromise = (async () => {
        const ctrl = typeof AbortController !== "undefined" ? new AbortController() : null;
        const timer = ctrl ? setTimeout(() => ctrl.abort(), 5000) : null;
        try {
          const res = await fetch("/api/turn", {
            credentials: "same-origin",
            cache: "no-store",
            signal: ctrl ? ctrl.signal : undefined,
          });
          if (!res.ok) throw new Error(`HTTP ${res.status}`);
          const data = await res.json();
          if (!data || !Array.isArray(data.iceServers) || !data.iceServers.length) {
            throw new Error("empty iceServers");
          }
          this.turnActive = !!data.turn;
          this.iceConfig = {
            iceServers: data.iceServers,
            iceTransportPolicy: "all",
          };
          this.iceExpiresAt = Date.now() + (this.turnActive ? ICE_CACHE_TURN_MS : ICE_CACHE_FALLBACK_MS);
          return this.iceConfig;
        } catch (err) {
          console.warn("voice turn fetch fallback to STUN:", err && err.message ? err.message : err);
          this.turnActive = false;
          this.iceConfig = STUN_FALLBACK;
          this.iceExpiresAt = Date.now() + ICE_CACHE_FALLBACK_MS;
          return this.iceConfig;
        } finally {
          if (timer) clearTimeout(timer);
          this.icePromise = null;
        }
      })();
      return this.icePromise;
    }

    async toggleMic() {
      if (this.micOn) {
        this.setMicEnabled(false);
        return false;
      }
      if (!this.supported()) {
        this.cb.onToast && this.cb.onToast("当前浏览器不支持语音通话，请用 Safari / Chrome 打开");
        return false;
      }
      if (!this.localStream) {
        try {
          this.localStream = await navigator.mediaDevices.getUserMedia({
            audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
            video: false,
          });
          this.setupAnalyser(this.game.mySrvSeat, this.localStream);
        } catch (err) {
          this.cb.onToast && this.cb.onToast("未允许麦克风权限（仍可正常听牌友说话）");
          return false;
        }
      }
      this.setMicEnabled(true);
      // Warm up TURN credentials and attach audio track to all active peers
      await this.loadIceConfig();
      const track = this.localStream && this.localStream.getAudioTracks()[0];
      if (!track) return this.micOn;
      for (const [srv, peer] of this.peers.entries()) {
        const sender = peer.pc.getSenders().find((s) => s.track && s.track.kind === "audio");
        if (sender) {
          sender.replaceTrack(track).catch(() => {});
        } else {
          peer.pc.addTrack(track, this.localStream);
          this.negotiate(srv, peer);
        }
      }
      if (this.game.state) this.syncPeers(this.game.state);
      return true;
    }

    setMicEnabled(on) {
      this.micOn = !!on;
      if (this.localStream) {
        this.localStream.getAudioTracks().forEach((t) => { t.enabled = this.micOn; });
      }
      if (!this.micOn) this.speaking.delete(this.game.mySrvSeat);
      this.game.send({ type: "mic", on: this.micOn });
      this.cb.onState && this.cb.onState(this.micOn, this.speakerOn, [...this.speaking]);
    }

    toggleSpeaker() {
      this.speakerOn = !this.speakerOn;
      for (const el of this.audios.values()) {
        el.muted = !this.speakerOn;
        if (this.speakerOn) el.play().catch(() => {});
      }
      this.cb.onState && this.cb.onState(this.micOn, this.speakerOn, [...this.speaking]);
      return this.speakerOn;
    }

    unlockAudio() {
      if (this.audioCtx && this.audioCtx.state === "suspended") {
        this.audioCtx.resume().catch(() => {});
      }
      for (const el of this.audios.values()) {
        if (this.speakerOn) el.play().catch(() => {});
      }
    }

    syncPeers(state) {
      if (this.closed || !state || !state.players || typeof RTCPeerConnection === "undefined") return;
      const mySeat = state.mySeat;
      if (mySeat < 0) return;
      const activeHumans = new Set();
      for (const p of state.players) {
        if (!p.isAI && p.online && p.seat !== mySeat) {
          activeHumans.add(p.seat);
          if (!this.peers.has(p.seat)) {
            this.ensurePeer(p.seat, mySeat > p.seat);
          }
        }
      }
      for (const srv of [...this.peers.keys()]) {
        if (!activeHumans.has(srv)) this.closePeer(srv);
      }
    }

    async ensurePeer(srvSeat, shouldOffer) {
      const existing = this.peers.get(srvSeat);
      if (existing) return existing;
      const iceConfig = await this.loadIceConfig();
      if (this.closed) return null;
      const again = this.peers.get(srvSeat);
      if (again) return again;

      const mySeat = this.game.mySrvSeat;
      const pc = new RTCPeerConnection(iceConfig);
      const peer = {
        pc,
        polite: mySeat < srvSeat,
        makingOffer: false,
        ignoreOffer: false,
        needsRenegotiate: false,
        pendingCandidates: [],
        retries: 0,
        restartTimer: null,
      };
      this.peers.set(srvSeat, peer);

      if (this.localStream) {
        for (const t of this.localStream.getAudioTracks()) {
          pc.addTrack(t, this.localStream);
        }
      }

      pc.onicecandidate = (e) => {
        if (e.candidate && !this.closed) {
          this.game.send({ type: "rtc", toSeat: srvSeat, data: { candidate: e.candidate } });
        }
      };

      pc.ontrack = (e) => {
        const stream = e.streams && e.streams[0];
        if (!stream) return;
        let audio = this.audios.get(srvSeat);
        if (!audio) {
          audio = document.createElement("audio");
          audio.autoplay = true;
          audio.playsInline = true;
          audio.muted = !this.speakerOn;
          audio.style.display = "none";
          document.body.appendChild(audio);
          this.audios.set(srvSeat, audio);
        }
        audio.srcObject = stream;
        audio.play().catch(() => {});
        this.setupAnalyser(srvSeat, stream);
      };

      const onStateChange = () => {
        if (this.closed || this.peers.get(srvSeat) !== peer) return;
        const st = pc.connectionState || pc.iceConnectionState;
        if (st === "connected" || st === "completed") {
          peer.retries = 0;
          clearTimeout(peer.restartTimer);
          peer.restartTimer = null;
        } else if (st === "failed" || st === "disconnected") {
          if (st === "disconnected" && peer.restartTimer) return;
          clearTimeout(peer.restartTimer);
          peer.restartTimer = setTimeout(() => {
            peer.restartTimer = null;
            if (this.closed || this.peers.get(srvSeat) !== peer) return;
            const cur = pc.connectionState || pc.iceConnectionState;
            if (cur === "connected" || cur === "completed") return;
            if (peer.retries < 2) {
              peer.retries++;
              this.tryIceRestart(srvSeat, peer);
            } else if (cur === "failed") {
              this.closePeer(srvSeat);
              this.cb.onToast && this.cb.onToast("语音连接不稳定，可点击闭麦后重新开麦重连");
            }
          }, st === "failed" ? 400 : 2500);
        }
      };
      pc.onconnectionstatechange = onStateChange;
      pc.oniceconnectionstatechange = onStateChange;

      if (shouldOffer) {
        this.negotiate(srvSeat, peer);
      }
      return peer;
    }

    async tryIceRestart(srvSeat, peer) {
      if (this.closed || this.peers.get(srvSeat) !== peer) return;
      try {
        const freshCfg = await this.loadIceConfig(true);
        if (this.closed || this.peers.get(srvSeat) !== peer) return;
        if (typeof peer.pc.setConfiguration === "function") {
          peer.pc.setConfiguration(freshCfg);
        }
        await this.negotiate(srvSeat, peer, { iceRestart: true });
      } catch (e) {
        console.warn("voice ice restart err", e);
      }
    }

    async negotiate(srvSeat, peer, opts) {
      const pc = peer && peer.pc;
      if (!pc || this.closed || this.peers.get(srvSeat) !== peer) return;
      if (peer.makingOffer || pc.signalingState !== "stable") {
        peer.needsRenegotiate = true;
        return;
      }
      try {
        peer.makingOffer = true;
        peer.needsRenegotiate = false;
        const offerOpts = Object.assign({ offerToReceiveAudio: true }, opts || {});
        const offer = await pc.createOffer(offerOpts);
        if (this.closed || this.peers.get(srvSeat) !== peer) return;
        if (pc.signalingState !== "stable") {
          peer.needsRenegotiate = true;
          return;
        }
        await pc.setLocalDescription(offer);
        this.game.send({ type: "rtc", toSeat: srvSeat, data: { sdp: pc.localDescription } });
      } catch (e) {
        console.warn("voice offer err", e);
      } finally {
        peer.makingOffer = false;
      }
    }

    handleSignal(fromSeat, data) {
      if (this.closed || !data) return;
      const prev = this.sigQueues.get(fromSeat) || Promise.resolve();
      const next = prev
        .then(() => this._processSignal(fromSeat, data))
        .catch((e) => console.warn("voice signal err", e));
      this.sigQueues.set(fromSeat, next);
    }

    async _processSignal(fromSeat, data) {
      if (this.closed || !data) return;
      const peer = await this.ensurePeer(fromSeat, false);
      if (!peer || this.closed) return;
      const pc = peer.pc;

      if (data.sdp) {
        const desc = new RTCSessionDescription(data.sdp);
        const offerCollision = desc.type === "offer" && (peer.makingOffer || pc.signalingState !== "stable");
        peer.ignoreOffer = !peer.polite && offerCollision;
        if (peer.ignoreOffer) return;

        await pc.setRemoteDescription(desc);
        // Flush any ICE candidates that arrived before remoteDescription was applied
        while (peer.pendingCandidates.length) {
          const c = peer.pendingCandidates.shift();
          try { await pc.addIceCandidate(new RTCIceCandidate(c)); } catch {}
        }
        if (desc.type === "offer") {
          const answer = await pc.createAnswer();
          await pc.setLocalDescription(answer);
          this.game.send({ type: "rtc", toSeat: fromSeat, data: { sdp: pc.localDescription } });
        }
        if (peer.needsRenegotiate && pc.signalingState === "stable") {
          this.negotiate(fromSeat, peer);
        }
      } else if (data.candidate) {
        if (!pc.remoteDescription) {
          if (peer.pendingCandidates.length < 64) peer.pendingCandidates.push(data.candidate);
          return;
        }
        try {
          await pc.addIceCandidate(new RTCIceCandidate(data.candidate));
        } catch (err) {
          if (!peer.ignoreOffer) throw err;
        }
      }
    }

    setupAnalyser(srvSeat, stream) {
      try {
        const AC = window.AudioContext || window.webkitAudioContext;
        if (!AC) return;
        if (!this.audioCtx) this.audioCtx = new AC();
        const src = this.audioCtx.createMediaStreamSource(stream);
        const analyser = this.audioCtx.createAnalyser();
        analyser.fftSize = 256;
        src.connect(analyser);
        this.analysers.set(srvSeat, { analyser, buf: new Uint8Array(analyser.frequencyBinCount) });
      } catch {}
    }

    startVAD() {
      clearInterval(this.vadIv);
      this.vadIv = setInterval(() => {
        if (this.closed) return;
        let changed = false;
        for (const [srv, item] of this.analysers.entries()) {
          if (srv === this.game.mySrvSeat && !this.micOn) {
            if (this.speaking.delete(srv)) changed = true;
            continue;
          }
          item.analyser.getByteFrequencyData(item.buf);
          let sum = 0;
          for (let i = 0; i < item.buf.length; i++) sum += item.buf[i];
          const avg = sum / item.buf.length;
          const active = avg > 16;
          if (active && !this.speaking.has(srv)) { this.speaking.add(srv); changed = true; }
          else if (!active && this.speaking.has(srv)) { this.speaking.delete(srv); changed = true; }
        }
        if (changed) this.cb.onState && this.cb.onState(this.micOn, this.speakerOn, [...this.speaking]);
      }, 180);
    }

    closePeer(srvSeat) {
      const peer = this.peers.get(srvSeat);
      if (peer) {
        clearTimeout(peer.restartTimer);
        try { peer.pc.close(); } catch {}
        this.peers.delete(srvSeat);
      }
      this.sigQueues.delete(srvSeat);
      const audio = this.audios.get(srvSeat);
      if (audio) { audio.srcObject = null; audio.remove(); this.audios.delete(srvSeat); }
      this.analysers.delete(srvSeat);
      this.speaking.delete(srvSeat);
    }

    destroy() {
      this.closed = true;
      clearInterval(this.vadIv);
      for (const srv of [...this.peers.keys()]) this.closePeer(srv);
      if (this.localStream) {
        this.localStream.getTracks().forEach((t) => { try { t.stop(); } catch {} });
        this.localStream = null;
      }
      if (this.audioCtx) { try { this.audioCtx.close(); } catch {} this.audioCtx = null; }
      this.micOn = false;
      this.speaking.clear();
    }
  };
})();
