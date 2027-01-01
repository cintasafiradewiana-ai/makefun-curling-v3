#!/usr/bin/env python3
"""Render HOUSE OF ICE screenshots (1280x720 JPEG) from real engine states.

Reads /tmp/house-of-ice-states.json (written by dump-screenshot-states.mjs)
and draws the same broadcast scene the game canvas draws: zoomed house,
large glossy stones, sweepers on a polished brush trail, one clean
scorebug, one bold shot call. Honest limit: Pillow render of engine state,
not a browser capture. Supersampled 2x, then downscaled.
"""
import json, math, random
from pathlib import Path
from PIL import Image, ImageDraw, ImageFont, ImageFilter

SS = 2
W, H = 1280 * SS, 720 * SS
REPO = Path(__file__).resolve().parent.parent
OUT = REPO / "screenshots"
OUT.mkdir(exist_ok=True)
STATES = json.loads(Path("/tmp/house-of-ice-states.json").read_text())

BOLD = "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf"
SANS = "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf"
def font(size, bold=True):
    return ImageFont.truetype(BOLD if bold else SANS, int(size * SS))

TEAM = {
    "red":    {"main": (229, 50, 45),  "dark": (143, 20, 16),  "light": (255, 122, 110), "jacket": (176, 30, 36)},
    "yellow": {"main": (255, 196, 0),  "dark": (154, 107, 0),  "light": (255, 226, 122), "jacket": (199, 143, 0)},
}
NAVY = (8, 22, 40)

