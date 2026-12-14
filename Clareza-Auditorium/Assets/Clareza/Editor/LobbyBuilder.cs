using System.Collections.Generic;
using UnityEditor;
using UnityEditor.SceneManagement;
using UnityEngine;
using UnityEngine.Rendering;

namespace Clareza
{
    // Builds the entrance hall from measurements: a marble nave under a ribbed vault, galleries on
    // both sides behind arched windows, the guide's desk, the class schedule board and its fountain wall.
    // Everything is generated, so the hall can be re-proportioned by changing the numbers below.
    // Surfaces are plain colours for now; scanned materials, furniture, plants and people come next.
    public static class LobbyBuilder
    {
        const float Nave = 10f;    // half-width of the central nave
        const float Outer = 16f;   // half-width to the outer walls
        const float Half = 16f;    // half-length of the hall
        const float Gallery = 5f;  // gallery floor height
        const float Spring = 10f;  // where the vault begins
        const float Rise = 4f;     // vault height above that
        const string Dir = "Assets/Clareza/Lobby";

        static Transform root; static Material cream, green, brass, plaster, dark, glass, sky, water, lamp, screen, floorDark;

        public static string Create()
        {
            if (!AssetDatabase.IsValidFolder(Dir)) AssetDatabase.CreateFolder("Assets/Clareza", "Lobby");
            var scene = EditorSceneManager.NewScene(NewSceneSetup.EmptyScene, NewSceneMode.Single);
            root = new GameObject("Clareza hall").transform;
            cream = Mat("CreamMarble", new Color(.86f, .82f, .76f), 0f, .82f);
            green = Mat("GreenMarble", new Color(.07f, .16f, .12f), 0f, .9f);
            floorDark = Mat("FloorInlay", new Color(.10f, .14f, .12f), 0f, .88f);
            brass = Mat("Brass", new Color(.83f, .62f, .30f), 1f, .78f);
            plaster = Mat("Plaster", new Color(.90f, .87f, .80f), 0f, .25f);
            dark = Mat("BoardBlack", new Color(.03f, .03f, .035f), 0f, .35f);
            glass = Clear(Mat("Glass", new Color(.75f, .85f, .88f, .18f), 0f, .96f));
            water = Clear(Mat("Water", new Color(.80f, .90f, .92f, .45f), 0f, .97f));
            sky = Glow(Mat("SkyGlass", new Color(.80f, .88f, 1f), 0f, .5f), new Color(.80f, .88f, 1f) * 2.2f);
            lamp = Glow(Mat("LampGlass", new Color(1f, .86f, .62f), 0f, .5f), new Color(1f, .80f, .52f) * 3.5f);
            screen = Glow(Mat("KioskScreen", new Color(.05f, .22f, .16f), 0f, .9f), new Color(.10f, .55f, .38f) * 1.2f);

            Floor(); Piers(); Galleries(); OuterWalls(); Vault(); EndWalls(); Fountain(); Board(); Desk(); Lamps(); Light();

            new GameObject("Hall visitor").AddComponent<LobbyPreview>();
            UrpSetup.AddQuality();
            var probe = new GameObject("Hall reflection").AddComponent<ReflectionProbe>();
            probe.mode = ReflectionProbeMode.Realtime; probe.refreshMode = ReflectionProbeRefreshMode.OnAwake; probe.timeSlicingMode = ReflectionProbeTimeSlicingMode.NoTimeSlicing;
            probe.transform.position = new Vector3(0, 5.5f, 0); probe.size = new Vector3(Outer * 2, Spring + Rise + 1, Half * 2); probe.boxProjection = true; probe.resolution = 512; probe.hdr = true;

            AssetDatabase.SaveAssets();
            if (!AssetDatabase.IsValidFolder("Assets/Clareza/Scenes")) AssetDatabase.CreateFolder("Assets/Clareza", "Scenes");
            const string path = "Assets/Clareza/Scenes/Lobby.unity";
            EditorSceneManager.SaveScene(scene, path);
            Debug.Log("HALL_BUILT objects=" + root.GetComponentsInChildren<Renderer>().Length);
            return path;
        }

