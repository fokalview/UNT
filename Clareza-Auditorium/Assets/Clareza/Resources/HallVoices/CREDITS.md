# Hall voices

Spoken lines for the entrance hall: students chatting (`chat_*.ogg`) and the guide at the desk (`guide_*.ogg`).

Made with the Kokoro-82M text-to-speech model and its voices (hexgrad/Kokoro-82M, Apache License 2.0), run through
kokoro-onnx (MIT). The file name ends with the voice used. The lines themselves were written for Clareza.

To change the lines or add more, edit and run `Tools/make-hall-voices.py` (it needs `pip install kokoro-onnx soundfile`
and the model files `kokoro-v1.0.int8.onnx` and `voices-v1.0.bin` from the kokoro-onnx releases on GitHub).