class Scene:
    def __init__(self, state):
        self.s = state
        self.scale = state["camera"]["scale"] * SS
        self.center_y = state["camera"]["centerY"]
        self.img = Image.new("RGB", (W, H), (10, 26, 46))
        self.d = ImageDraw.Draw(self.img, "RGBA")

    def xy(self, x, y):
        return (W / 2 + x * self.scale, H / 2 + 42 * SS - (y - self.center_y) * self.scale)

    def ice(self):
        d = self.d
        # Vertical ice gradient inside the sheet, dark arena aprons outside.
        left, _ = self.xy(-2.375, 0)
        right, _ = self.xy(2.375, 0)
        for row in range(H):
            t = row / H
            col = tuple(int(a + (b - a) * t) for a, b in zip((222, 238, 247), (196, 222, 240)))
            d.line([(left, row), (right, row)], fill=col)
        # Apron light strips (arena glow, no crowd noise).
        for x in (left - 90 * SS, right + 90 * SS):
            d.line([(x, 0), (x, H)], fill=(38, 78, 122, 160), width=3 * SS)
        d.rectangle([left - 16 * SS, 0, left - 6 * SS, H], fill=(22, 50, 79))
        d.rectangle([right + 6 * SS, 0, right + 16 * SS, H], fill=(22, 50, 79))
        # Pebble sparkle.
        rng = random.Random(20270101)
        for _ in range(2600):
            x = rng.uniform(left, right); y = rng.uniform(0, H); r = rng.uniform(0.8, 2.4) * SS
            d.ellipse([x - r, y - r, x + r, y + r],
                      fill=(255, 255, 255, 90) if rng.random() > 0.5 else (140, 175, 205, 70))
        # Sheen bands.
        sheen = Image.new("RGBA", (W, H), (0, 0, 0, 0))
        sd = ImageDraw.Draw(sheen)
        for cx, wdt in [(W * 0.38, 130 * SS), (W * 0.58, 190 * SS)]:
            sd.polygon([(cx - wdt, H), (cx - wdt * 0.3, 0), (cx + wdt * 0.3, 0), (cx + wdt, H)],
                       fill=(255, 255, 255, 26))
        self.img.paste(Image.alpha_composite(self.img.convert("RGBA"), sheen).convert("RGB"), (0, 0))
        self.d = ImageDraw.Draw(self.img, "RGBA")

    def sheet_lines(self):
        d = self.d
        bx, by = self.xy(0, 0)
        for radius, fill in [(1.83, (42, 111, 212)), (1.22, (244, 249, 253)),
                             (0.61, (217, 43, 38)), (0.15, (244, 249, 253))]:
            r = radius * self.scale
            d.ellipse([bx - r, by - r, bx + r, by + r], fill=fill)
        for radius in (1.83, 1.22, 0.61):
            r = radius * self.scale
            d.ellipse([bx - r, by - r, bx + r, by + r], outline=(20, 60, 110, 90), width=2 * SS)
        def line(x1, y1, x2, y2, fill, width):
            d.line([self.xy(x1, y1), self.xy(x2, y2)], fill=fill, width=int(width * SS))
        line(0, -7.5, 0, 1.83, (30, 80, 140, 110), 3)
        line(-2.375, 0, 2.375, 0, (30, 80, 140, 150), 4)
        line(-2.375, 1.83, 2.375, 1.83, (30, 80, 140, 150), 4)
        if self.xy(0, -6.4)[1] < H:
            line(-2.375, -6.4, 2.375, -6.4, (217, 43, 38), 9)

    def brush_trail(self, points):
        if not points or len(points) < 2:
            return
        pts = [self.xy(p["x"], p["y"]) for p in points]
        self.d.line(pts, fill=(120, 185, 235, 130), width=34 * SS, joint="curve")
        self.d.line(pts, fill=(235, 248, 255, 210), width=16 * SS, joint="curve")

    def stone(self, stone, delivered=False):
        d = self.d
        x, y = self.xy(stone["x"], stone["y"])
        r = 0.19 * self.scale
        style = TEAM[stone["team"]]
        d.ellipse([x - r + 4 * SS, y - r * 0.72 + 9 * SS, x + r + 4 * SS, y + r * 0.95 + 9 * SS],
                  fill=(15, 40, 70, 95))
        # Granite body with a light falloff (concentric rings, offset highlight).
        for i in range(10, 0, -1):
            t = i / 10
            col = tuple(int(a + (b - a) * (1 - t)) for a, b in zip((110, 122, 134), (238, 243, 246)))
            rr = r * t
            d.ellipse([x - rr - (1 - t) * r * 0.22, y - rr - (1 - t) * r * 0.26,
                       x + rr - (1 - t) * r * 0.22, y + rr - (1 - t) * r * 0.26], fill=col)
        d.ellipse([x - r, y - r, x + r, y + r], outline=(40, 55, 70, 160), width=2 * SS)
        d.ellipse([x - r * 0.8, y - r * 0.8, x + r * 0.8, y + r * 0.8],
                  outline=(90, 105, 120, 190), width=int(r * 0.13))
        cap = r * 0.58
        for i in range(8, 0, -1):
            t = i / 8
            col = tuple(int(a + (b - a) * (1 - t)) for a, b in zip(style["dark"], style["light"]))
            rr = cap * t
            d.ellipse([x - rr - (1 - t) * cap * 0.3, y - rr - (1 - t) * cap * 0.34,
                       x + rr - (1 - t) * cap * 0.3, y + rr - (1 - t) * cap * 0.34], fill=col)
        d.ellipse([x - cap, y - cap, x + cap, y + cap], outline=(255, 255, 255, 210), width=2 * SS)
        turn = stone.get("spin", 0) * 0.9 + stone["x"] * 2.1 + stone["y"]
        hx, hy = math.cos(turn) * r * 0.4, math.sin(turn) * r * 0.4
        d.line([(x - hx, y - hy), (x + hx, y + hy)], fill=style["dark"], width=int(r * 0.2))
        d.ellipse([x - r * 0.72, y - r * 0.66, x - r * 0.14, y - r * 0.36], fill=(255, 255, 255, 200))
        if delivered:
            for a0 in range(0, 360, 24):
                d.arc([x - r * 1.24, y - r * 1.24, x + r * 1.24, y + r * 1.24],
                      a0, a0 + 13, fill=(255, 255, 255, 235), width=3 * SS)

    def curler(self, x, y, scale, jacket, facing, scrub_phase):
        """Proportioned curler: cap, head, leaning torso, lunging legs, broom."""
        d = self.d
        def P(px, py):
            return (x + facing * px * scale * SS, y + py * scale * SS)
        d.ellipse([x - 32 * scale * SS, y + 26 * scale * SS, x + 32 * scale * SS, y + 42 * scale * SS],
                  fill=(15, 40, 70, 80))
        limb = lambda pts, fill, w: d.line([P(*p) for p in pts], fill=fill,
                                            width=int(w * scale * SS), joint="curve")
        limb([(0, 2), (16, 20), (20, 36)], (28, 39, 51), 10)      # front leg
        limb([(0, 2), (-20, 16), (-34, 30)], (28, 39, 51), 10)   # trailing leg
        limb([(0, 4), (9, -24)], jacket, 17)                       # torso
        hx, hy = P(13, -36)
        hr = 10.5 * scale * SS
        d.ellipse([hx - hr, hy - hr, hx + hr, hy + hr], fill=(232, 180, 140))
        d.pieslice([hx - hr, hy - hr, hx + hr, hy + hr], 180, 360, fill=jacket)
        limb([(8, -20), (26, -6)], jacket, 8)                      # arm
        scrub = math.sin(scrub_phase * math.pi * 2) * 9
        head = (34 + scrub, 34)
        limb([(18, -20), head], (90, 70, 50), 4.5)                 # broom shaft
        bx, by = P(*head)
        d.rounded_rectangle([bx - 14 * scale * SS, by - 4 * scale * SS,
                             bx + 14 * scale * SS, by + 4 * scale * SS],
                            radius=3 * SS, fill=(39, 75, 115))

    def sweepers(self, stone):
        x, y = self.xy(stone["x"], stone["y"])
        r = 0.19 * self.scale
        jacket = TEAM[stone["team"]]["jacket"]
        working = self.s.get("sweeping")
        self.curler(x - r * 2.9, y + r * 0.2, 1.5, jacket, 1, 0.3 if working else 0.12)
        self.curler(x + r * 2.9, y + r * 0.2, 1.5, jacket, -1, 0.8 if working else 0.6)
        sx, sy = self.xy(1.7, 0.1)
        self.curler(sx, sy, 1.1, jacket, -1, 0.25)                # skip behind house

    def scorebug(self):
        d, s = self.d, self.s
        bar_w, bar_h = 900 * SS, 78 * SS
        x0, y0 = (W - bar_w) / 2, 16 * SS
        d.rounded_rectangle([x0, y0, x0 + bar_w, y0 + bar_h], radius=16 * SS,
                            fill=(8, 22, 40, 242), outline=(140, 200, 255, 140), width=2 * SS)
        d.text((x0 + 28 * SS, y0 + 10 * SS), "HOUSE OF ICE", font=font(31), fill=(255, 255, 255))
        d.text((x0 + 29 * SS, y0 + 48 * SS), "CHAMPIONSHIP CURLING", font=font(15), fill=(159, 208, 255))
        end_label = f"END {s['endNumber']}/{s['endsTotal']}"
        d.text((W / 2 - 120 * SS, y0 + 10 * SS), end_label, font=font(27), fill=(255, 211, 77))
        d.text((W / 2 - 120 * SS, y0 + 48 * SS), f"HAMMER: {s['hammerTeam'].upper()}",
               font=font(15), fill=(207, 230, 255))
        for i, team in enumerate(("red", "yellow")):
            cx = W / 2 + (52 + i * 128) * SS
            d.rounded_rectangle([cx, y0 + 14 * SS, cx + 32 * SS, y0 + 46 * SS],
                                radius=8 * SS, fill=TEAM[team]["main"])
            d.text((cx + 42 * SS, y0 + 12 * SS), str(s["score"][team]), font=font(36), fill=(255, 255, 255))
            left = 8 - s["thrown"][team]
            d.text((cx + 2 * SS, y0 + 52 * SS), f"{left} stones", font=font(14), fill=(159, 184, 216))
        label = "FINAL" if s.get("winner") else "YOUR STONE"
        d.ellipse([x0 + bar_w - 172 * SS, y0 + 18 * SS, x0 + bar_w - 150 * SS, y0 + 40 * SS],
                  fill=TEAM["red"]["main"], outline=(255, 255, 255), width=2 * SS)
        d.text((x0 + bar_w - 142 * SS, y0 + 20 * SS), label, font=font(17), fill=(255, 255, 255))
        d.text((x0 + bar_w - 142 * SS, y0 + 48 * SS),
               "championship" if s.get("winner") else "hold to sweep",
               font=font(14), fill=(159, 208, 255))

    def banner(self):
        d, s = self.d, self.s
        title, sub = s["banner"], s.get("bannerSub", "")
        f = font(44)
        tw = d.textlength(title, font=f)
        pad_x, y0 = 30 * SS, 104 * SS
        d.rounded_rectangle([(W - tw) / 2 - pad_x, y0, (W + tw) / 2 + pad_x, y0 + 78 * SS],
                            radius=18 * SS, fill=(8, 22, 40, 205))
        d.text(((W - tw) / 2, y0 + 6 * SS), title, font=f, fill=(255, 255, 255))
        if sub:
            sf = font(17)
            d.text(((W - d.textlength(sub, font=sf)) / 2, y0 + 54 * SS), sub,
                   font=sf, fill=(255, 211, 77))

    def bottom_strip(self):
        d = self.d
        d.rounded_rectangle([28 * SS, H - 66 * SS, W - 28 * SS, H - 18 * SS],
                            radius=12 * SS, fill=(8, 22, 40, 228))
        d.text((50 * SS, H - 54 * SS), self.s["commentary"], font=font(20, bold=False),
               fill=(234, 244, 255))

    def aim_guide(self):
        d, s = self.d, self.s
        for i, p in enumerate(s.get("predictedPath", [])):
            x, y = self.xy(p["x"], p["y"])
            r = (5 if i % 2 else 7) * SS
            d.ellipse([x - r, y - r, x + r, y + r], fill=(13, 60, 110, 225))
        rest = s.get("predictedRest")
        if rest:
            x, y = self.xy(rest["x"], rest["y"])
            r = 0.19 * self.scale
            d.ellipse([x - r, y - r, x + r, y + r], outline=TEAM["red"]["main"], width=4 * SS)
            label = "DRAW"
            f = font(20)
            d.text((x - d.textlength(label, font=f) / 2, y - r - 30 * SS), label,
                   font=f, fill=TEAM["red"]["dark"])

    def impact_burst(self):
        if not self.s.get("impact"):
            return
        impact = self.s.get("impact")
        stones = self.s["stones"]
        delivered = next((x for x in stones if x["id"] == self.s.get("deliveredId")), None)
        if not delivered:
            return
        x, y = self.xy(delivered["x"] + 0.16, delivered["y"] + 0.18)
        for a in range(0, 360, 30):
            rad = math.radians(a)
            r1, r2 = 16 * SS, (34 + (a % 60)) * SS
            self.d.line([(x + math.cos(rad) * r1, y + math.sin(rad) * r1),
                         (x + math.cos(rad) * r2, y + math.sin(rad) * r2)],
                        fill=(255, 190, 40, 240), width=5 * SS)
        self.d.ellipse([x - 12 * SS, y - 12 * SS, x + 12 * SS, y + 12 * SS], fill=(255, 230, 150, 255))

    def render(self, filename):
        self.ice()
        self.sheet_lines()
        self.brush_trail(self.s.get("brushTrail"))
        self.aim_guide()
        delivered = next((x for x in self.s["stones"] if x["id"] == self.s.get("deliveredId")), None)
        for stone in self.s["stones"]:
            if stone is not delivered:
                self.stone(stone)
        if delivered:
            if delivered["y"] < -1.0:
                self.sweepers(delivered)
            else:
                sx, sy = self.xy(1.7, 0.1)
                self.curler(sx, sy, 1.1, TEAM[delivered["team"]]["jacket"], -1, 0.25)
            self.stone(delivered, delivered=True)
        self.impact_burst()
        self.scorebug()
        self.banner()
        self.bottom_strip()
        img = self.img.resize((1280, 720), Image.LANCZOS)
        img = img.filter(ImageFilter.UnsharpMask(radius=2, percent=60, threshold=2))
        path = OUT / filename
        img.save(path, "JPEG", quality=84, optimize=True)
        print(filename, path.stat().st_size, "bytes")

Scene(STATES["cover"]).render("1-cover.jpg")
Scene(STATES["aim"]).render("2-aiming-draw.jpg")
Scene(STATES["takeout"]).render("3-takeout.jpg")
Scene(STATES["result"]).render("4-championship-result.jpg")
