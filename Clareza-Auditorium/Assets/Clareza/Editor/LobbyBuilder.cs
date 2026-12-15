using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Text.RegularExpressions;
using UnityEditor;
using UnityEditor.SceneManagement;
using UnityEngine;
using UnityEngine.Rendering;

namespace Clareza
{
    // Builds the entrance hall from measurements: a marble nave under a ribbed vault, galleries on
    // both sides behind arched windows, the guide's desk, the class schedule board and its fountain wall.
    // Everything is generated, so the hall can be re-proportioned by changing the numbers below.
    // Surfaces use scanned materials and the furniture and plants are scanned models, all from Poly Haven
    // (CC0). They are not in the repository: Tools/Get-Assets.ps1 downloads them. Without them the hall
    // still builds, with plain colours and no furniture.
    public static class LobbyBuilder
    {
        const float Nave = 10f;    // half-width of the central nave
        const float Outer = 16f;   // half-width to the outer walls
        const float Half = 16f;    // half-length of the hall
        const float Gallery = 5f;  // gallery floor height
        const float Spring = 10f;  // where the vault begins
        const float Rise = 4f;     // vault height above that
        const string Dir = "Assets/Clareza/Lobby";

        static Transform root; static Material cream, green, brass, plaster, acoustic, felt, slat, canopy, rug, dark, glass, sky, water, lamp, screen, floorDark, lettering, line;

