using System;
using System.Collections;
using System.IO;
using UnityEngine;
using UnityEngine.SceneManagement;

namespace Clareza
{
    // The visitor's eyes in the hall: a camera at standing height that can look and walk around.
    // Started with --lobby-shot, the app opens the hall, saves three pictures of it and closes.
    public class LobbyPreview : MonoBehaviour
    {
        public static bool Shot { get { return Array.IndexOf(Environment.GetCommandLineArgs(), "--lobby-shot") >= 0; } }

        [RuntimeInitializeOnLoadMethod(RuntimeInitializeLoadType.AfterSceneLoad)]
        static void OpenHall() { if ((Shot || Array.IndexOf(Environment.GetCommandLineArgs(), "--hall") >= 0) && SceneManager.GetActiveScene().name != "Lobby") SceneManager.LoadScene("Lobby"); }

        public static string FromApp = "";    // the class app's account name, offered as the online username
        public GameObject body;              // the visitor's own avatar, shown in third person
        HallMurmur[] groups; HallMurmur guideVoice; HallWaterfall waterfall;
        public const string ViewKey = "Clareza.View";
        Camera eye; float yaw, pitch; Vector3 feet; bool third; Renderer[] bodyParts = new Renderer[0];
        const float EyeHeight = 1.62f, Behind = 3.0f, Above = 0.55f;

        void Start()
        {
            eye = new GameObject("Clareza Visitor").AddComponent<Camera>(); eye.tag = "MainCamera";
            eye.gameObject.AddComponent<AudioListener>();
            eye.gameObject.AddComponent<HallAmbience>(); // the room tone, beside the listener, so it is heard everywhere in the hall
            // The chatter comes from places in the room instead: under each gallery and near the desk. The stone hall adds its echo.
            HallAmbience.Spread = 0f;
            groups = new[] { HallMurmur.At(new Vector3(-13f, 1.6f, 2f), 11, 1f), HallMurmur.At(new Vector3(13f, 1.6f, -4f), 23, 1f), HallMurmur.At(new Vector3(4f, 1.6f, 9f), 37, .8f) };
            guideVoice = HallMurmur.At(new Vector3(-.6f, 1.55f, 5.7f), 5, 1.6f, true); // the guide behind the desk
            waterfall = HallWaterfall.At(new Vector3(0f, 2.6f, 14.9f)); // the sheet of water on the fountain wall, above its basin
            eye.nearClipPlane = 0.08f; eye.farClipPlane = 200; eye.fieldOfView = 62;
            VisualQuality.Target = eye; VisualQuality.Clean = true;
            if (body != null) bodyParts = body.GetComponentsInChildren<Renderer>();
            third = PlayerPrefs.GetInt(ViewKey, 0) == 1;
            feet = new Vector3(-4f, 0, -14f); Face(new Vector3(1f, 4.5f, 8f)); Place();
            for (int i = 0; i < rings.Length; i++) { var g = GameObject.Find("Private circle " + HallSound.LoungeNames[i]); if (g != null) rings[i] = g.GetComponent<Renderer>(); }
            net = HallNet.Attach(this);
            if (Shot) StartCoroutine(Pictures());
        }
        HallNet net;

        // What the online hall needs from the visitor.
        public Vector3 Feet { get { return feet; } }
        public float Yaw { get { return yaw; } }
        public bool Seated { get; private set; }
        float Eyes { get { return Seated ? 1.18f : EyeHeight; } }
        public void PlaceAt(Vector3 at, float facing) { feet = new Vector3(at.x, 0, at.z); yaw = facing; pitch = Seated ? 8f : 0f; Place(); }
        public void SetThird(bool on) { third = on; Place(); }
        public void SetSeated(bool on) { Seated = on; Pose(on ? "sit" : "idle"); Place(); }
        void Pose(string clip) { var a = body != null ? body.GetComponentInChildren<Animation>() : null; if (a != null && a.GetClip(clip) != null && !a.IsPlaying(clip)) a.CrossFade(clip, .25f); }
        // Online, the server says which lounges have a private meeting: their rings glow gold (the visitor's own brighter).
        public void ShowRings(bool[] meetings, int mine)
        {
            for (int i = 0; i < rings.Length && i < meetings.Length; i++)
            {
                if (rings[i] == null) continue; var m = rings[i].material;
                // A deep gold with modest glow: a bright one blooms back to white.
                var c = meetings[i] ? new Color(1f, .6f, .12f) : Color.white; m.SetColor("_BaseColor", c); m.SetColor("_EmissionColor", meetings[i] ? c * (i == mine ? 1.3f : 1f) : c * 1.2f);
            }
        }