        // ---- surfaces ----
        static Material Mat(string name, Color color, float metallic, float smoothness)
        {
            string path = Dir + "/" + name + ".mat"; AssetDatabase.DeleteAsset(path);
            var m = Lit.New(color, smoothness); m.SetFloat("_Metallic", metallic); m.SetColor("_BaseColor", color);
            AssetDatabase.CreateAsset(m, path); return m;
        }
        static Material Glow(Material m, Color emission) { m.EnableKeyword("_EMISSION"); m.SetColor("_EmissionColor", emission); m.globalIlluminationFlags = MaterialGlobalIlluminationFlags.BakedEmissive; return m; }
        static Material Clear(Material m)
        {
            m.SetFloat("_Surface", 1f); m.SetFloat("_Blend", 0f); m.SetFloat("_SrcBlend", (float)BlendMode.SrcAlpha); m.SetFloat("_DstBlend", (float)BlendMode.OneMinusSrcAlpha); m.SetFloat("_ZWrite", 0f);
            m.EnableKeyword("_SURFACE_TYPE_TRANSPARENT"); m.SetOverrideTag("RenderType", "Transparent"); m.renderQueue = (int)RenderQueue.Transparent;
            m.SetShaderPassEnabled("DepthOnly", false); m.SetShaderPassEnabled("ShadowCaster", false); return m;
        }

        // ---- pieces ----
        static GameObject Box(string name, Vector3 center, Vector3 size, Material mat, Quaternion? turn = null, bool shadow = true)
        {
            var g = GameObject.CreatePrimitive(PrimitiveType.Cube); g.name = name; Object.DestroyImmediate(g.GetComponent<Collider>());
            g.transform.SetParent(root, false); g.transform.position = center; g.transform.localScale = size; if (turn.HasValue) g.transform.rotation = turn.Value;
            var r = g.GetComponent<Renderer>(); r.sharedMaterial = mat; r.shadowCastingMode = shadow ? ShadowCastingMode.On : ShadowCastingMode.Off; g.isStatic = true; return g;
        }
        static GameObject Shape(string name, Mesh mesh, Material mat, bool shadow = true)
        {
            var g = new GameObject(name); g.transform.SetParent(root, false); mesh.name = name; mesh.RecalculateNormals(); mesh.RecalculateBounds();
            g.AddComponent<MeshFilter>().sharedMesh = mesh; var r = g.AddComponent<MeshRenderer>(); r.sharedMaterial = mat;
            r.shadowCastingMode = shadow ? ShadowCastingMode.TwoSided : ShadowCastingMode.Off; g.isStatic = true; return g;
        }
        static void Text(string name, string text, Vector3 pos, float yaw, float size, Color color)
        {
            var g = new GameObject(name); g.transform.SetParent(root, false); g.transform.position = pos; g.transform.rotation = Quaternion.Euler(0, yaw, 0);
            var t = g.AddComponent<HallText>(); t.text = text; t.size = size; t.color = color;
        }
        static Vector3 Arc(float t, float z) { return new Vector3(Nave * Mathf.Cos(t), Spring + Rise * Mathf.Sin(t), z); }

        static void Floor()
        {
            Box("Floor", new Vector3(0, -.1f, 0), new Vector3(Outer * 2, .2f, Half * 2), cream);
            foreach (float x in new[] { -6f, 6f }) Box("Floor inlay", new Vector3(x, .004f, 0), new Vector3(.45f, .008f, Half * 2), floorDark, null, false);
            for (float z = -12f; z <= 12f; z += 8f) Box("Floor inlay", new Vector3(0, .004f, z), new Vector3(12f, .008f, .45f), floorDark, null, false);
            foreach (float x in new[] { -Nave + .9f, Nave - .9f }) Box("Floor border", new Vector3(x, .004f, 0), new Vector3(.9f, .008f, Half * 2), floorDark, null, false);
        }

        static void Piers()
        {
            foreach (float side in new[] { -1f, 1f })
                for (float z = -Half; z <= Half; z += 8f)
                {
                    float x = side * Nave;
                    Box("Pier", new Vector3(x, Spring / 2, z), new Vector3(1.2f, Spring, 1.2f), cream);
                    Box("Pier base", new Vector3(x, .35f, z), new Vector3(1.45f, .7f, 1.45f), green);
                    Box("Pier band", new Vector3(x, Spring - .25f, z), new Vector3(1.36f, .18f, 1.36f), brass);
                    Box("Wall light", new Vector3(x - side * .66f, 3.3f, z), new Vector3(.12f, .7f, .28f), lamp, null, false);
                    Box("Wall light bracket", new Vector3(x - side * .63f, 2.88f, z), new Vector3(.1f, .08f, .34f), brass, null, false);
                }
        }

