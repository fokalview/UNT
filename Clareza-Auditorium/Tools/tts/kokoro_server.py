"""Clareza's speech service: turns text into a natural voice with the free Kokoro voices (Apache 2.0).

It answers the common speech request shape, so the narration service (Service/voice.js) and the hosted server
(Server/speech.js) can both use it:

    POST /v1/audio/speech   {"model": "kokoro", "voice": "am_michael", "input": "Hello.", "response_format": "wav", "speed": 1.0}
    GET  /health

Run it on the same machine as the program that uses it:

    python kokoro_server.py --port 47832 --models <folder with kokoro-v1.0.int8.onnx and voices-v1.0.bin>

If CLAREZA_TTS_KEY is set, every request must carry it as "Authorization: Bearer <key>". It listens on 127.0.0.1 only
unless --host says otherwise; do not open it to the internet without a key.
"""
import argparse, hmac, io, json, os, sys, threading, wave
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

MAX_CHARS = 4000

def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--port", type=int, default=47832)
    ap.add_argument("--host", default="127.0.0.1")
    ap.add_argument("--models", default=os.path.join(os.path.dirname(os.path.abspath(__file__)), "models"))
    a = ap.parse_args()
    from kokoro_onnx import Kokoro
    import numpy as np
    kokoro = Kokoro(os.path.join(a.models, "kokoro-v1.0.int8.onnx"), os.path.join(a.models, "voices-v1.0.bin"))
    voices = set(kokoro.get_voices())
    key = os.environ.get("CLAREZA_TTS_KEY", "")
    lock = threading.Lock()  # one voice at a time; the model is not built for parallel use

    def wav_bytes(samples, rate):
        pcm = (np.clip(samples, -1, 1) * 32767).astype("<i2").tobytes()
        buf = io.BytesIO()
        with wave.open(buf, "wb") as w:
            w.setnchannels(1); w.setsampwidth(2); w.setframerate(rate); w.writeframes(pcm)
        return buf.getvalue()

    class Handler(BaseHTTPRequestHandler):
        def log_message(self, *args): pass
        def reply(self, code, body, kind="application/json"):
            data = body if isinstance(body, bytes) else json.dumps(body).encode()
            self.send_response(code); self.send_header("Content-Type", kind); self.send_header("Content-Length", str(len(data))); self.end_headers(); self.wfile.write(data)
        def allowed(self):
            if not key: return True
            given = self.headers.get("Authorization", "")
            return hmac.compare_digest(given.encode(), ("Bearer " + key).encode())
        def do_GET(self):
            if self.path == "/health": return self.reply(200, {"ready": True, "engine": "kokoro", "voices": sorted(voices)})
            self.reply(404, {"error": "Not found."})
        def do_POST(self):
            if self.path.rstrip("/") not in ("/v1/audio/speech", "/audio/speech"): return self.reply(404, {"error": "Not found."})
            if not self.allowed(): return self.reply(401, {"error": "Not allowed."})
            try:
                n = int(self.headers.get("Content-Length", "0"))
                if n > 64000: return self.reply(413, {"error": "Request too large."})
                body = json.loads(self.rfile.read(n) or b"{}")
                text = str(body.get("input", "")).strip(); voice = str(body.get("voice", "am_michael")); speed = float(body.get("speed", 1.0))
                if not text or len(text) > MAX_CHARS: return self.reply(400, {"error": "input must be 1 to %d characters." % MAX_CHARS})
                if voice not in voices: return self.reply(400, {"error": "Unknown voice."})
                if body.get("response_format", "wav") != "wav": return self.reply(400, {"error": "Only wav is supplied."})
                speed = min(2.0, max(0.5, speed))
                with lock:
                    samples, rate = kokoro.create(text, voice=voice, speed=speed, lang="en-gb" if voice.startswith("b") else "en-us")
                self.reply(200, wav_bytes(samples, rate), "audio/wav")
            except (ValueError, json.JSONDecodeError):
                self.reply(400, {"error": "Bad request."})
            except Exception as e:  # keep serving after one bad passage
                print("speech failed:", e, file=sys.stderr); self.reply(500, {"error": "Speech failed."})

    srv = ThreadingHTTPServer((a.host, a.port), Handler)
    print("CLAREZA_TTS_READY http://%s:%d/v1" % (a.host, a.port), flush=True)
    srv.serve_forever()

if __name__ == "__main__":
    main()
