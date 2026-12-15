using System;
using System.Collections;
using System.Collections.Generic;
using System.Linq;
using System.Text.RegularExpressions;
using Unity.WebRTC;
using UnityEngine;

namespace Clareza
{
    // Voice in the hall, person to person (WebRTC), the same way the web lobby does it, so people in the app and people
    // in a browser hear each other. The server never carries sound: it passes connection messages between two people only
    // while one may hear the other, and says to whom each may send their microphone. The one whose id sorts first offers.
    // Each voice is placed in the hall by HallSound (distance, direction, piers, lounges, private meetings) and fades out
    // over the last 4 m before earshot. The microphone starts off; N turns it on.
    public class HallVoice : MonoBehaviour
    {
        public static bool TestTone;                         // the self-test sends a steady tone instead of a microphone
        public bool MicOn { get; private set; }
        public string Status
        {
            get
            {
                int n = peers.Values.Count(p => p.connected);
                return (MicOn ? "mic on" : HasMic ? "mic off (N)" : "no microphone") + (n > 0 ? ", voice with " + n : "");
            }
        }
        bool HasMic { get { return TestTone || Microphone.devices.Length > 0; } }

        [Serializable] class SignalData { public string type, sdp, candidate, sdpMid; public int sdpMLineIndex; }
        [Serializable] class Signal { public string from, kind; public SignalData data; }
        [Serializable] class Inbox { public Signal[] items = new Signal[0]; }

        class Peer
        {
            public string id; public RTCPeerConnection pc; public RTCRtpSender sender; public bool offering, remoteSet, connected; public float since;
            public readonly List<RTCIceCandidateInit> pending = new List<RTCIceCandidateInit>();
            public GameObject output; public HallVoiceOut sound; public MediaStream stream;
        }
        readonly Dictionary<string, Peer> peers = new Dictionary<string, Peer>();
        HallNet net; RTCConfiguration config; AudioSource micSource; AudioStreamTrack micTrack;

        public void Begin(HallNet n)
        {
            net = n;
            config = new RTCConfiguration { iceServers = new[] { new RTCIceServer { urls = new[] { "stun:stun.l.google.com:19302" } } } };
            StartCoroutine(net.Call("GET", "/v1/voice/config", null, t =>
            {
                var urls = Regex.Matches(t, "\"(stuns?:[^\"]+|turns?:[^\"]+)\"").Cast<Match>().Select(m => m.Groups[1].Value).ToArray();
                var user = Regex.Match(t, "\"username\"\\s*:\\s*\"([^\"]*)\""); var cred = Regex.Match(t, "\"credential\"\\s*:\\s*\"([^\"]*)\"");
                config.iceServers = urls.Length == 0 ? new RTCIceServer[0] : new[] { new RTCIceServer { urls = urls, username = user.Success ? user.Groups[1].Value : null, credential = cred.Success ? cred.Groups[1].Value : null } };
            }, (c, w) => { }));
        }

        // ---------- the microphone ----------
        public void ToggleMic()
        {
            if (!MicOn && !HasMic) { Debug.Log("HALL_VOICE no microphone"); return; }
            if (micTrack == null) StartMic();
            MicOn = !MicOn; Debug.Log("HALL_VOICE mic " + (MicOn ? "on" : "off"));
            if (net.State != null) foreach (var p in peers.Values) Permit(p, net.PersonOf(p.id));
        }
        void StartMic()
        {
            var go = new GameObject("Microphone"); go.transform.SetParent(transform, false);
            micSource = go.AddComponent<AudioSource>(); micSource.loop = true; micSource.spatialBlend = 0;
            if (TestTone)
            {
                int rate = 48000; var data = new float[rate]; for (int i = 0; i < rate; i++) data[i] = .25f * Mathf.Sin(2 * Mathf.PI * 523.25f * i / rate) * (i % 12000 < 9000 ? 1 : 0); // C5, in beeps
                var clip = AudioClip.Create("Test tone", rate, 1, rate, false); clip.SetData(data, 0); micSource.clip = clip;
            }
            else
            {
                micSource.clip = Microphone.Start(null, true, 1, 48000);
                float until = Time.realtimeSinceStartup + 2; while (Microphone.GetPosition(null) <= 0 && Time.realtimeSinceStartup < until) { }
            }
            micSource.Play();
            micTrack = new AudioStreamTrack(micSource) { Loopback = false }; // sent, not played back to you
        }

        // Whom you may send to: the server's heardBy says whether they may hear you. Whom you hear: its hear.
        void Permit(Peer v, HallNet.HallPerson p)
        {
            if (v.sender != null) v.sender.ReplaceTrack(MicOn && p != null && p.heardBy == "clear" ? micTrack : null);
            if (v.sound != null) v.sound.Hear = p != null && p.hear == "clear";
        }