        static void Galleries()
        {
            foreach (float side in new[] { -1f, 1f })
            {
                float mid = side * (Nave + Outer) / 2, width = Outer - Nave;
                Box("Gallery floor", new Vector3(mid, Gallery - .2f, 0), new Vector3(width, .4f, Half * 2), cream);
                Box("Gallery fascia", new Vector3(side * Nave, Gallery - .1f, 0), new Vector3(.3f, .9f, Half * 2), green);
                Box("Gallery trim", new Vector3(side * (Nave - .16f), Gallery + .3f, 0), new Vector3(.06f, .08f, Half * 2), brass, null, false);
                Box("Gallery rail", new Vector3(side * (Nave - .05f), Gallery + 1.1f, 0), new Vector3(.09f, .07f, Half * 2), brass);
                for (float z = -Half + .6f; z < Half; z += .45f)
                    if (Mathf.Abs(Mathf.Repeat(z + Half + 4f, 8f) - 4f) < 3.3f)
                        Box("Baluster", new Vector3(side * (Nave - .05f), Gallery + .65f, z), new Vector3(.035f, .9f, .035f), brass, null, false);
                Box("Gallery ceiling", new Vector3(mid, Spring + .15f, 0), new Vector3(width + .6f, .3f, Half * 2), plaster);
                Box("Aisle ceiling", new Vector3(mid, Gallery - .42f, 0), new Vector3(width, .04f, Half * 2), plaster, null, false);
            }
        }

        // A wall panel with an arched opening. Its visible face points toward -z before it is turned.
        static Mesh ArchPanel(float w, float h, float ow, float sill, float straight)
        {
            float r = ow / 2; const int n = 16; var v = new List<Vector3>(); var t = new List<int>();
            System.Action<Vector3, Vector3, Vector3, Vector3> quad = (a, b, c, d) => { int i = v.Count; v.Add(a); v.Add(b); v.Add(c); v.Add(d); t.AddRange(new[] { i, i + 1, i + 2, i, i + 2, i + 3 }); };
            quad(new Vector3(-w / 2, 0), new Vector3(-w / 2, h), new Vector3(-r, h), new Vector3(-r, 0));
            quad(new Vector3(r, 0), new Vector3(r, h), new Vector3(w / 2, h), new Vector3(w / 2, 0));
            quad(new Vector3(-r, 0), new Vector3(-r, sill), new Vector3(r, sill), new Vector3(r, 0));
            for (int i = 0; i < n; i++)
            {
                float a0 = Mathf.PI * i / n, a1 = Mathf.PI * (i + 1) / n; float y = sill + straight;
                var p0 = new Vector3(-r * Mathf.Cos(a0), y + r * Mathf.Sin(a0)); var p1 = new Vector3(-r * Mathf.Cos(a1), y + r * Mathf.Sin(a1));
                quad(p0, new Vector3(p0.x, h), new Vector3(p1.x, h), p1);
            }
            var m = new Mesh(); m.SetVertices(v); m.SetTriangles(t, 0); return m;
        }

