# Downloads the free (CC0) Poly Haven materials and models the entrance hall uses into Assets/PolyHaven.
# They are not kept in the repository. Run once from anywhere: powershell -ExecutionPolicy Bypass -File Tools\Get-Assets.ps1
$ProgressPreference = 'SilentlyContinue'
$h = @{ 'User-Agent' = 'ClarezaBuild/1.0' }
$root = Join-Path (Split-Path -Parent $PSScriptRoot) 'Assets\PolyHaven'
New-Item -ItemType Directory -Force "$root\Textures", "$root\Models" | Out-Null
foreach ($id in 'marble_01', 'white_plaster_02') {
  $f = Invoke-RestMethod "https://api.polyhaven.com/files/$id" -Headers $h
  foreach ($k in 'Diffuse', 'nor_gl') {
    $u = $f.$k.'2k'.jpg.url; $o = Join-Path "$root\Textures" ([IO.Path]::GetFileName($u))
    if (-not (Test-Path $o)) { Invoke-WebRequest $u -OutFile $o -Headers $h }
  }
}
foreach ($id in 'potted_plant_01', 'potted_plant_02', 'potted_plant_04', 'modern_arm_chair_01', 'sofa_03', 'coffee_table_round_01') {
  $f = Invoke-RestMethod "https://api.polyhaven.com/files/$id" -Headers $h
  $x = $f.fbx.'1k'.fbx; $d = "$root\Models\$id"
  New-Item -ItemType Directory -Force "$d\textures" | Out-Null
  $o = "$d\$id.fbx"; if (-not (Test-Path $o)) { Invoke-WebRequest $x.url -OutFile $o -Headers $h }
  foreach ($p in $x.include.PSObject.Properties) {
    $o = Join-Path $d $p.Name.Replace('/', '\'); if (-not (Test-Path $o)) { Invoke-WebRequest $p.Value.url -OutFile $o -Headers $h }
  }
}
"Poly Haven assets: {0:N1} MB in {1}" -f ((Get-ChildItem $root -Recurse -File | Measure-Object Length -Sum).Sum / 1MB), $root

# People: four avatars, six motions and two walks from the Microsoft Rocketbox library (MIT licence), into Assets/Rocketbox.
# Only the files named here are fetched; the whole library is several gigabytes.
$src = Join-Path $env:TEMP 'rocketbox-src'
if (-not (Test-Path $src)) { git clone -q --filter=blob:none --no-checkout --depth 1 https://github.com/microsoft/Microsoft-Rocketbox.git $src }
$av = 'Female_Adult_01', 'Female_Adult_05', 'Male_Adult_01', 'Male_Adult_06'
$an = 'f_idle_breathe_01', 'f_gestic_talk_neutral_01', 'f_sit_chair_breathe_01', 'm_idle_breathe_01', 'm_gestic_talk_neutral_01', 'm_sit_chair_breathe_01'
$walks = 'f_walk_neutral_01', 'm_walk_neutral_01'   # walking in place (the motion is taken out), for people moving in the hall
$paths = @('/LICENSE.md') + ($av | ForEach-Object { "/Assets/Avatars/Adults/$_/Export/$_.fbx"; "/Assets/Avatars/Adults/$_/Textures/*_color.tga"; "/Assets/Avatars/Adults/$_/Textures/*_normal.tga" }) + ($an | ForEach-Object { "/Assets/Animations/all_animations_max_motextr_static/$_.max.fbx" }) + ($walks | ForEach-Object { "/Assets/Animations/all_animations_max_motextr_xy/$_.max.fbx" })
Push-Location $src
git sparse-checkout init --no-cone | Out-Null; git sparse-checkout set --no-cone @paths | Out-Null; git checkout -q HEAD
$dst = Join-Path (Split-Path -Parent $PSScriptRoot) 'Assets\Rocketbox'
New-Item -ItemType Directory -Force "$dst\Animations" | Out-Null; Copy-Item LICENSE.md "$dst\LICENSE.md"
foreach ($a in $av) { New-Item -ItemType Directory -Force "$dst\Avatars\$a\Textures" | Out-Null; Copy-Item "Assets\Avatars\Adults\$a\Export\$a.fbx" "$dst\Avatars\$a\"; Copy-Item "Assets\Avatars\Adults\$a\Textures\*.tga" "$dst\Avatars\$a\Textures\" }
foreach ($a in $an) { Copy-Item "Assets\Animations\all_animations_max_motextr_static\$a.max.fbx" "$dst\Animations\$a.fbx" }
foreach ($a in $walks) { Copy-Item "Assets\Animations\all_animations_max_motextr_xy\$a.max.fbx" "$dst\Animations\$a.fbx" }
Pop-Location
"Rocketbox assets: {0:N1} MB in {1}" -f ((Get-ChildItem $dst -Recurse -File | Measure-Object Length -Sum).Sum / 1MB), $dst