        public static string Create()
        {
            if (!AssetDatabase.IsValidFolder(Dir)) AssetDatabase.CreateFolder("Assets/Clareza", "Lobby");
            var scene = EditorSceneManager.NewScene(NewSceneSetup.EmptyScene, NewSceneMode.Single);
            root = new GameObject("Clareza hall").transform;
            dressed.Clear();
            const string tex = "Assets/PolyHaven/Textures/";
            cream = Mat("CreamMarble", new Color(.93f, .89f, .83f), 0f, .86f, tex + "marble_01", 3.2f);
            green = Mat("GreenMarble", new Color(.13f, .30f, .22f), 0f, .92f, tex + "marble_01", 2.2f);
            floorDark = Mat("FloorInlay", new Color(.16f, .24f, .20f), 0f, .9f, tex + "marble_01", 1.7f);
            brass = Mat("Brass", new Color(.83f, .62f, .30f), 1f, .78f);
            plaster = Mat("Plaster", new Color(.95f, .92f, .86f), 0f, .18f, tex + "white_plaster_02", 2.5f);
            // The acoustic treatment (Docs/SOUND-DESIGN.md). Acoustic plaster looks like plaster, only flatter: no sheen at all.
            acoustic = Mat("AcousticPlaster", new Color(.94f, .91f, .85f), 0f, .02f, tex + "white_plaster_02", 4f);
            felt = Mat("BlackFelt", new Color(.035f, .035f, .04f), 0f, 0f);                   // behind the slats, over mineral wool
            slat = Mat("OakSlat", new Color(.55f, .38f, .22f), 0f, .32f);
            canopy = Mat("CanopyFelt", new Color(.14f, .27f, .21f), 0f, 0f);                 // the lounge canopies, in the hall's green
            rug = Mat("LoungeRug", new Color(.30f, .24f, .19f), 0f, 0f);
            dark = Mat("BoardBlack", new Color(.03f, .03f, .035f), 0f, .35f);
            var textShader = Shader.Find("Clareza/HallText");
            if (textShader != null) { AssetDatabase.DeleteAsset(Dir + "/Lettering.mat"); lettering = new Material(textShader); AssetDatabase.CreateAsset(lettering, Dir + "/Lettering.mat"); } else lettering = null;
            glass = Clear(Mat("Glass", new Color(.75f, .85f, .88f, .18f), 0f, .96f));
            water = Clear(Mat("Water", new Color(.80f, .90f, .92f, .45f), 0f, .97f));
            sky = Glow(Mat("SkyGlass", new Color(.80f, .88f, 1f), 0f, .5f), new Color(.80f, .88f, 1f) * 2.2f);
            lamp = Glow(Mat("LampGlass", new Color(1f, .86f, .62f), 0f, .5f), new Color(1f, .80f, .52f) * 3.5f);
            line = Glow(Mat("PrivacyLine", new Color(.96f, .96f, .94f), 0f, .4f), new Color(1f, 1f, .97f) * .9f);
            screen = Glow(Mat("KioskScreen", new Color(.05f, .22f, .16f), 0f, .9f), new Color(.10f, .55f, .38f) * 1.2f);

            Floor(); Piers(); Galleries(); OuterWalls(); Vault(); EndWalls(); Fountain(); Board(); Desk(); Lamps(); Furnish(); Art(); People(); Light();

            var visitor = new GameObject("Hall visitor").AddComponent<LobbyPreview>();
            // The visitor's own body, seen in third person. Named so the builder's other people are not mistaken for it.
            try { var body = Person("Male_Adult_01", "m_idle_breathe_01", new Vector3(-4f, 0, -14f), 20, 1.78f, "m_walk_neutral_01", "m_sit_chair_breathe_01"); if (body != null) { body.name = "Visitor body"; visitor.body = body; } }
            catch (System.Exception e) { Debug.LogWarning("HALL_VISITOR_BODY failed: " + e.Message); }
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
        static Material Mat(string name, Color color, float metallic, float smoothness, string texture = null, float tile = 1f)
        {
            string path = Dir + "/" + name + ".mat"; AssetDatabase.DeleteAsset(path);
            var m = Lit.New(color, smoothness); m.SetFloat("_Metallic", metallic); m.SetColor("_BaseColor", color);
            if (texture != null) Maps(m, texture + "_diff_2k.jpg", texture + "_nor_gl_2k.jpg", 1f / tile);
            AssetDatabase.CreateAsset(m, path); return m;
        }
        // Colour and surface-relief pictures for a material. Mesh coordinates are in metres, so scale is repeats per metre.
        static void Maps(Material m, string colour, string relief, float scale)
        {
            var c = AssetDatabase.LoadAssetAtPath<Texture2D>(colour);
            if (c == null) { Debug.LogWarning("HALL_TEXTURE missing " + colour); return; }
            m.SetTexture("_BaseMap", c); m.SetTextureScale("_BaseMap", Vector2.one * scale);
            var n = Relief(relief); if (n != null) { m.SetTexture("_BumpMap", n); m.EnableKeyword("_NORMALMAP"); }
        }
        static Texture2D Relief(string path)
        {
            var imp = AssetImporter.GetAtPath(path) as TextureImporter; if (imp == null) return null;
            if (imp.textureType != TextureImporterType.NormalMap) { imp.textureType = TextureImporterType.NormalMap; imp.SaveAndReimport(); }
            return AssetDatabase.LoadAssetAtPath<Texture2D>(path);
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
            var g = new GameObject(name); g.transform.SetParent(root, false); g.transform.position = center; if (turn.HasValue) g.transform.rotation = turn.Value;
            g.AddComponent<MeshFilter>().sharedMesh = BoxMesh(size, turn.HasValue ? new Vector3(center.z * 1.7f, center.x * 2.3f, center.y * 1.3f) : center);
            var r = g.AddComponent<MeshRenderer>(); r.sharedMaterial = mat; r.shadowCastingMode = shadow ? ShadowCastingMode.On : ShadowCastingMode.Off; g.isStatic = true;
            // Solid pieces stop sound (and later, people). Thin trim, bars, rails and glass do not.
            if (Mathf.Min(size.x, Mathf.Min(size.y, size.z)) >= .15f && size.x * size.y * size.z >= .15f) g.AddComponent<BoxCollider>().size = size;
            return g;
        }
        // A box whose picture coordinates are in metres and follow its place in the hall, so a material keeps one
        // scale on every piece and its pattern does not repeat from one pier to the next.
        static Mesh BoxMesh(Vector3 s, Vector3 c)
        {
            var v = new List<Vector3>(); var uv = new List<Vector2>(); var t = new List<int>(); Vector3 h = s / 2;
            Vector3 X = Vector3.right, Y = Vector3.up, Z = Vector3.forward;
            var faces = new[] { new[] { X, Z, Y }, new[] { -X, -Z, Y }, new[] { Y, X, Z }, new[] { -Y, -X, Z }, new[] { Z, -X, Y }, new[] { -Z, X, Y } };
            foreach (var f in faces)
            {
                int i = v.Count; Vector3 o = Vector3.Scale(f[0], h), hu = Vector3.Scale(f[1], h), hw = Vector3.Scale(f[2], h);
                foreach (var p in new[] { o - hu - hw, o - hu + hw, o + hu + hw, o + hu - hw }) { v.Add(p); uv.Add(new Vector2(Vector3.Dot(p + c, f[1]), Vector3.Dot(p + c, f[2]))); }
                t.AddRange(new[] { i, i + 1, i + 2, i, i + 2, i + 3 });
            }
            var m = new Mesh { name = "Box" }; m.SetVertices(v); m.SetUVs(0, uv); m.SetTriangles(t, 0); m.RecalculateNormals(); m.RecalculateTangents(); m.RecalculateBounds(); return m;
        }
        static GameObject Shape(string name, Mesh mesh, Material mat, bool shadow = true)
        {
            var g = new GameObject(name); g.transform.SetParent(root, false); mesh.name = name; mesh.RecalculateNormals(); if (mesh.uv.Length == mesh.vertexCount) mesh.RecalculateTangents(); mesh.RecalculateBounds();
            g.AddComponent<MeshFilter>().sharedMesh = mesh; var r = g.AddComponent<MeshRenderer>(); r.sharedMaterial = mat;
            r.shadowCastingMode = shadow ? ShadowCastingMode.TwoSided : ShadowCastingMode.Off; g.isStatic = true;
            if (!name.StartsWith("Private circle")) g.AddComponent<MeshCollider>().sharedMesh = mesh; // walls and the vault stop sound
            return g;
        }
        static void Text(string name, string text, Vector3 pos, float yaw, float size, Color color)
        {
            var g = new GameObject(name); g.transform.SetParent(root, false); g.transform.position = pos; g.transform.rotation = Quaternion.Euler(0, yaw, 0);
            var t = g.AddComponent<HallText>(); t.text = text; t.size = size; t.color = color; t.surface = lettering;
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
                Box("Gallery ceiling", new Vector3(mid, Spring + .15f, 0), new Vector3(width + .6f, .3f, Half * 2), acoustic);
                // Under the gallery: oak slats on black felt over deep mineral wool, the hall's bass absorber.
                Box("Aisle ceiling felt", new Vector3(mid, Gallery - .42f, 0), new Vector3(width, .04f, Half * 2), felt, null, false);
                for (float x = Nave + .12f; x < Outer - .05f; x += .11f)
                    Box("Aisle ceiling slat", new Vector3(side * x, Gallery - .48f, 0), new Vector3(.045f, .07f, Half * 2), slat, null, false);
            }
        }