        // A private meeting at the lounge the visitor stands in: P starts and ends it, walking out past the line ends it.
        // While it runs the ring glows gold, and only the people inside it can be heard.
        readonly Renderer[] rings = new Renderer[2];
        void SetMeeting(int lounge)
        {
            if (HallSound.Meeting == lounge) return;
            HallSound.Meeting = lounge; Debug.Log("HALL_MEETING " + (lounge >= 0 ? "started at " + HallSound.LoungeNames[lounge] : "ended"));
            for (int i = 0; i < rings.Length; i++)
            {
                if (rings[i] == null) continue; var m = rings[i].material; bool on = i == lounge;
                var c = on ? new Color(1f, .6f, .12f) : Color.white; m.SetColor("_BaseColor", c); m.SetColor("_EmissionColor", c * (on ? 1.3f : 1.2f));
            }
        }
        void EndMeetingIfOutside() { if (HallSound.Meeting >= 0 && HallSound.LoungeAt(feet + Vector3.up * EyeHeight) != HallSound.Meeting) SetMeeting(-1); }
        void OnGUI()
        {
            if (Shot || (net != null && net.Online)) return; int here = HallSound.LoungeAt(feet + Vector3.up * EyeHeight); if (here < 0) return;
            string say = HallSound.Meeting == here ? "Private meeting: only the people inside this line hear you, and you hear no one else.  P to end it." : "A quiet lounge.  P starts a private meeting here.";
            var style = new GUIStyle(GUI.skin.box) { fontSize = 16, wordWrap = true, padding = new RectOffset(14, 14, 10, 10) };
            GUI.Box(new Rect(Screen.width / 2 - 330, Screen.height - 74, 660, 52), say, style);
        }

        // Turns to look at a point from where the visitor stands.
        void Face(Vector3 at)
        {
            var d = at - (feet + Vector3.up * EyeHeight);
            yaw = Mathf.Atan2(d.x, d.z) * Mathf.Rad2Deg; pitch = -Mathf.Atan2(d.y, new Vector2(d.x, d.z).magnitude) * Mathf.Rad2Deg;
        }
        void Look(Vector3 from, Vector3 at) { feet = new Vector3(from.x, from.y - EyeHeight, from.z); Face(at); Place(); }

        // First person: the camera is the visitor's eyes and their body is hidden. Third person: the camera sits behind
        // and above the body, and the body turns with the visitor.
        void Place()
        {
            var look = Quaternion.Euler(pitch, yaw, 0); var head = feet + Vector3.up * Eyes;
            if (body != null) { body.transform.position = feet; body.transform.rotation = Quaternion.Euler(0, yaw, 0); }
            foreach (var r in bodyParts) if (r != null) r.enabled = third;
            if (!third) { eye.transform.SetPositionAndRotation(head, look); return; }
            var pivot = head + Vector3.up * Above;
            eye.transform.SetPositionAndRotation(pivot - look * Vector3.forward * Behind, look);
        }

