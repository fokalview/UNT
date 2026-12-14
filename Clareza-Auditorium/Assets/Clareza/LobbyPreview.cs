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
        static bool Shot { get { return Array.IndexOf(Environment.GetCommandLineArgs(), "--lobby-shot") >= 0; } }

        [RuntimeInitializeOnLoadMethod(RuntimeInitializeLoadType.AfterSceneLoad)]
        static void OpenHall() { if ((Shot || Array.IndexOf(Environment.GetCommandLineArgs(), "--hall") >= 0) && SceneManager.GetActiveScene().name != "Lobby") SceneManager.LoadScene("Lobby"); }

        Camera eye; float yaw, pitch;

        void Start()
        {
            eye = new GameObject("Clareza Visitor").AddComponent<Camera>(); eye.tag = "MainCamera";
            eye.gameObject.AddComponent<AudioListener>();
            eye.gameObject.AddComponent<HallAmbience>(); // beside the listener, so it is heard everywhere in the hall
            eye.nearClipPlane = 0.08f; eye.farClipPlane = 200; eye.fieldOfView = 62;
            VisualQuality.Target = eye; VisualQuality.Clean = true;
            Look(new Vector3(-4f, 1.7f, -14f), new Vector3(1f, 4.5f, 8f));
            if (Shot) StartCoroutine(Pictures());
        }

        void Look(Vector3 from, Vector3 at)
        {
            eye.transform.position = from; eye.transform.LookAt(at);
            var e = eye.transform.eulerAngles; yaw = e.y; pitch = e.x > 180 ? e.x - 360 : e.x;
        }

        void Update()
        {
            if (Shot) return;
            if (Input.GetMouseButton(1)) { yaw += Input.GetAxis("Mouse X") * 2; pitch = Mathf.Clamp(pitch - Input.GetAxis("Mouse Y") * 2, -60, 70); eye.transform.rotation = Quaternion.Euler(pitch, yaw, 0); }
            var move = Quaternion.Euler(0, yaw, 0) * new Vector3(Input.GetAxis("Horizontal"), 0, Input.GetAxis("Vertical"));
            var p = eye.transform.position + move * Time.deltaTime * (Input.GetKey(KeyCode.LeftShift) ? 6f : 2.5f);
            p.x = Mathf.Clamp(p.x, -9f, 9f); p.z = Mathf.Clamp(p.z, -15f, 12f); eye.transform.position = p;
            if (Input.GetKeyDown(KeyCode.Escape)) Application.Quit();
        }

        IEnumerator Pictures()
        {
            string dir = Path.Combine(Path.GetDirectoryName(Application.dataPath), "Evidence"); Directory.CreateDirectory(dir);
            VisualQuality.Set(2);
            yield return new WaitForSeconds(2f);
            var views = new[] {
                new[] { new Vector3(-4f, 1.7f, -14f), new Vector3(1f, 4.5f, 8f) },
                new[] { new Vector3(3.2f, 1.6f, -2.5f), new Vector3(-0.5f, 2.6f, 10f) },
                new[] { new Vector3(13f, 6.7f, -13f), new Vector3(-3f, 2.5f, 6f) } };
            string[] names = { "hall-wide", "hall-desk", "hall-balcony" };
            for (int i = 0; i < views.Length; i++)
            {
                Look(views[i][0], views[i][1]); yield return new WaitForSeconds(0.8f);
                ScreenCapture.CaptureScreenshot(Path.Combine(dir, names[i] + ".png")); yield return new WaitForSeconds(0.5f);
            }
            int f0 = Time.frameCount; float t0 = Time.realtimeSinceStartup; QualitySettings.vSyncCount = 0; Application.targetFrameRate = -1;
            yield return new WaitForSeconds(2f);
            float ms = (Time.realtimeSinceStartup - t0) * 1000f / Mathf.Max(1, Time.frameCount - f0);
            Debug.Log("HALL_PERF_FRAME ms=" + ms.ToString("0.00") + " size=" + Screen.width + "x" + Screen.height + " renderers=" + FindObjectsByType<Renderer>(FindObjectsSortMode.None).Length);
            // What is actually reaching the speakers: loudness over about a second, and the loudest moment.
            var buf = new float[4096]; double sum = 0; float peak = 0; int count = 0;
            for (int k = 0; k < 12; k++) { AudioListener.GetOutputData(buf, 0); foreach (var v in buf) { sum += v * v; peak = Mathf.Max(peak, Mathf.Abs(v)); count++; } yield return new WaitForSeconds(.09f); }
            Debug.Log("HALL_SOUND rms=" + System.Math.Sqrt(sum / count).ToString("0.0000") + " peak=" + peak.ToString("0.000") + " rate=" + AudioSettings.outputSampleRate + " (white noise alone at 10% is rms 0.0577)");
            Debug.Log("HALL_PICTURES_SAVED");
            Application.Quit();
        }
    }
}
