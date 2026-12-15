# Makes Assets/Clareza/Resources/HallVoices. See CREDITS.md there for the voices and their licence.
# Makes the hall's voice clips with the Kokoro voices (Apache 2.0). Run with: python3 -I make.py <model dir> <out dir>
import sys, os, json
from kokoro_onnx import Kokoro
import soundfile as sf, numpy as np
mdir, out = sys.argv[1], sys.argv[2]
k = Kokoro(os.path.join(mdir, "kokoro.int8.onnx"), os.path.join(mdir, "voices.bin"))
chatter = [
 ("af_bella", "Did you finish the reading for this afternoon?"), ("am_adam", "Not yet, I'm saving it for the train home."),
 ("bf_emma", "The lab starts at eleven, right?"), ("am_eric", "I think they moved it to half past."),
 ("af_nicole", "Honestly that lecture went way faster than I expected."), ("am_liam", "Same. I need to rewatch the part about circuits."),
 ("af_sarah", "Are you coming to the study group later?"), ("bm_george", "Only if someone brings coffee."),
 ("af_sky", "I can't believe the quiz is already on Friday."), ("am_michael", "We should go over the practice questions together."),
 ("bf_lily", "Wait, which room is the workshop in?"), ("bm_lewis", "Down the hall, past the fountain, then left."),
 ("af_jessica", "My notes are a total mess this week."), ("am_puck", "You can borrow mine, they're slightly less of a mess."),
 ("af_river", "Did anyone else get stuck on question four?"), ("am_adam", "Yeah, I had to ask the guide at the desk."),
 ("af_bella", "The new smart board is actually really nice."), ("am_eric", "I like that I can pull the slides up close."),
 ("bf_emma", "Let's grab a seat by the plants."), ("am_liam", "Sure, it's quieter over there."),
 ("af_nicole", "I'm presenting tomorrow and I'm kind of nervous."), ("bm_george", "You'll be fine, you know this stuff."),
 ("af_sarah", "Has the schedule changed for next week?"), ("am_michael", "Check the board, it updates on its own."),
 ("af_sky", "I keep forgetting to sign up for the workshop."), ("bm_lewis", "Do it now before the spots fill up."),
 ("bf_lily", "That was such a good explanation of resistance."), ("am_puck", "The professor drew it out really clearly."),
 ("af_jessica", "Want to walk over to the classroom together?"), ("af_river", "Give me one second, I'm finding my headphones."),
 ("am_adam", "Okay, so the trick is to start from the battery."), ("af_bella", "Oh, that makes so much more sense now."),
 ("am_eric", "Is it just me or is it busy in here today?"), ("bf_emma", "Everyone's waiting for the eleven o'clock class."),
]
guide = [
 "Welcome to Clareza. The class schedule is on the board behind me.",
 "Hi there. If you're looking for your classroom, head through the doors on the right.",
 "Good to see you. Let me know if you need directions or help signing up.",
 "Welcome back. Your next class opens soon.",
]
made = []
def save(name, a, sr):
    a = np.asarray(a, dtype=np.float32); peak = float(np.max(np.abs(a))) or 1.0; a = a / peak * 0.8
    sf.write(os.path.join(out, name + ".ogg"), a, sr, format="OGG", subtype="VORBIS"); made.append({"file": name + ".ogg", "seconds": round(len(a) / sr, 2)})
for i, (voice, line) in enumerate(chatter):
    a, sr = k.create(line, voice=voice, speed=1.05, lang="en-gb" if voice.startswith("b") else "en-us"); save("chat_%02d_%s" % (i, voice), a, sr)
for i, line in enumerate(guide):
    a, sr = k.create(line, voice="af_heart", speed=0.98, lang="en-us"); save("guide_%02d" % i, a, sr)
json.dump(made, open(os.path.join(out, "made.json"), "w"), indent=1)
print("MADE", len(made), sum(m["seconds"] for m in made))
