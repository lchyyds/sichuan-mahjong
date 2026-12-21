/* 好友房 P2P 实时语音聊天（WebRTC Mesh Audio，信令复用房间 WebSocket，0 额外服务器费用） */
(function () {
  const MJ = window.MJ;

  const ICE_CONFIG = {
    iceServers: [
      { urls: ["stun:stun.cloudflare.com:3478", "stun:stun.l.google.com:19302"] },
    ],
  };

  MJ.Voice = class VoiceChat {
    constructor(game, callbacks) {
      this.game = game;
      this.cb = callbacks || {};
      this.peers = new Map(); // srvSeat -> RTCPeerConnection
      this.audios = new Map(); // srvSeat -> HTMLAudioElement
      this.analysers = new Map(); // srvSeat -> { ctx, analyser, buf }
      this.localStream = null;
      this.audioCtx = null;
      this.micOn = false;
      this.speakerOn = true;
      this.speaking = new Set(); // srvSeat set
      this.vadIv = null;
      this.closed = false;
      this.startVAD();
    }

    supported() {
      return typeof RTCPeerConnection !== "undefined" && !!(navigator.mediaDevices && navigator.mediaDevices.getUserMedia);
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
      // Add track to existing peers and renegotiate cleanly
      const track = this.localStream.getAudioTracks()[0];
      for (const [srv, pc] of this.peers.entries()) {
        const sender = pc.getSenders().find((s) => s.track && s.track.kind === "audio");
        if (sender) sender.replaceTrack(track).catch(() => {});
        else if (track) {
          pc.addTrack(track, this.localStream);
          this.negotiate(srv, pc);
        }
      }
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
            this.createPeer(p.seat, mySeat > p.seat);
          }
        }
      }
      for (const srv of [...this.peers.keys()]) {
        if (!activeHumans.has(srv)) this.closePeer(srv);
      }
    }

    createPeer(srvSeat, shouldOffer) {
      const pc = new RTCPeerConnection(ICE_CONFIG);
      this.peers.set(srvSeat, pc);

      if (this.localStream) {
        for (const t of this.localStream.getAudioTracks()) {
          pc.addTrack(t, this.localStream);
        }
      }

      pc.onicecandidate = (e) => {
        if (e.candidate) {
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

      pc.onconnectionstatechange = () => {
        if (pc.connectionState === "failed") {
          this.closePeer(srvSeat);
        }
      };

      if (shouldOffer) {
        this.negotiate(srvSeat, pc);
      }
      return pc;
    }

    async negotiate(srvSeat, pc) {
      try {
        const offer = await pc.createOffer({ offerToReceiveAudio: true });
        await pc.setLocalDescription(offer);
        this.game.send({ type: "rtc", toSeat: srvSeat, data: { sdp: pc.localDescription } });
      } catch (e) {
        console.warn("voice offer err", e);
      }
    }

    async handleSignal(fromSeat, data) {
      if (this.closed || !data) return;
      let pc = this.peers.get(fromSeat);
      if (!pc) pc = this.createPeer(fromSeat, false);
      try {
        if (data.sdp) {
          await pc.setRemoteDescription(new RTCSessionDescription(data.sdp));
          if (data.sdp.type === "offer") {
            const answer = await pc.createAnswer();
            await pc.setLocalDescription(answer);
            this.game.send({ type: "rtc", toSeat: fromSeat, data: { sdp: pc.localDescription } });
          }
        } else if (data.candidate) {
          await pc.addIceCandidate(new RTCIceCandidate(data.candidate));
        }
      } catch (e) {
        console.warn("voice signal err", e);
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
      const pc = this.peers.get(srvSeat);
      if (pc) { try { pc.close(); } catch {} this.peers.delete(srvSeat); }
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
