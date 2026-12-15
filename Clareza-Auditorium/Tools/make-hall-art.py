"""Modern art for the hall's acoustic panels, made from Mikal Brown's photographs (FoKalView). Each piece takes one
photograph, crops away the signature, and reworks it in a modern style. Run: python3 make_art.py <site folder> <out folder>"""
import sys, os, json, math, random
import numpy as np
from PIL import Image, ImageFilter, ImageDraw, ImageOps
site, out = sys.argv[1], sys.argv[2]
EMERALD, BRASS, CREAM, INK = (24, 64, 50), (201, 162, 90), (238, 229, 210), (18, 22, 20)
random.seed(7)

def lift(im, floor=78):
    """A piece hung where light is low must still read: raise the mid-tones of a very dark one (gamma, not a flat
    brighten, so its blacks stay black) until its average brightness reaches `floor`."""
    from PIL import ImageStat
    m = ImageStat.Stat(im.convert('L')).mean[0]
    if m >= floor: return im
    g = 1.0
    for _ in range(30):
        g *= 0.9
        lut = [round(255 * (v / 255) ** g) for v in range(256)]
        t = im.point(lut * len(im.getbands()))
        if ImageStat.Stat(t.convert('L')).mean[0] >= floor: return t
    return t

def load(rel, aspect, long=1400, focus=(.5, .5)):
    im = Image.open(os.path.join(site, rel)).convert('RGB')
    w, h = im.size; im = im.crop((0, 0, int(w * .9), int(h * .88)))   # the signature sits bottom right
    w, h = im.size
    if w / h > aspect: nw, nh = int(h * aspect), h
    else: nw, nh = w, int(w / aspect)
    x = int(min(max(0, focus[0] * w - nw / 2), w - nw)); y = int(min(max(0, focus[1] * h - nh / 2), h - nh))
    im = im.crop((x, y, x + nw, y + nh))
    size = (long, int(long / aspect)) if aspect >= 1 else (int(long * aspect), long)
    return im.resize(size, Image.LANCZOS)

def colours(im, k=5):
    q = im.resize((120, 120)).quantize(colors=k, method=Image.Quantize.MEDIANCUT)
    pal = q.getpalette()[:k * 3]; counts = sorted(q.getcolors(), reverse=True)
    return [tuple(pal[i * 3:i * 3 + 3]) for _, i in counts]

def canvas_grain(im, amount=10):
    a = np.asarray(im).astype(np.int16); n = np.random.default_rng(3).normal(0, amount, a.shape[:2])[..., None]
    return Image.fromarray(np.clip(a + n, 0, 255).astype(np.uint8))

# ---- styles ----
def vivid(im, k=8, n=3):   # the photograph's most saturated colours among its main ones, darkest first
    import colorsys
    c = colours(im, k); c = sorted(c, key=lambda x: -colorsys.rgb_to_hsv(*[v / 255 for v in x])[1])[:n]
    return sorted(c, key=lambda x: sum(x))
def color_field(im):        # soft-edged bands of the photograph's own colours (after Rothko): its hues, set to a painter's values
    import colorsys
    c = vivid(im, 10, 3)
    def tone(col, v, sat=1.25):
        h, s_, _ = colorsys.rgb_to_hsv(*[x / 255 for x in col]); r, g, b = colorsys.hsv_to_rgb(h, min(1, s_ * sat), v); return (int(r * 255), int(g * 255), int(b * 255))
    ground, top, bottom = tone(c[0], .3), tone(c[2], .78), tone(c[1], .6)
    W, H = im.size; base = Image.new('RGB', (W, H), ground); d = ImageDraw.Draw(base); m = int(min(W, H) * .07)
    d.rectangle((m, int(H * .06), W - m, int(H * .5)), fill=top); d.rectangle((m, int(H * .56), W - m, int(H * .92)), fill=bottom)
    base = base.filter(ImageFilter.GaussianBlur(min(W, H) * .012)); return canvas_grain(base, 7)