        // ---------- every poll: who may talk, and the messages waiting ----------
        public IEnumerator Exchange()
        {
            var s = net.State; if (s == null) yield break;
            var allowed = s.people.Where(p => p.hear == "clear" || p.heardBy == "clear").ToDictionary(p => p.id);
            foreach (var id in peers.Keys.ToList()) if (!allowed.ContainsKey(id)) HangUp(id, true);
            foreach (var p in allowed.Values)
            {
                if (peers.TryGetValue(p.id, out var v))
                {
                    // An offer that got no answer (the other side may not have turned voice on yet): try again later.
                    if (v.offering && !v.remoteSet && Time.time - v.since > 12f) HangUp(p.id, true);
                    else { Permit(v, p); continue; }
                }
                if (string.CompareOrdinal(HallNet.MyId, p.id) < 0) Connect(p.id, true);
            }
            Inbox box = null;
            yield return net.Call("GET", "/v1/orgs/" + HallNet.OrgId + "/hall/signals", null, t => box = JsonUtility.FromJson<Inbox>(t), (c, w) => { });
            if (box == null) yield break;
            foreach (var m in box.items)
            {
                if (m.kind == "bye") { HangUp(m.from, false); continue; }
                peers.TryGetValue(m.from, out var v);
                if (m.kind == "offer")
                {
                    if (!allowed.ContainsKey(m.from) || m.data == null) continue;
                    if (v != null) HangUp(m.from, false);
                    yield return Answer(Connect(m.from, false), m.data.sdp, allowed[m.from]);
                }
                else if (m.kind == "answer" && v != null && v.pc.SignalingState == RTCSignalingState.HaveLocalOffer && m.data != null)
                {
                    var d = new RTCSessionDescription { type = RTCSdpType.Answer, sdp = m.data.sdp };
                    var op = v.pc.SetRemoteDescription(ref d); yield return op;
                    if (!op.IsError) { v.remoteSet = true; Flush(v); }
                }
                else if (m.kind == "ice" && v != null && m.data != null && !string.IsNullOrEmpty(m.data.candidate))
                {
                    var c = new RTCIceCandidateInit { candidate = m.data.candidate, sdpMid = m.data.sdpMid, sdpMLineIndex = m.data.sdpMLineIndex };
                    if (v.remoteSet) v.pc.AddIceCandidate(new RTCIceCandidate(c)); else v.pending.Add(c);
                }
            }
        }

        Peer Connect(string id, bool offering)
        {
            var v = new Peer { id = id, offering = offering, since = Time.time, pc = new RTCPeerConnection(ref config) }; peers[id] = v;
            v.pc.OnIceCandidate = c =>
            {
                if (string.IsNullOrEmpty(c.Candidate)) return;
                Send(id, "ice", "{\"candidate\":" + HallNet.Json(c.Candidate) + ",\"sdpMid\":" + HallNet.Json(c.SdpMid) + ",\"sdpMLineIndex\":" + (c.SdpMLineIndex ?? 0) + "}");
            };
            v.pc.OnConnectionStateChange = st => { v.connected = st == RTCPeerConnectionState.Connected; Debug.Log("HALL_VOICE " + id + " " + st); };
            v.stream = new MediaStream();
            v.pc.OnTrack = e => { if (e.Track is AudioStreamTrack a) Attach(v, a); };
            if (offering)
            {
                var tr = v.pc.AddTransceiver(TrackKind.Audio); tr.Direction = RTCRtpTransceiverDirection.SendRecv; v.sender = tr.Sender;
                Permit(v, net.PersonOf(id));
                StartCoroutine(Offer(v));
            }
            return v;
        }
        IEnumerator Offer(Peer v)
        {
            var op = v.pc.CreateOffer(); yield return op; if (op.IsError) { Debug.Log("HALL_VOICE offer failed " + op.Error.message); yield break; }
            var d = op.Desc; var set = v.pc.SetLocalDescription(ref d); yield return set;
            Send(v.id, "offer", "{\"type\":\"offer\",\"sdp\":" + HallNet.Json(d.sdp) + "}");
        }
        IEnumerator Answer(Peer v, string sdp, HallNet.HallPerson p)
        {
            var d = new RTCSessionDescription { type = RTCSdpType.Offer, sdp = sdp };
            var op = v.pc.SetRemoteDescription(ref d); yield return op; if (op.IsError) { Debug.Log("HALL_VOICE bad offer " + op.Error.message); yield break; }
            v.remoteSet = true;
            var tr = v.pc.GetTransceivers().FirstOrDefault(); if (tr != null) { tr.Direction = RTCRtpTransceiverDirection.SendRecv; v.sender = tr.Sender; }
            Permit(v, p);
            var a = v.pc.CreateAnswer(); yield return a; if (a.IsError) yield break;
            var ad = a.Desc; var set = v.pc.SetLocalDescription(ref ad); yield return set;
            Send(v.id, "answer", "{\"type\":\"answer\",\"sdp\":" + HallNet.Json(ad.sdp) + "}");
            Flush(v);
        }
        void Flush(Peer v) { foreach (var c in v.pending) v.pc.AddIceCandidate(new RTCIceCandidate(c)); v.pending.Clear(); }
        void Send(string to, string kind, string data)
        {
            StartCoroutine(net.Call("POST", "/v1/orgs/" + HallNet.OrgId + "/hall/signal", "{\"to\":" + HallNet.Json(to) + ",\"kind\":\"" + kind + "\"" + (data == null ? "" : ",\"data\":" + data) + "}", t => { }, (c, w) => { }));
        }