        static void OuterWalls()
        {
            foreach (float side in new[] { -1f, 1f })
            {
                float x = side * Outer; var face = Quaternion.Euler(0, side > 0 ? 90 : -90, 0);
                for (float z = -12f; z <= 12f; z += 8f)
                {
                    // Upper level: a tall arched window in each bay. Daylight comes through the openings.
                    var panel = Shape("Window wall", ArchPanel(8f, Spring - Gallery, 4.4f, .9f, 1.5f), plaster); panel.transform.position = new Vector3(x, Gallery, z); panel.transform.rotation = face;
                    var back = Shape("Window wall outside", ArchPanel(8f, Spring - Gallery, 4.4f, .9f, 1.5f), plaster); back.transform.position = new Vector3(x + side * .35f, Gallery, z); back.transform.rotation = Quaternion.Euler(0, side > 0 ? -90 : 90, 0);
                    foreach (float off in new[] { -1.1f, 0f, 1.1f }) Box("Window bar", new Vector3(x + side * .15f, Gallery + 3f, z + off), new Vector3(.06f, 4.3f, .06f), brass, null, false);
                    foreach (float y in new[] { 1.7f, 2.6f }) Box("Window bar", new Vector3(x + side * .15f, Gallery + y, z), new Vector3(.06f, .06f, 4.4f), brass, null, false);
                    // Lower level: glazed rooms on one side, the way to the classrooms on the other.
                    if (side < 0)
                    {
                        Box("Shop glass", new Vector3(x + .2f, 2.2f, z), new Vector3(.04f, 4.2f, 7f), glass, null, false);
                        foreach (float off in new[] { -3.5f, -1.2f, 1.2f, 3.5f }) Box("Shop frame", new Vector3(x + .2f, 2.2f, z + off), new Vector3(.1f, 4.4f, .1f), brass);
                        Box("Shop back wall", new Vector3(x - 3f, 2.3f, z), new Vector3(.2f, 4.6f, 8f), plaster);
                        Box("Shop ceiling light", new Vector3(x - 1.4f, 4.3f, z), new Vector3(1.6f, .05f, 5f), lamp, null, false);
                    }
                    else if (Mathf.Abs(z) > 5f) Box("Outer wall", new Vector3(x, 2.3f, z), new Vector3(.3f, 4.6f, 8f), cream);
                }
                if (side < 0) { Box("Shop floor", new Vector3(x - 1.5f, -.1f, 0), new Vector3(3.2f, .2f, Half * 2), cream); Box("Shop roof", new Vector3(x - 1.5f, 4.7f, 0), new Vector3(3.4f, .2f, Half * 2), plaster); }
                else
                {
                    // The classrooms entrance: a named portal with a lit corridor behind it.
                    Box("Classrooms band", new Vector3(x - .1f, 4f, 0), new Vector3(.5f, 1.2f, 16f), green);
                    Box("Classrooms band trim", new Vector3(x - .38f, 3.42f, 0), new Vector3(.06f, .06f, 16f), brass, null, false);
                    Text("Classrooms sign", "C L A S S R O O M S", new Vector3(x - .4f, 4f, 0), 90, .075f, new Color(.95f, .76f, .42f));
                    Box("Corridor floor", new Vector3(x + 5f, -.1f, 0), new Vector3(10f, .2f, 16f), cream);
                    Box("Corridor ceiling", new Vector3(x + 5f, 3.5f, 0), new Vector3(10f, .2f, 16f), plaster);
                    Box("Corridor end", new Vector3(x + 10f, 1.7f, 0), new Vector3(.2f, 3.6f, 16f), plaster);
                    foreach (float z in new[] { -8f, 8f }) Box("Corridor side", new Vector3(x + 5f, 1.7f, z), new Vector3(10f, 3.6f, .2f), plaster);
                    for (float cx = 1.5f; cx < 10f; cx += 2.5f) Box("Corridor light", new Vector3(x + cx, 3.38f, 0), new Vector3(.25f, .04f, 12f), lamp, null, false);
                }
            }
        }

        static void Vault()
        {
            const int n = 28; var v = new List<Vector3>(); var t = new List<int>();
            for (int i = 0; i <= n; i++) { float a = Mathf.PI * i / n; v.Add(Arc(a, -Half)); v.Add(Arc(a, Half)); }
            for (int i = 0; i < n; i++) { int k = i * 2; t.AddRange(new[] { k, k + 1, k + 2, k + 1, k + 3, k + 2 }); }
            var m = new Mesh(); m.SetVertices(v); m.SetTriangles(t, 0); Shape("Vault", m, plaster);
            // Ribs across and along the vault give it its coffered grid.
            for (float z = -Half; z <= Half; z += 4f)
                for (int i = 0; i < n; i++)
                {
                    float a = Mathf.PI * (i + .5f) / n; Vector3 p0 = Arc(Mathf.PI * i / n, z), p1 = Arc(Mathf.PI * (i + 1) / n, z), mid = (p0 + p1) / 2;
                    bool main = Mathf.Abs(Mathf.Repeat(z + Half, 8f)) < .01f;
                    var inward = (new Vector3(0, Spring - 3f, z) - mid).normalized;
                    Box("Vault rib", mid + inward * (main ? .22f : .1f), new Vector3((p1 - p0).magnitude + .02f, main ? .5f : .22f, main ? .7f : .3f), plaster, Quaternion.FromToRotation(Vector3.right, (p1 - p0).normalized), false);
                }
            for (int k = 1; k < 8; k++) { var p = Arc(Mathf.PI * k / 8, 0); var inward = (new Vector3(0, Spring - 3f, 0) - p).normalized; Box("Vault rib along", p + inward * .1f, new Vector3(.3f, .22f, Half * 2), plaster, Quaternion.FromToRotation(Vector3.up, -inward), false); }
            foreach (float side in new[] { -1f, 1f }) Box("Cornice", new Vector3(side * (Nave - .1f), Spring + .05f, 0), new Vector3(.5f, .35f, Half * 2), cream);
        }