        void Update()
        {
            if (Shot) return;
            if (HallNet.Typing || HallNet.Testing) return;                 // the people panel is open (keys type there), or a self-test drives
            if (Input.GetKeyDown(KeyCode.C)) { if (net != null) net.BackToClasses(); else SceneManager.LoadScene("Auditorium"); return; }
            if (Input.GetKeyDown(KeyCode.V)) { third = !third; PlayerPrefs.SetInt(ViewKey, third ? 1 : 0); PlayerPrefs.Save(); Debug.Log("HALL_VIEW " + (third ? "third" : "first")); }
            if (Input.GetMouseButton(1)) { yaw += Input.GetAxis("Mouse X") * 2; pitch = Mathf.Clamp(pitch - Input.GetAxis("Mouse Y") * 2, -60, 70); }
            // Keys only: the generic axes also read game controllers, and a drifting stick would walk you (and stand you up).
            float ax = (Input.GetKey(KeyCode.D) || Input.GetKey(KeyCode.RightArrow) ? 1 : 0) - (Input.GetKey(KeyCode.A) || Input.GetKey(KeyCode.LeftArrow) ? 1 : 0);
            float az = (Input.GetKey(KeyCode.W) || Input.GetKey(KeyCode.UpArrow) ? 1 : 0) - (Input.GetKey(KeyCode.S) || Input.GetKey(KeyCode.DownArrow) ? 1 : 0);
            var move = Quaternion.Euler(0, yaw, 0) * Vector3.ClampMagnitude(new Vector3(ax, 0, az), 1f);
            if (Seated && move.sqrMagnitude > .01f) { if (net != null && net.Online) StartCoroutine(net.StandUp()); else SetSeated(false); } // walking stands you up
            if (!Seated) Pose(move.sqrMagnitude > .01f ? "walk" : "idle");
            var p = Seated ? feet : feet + move * Time.deltaTime * (Input.GetKey(KeyCode.LeftShift) ? 6f : 2.5f);
            p.x = Mathf.Clamp(p.x, -9f, 9f); p.z = Mathf.Clamp(p.z, -15f, 12f); feet = new Vector3(p.x, feet.y, p.z);
            Place();
            int lounge = HallSound.LoungeAt(feet + Vector3.up * EyeHeight);
            if (net == null || !net.Online)                                 // offline, P is a local private meeting; online, the server's
            {
                if (Input.GetKeyDown(KeyCode.P) && lounge >= 0) SetMeeting(HallSound.Meeting == lounge ? -1 : lounge);
                EndMeetingIfOutside();
            }
            if (Input.GetKeyDown(KeyCode.Escape)) Application.Quit();
        }

        // Loudness at each ear over about a second, with the room tone left in (it is the same in both ears).
        IEnumerator Ears(float[] result)
        {
            var l = new float[2048]; var r = new float[2048]; double sl = 0, sr = 0; int n = 0;
            for (int k = 0; k < 12; k++) { AudioListener.GetOutputData(l, 0); AudioListener.GetOutputData(r, 1); for (int i = 0; i < l.Length; i++) { sl += l[i] * l[i]; sr += r[i] * r[i]; n++; } yield return new WaitForSeconds(.09f); }
            result[0] = (float)System.Math.Sqrt(sl / n); result[1] = (float)System.Math.Sqrt(sr / n);
        }