def mosaic(im, cell=46):    # squares of the image's colour, each with a circle (after Chuck Close's grids)
    W, H = im.size; small = im.resize((W // cell, H // cell), Image.BOX); out = Image.new('RGB', (W, H), INK); d = ImageDraw.Draw(out)
    a = np.asarray(small)
    for y in range(a.shape[0]):
        for x in range(a.shape[1]):
            col = tuple(int(v) for v in a[y, x]); lum = sum(col) / 765; X, Y = x * cell, y * cell
            d.rectangle((X + 2, Y + 2, X + cell - 2, Y + cell - 2), fill=tuple(int(v * .55) for v in col))
            r = cell * (.18 + .3 * lum); d.ellipse((X + cell / 2 - r, Y + cell / 2 - r, X + cell / 2 + r, Y + cell / 2 + r), fill=col)
    return out
def duotone(im, dark=EMERALD, light=BRASS, contrast=1.5):
    g = ImageOps.autocontrast(im.convert('L'), cutoff=2); g = g.point(lambda v: max(0, min(255, int((v - 128) * contrast + 128))))
    return canvas_grain(ImageOps.colorize(g, dark, light), 6)
def offset_strips(im, n=7):  # vertical strips slid up and down
    W, H = im.size; out = Image.new('RGB', (W, H), CREAM); sw = W // n
    for i in range(n):
        s = im.crop((i * sw, 0, (i + 1) * sw, H)); dy = int(H * .08 * math.sin(i * 1.7)); out.paste(s, (i * sw, dy))
    return out
def halftone(im, step=18, ink=INK, paper=CREAM, second=(150, 60, 40)):
    W, H = im.size; g = np.asarray(ImageOps.autocontrast(im.convert('L'), cutoff=3).resize((W // step, H // step), Image.BOX)) / 255
    out = Image.new('RGB', (W, H), paper); d = ImageDraw.Draw(out)
    for y in range(g.shape[0]):
        for x in range(g.shape[1]):
            r = step * .62 * (1 - g[y, x]); cx, cy = x * step + step / 2, y * step + step / 2
            d.ellipse((cx - r + 3, cy - r + 2, cx + r + 3, cy + r + 2), fill=second); d.ellipse((cx - r, cy - r, cx + r, cy + r), fill=ink)
    return out
def pop_four(im):           # the same picture four times, four colourways (after Warhol)
    W, H = im.size; out = Image.new('RGB', (W, H)); g = ImageOps.posterize(ImageOps.autocontrast(im.convert('L').filter(ImageFilter.GaussianBlur(3)), cutoff=2), 2)
    ways = [((40, 20, 90), (250, 200, 60)), ((10, 70, 60), (240, 120, 150)), ((120, 30, 30), (120, 220, 230)), ((20, 30, 80), (240, 240, 200))]
    for i, (a, b) in enumerate(ways):
        t = ImageOps.colorize(g, a, b).resize((W // 2, H // 2)); out.paste(t, ((i % 2) * W // 2, (i // 2) * H // 2))
    return out
def barcode(im):            # each row averaged into one stripe: the picture's colours as horizontal bands
    a = np.asarray(im).astype(float); rows = a.mean(axis=1, keepdims=True); W = a.shape[1]
    return canvas_grain(Image.fromarray(np.repeat(rows, W, axis=1).astype(np.uint8)), 5)
def columns(im):            # each column averaged: vertical bands
    a = np.asarray(im).astype(float); cols = a.mean(axis=0, keepdims=True); H = a.shape[0]
    return canvas_grain(Image.fromarray(np.repeat(cols, H, axis=0).astype(np.uint8)), 5)
def motion(im, vertical=False):   # intentional camera movement: a long blur in one direction, sharpened at the edges
    a = np.asarray(im).astype(float); k = 61 if vertical else 151; ax = 0 if vertical else 1
    c = np.cumsum(np.pad(a, [(k, k) if i == ax else (0, 0) for i in range(3)], mode='edge'), axis=ax)
    s = (np.take(c, range(k, k + a.shape[ax]), axis=ax) - np.take(c, range(0, a.shape[ax]), axis=ax)) / k
    return Image.fromarray(np.clip(s * 1.08, 0, 255).astype(np.uint8))
def poster(im, palette=(INK, EMERALD, (70, 110, 90), BRASS, CREAM)):
    g = ImageOps.autocontrast(im.convert('L'), cutoff=1).filter(ImageFilter.MedianFilter(5)); a = np.asarray(g) / 256 * len(palette)
    lut = np.array(palette, dtype=np.uint8); return Image.fromarray(lut[a.astype(int)])
def dots(im, n=2600):       # pointillism: large dots of the picture's colour on dark ground
    W, H = im.size; out = Image.new('RGB', (W, H), INK); d = ImageDraw.Draw(out); a = np.asarray(im); rng = random.Random(4)
    for _ in range(n):
        x, y = rng.randrange(W), rng.randrange(H); col = tuple(int(v) for v in a[y, x]); r = rng.uniform(.006, .02) * W
        d.ellipse((x - r, y - r, x + r, y + r), fill=col)
    return out
def lines(im, ink=CREAM, ground=EMERALD):   # the picture's edges drawn as lines
    e = im.convert('L').filter(ImageFilter.GaussianBlur(1.2)).filter(ImageFilter.FIND_EDGES); e = ImageOps.autocontrast(e, cutoff=4)
    e = e.point(lambda v: 255 if v > 70 else int(v * 2.5)); return canvas_grain(Image.composite(Image.new('RGB', im.size, ink), Image.new('RGB', im.size, ground), e), 5)
def kaleido(im):            # a quarter, mirrored four ways
    W, H = im.size; q = im.crop((0, 0, W // 2, H // 2)); out = Image.new('RGB', (W, H))
    out.paste(q, (0, 0)); out.paste(ImageOps.mirror(q), (W // 2, 0)); out.paste(ImageOps.flip(q), (0, H // 2)); out.paste(ImageOps.flip(ImageOps.mirror(q)), (W // 2, H // 2)); return out

A = 'content/albums/'
L1, L2, P1, B1, G1 = 3.2 / 2.2, 2.4 / 1.6, 2.4 / 3.2, 2.0 / 2.2, 2.0 / 3.0
works = [  # id, title, source, style, aspect, focus
 ("entrance-1", "Plumage, colour field", A + '2024-buffalo-zoo/05.webp', color_field, L1, (.5, .5)),
 ("entrance-2", "Sand cat, grid", A + '2024-buffalo-zoo/02.webp', lambda im: mosaic(im, 38), L1, (.45, .35)),
 ("entrance-3", "Monument and basin, slid", A + 'washington-dc-cherry-blossoms-2026/Untitled-39.webp', offset_strips, L1, (.5, .82)),
 ("entrance-4", "Bison, two inks", A + '2024-buffalo-zoo/06.webp', lambda im: halftone(im, 22), L1, (.5, .55)),
 ("far-1", "Racing car, four ways", 'assets/images/story-machine.webp', pop_four, P1, (.45, .5)),
 ("far-2", "Looking up, emerald and brass", A + 'troy-new-york/09.webp', duotone, P1, (.5, .5)),
 ("right-1", "City at dusk, rows", 'assets/images/story-culture.webp', barcode, L2, (.5, .5)),
 ("right-2", "Skyline, moving", 'assets/images/story-place.webp', motion, L2, (.5, .55)),
 ("banner-1", "Tail feathers, falling", A + '2024-buffalo-zoo/10.webp', lambda im: motion(im, True), B1, (.5, .6)),
 ("banner-2", "Golden tamarin, points of light", A + '2024-buffalo-zoo/12.webp', dots, B1, (.45, .5)),
 ("banner-3", "Steering wheel, mirrored", A + 'little-speed-shop-car-show/' + sorted(os.listdir(os.path.join(site, A + 'little-speed-shop-car-show')))[5], kaleido, B1, (.5, .5)),
 ("banner-4", "Lilies, posterised", A + 'troy-new-york/08.webp', poster, B1, (.5, .45)),
 ("gallery-1", "Church spire, drawn", A + 'troy-new-york/01.webp', lines, G1, (.5, .4)),
 ("gallery-2", "Iris, columns", A + 'troy-new-york/07.webp', columns, G1, (.5, .45)),
 ("gallery-3", "Monument in green and gold", A + 'washington-dc-cherry-blossoms-2026/Untitled-3-6.webp', lambda im: duotone(im, (20, 50, 42), (230, 200, 140), 1.3), G1, (.5, .5)),
 ("gallery-4", "Machine, two inks", 'assets/images/story-machine.webp', lambda im: halftone(im, 16, (30, 40, 70), CREAM, (200, 70, 60)), G1, (.4, .5)),
 ("gallery-5", "Cherry blossom, rows", A + 'washington-dc-cherry-blossoms-2026/Untitled-2-7.webp', barcode, G1, (.5, .5)),
 ("gallery-6", "Bison, colour field", A + '2024-buffalo-zoo/07.webp', color_field, G1, (.5, .5)),
]
made = []
for wid, title, src, style, aspect, focus in works:
    im = style(load(src, aspect, focus=focus)); im = im.convert('RGB')
    im = lift(im)
    im.save(os.path.join(out, wid + '.jpg'), quality=86); made.append({"id": wid, "title": title, "source": src})
json.dump(made, open(os.path.join(out, 'works.json'), 'w'), indent=1)
print("MADE", len(made))