        static void EndWalls()
        {
            foreach (float end in new[] { -1f, 1f })
            {
                float z = end * (Half + .15f);
                Box("End wall", new Vector3(0, Spring / 2, z), new Vector3(Outer * 2 + .6f, Spring, .3f), end > 0 ? cream : plaster);
                // The half-round window under the vault.
                const int n = 28; var v = new List<Vector3> { new Vector3(0, Spring, z - end * .1f) }; var t = new List<int>();
                for (int i = 0; i <= n; i++) v.Add(Arc(Mathf.PI * i / n, z - end * .1f));
                for (int i = 1; i <= n; i++) t.AddRange(end > 0 ? new[] { 0, i + 1, i } : new[] { 0, i, i + 1 });
                var m = new Mesh(); m.SetVertices(v); m.SetTriangles(t, 0); Shape("Lunette", m, end > 0 ? sky : plaster, true);
                if (end > 0)
                {
                    for (int k = 1; k < 8; k++) { float a = Mathf.PI * k / 8; var tip = Arc(a, z - .2f); var from = new Vector3(0, Spring, z - .2f); Box("Lunette bar", (tip + from) / 2, new Vector3(.09f, (tip - from).magnitude, .09f), brass, Quaternion.FromToRotation(Vector3.up, (tip - from).normalized), false); }
                    Box("Lunette sill", new Vector3(0, Spring + .1f, z - .25f), new Vector3(Nave * 2, .25f, .3f), cream, null, false);
                }
            }
        }

        static void Fountain()
        {
            float z = Half - .4f;
            Box("Feature wall", new Vector3(0, Spring / 2, z), new Vector3(15f, Spring, .5f), green);
            foreach (float x in new[] { -7.6f, 7.6f }) Box("Feature wall edge", new Vector3(x, Spring / 2, z - .1f), new Vector3(.12f, Spring, .6f), brass);
            Box("Water sheet", new Vector3(0, 3.2f, z - .32f), new Vector3(9f, 4.8f, .03f), water, null, false);
            Box("Water lip", new Vector3(0, 5.65f, z - .4f), new Vector3(9.4f, .12f, .35f), brass);
            Box("Basin wall", new Vector3(0, .4f, z - 1.9f), new Vector3(10.6f, .8f, .3f), green);
            foreach (float x in new[] { -5.2f, 5.2f }) Box("Basin side", new Vector3(x, .4f, z - 1.05f), new Vector3(.3f, .8f, 1.7f), green);
            Box("Basin water", new Vector3(0, .62f, z - 1.05f), new Vector3(10.2f, .04f, 1.6f), water, null, false);
            Box("Basin rim", new Vector3(0, .83f, z - 1.9f), new Vector3(10.7f, .06f, .4f), brass, null, false);
        }

        static void Board()
        {
            float z = Half - .72f;
            Box("Schedule frame", new Vector3(0, 7.75f, z), new Vector3(11.6f, 3.5f, .16f), brass);
            Box("Schedule board", new Vector3(0, 7.75f, z - .07f), new Vector3(11.1f, 3.05f, .06f), dark, null, false);
            for (int row = 0; row < 3; row++) Box("Schedule slat", new Vector3(0, 8.38f - row * .72f, z - .105f), new Vector3(10.7f, .015f, .01f), brass, null, false);
            var white = new Color(.93f, .93f, .90f);
            Text("Schedule title", "C L A S S   S C H E D U L E", new Vector3(0, 8.82f, z - .12f), 0, .06f, white);
            string[] rooms = { "CLASSROOM 01", "LAB 02", "WORKSHOP" }, times = { "10:30", "11:00", "11:30" }, states = { "OPEN", "SOON", "SIGN-UPS" };
            for (int i = 0; i < 3; i++)
            {
                float y = 8.02f - i * .72f;
                TextLeft("Schedule room", Spaced(rooms[i]), new Vector3(-5.1f, y, z - .12f), white);
                TextLeft("Schedule time", Spaced(times[i]), new Vector3(-.3f, y, z - .12f), white);
                TextLeft("Schedule state", Spaced(states[i]), new Vector3(1.9f, y, z - .12f), white);
            }
        }
        static string Spaced(string s) { return string.Join(" ", s.ToCharArray()); }
        static void TextLeft(string name, string text, Vector3 pos, Color color)
        {
            var g = new GameObject(name); g.transform.SetParent(root, false); g.transform.position = pos;
            var t = g.AddComponent<HallText>(); t.text = text; t.size = .045f; t.color = color; t.anchor = TextAnchor.MiddleLeft;
        }

