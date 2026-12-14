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