        IEnumerator Pictures()
        {
            string dir = Path.Combine(Path.GetDirectoryName(Application.dataPath), "Evidence"); Directory.CreateDirectory(dir);
            VisualQuality.Set(2);
            yield return new WaitForSeconds(2f);
            var views = new[] {
                new[] { new Vector3(-4f, 1.7f, -14f), new Vector3(1f, 4.5f, 8f) },
                new[] { new Vector3(3.2f, 1.6f, -2.5f), new Vector3(-0.5f, 2.6f, 10f) },
                new[] { new Vector3(13f, 6.7f, -13f), new Vector3(-3f, 2.5f, 6f) },
                new[] { new Vector3(0f, 1.7f, -3f), new Vector3(0f, 3.4f, -16f) },
                new[] { new Vector3(-2.5f, 1.7f, -13f), new Vector3(-9.5f, 3.2f, -6.5f) },
                new[] { new Vector3(-8f, 1.7f, 9f), new Vector3(-13.4f, 3.1f, 16f) } };
            string[] names = { "hall-wide", "hall-desk", "hall-balcony", "hall-art-entrance", "hall-art-banners", "hall-art-fountain" };
            third = false;
            for (int i = 0; i < views.Length; i++)
            {
                Look(views[i][0], views[i][1]); yield return new WaitForSeconds(0.8f);
                ScreenCapture.CaptureScreenshot(Path.Combine(dir, names[i] + ".png")); yield return new WaitForSeconds(0.5f);
            }
            // The same visitor in third person, standing in the nave and facing the desk.
            third = true; Look(new Vector3(-1.5f, EyeHeight, -4f), new Vector3(0f, 2.2f, 8f)); yield return new WaitForSeconds(0.8f);
            ScreenCapture.CaptureScreenshot(Path.Combine(dir, "hall-third-person.png")); yield return new WaitForSeconds(0.5f);
            Debug.Log("HALL_VIEW_TEST body=" + (body != null) + " shown=" + (bodyParts.Length > 0 && bodyParts[0].enabled) + " behind=" + Vector3.Distance(eye.transform.position, feet + Vector3.up * EyeHeight).ToString("0.00"));
            third = false; Place();
            Debug.Log("HALL_VIEW_TEST first hidden=" + (bodyParts.Length > 0 && !bodyParts[0].enabled));
            int f0 = Time.frameCount; float t0 = Time.realtimeSinceStartup; QualitySettings.vSyncCount = 0; Application.targetFrameRate = -1;
            yield return new WaitForSeconds(2f);
            float ms = (Time.realtimeSinceStartup - t0) * 1000f / Mathf.Max(1, Time.frameCount - f0);
            Debug.Log("HALL_PERF_FRAME ms=" + ms.ToString("0.00") + " size=" + Screen.width + "x" + Screen.height + " renderers=" + FindObjectsByType<Renderer>(FindObjectsSortMode.None).Length);
            // What is actually reaching the speakers: loudness over about a second, and the loudest moment.
            var buf = new float[4096]; double sum = 0; float peak = 0; int count = 0;
            for (int k = 0; k < 12; k++) { AudioListener.GetOutputData(buf, 0); foreach (var v in buf) { sum += v * v; peak = Mathf.Max(peak, Mathf.Abs(v)); count++; } yield return new WaitForSeconds(.09f); }
            // Direction check: stand in the middle facing the desk, then turn round. The chatter under the left gallery
            // must be louder in the left ear, then in the right.
            third = false; Look(new Vector3(-6f, EyeHeight, 2f), new Vector3(-6f, EyeHeight, 20f)); yield return new WaitForSeconds(.6f);
            var ears = new float[2]; yield return StartCoroutine(Ears(ears)); float facingL = ears[0], facingR = ears[1];
            Look(new Vector3(-6f, EyeHeight, 2f), new Vector3(-6f, EyeHeight, -20f)); yield return new WaitForSeconds(.6f);
            yield return StartCoroutine(Ears(ears));
            // Walls: the same distance from the chatter under the left gallery, once with a pier in between and once clear.
            HallMurmur.Logging = true;
            Look(new Vector3(-7f, EyeHeight, -2f), new Vector3(-13f, 1.6f, 2f)); yield return new WaitForSeconds(.3f); var blocked = groups[0].LastPath;
            Look(new Vector3(-7f, EyeHeight, 6f), new Vector3(-13f, 1.6f, 2f)); yield return new WaitForSeconds(.3f); var clear = groups[0].LastPath;
            Debug.Log("HALL_WALLS behind-pier walls=" + blocked.walls + " gain=" + (blocked.left + blocked.right).ToString("0.000") + " clear walls=" + clear.walls + " gain=" + (clear.left + clear.right).ToString("0.000") + " quieter-by=" + blocked.blockedDb.ToString("0") + "dB muffled-above=" + blocked.cutoff.ToString("0") + "Hz");
            // From the gallery above, the floor of the gallery is between the visitor and the chatter below.
            Look(new Vector3(-13f, 5f + EyeHeight, 2f), new Vector3(-13f, 1.6f, 6f)); yield return new WaitForSeconds(.3f);
            Debug.Log("HALL_WALLS gallery-above walls=" + groups[0].LastPath.walls);
            Look(new Vector3(-6.2f, EyeHeight, -7.5f), new Vector3(0, EyeHeight, 0)); yield return null; bool lounge = HallSound.InQuietZone();
            Look(new Vector3(0f, EyeHeight, 2f), new Vector3(0, EyeHeight, 10)); yield return null; bool nave = HallSound.InQuietZone();
            Look(new Vector3(13f, EyeHeight, 2f), new Vector3(0, EyeHeight, 10)); yield return null; bool aisle = HallSound.InQuietZone();
            Debug.Log("HALL_QUIET_ZONES lounge=" + lounge + " nave=" + nave + " under-gallery=" + aisle);
            // A lounge, then a private meeting in it. The chatter under the left gallery is outside the lounge: screened,
            // then cut off. The waterfall turns to a distant hush.
            Look(new Vector3(-7.4f, EyeHeight, -6.5f), new Vector3(-13f, 1.6f, 2f)); yield return new WaitForSeconds(1.2f);
            float trim = HallSound.EchoTrim(); var screened = groups[0].LastPath; float fallOpen = waterfall.LastLevel;
            SetMeeting(0); yield return new WaitForSeconds(1.2f);
            var shut = groups[0].LastPath; float fallShut = waterfall.LastLevel, hush = HallSound.RoomTone();
            Debug.Log("HALL_MEETING_TEST lounge-echo=" + trim.ToString("0") + "dB outside-voice screened=" + screened.screened + " gain=" + (screened.left + screened.right).ToString("0.000") +
                " in-meeting gain=" + (shut.left + shut.right).ToString("0.000") + " shut=" + shut.shut + " waterfall " + fallOpen.ToString("0.0000") + "->" + fallShut.ToString("0.0000") + " room-tone x" + hush.ToString("0.00"));
            Look(new Vector3(0f, EyeHeight, 2f), new Vector3(0, EyeHeight, 10)); EndMeetingIfOutside(); yield return null;
            Debug.Log("HALL_MEETING_TEST walked-out meeting=" + HallSound.Meeting);
            // The guide greets a visitor who walks up to the desk.
            Look(new Vector3(-.5f, EyeHeight, 2.5f), new Vector3(-.6f, 1.55f, 5.7f)); yield return new WaitForSeconds(2.5f);
            Debug.Log("HALL_GUIDE level=" + guideVoice.LastLevel.ToString("0.0000"));
            // The waterfall: loud beside the basin, softer from the middle of the hall, faint from the entrance.
            var fall = new float[3]; int fi = 0;
            foreach (var z in new[] { 11f, 0f, -14f }) { Look(new Vector3(1.5f, EyeHeight, z), new Vector3(0f, 2.6f, 14.9f)); yield return new WaitForSeconds(1.2f); fall[fi++] = waterfall.LastLevel; }
            Debug.Log("HALL_WATERFALL beside=" + fall[0].ToString("0.0000") + " middle=" + fall[1].ToString("0.0000") + " entrance=" + fall[2].ToString("0.0000") + " (room tone 0.0126)");
            // Distance check: walk well away from the nearest group (to the far right side of the entrance end).
            Look(new Vector3(12f, EyeHeight, -14f), new Vector3(12f, EyeHeight, 20f)); yield return new WaitForSeconds(.6f);
            var far = new float[2]; yield return StartCoroutine(Ears(far));
            Look(new Vector3(-11f, EyeHeight, 2f), new Vector3(-11f, EyeHeight, 20f)); yield return new WaitForSeconds(.6f);
            var close = new float[2]; yield return StartCoroutine(Ears(close));
            Debug.Log("HALL_SOUND_DISTANCE beside-a-group=" + Mathf.Max(close[0], close[1]).ToString("0.0000") + " across-the-hall=" + Mathf.Max(far[0], far[1]).ToString("0.0000") + " (room tone alone 0.0126)");
            Debug.Log("HALL_SOUND_DIRECTION facing-desk left=" + facingL.ToString("0.0000") + " right=" + facingR.ToString("0.0000") + " turned-round left=" + ears[0].ToString("0.0000") + " right=" + ears[1].ToString("0.0000"));
            Debug.Log("HALL_SOUND rms=" + System.Math.Sqrt(sum / count).ToString("0.0000") + " peak=" + peak.ToString("0.000") + " rate=" + AudioSettings.outputSampleRate + " (room tone alone is rms 0.0126)");
            Debug.Log("HALL_PICTURES_SAVED");
            Application.Quit();
        }
    }
}