        static void Desk()
        {
            // A curved counter facing the entrance, built from short straight pieces.
            Vector3 centre = new Vector3(0, 0, 13.3f); const float radius = 9f; const int n = 14;
            for (int i = 0; i < n; i++)
            {
                float a = Mathf.Deg2Rad * Mathf.Lerp(236f, 304f, (i + .5f) / n), step = Mathf.Deg2Rad * 68f / n;
                var p = centre + new Vector3(Mathf.Cos(a), 0, Mathf.Sin(a)) * radius; var turn = Quaternion.Euler(0, 90 - a * Mathf.Rad2Deg, 0); float len = 2 * radius * Mathf.Tan(step / 2) + .03f;
                Box("Desk body", p + Vector3.up * .56f, new Vector3(len, 1.0f, .85f), green, turn);
                Box("Desk plinth", p + Vector3.up * .05f, new Vector3(len, .1f, .93f), brass, turn, false);
                Box("Desk top", p + Vector3.up * 1.09f, new Vector3(len + .02f, .06f, 1.0f), brass, turn);
                Box("Desk band", p + Vector3.up * .93f + turn * new Vector3(0, 0, -.44f), new Vector3(len, .03f, .02f), brass, turn, false);
            }
            var gold = new Color(.95f, .76f, .42f);
            Text("Desk name", "C L A R E Z A", new Vector3(-1.68f, .55f, 4.0f), 10.2f, .045f, gold);
            Box("Desk divider", new Vector3(.3f, .55f, 3.86f), new Vector3(.02f, .55f, .02f), brass, null, false);
            Text("Desk role", "A I   G U I D E", new Vector3(2.1f, .55f, 4.09f), -12.8f, .035f, gold);
            Box("Kiosk", new Vector3(2.6f, 1.32f, 4.75f), new Vector3(.9f, .5f, .12f), brass, Quaternion.Euler(-28, 12, 0));
            Box("Kiosk screen", new Vector3(2.59f, 1.33f, 4.69f), new Vector3(.8f, .42f, .02f), screen, Quaternion.Euler(-28, 12, 0), false);
        }

        static void Lamps()
        {
            foreach (float z in new[] { -8f, 0f, 8f })
            {
                Box("Lamp rod", new Vector3(0, 11.6f, z), new Vector3(.05f, 4.4f, .05f), brass, null, false);
                Box("Lamp ring", new Vector3(0, 9.35f, z), new Vector3(1.9f, .12f, 1.9f), brass);
                var bowl = GameObject.CreatePrimitive(PrimitiveType.Sphere); bowl.name = "Lamp bowl"; Object.DestroyImmediate(bowl.GetComponent<Collider>()); bowl.transform.SetParent(root, false);
                bowl.transform.position = new Vector3(0, 9.2f, z); bowl.transform.localScale = new Vector3(1.7f, .55f, 1.7f); var r = bowl.GetComponent<Renderer>(); r.sharedMaterial = lamp; r.shadowCastingMode = ShadowCastingMode.Off; bowl.isStatic = true;
                var l = new GameObject("Lamp light").AddComponent<Light>(); l.transform.SetParent(root, false); l.transform.position = new Vector3(0, 8.6f, z);
                l.type = LightType.Point; l.color = new Color(1f, .84f, .62f); l.intensity = 45f; l.range = 26f; l.shadows = LightShadows.None;
            }
        }

        static void Light()
        {
            var sun = new GameObject("Hall daylight").AddComponent<Light>(); sun.transform.SetParent(root, false);
            sun.type = LightType.Directional; sun.color = new Color(1f, .93f, .80f); sun.intensity = 4.2f; sun.shadows = LightShadows.Soft; sun.shadowStrength = .92f;
            sun.transform.rotation = Quaternion.Euler(22f, -68f, 0f); // low morning sun, so it clears the gallery and reaches the nave floor
            RenderSettings.sun = sun;
            RenderSettings.ambientMode = AmbientMode.Trilight;
            RenderSettings.ambientSkyColor = new Color(.62f, .66f, .72f); RenderSettings.ambientEquatorColor = new Color(.52f, .49f, .44f); RenderSettings.ambientGroundColor = new Color(.36f, .31f, .26f);
        }
    }
}