        // A voice arrives: it plays from the person's head, placed in the hall by HallVoiceOut, with the room's echo after it.
        void Attach(Peer v, AudioStreamTrack track)
        {
            if (v.output != null) Destroy(v.output);
            var head = net.HeadOf(v.id);
            v.output = new GameObject("Voice of " + v.id); if (head != null) v.output.transform.SetParent(head, false);
            var src = v.output.AddComponent<AudioSource>(); src.spatialBlend = 0; src.loop = true;
            src.SetTrack(track); src.Play();
            v.sound = v.output.AddComponent<HallVoiceOut>(); v.sound.Hear = net.PersonOf(v.id)?.hear == "clear";
            var echo = v.output.AddComponent<AudioReverbFilter>(); HallSound.Configure(echo); v.sound.echo = echo;
            Debug.Log("HALL_VOICE track from " + v.id);
        }

        public void HangUp(string id, bool tell)
        {
            if (!peers.TryGetValue(id, out var v)) return;
            peers.Remove(id);
            if (v.output != null) Destroy(v.output);
            try { v.pc.Close(); v.pc.Dispose(); } catch (ObjectDisposedException) { } // already gone when the program closes
            if (tell && net != null && net.Online) Send(id, "bye", null);
        }
        public bool Connected(string id) { return peers.TryGetValue(id, out var v) && v.connected; }
        public float LevelFrom(string id) { return peers.TryGetValue(id, out var v) && v.sound != null ? v.sound.LastLevel : 0f; }
        public void Stop()
        {
            foreach (var id in peers.Keys.ToList()) HangUp(id, true);
            if (micTrack != null) { micTrack.Dispose(); micTrack = null; }
            if (micSource != null && !TestTone) Microphone.End(null);
            MicOn = false;
        }
        void OnDestroy() { Stop(); }
    }

    // One voice in the hall: what Unity plays from the connection, turned into what reaches the visitor's ears.
    public class HallVoiceOut : MonoBehaviour
    {
        public bool Hear; public AudioReverbFilter echo; public float LastLevel;
        volatile float wantL, wantR, wantCut = 12000f; float gainL, gainR, cut = 12000f, lp, rate; double sum; int count;
        void Awake() { rate = AudioSettings.outputSampleRate; }
        void Update()
        {
            var p = HallSound.From(transform.position, 1f);
            var ear = HallSound.Ear; float d = ear == null ? 0 : Vector2.Distance(new Vector2(ear.position.x, ear.position.z), new Vector2(transform.position.x, transform.position.z));
            float edge = Mathf.Clamp01((18f - d) / 4f);                     // fades over the last 4 m before earshot (18 m)
            float g = Hear ? edge : 0f;
            wantL = p.left * g; wantR = p.right * g; wantCut = p.cutoff;
            if (echo != null) HallSound.Echo(echo, p);
            if (count > 0) { LastLevel = Mathf.Sqrt((float)(sum / count)); sum = 0; count = 0; }
        }
        void OnAudioFilterRead(float[] data, int channels)
        {
            float k = 1f - Mathf.Exp(-2f * Mathf.PI * Mathf.Max(200f, cut) / rate), glide = 1f - Mathf.Exp(-1f / (rate * .05f));
            for (int n = 0; n < data.Length; n += channels)
            {
                gainL += (wantL - gainL) * glide; gainR += (wantR - gainR) * glide; cut += (wantCut - cut) * glide;
                float x = 0; for (int c = 0; c < channels; c++) x += data[n + c]; x /= channels;
                lp += (x - lp) * k;
                float l = lp * gainL, r = lp * gainR;
                if (channels == 1) data[n] = (l + r) * .5f; else { data[n] = l; data[n + 1] = r; for (int c = 2; c < channels; c++) data[n + c] = 0; }
                sum += (l * l + r * r) * .5; count++;
            }
        }
    }
}