        // A wall panel with an arched opening. Its visible face points toward -z before it is turned.
        static Mesh ArchPanel(float w, float h, float ow, float sill, float straight)
        {
            float r = ow / 2; const int n = 16; var v = new List<Vector3>(); var t = new List<int>(); var uv = new List<Vector2>();
            System.Action<Vector3, Vector3, Vector3, Vector3> quad = (a, b, c, d) => { int i = v.Count; foreach (var p in new[] { a, b, c, d }) { v.Add(p); uv.Add(new Vector2(p.x + w, p.y)); } t.AddRange(new[] { i, i + 1, i + 2, i, i + 2, i + 3 }); };
            quad(new Vector3(-w / 2, 0), new Vector3(-w / 2, h), new Vector3(-r, h), new Vector3(-r, 0));
            quad(new Vector3(r, 0), new Vector3(r, h), new Vector3(w / 2, h), new Vector3(w / 2, 0));
            quad(new Vector3(-r, 0), new Vector3(-r, sill), new Vector3(r, sill), new Vector3(r, 0));
            for (int i = 0; i < n; i++)
            {
                float a0 = Mathf.PI * i / n, a1 = Mathf.PI * (i + 1) / n; float y = sill + straight;
                var p0 = new Vector3(-r * Mathf.Cos(a0), y + r * Mathf.Sin(a0)); var p1 = new Vector3(-r * Mathf.Cos(a1), y + r * Mathf.Sin(a1));
                quad(p0, new Vector3(p0.x, h), new Vector3(p1.x, h), p1);
            }
            var m = new Mesh(); m.SetVertices(v); m.SetUVs(0, uv); m.SetTriangles(t, 0); return m;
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
            const int n = 28; var v = new List<Vector3>(); var t = new List<int>(); var uv = new List<Vector2>(); float run = 0;
            for (int i = 0; i <= n; i++) { float a = Mathf.PI * i / n; if (i > 0) run += (Arc(a, 0) - Arc(Mathf.PI * (i - 1) / n, 0)).magnitude; v.Add(Arc(a, -Half)); v.Add(Arc(a, Half)); uv.Add(new Vector2(run, -Half)); uv.Add(new Vector2(run, Half)); }
            for (int i = 0; i < n; i++) { int k = i * 2; t.AddRange(new[] { k, k + 1, k + 2, k + 1, k + 3, k + 2 }); }
            var m = new Mesh(); m.SetVertices(v); m.SetUVs(0, uv); m.SetTriangles(t, 0); Shape("Vault", m, acoustic);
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
                TextLeft("Schedule time", Spaced(times[i]), new Vector3(0f, y, z - .12f), white);
                TextLeft("Schedule state", Spaced(states[i]), new Vector3(2.3f, y, z - .12f), white);
            }
        }
        static string Spaced(string s) { return string.Join(" ", s.ToCharArray()); }
        static void TextLeft(string name, string text, Vector3 pos, Color color)
        {
            var g = new GameObject(name); g.transform.SetParent(root, false); g.transform.position = pos;
            var t = g.AddComponent<HallText>(); t.text = text; t.size = .04f; t.color = color; t.anchor = TextAnchor.MiddleLeft; t.surface = lettering;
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

        // ---- furniture and plants (Poly Haven models) ----
        static void Furnish()
        {
            foreach (float side in new[] { -1f, 1f })
            {
                // A lounge group on each side of the nave, near the entrance.
                var table = new Vector3(side * 6.2f, 0, -7.5f);
                // The white line on the floor around a seating group marks its lounge. Inside it the hall is quieter, and anyone
                // there can start a private meeting: then only the people inside the line hear each other, and the line glows
                // gold. The server's ids for these are lounge-left and lounge-right.
                var ring = Shape(side < 0 ? "Private circle lounge-left" : "Private circle lounge-right", Ring(3.1f, .07f), line, false); ring.transform.position = table + Vector3.up * .012f;
                // The lounge's own treatment: a felt canopy hung over the table and a thick rug under it.
                Disc("Lounge canopy", table + Vector3.up * 3.05f, 2.15f, .08f, canopy, true);
                foreach (float a in new[] { 45f, 135f, 225f, 315f }) { var at = table + Quaternion.Euler(0, a, 0) * Vector3.forward * 1.9f; Box("Canopy wire", at + Vector3.up * 8.1f, new Vector3(.012f, 10f, .012f), brass, null, false); }
                Disc("Lounge rug", table + Vector3.up * .0075f, 2.6f, .015f, rug, false);
                Model("coffee_table_round_01", table, 0, .42f);
                Model("sofa_03", table + new Vector3(side * 1.9f, 0, 0), side > 0 ? 90 : -90, .82f);
                foreach (float dz in new[] { -1.7f, 1.7f }) { var seat = table + new Vector3(side * -.5f, 0, dz); Model("modern_arm_chair_01", seat, Quaternion.LookRotation(seat - table).eulerAngles.y, .8f); }
                // Plants at the piers and beside the fountain wall.
                int k = 0;
                foreach (float z in new[] { -12f, -4f, 4f, 12f }) Model(k++ % 2 == 0 ? "potted_plant_01" : "potted_plant_02", new Vector3(side * 8.7f, 0, z), z * 40f, 1.9f);
                Model("potted_plant_04", new Vector3(side * 6.4f, 0, 14.2f), side * 30f, 2.3f);
            }
        }

        // A round flat piece (canopy, rug): a cylinder this wide and this thick, with no collider.
        static void Disc(string name, Vector3 centre, float radius, float thickness, Material mat, bool shadow)
        {
            var g = GameObject.CreatePrimitive(PrimitiveType.Cylinder); g.name = name; Object.DestroyImmediate(g.GetComponent<Collider>());
            g.transform.SetParent(root, false); g.transform.position = centre; g.transform.localScale = new Vector3(radius * 2, thickness / 2, radius * 2);
            var r = g.GetComponent<MeshRenderer>(); r.sharedMaterial = mat; r.shadowCastingMode = shadow ? ShadowCastingMode.On : ShadowCastingMode.Off; g.isStatic = true;
        }
        // A flat ring lying on the floor.
        static Mesh Ring(float radius, float width)
        {
            const int n = 96; var v = new List<Vector3>(); var uv = new List<Vector2>(); var t = new List<int>();
            for (int i = 0; i <= n; i++) { float a = 2 * Mathf.PI * i / n; var d = new Vector3(Mathf.Cos(a), 0, Mathf.Sin(a)); v.Add(d * (radius - width / 2)); v.Add(d * (radius + width / 2)); uv.Add(new Vector2(i, 0)); uv.Add(new Vector2(i, 1)); }
            for (int i = 0; i < n; i++) { int k = i * 2; t.AddRange(new[] { k, k + 2, k + 1, k + 1, k + 2, k + 3 }); }
            var m = new Mesh(); m.SetVertices(v); m.SetUVs(0, uv); m.SetTriangles(t, 0); return m;
        }

        static readonly Dictionary<string, Material> dressed = new Dictionary<string, Material>();
        static GameObject Model(string id, Vector3 pos, float yaw, float height)
        {
            string dir = "Assets/PolyHaven/Models/" + id; var prefab = AssetDatabase.LoadAssetAtPath<GameObject>(dir + "/" + id + ".fbx");
            if (prefab == null) { Debug.LogWarning("HALL_MODEL missing " + id); return null; }
            var holder = new GameObject(id); holder.transform.SetParent(root, false);
            var inst = (GameObject)PrefabUtility.InstantiatePrefab(prefab); inst.transform.SetParent(holder.transform, false);
            var rs = inst.GetComponentsInChildren<Renderer>(); if (rs.Length == 0) return holder;
            Dress(rs, id, dir);
            var b = rs[0].bounds; foreach (var r in rs) b.Encapsulate(r.bounds);
            Vector3 original = b.size;
            holder.transform.localScale = Vector3.one * (height / Mathf.Max(.001f, b.size.y)); holder.transform.rotation = Quaternion.Euler(0, yaw, 0);
            b = rs[0].bounds; foreach (var r in rs) b.Encapsulate(r.bounds);
            holder.transform.position = pos - new Vector3(b.center.x, b.min.y, b.center.z);
            foreach (var r in rs) r.gameObject.isStatic = true;
            Debug.Log("HALL_MODEL " + id + " original=" + original + " placed=" + b.size + " materials=" + string.Join(",", rs.SelectMany(r => r.sharedMaterials).Select(m => m != null ? m.name : "none").Distinct()));
            return holder;
        }

        // The models' own materials do not know which picture is which, so each part gets a material made here
        // from the pictures downloaded beside the model: colour, surface relief and, for leaves, a cut-out shape.
        static void Dress(Renderer[] renderers, string id, string dir)
        {
            var parts = new Dictionary<string, Dictionary<string, string>>();
            var pattern = new Regex("^" + Regex.Escape(id) + "_(?:(.+)_)?(diff|nor_gl|alpha|opacity)_1k\\.(png|jpg|exr)$");
            if (!Directory.Exists(dir + "/textures")) return;
            foreach (var file in Directory.GetFiles(dir + "/textures"))
            {
                var m = pattern.Match(Path.GetFileName(file)); if (!m.Success) continue;
                string part = m.Groups[1].Value; if (!parts.ContainsKey(part)) parts[part] = new Dictionary<string, string>();
                parts[part][m.Groups[2].Value == "opacity" ? "alpha" : m.Groups[2].Value] = file.Replace('\\', '/');
            }
            if (parts.Count == 0) return;
            foreach (var r in renderers)
            {
                var mats = r.sharedMaterials;
                for (int i = 0; i < mats.Length; i++)
                {
                    string name = mats[i] != null ? mats[i].name.ToLowerInvariant() : "";
                    string part = parts.Keys.Where(k => k.Length > 0 && name.Contains(k.ToLowerInvariant())).OrderByDescending(k => k.Length).FirstOrDefault() ?? (parts.ContainsKey("") ? "" : parts.Keys.First());
                    string key = id + "_" + part;
                    if (!dressed.ContainsKey(key) || dressed[key] == null)
                    {
                        var maps = parts[part]; var m = Lit.New(Color.white, .3f); m.SetColor("_BaseColor", Color.white);
                        string colour = maps.ContainsKey("diff") ? maps["diff"] : null;
                        if (colour != null && maps.ContainsKey("alpha") && !colour.EndsWith(".exr"))
                        {
                            var merged = CutOut(colour, maps["alpha"], Dir + "/" + key + "_cutout.png");
                            if (merged != null) { colour = merged; m.SetFloat("_AlphaClip", 1f); m.SetFloat("_Cutoff", .4f); m.EnableKeyword("_ALPHATEST_ON"); m.SetFloat("_Cull", 0f); m.renderQueue = (int)RenderQueue.AlphaTest; m.SetOverrideTag("RenderType", "TransparentCutout"); m.doubleSidedGI = true; }
                        }
                        if (colour != null) m.SetTexture("_BaseMap", AssetDatabase.LoadAssetAtPath<Texture2D>(colour));
                        if (maps.ContainsKey("nor_gl")) { var n = Relief(maps["nor_gl"]); if (n != null) { m.SetTexture("_BumpMap", n); m.EnableKeyword("_NORMALMAP"); } }
                        string path = Dir + "/" + key + ".mat"; AssetDatabase.DeleteAsset(path); AssetDatabase.CreateAsset(m, path); dressed[key] = m;
                    }
                    mats[i] = dressed[key];
                }
                r.sharedMaterials = mats;
            }
        }

        // Puts a separate shape picture into the colour picture's transparency, which is where the shader reads it.
        static string CutOut(string colour, string shape, string output)
        {
            var c = new Texture2D(2, 2); var a = new Texture2D(2, 2);
            if (!c.LoadImage(File.ReadAllBytes(colour)) || !a.LoadImage(File.ReadAllBytes(shape)) || c.width != a.width || c.height != a.height) return null;
            var cp = c.GetPixels32(); var ap = a.GetPixels32(); for (int i = 0; i < cp.Length; i++) cp[i].a = ap[i].r;
            c.SetPixels32(cp); File.WriteAllBytes(output, c.EncodeToPNG()); AssetDatabase.ImportAsset(output);
            var imp = AssetImporter.GetAtPath(output) as TextureImporter; if (imp != null && !imp.alphaIsTransparency) { imp.alphaIsTransparency = true; imp.SaveAndReimport(); }
            Object.DestroyImmediate(c); Object.DestroyImmediate(a); return output;
        }

        // ---- art that is also acoustic treatment ----
        // Fabric-wrapped absorber panels printed with pieces made from Mikal Brown's photographs (HallArt/). They and
        // the treatment hidden overhead bring the hall from about 11 s of echo to 1.4 s (Docs/SOUND-DESIGN.md).
        static void Art()
        {
            const string dir = "Assets/Clareza/HallArt/";
            var works = new Dictionary<string, string>();
            var listing = AssetDatabase.LoadAssetAtPath<TextAsset>(dir + "works.json");
            if (listing != null) foreach (Match m in Regex.Matches(listing.text, "\"id\": \"([^\"]+)\",\\s*\"title\": \"([^\"]+)\"")) works[m.Groups[1].Value] = m.Groups[2].Value;
            var edge = Mat("PanelEdge", new Color(.11f, .12f, .12f), 0f, .05f);
            int hung = 0;
            System.Action<string, Vector3, Vector3, float, float, bool, bool> hang = (id, centre, facing, w, h, banner, label) =>
            {
                var tex = AssetDatabase.LoadAssetAtPath<Texture2D>(dir + id + ".jpg"); if (tex == null) { Debug.LogWarning("HALL_ART missing " + id); return; }
                var face = Lit.New(Color.white, .06f); face.SetColor("_BaseColor", Color.white); face.SetTexture("_BaseMap", tex);
                // Prints in the shade under the galleries would read almost black, so each gets a little of its own light,
                // as if picked out by a gallery spotlight. Banners hang furthest from the lamps and get more.
                float lift = banner ? .45f : .22f; face.EnableKeyword("_EMISSION"); face.SetTexture("_EmissionMap", tex);
                face.SetColor("_EmissionColor", new Color(lift, lift, lift)); face.globalIlluminationFlags = MaterialGlobalIlluminationFlags.None;
                AssetDatabase.DeleteAsset(Dir + "/Art_" + id + ".mat"); AssetDatabase.CreateAsset(face, Dir + "/Art_" + id + ".mat");
                var turn = Quaternion.LookRotation(facing, Vector3.up);
                // The panel's depth (100 mm) with a dark fabric edge, then the printed face just in front of it.
                Box("Panel " + id, centre - facing * (banner ? 0f : .05f), Across(facing, w + .04f, h + .04f, .1f), edge, null, false);
                Print("Art " + id, centre + facing * (banner ? .051f : .001f), turn, w, h, face);
                if (banner) Print("Art " + id + " back", centre - facing * .051f, Quaternion.LookRotation(-facing, Vector3.up), w, h, face);
                if (banner) foreach (float side in new[] { -.42f, .42f }) { var top = centre + turn * new Vector3(side * w, h / 2, 0); Box("Banner wire", top + Vector3.up * .35f, new Vector3(.01f, .7f, .01f), brass, null, false); }
                if (banner) Box("Banner rod", centre + Vector3.up * (h / 2 + .03f), Across(facing, w + .2f, .05f, .05f), brass, null, false);
                if (label && works.ContainsKey(id))
                {
                    var g = new GameObject("Label " + id); g.transform.SetParent(root, false); g.transform.position = centre + facing * .02f + turn * new Vector3(-(w / 2 - .02f), -h / 2 - .14f, 0); // the viewer's right is the panel's left
                    g.transform.rotation = Quaternion.LookRotation(-facing, Vector3.up);
                    var t = g.AddComponent<HallText>(); t.text = works[id] + "\nafter a photograph by Mikal Brown"; t.size = .012f; t.color = new Color(.85f, .8f, .7f); t.anchor = TextAnchor.UpperRight; t.surface = lettering;
                }
                hung++;
            };
            // Entrance wall, facing into the hall: four large panels at eye level and above.
            foreach (var (id, x) in new[] { ("entrance-1", -13.2f), ("entrance-2", -4.5f), ("entrance-3", 4.5f), ("entrance-4", 13.2f) }) hang(id, new Vector3(x, 3.3f, -15.98f), Vector3.forward, 3.2f, 2.2f, false, true);
            // Either side of the fountain wall.
            hang("far-1", new Vector3(-13.4f, 3.1f, 15.98f), Vector3.back, 2.4f, 3.2f, false, true); hang("far-2", new Vector3(13.4f, 3.1f, 15.98f), Vector3.back, 2.4f, 3.2f, false, true);
            // By the classrooms entrance.
            hang("right-1", new Vector3(15.83f, 2.4f, -12f), Vector3.left, 2.4f, 1.6f, false, true); hang("right-2", new Vector3(15.83f, 2.4f, 12f), Vector3.left, 2.4f, 1.6f, false, true);
            // Banners hung from the gallery edges over the two lounges: both faces absorb and both show the art.
            foreach (var (id, x, z) in new[] { ("banner-1", -9.55f, -10f), ("banner-2", -9.55f, -5f), ("banner-3", 9.55f, -10f), ("banner-4", 9.55f, -5f) })
                hang(id, new Vector3(x, 3.45f, z), x < 0 ? Vector3.right : Vector3.left, 2.0f, 2.2f, true, false);
            // Gallery level, on the walls between the arched windows.
            int k = 1; foreach (float side in new[] { -1f, 1f }) foreach (float z in new[] { -8f, 0f, 8f }) hang("gallery-" + k++, new Vector3(side * 15.92f, Gallery + 2.4f, z), side < 0 ? Vector3.right : Vector3.left, 2.0f, 3.0f, false, false);
            Debug.Log("HALL_ART hung=" + hung + " titled=" + works.Count);
        }
        // Box sizes are along the hall's axes: a panel facing along x is thin in x and wide in z.
        static Vector3 Across(Vector3 facing, float w, float h, float d) { return Mathf.Abs(facing.x) > .5f ? new Vector3(d, h, w) : new Vector3(w, h, d); }
        // A flat printed face, 0 to 1 across the picture, facing `turn`'s forward. Seen from the front, the picture's
        // left edge is on the panel's +x side, so it reads the right way round.
        static void Print(string name, Vector3 centre, Quaternion turn, float w, float h, Material face)
        {
            var m = new Mesh { name = name };
            m.vertices = new[] { new Vector3(-w / 2, -h / 2, 0), new Vector3(w / 2, -h / 2, 0), new Vector3(w / 2, h / 2, 0), new Vector3(-w / 2, h / 2, 0) };
            m.uv = new[] { new Vector2(1, 0), new Vector2(0, 0), new Vector2(0, 1), new Vector2(1, 1) };
            m.triangles = new[] { 0, 1, 2, 0, 2, 3 }; // seen from in front (the facing side) m.RecalculateNormals(); m.RecalculateTangents(); m.RecalculateBounds();
            var g = new GameObject(name); g.transform.SetParent(root, false); g.transform.SetPositionAndRotation(centre, turn);
            g.AddComponent<MeshFilter>().sharedMesh = m; var r = g.AddComponent<MeshRenderer>(); r.sharedMaterial = face; r.shadowCastingMode = ShadowCastingMode.Off; g.isStatic = true;
        }

        // ---- people (Microsoft Rocketbox avatars, MIT licence) ----
        static void People()
        {
            try
            {
                Person("Female_Adult_01", "f_gestic_talk_neutral_01", new Vector3(-.6f, 0, 5.7f), 180, 1.68f);   // the guide, behind the desk
                // Scripted visitors fill the hall offline; online, they step aside for real people.
                foreach (var g in new[] {
                    Person("Male_Adult_06", "m_idle_breathe_01", new Vector3(1.5f, 0, 2.9f), 0, 1.80f),              // a visitor at the desk
                    Person("Female_Adult_05", "f_idle_breathe_01", new Vector3(-4.6f, 0, -6.0f), 115, 1.66f),         // two people talking by the lounge
                    Person("Male_Adult_01", "m_gestic_talk_neutral_01", new Vector3(-3.5f, 0, -6.6f), -65, 1.78f) })
                    if (g != null) g.name = "Scripted visitor " + g.name;
                // The avatars that other people wear online: one of each, kept hidden, copied for each person who arrives.
                var library = new GameObject("Avatar library"); library.transform.SetParent(root, false);
                foreach (var (n, idle, walk, h) in new[] { ("Female_Adult_01", "f_idle_breathe_01", "f_walk_neutral_01", 1.68f), ("Male_Adult_06", "m_idle_breathe_01", "m_walk_neutral_01", 1.80f),
                                                           ("Female_Adult_05", "f_idle_breathe_01", "f_walk_neutral_01", 1.66f), ("Male_Adult_01", "m_idle_breathe_01", "m_walk_neutral_01", 1.78f) })
                {
                    var g = Person(n, idle, Vector3.zero, 0, h, walk, idle.Replace("idle_breathe", "sit_chair_breathe")); if (g == null) continue;
                    g.transform.SetParent(library.transform, true); g.name = "Avatar " + n;
                }
                library.SetActive(false);
            }
            catch (System.Exception e) { Debug.LogWarning("HALL_PEOPLE failed: " + e.Message); }
        }

        static bool Legacy(string path)
        {
            var mi = AssetImporter.GetAtPath(path) as ModelImporter; if (mi == null) return false;
            if (mi.animationType != ModelImporterAnimationType.Legacy) { mi.animationType = ModelImporterAnimationType.Legacy; mi.SaveAndReimport(); }
            return true;
        }

        static GameObject Person(string name, string motion, Vector3 pos, float yaw, float height, string walk = null, string sit = null)
        {
            string dir = "Assets/Rocketbox/Avatars/" + name, fbx = dir + "/" + name + ".fbx", move = "Assets/Rocketbox/Animations/" + motion + ".fbx";
            if (!Legacy(fbx)) { Debug.LogWarning("HALL_PERSON missing " + name); return null; }
            var holder = new GameObject(name); holder.transform.SetParent(root, false);
            var inst = (GameObject)PrefabUtility.InstantiatePrefab(AssetDatabase.LoadAssetAtPath<GameObject>(fbx)); inst.transform.SetParent(holder.transform, false);
            var rs = inst.GetComponentsInChildren<Renderer>(); if (rs.Length == 0) return holder;
            // Skin, clothes and hair pictures sit beside the model; hair and lashes are cut out by their transparency.
            foreach (var r in rs)
            {
                var mats = r.sharedMaterials;
                for (int i = 0; i < mats.Length; i++)
                {
                    string n = mats[i] != null ? mats[i].name.ToLowerInvariant() : ""; string kind = n.Contains("opacity") ? "opacity" : n.Contains("head") ? "head" : "body";
                    string colour = Directory.GetFiles(dir + "/Textures", "*_" + kind + "_color.tga").FirstOrDefault(); if (colour == null) continue;
                    string key = name + "_" + kind;
                    if (!dressed.ContainsKey(key) || dressed[key] == null)
                    {
                        var m = Lit.New(Color.white, kind == "opacity" ? .35f : .22f); m.SetColor("_BaseColor", Color.white);
                        m.SetTexture("_BaseMap", AssetDatabase.LoadAssetAtPath<Texture2D>(colour.Replace('\\', '/')));
                        string relief = Directory.GetFiles(dir + "/Textures", "*_" + kind + "_normal.tga").FirstOrDefault();
                        if (relief != null) { var nm = Relief(relief.Replace('\\', '/')); if (nm != null) { m.SetTexture("_BumpMap", nm); m.EnableKeyword("_NORMALMAP"); } }
                        if (kind == "opacity") { m.SetFloat("_AlphaClip", 1f); m.SetFloat("_Cutoff", .35f); m.EnableKeyword("_ALPHATEST_ON"); m.SetFloat("_Cull", 0f); m.renderQueue = (int)RenderQueue.AlphaTest; m.SetOverrideTag("RenderType", "TransparentCutout"); }
                        string path = Dir + "/" + key + ".mat"; AssetDatabase.DeleteAsset(path); AssetDatabase.CreateAsset(m, path); dressed[key] = m;
                    }
                    mats[i] = dressed[key];
                }
                r.sharedMaterials = mats;
                var skin = r as SkinnedMeshRenderer; if (skin != null) skin.updateWhenOffscreen = true;
            }
            var b = rs[0].bounds; foreach (var r in rs) b.Encapsulate(r.bounds);
            Vector3 original = b.size;
            holder.transform.localScale = Vector3.one * (height / Mathf.Max(.001f, b.size.y)); holder.transform.rotation = Quaternion.Euler(0, yaw, 0);
            b = rs[0].bounds; foreach (var r in rs) b.Encapsulate(r.bounds);
            holder.transform.position = pos - new Vector3(b.center.x, b.min.y, b.center.z);
            AnimationClip clip = Legacy(move) ? AssetDatabase.LoadAllAssetsAtPath(move).OfType<AnimationClip>().FirstOrDefault(c => !c.name.StartsWith("__preview")) : null;
            if (clip != null)
            {
                var a = inst.GetComponent<Animation>(); if (a == null) a = inst.AddComponent<Animation>();
                a.AddClip(clip, clip.name); a.clip = clip; a.playAutomatically = true; a.wrapMode = WrapMode.Loop; a.cullingType = AnimationCullingType.AlwaysAnimate;
                // A walk cycle (in place) beside the idle, named "walk" and "idle", for people who move around.
                string walkPath = walk == null ? null : "Assets/Rocketbox/Animations/" + walk + ".fbx";
                var walkClip = walkPath != null && File.Exists(walkPath) && Legacy(walkPath) ? AssetDatabase.LoadAllAssetsAtPath(walkPath).OfType<AnimationClip>().FirstOrDefault(c => !c.name.StartsWith("__preview")) : null;
                if (walkClip != null) { a.AddClip(clip, "idle"); a.AddClip(walkClip, "walk"); a["walk"].wrapMode = WrapMode.Loop; a["idle"].wrapMode = WrapMode.Loop; }
                string sitPath = sit == null ? null : "Assets/Rocketbox/Animations/" + sit + ".fbx";
                var sitClip = sitPath != null && File.Exists(sitPath) && Legacy(sitPath) ? AssetDatabase.LoadAllAssetsAtPath(sitPath).OfType<AnimationClip>().FirstOrDefault(c => !c.name.StartsWith("__preview")) : null;
                if (sitClip != null) { a.AddClip(sitClip, "sit"); a["sit"].wrapMode = WrapMode.Loop; }
            }
            Debug.Log("HALL_PERSON " + name + " original=" + original + " motion=" + (clip != null ? clip.name + ":" + clip.length.ToString("0.0") + "s" : "none") + " parts=" + string.Join(",", rs.Select(r => r.name + "[" + string.Join("|", r.sharedMaterials.Select(m => m != null ? m.name : "none")) + "]")));
            return holder;
        }

        static void Light()
        {
            var sun = new GameObject("Hall daylight").AddComponent<Light>(); sun.transform.SetParent(root, false);
            sun.type = LightType.Directional; sun.color = new Color(1f, .93f, .80f); sun.intensity = 3.4f; sun.shadows = LightShadows.Soft; sun.shadowStrength = .92f;
            sun.transform.rotation = Quaternion.Euler(22f, -68f, 0f); // low morning sun, so it clears the gallery and reaches the nave floor
            RenderSettings.sun = sun;
            RenderSettings.ambientMode = AmbientMode.Trilight;
            RenderSettings.ambientSkyColor = new Color(.66f, .69f, .74f); RenderSettings.ambientEquatorColor = new Color(.60f, .57f, .52f); RenderSettings.ambientGroundColor = new Color(.52f, .47f, .41f); // the ground value stands in for light bounced up off the floor onto the vault
        }
    }
}
