#!/usr/bin/env python3
"""Render HOUSE OF ICE screenshots (1280x720 JPEG) from real engine states.

Reads /tmp/house-of-ice-states.json (written by dump-screenshot-states.mjs)
and draws the same landscape broadcast scene the game canvas draws: sheet
running left to right, house large on the right filling the frame height,
glossy brush trail behind the moving stone, two sweepers either side of the
line, one clean scorebug carrying the shot call (no centre banner over the
stones, no stone counts). Honest limit: Pillow render of engine state, not
a browser capture. Supersampled 2x, then downscaled.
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
STONE_VISUAL_RADIUS = 0.17   # identical to the game renderer
HALF_WIDTH = 2.375

class Scene:
    def __init__(self, state):
        self.s = state
        cam = state["camera"]
        self.scale = cam["scale"] * SS
        self.house_x = cam["houseX"] * SS
        self.center_y = cam["centerY"] * SS
        self.img = Image.new("RGB", (W, H), (215, 234, 246))
        self.d = ImageDraw.Draw(self.img, "RGBA")

    def xy(self, x, y):
        """World (lateral x, down-sheet y) -> landscape screen: house right."""
        return (self.house_x + y * self.scale, self.center_y + x * self.scale)

    def ice(self):
        d = self.d
        # Diagonal ice gradient filling the whole frame — no dark side bars.
        top, mid, bot = (215, 234, 246), (240, 248, 253), (201, 224, 240)
        for row in range(H):
            t = row / H
            a, b = (top, mid) if t < 0.45 else (mid, bot)
            tt = t / 0.45 if t < 0.45 else (t - 0.45) / 0.55
            col = tuple(int(a[i] + (b[i] - a[i]) * tt) for i in range(3))
            d.line([(0, row), (W, row)], fill=col)
        # Cool depth toward the boards (top/bottom edges).
        for i in range(120 * SS):
            a = int(70 * (1 - i / (120 * SS)))
            d.line([(0, i), (W, i)], fill=(70, 120, 175, a))
            d.line([(0, H - 1 - i), (W, H - 1 - i)], fill=(70, 120, 175, a))
        # Pebble sparkle across the full sheet.
        rng = random.Random(20270101)
        for _ in range(4200):
            x = rng.uniform(0, W); y = rng.uniform(0, H); r = rng.uniform(0.7, 2.2) * SS
            d.ellipse([x - r, y - r, x + r, y + r],
                      fill=(255, 255, 255, 95) if rng.random() > 0.5 else (140, 175, 205, 70))
        # Diagonal sheen bands + arena-light pool under the house.
        sheen = Image.new("RGBA", (W, H), (0, 0, 0, 0))
        sd = ImageDraw.Draw(sheen)
        for cx, wdt, alpha in [(W * 0.20, 170 * SS, 24), (W * 0.48, 240 * SS, 32), (W * 0.77, 200 * SS, 27)]:
            sd.polygon([(cx - wdt, H), (cx - wdt * 0.35, 0), (cx + wdt * 0.35, 0), (cx + wdt, H)],
                       fill=(255, 255, 255, alpha))
        for r in range(430 * SS, 0, -10 * SS):
            a = int(46 * (1 - r / (430 * SS)))
            sd.ellipse([self.house_x - r, self.center_y - r, self.house_x + r, self.center_y + r],
                       fill=(255, 255, 255, a // 6))
        self.img.paste(Image.alpha_composite(self.img.convert("RGBA"), sheen).convert("RGB"), (0, 0))
        self.d = ImageDraw.Draw(self.img, "RGBA")

    def sheet_lines(self):
        d = self.d
        # Boards along top/bottom edges; at house zoom they sit just inside
        # the frame so ice fills the picture.
        _, board_top = self.xy(-HALF_WIDTH, 0)
        _, board_bottom = self.xy(HALF_WIDTH, 0)
        d.rectangle([0, 0, W, max(0, board_top)], fill=(16, 40, 63))
        d.rectangle([0, min(H, board_bottom), W, H], fill=(16, 40, 63))
        d.rectangle([0, board_top - 3 * SS, W, board_top + 3 * SS], fill=(29, 74, 115))
        d.rectangle([0, board_bottom - 3 * SS, W, board_bottom + 3 * SS], fill=(29, 74, 115))
        d.rectangle([0, board_top + 3 * SS, W, board_top + 5 * SS], fill=(160, 210, 255, 140))
        d.rectangle([0, board_bottom - 5 * SS, W, board_bottom - 3 * SS], fill=(160, 210, 255, 140))
        # House rings with glossy light falloff.
        bx, by = self.xy(0, 0)
        for radius, fill in [(1.83, (42, 111, 212)), (1.22, (244, 249, 253)),
                             (0.61, (217, 43, 38)), (0.15, (244, 249, 253))]:
            r = radius * self.scale
            d.ellipse([bx - r, by - r, bx + r, by + r], fill=fill)
        gloss = Image.new("RGBA", (W, H), (0, 0, 0, 0))
        gd = ImageDraw.Draw(gloss)
        house_r = 1.83 * self.scale
        for i in range(24, 0, -1):
            t = i / 24
            gd.ellipse([bx - house_r * t - (1 - t) * 90 * SS, by - house_r * t - (1 - t) * 130 * SS,
                        bx + house_r * t - (1 - t) * 90 * SS, by + house_r * t - (1 - t) * 130 * SS],
                       fill=(255, 255, 255, 7))
        mask = Image.new("L", (W, H), 0)
        ImageDraw.Draw(mask).ellipse([bx - house_r, by - house_r, bx + house_r, by + house_r], fill=255)
        self.img.paste(Image.alpha_composite(self.img.convert("RGBA"), gloss).convert("RGB"), (0, 0), mask)
        self.d = d = ImageDraw.Draw(self.img, "RGBA")
        for radius in (1.83, 1.22, 0.61):
            r = radius * self.scale
            d.ellipse([bx - r, by - r, bx + r, by + r], outline=(20, 60, 110, 90), width=2 * SS)
        def line(x1, y1, x2, y2, fill, width):
            d.line([self.xy(x1, y1), self.xy(x2, y2)], fill=fill, width=int(width * SS))
        line(0, -12.2, 0, 1.83, (30, 80, 140, 100), 3)          # centre line, length of sheet
        line(-HALF_WIDTH, 0, HALF_WIDTH, 0, (30, 80, 140, 130), 4)   # tee line
        line(-HALF_WIDTH, 1.83, HALF_WIDTH, 1.83, (30, 80, 140, 130), 4)  # back line
        hog_x, _ = self.xy(0, -6.4)
        if 0 < hog_x < W:
            line(-HALF_WIDTH, -6.4, HALF_WIDTH, -6.4, (217, 43, 38), 9)

    def brush_trail(self, points):
        """Wide glossy ribbon: blue edge, polished body, bright core, sparkle."""
        if not points or len(points) < 2:
            return
        pts = [self.xy(p["x"], p["y"]) for p in points]
        w = STONE_VISUAL_RADIUS * 2 * self.scale
        self.d.line(pts, fill=(110, 180, 240, 66), width=int(w * 1.3), joint="curve")
        self.d.line(pts, fill=(90, 165, 230, 107), width=int(w * 1.0), joint="curve")
        self.d.line(pts, fill=(200, 233, 252, 204), width=int(w * 0.78), joint="curve")
        self.d.line(pts, fill=(255, 255, 255, 235), width=int(w * 0.44), joint="curve")
        self.d.line(pts, fill=(255, 255, 255, 255), width=int(w * 0.18), joint="curve")
        for i, (x, y) in enumerate(pts):
            if i % 2:
                continue
            off = ((i * 37) % 13 - 6) * SS
            r = 2.1 * SS
            self.d.ellipse([x - r, y + off - r, x + r, y + off + r], fill=(255, 255, 255, 240))

    def stone(self, stone, delivered=False):
        d = self.d
        x, y = self.xy(stone["x"], stone["y"])
        r = STONE_VISUAL_RADIUS * self.scale
        style = TEAM[stone["team"]]
        # Ice reflection + shadow.
        d.ellipse([x - r * 0.92, y + r * 0.78, x + r * 0.92, y + r * 1.46], fill=(120, 175, 225, 90))
        d.ellipse([x - r * 0.5, y + r * 0.88, x + r * 0.5, y + r * 1.28], fill=style["main"] + (85,))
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

    def curler(self, x, y, scale, jacket, facing, scrub_phase, broom_side=1):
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
        limb([(16, 38), (30, 38)], (13, 20, 29), 6)               # slider shoe
        limb([(-38, 32), (-26, 34)], (13, 20, 29), 6)             # gripper shoe
        limb([(0, 4), (9, -24)], jacket, 17)                       # torso
        hx, hy = P(13, -36)
        hr = 10.5 * scale * SS
        d.ellipse([hx - hr, hy - hr, hx + hr, hy + hr], fill=(232, 180, 140))
        d.pieslice([hx - hr, hy - hr, hx + hr, hy + hr], 180, 360, fill=jacket)
        hand_y = -6 if broom_side > 0 else -16
        limb([(8, -20), (26, hand_y)], jacket, 8)                  # arms to broom
        limb([(6, -16), (17, hand_y + 4)], jacket, 7)
        scrub = math.sin(scrub_phase * math.pi * 2) * 9
        head = (40 + scrub, 36 if broom_side > 0 else -30)
        limb([(18, -20), head], (90, 70, 50), 4.5)                 # broom shaft
        bx, by = P(*head)
        d.rounded_rectangle([bx - 14 * scale * SS, by - 4 * scale * SS,
                             bx + 14 * scale * SS, by + 4 * scale * SS],
                            radius=3 * SS, fill=(39, 75, 115))

    def sweepers(self, stone):
        x, y = self.xy(stone["x"], stone["y"])
        r = STONE_VISUAL_RADIUS * self.scale
        jacket = TEAM[stone["team"]]["jacket"]
        working = self.s.get("sweeping")
        # Both run with the stone (screen +x), offset either side of the trail
        # and a stride behind it, so the glossy trail stays fully visible.
        if stone["y"] < -1.0:
            self.curler(x - r * 3.1, y - r * 4.0, 1.32, jacket, 1, 0.3 if working else 0.12)
            self.curler(x - r * 3.1, y + r * 4.0, 1.32, jacket, 1, 0.8 if working else 0.6)
        # Skip in the far corner beyond the house.
        self.curler(W - 92 * SS, 158 * SS, 1.12, jacket, -1, 0.25)

    def scorebug(self):
        d, s = self.d, self.s
        bar_w, bar_h = 1180 * SS, 66 * SS
        x0, y0 = (W - bar_w) / 2, 12 * SS
        d.rounded_rectangle([x0, y0, x0 + bar_w, y0 + bar_h], radius=15 * SS,
                            fill=(8, 22, 40, 242), outline=(140, 200, 255, 140), width=2 * SS)
        d.text((x0 + 24 * SS, y0 + 7 * SS), "HOUSE OF ICE", font=font(29), fill=(255, 255, 255))
        d.text((x0 + 25 * SS, y0 + 42 * SS), "CHAMPIONSHIP CURLING", font=font(14), fill=(159, 208, 255))
        d.text((x0 + 330 * SS, y0 + 7 * SS), f"END {s['endNumber']}/{s['endsTotal']}",
               font=font(25), fill=(255, 211, 77))
        d.text((x0 + 331 * SS, y0 + 42 * SS), f"HAMMER: {s['hammerTeam'].upper()}",
               font=font(14), fill=(207, 230, 255))
        for i, team in enumerate(("red", "yellow")):
            cx = x0 + (540 + i * 120) * SS
            d.rounded_rectangle([cx, y0 + 13 * SS, cx + 30 * SS, y0 + 43 * SS],
                                radius=8 * SS, fill=TEAM[team]["main"])
            d.text((cx + 40 * SS, y0 + 9 * SS), str(s["score"][team]), font=font(34), fill=(255, 255, 255))
            d.text((cx + 1 * SS, y0 + 47 * SS), team.upper(), font=font(13), fill=(159, 184, 216))
        # Shot call integrated as a pill on the right — no centre banner.
        call = s.get("shotCall", "")
        f = font(21)
        tw = d.textlength(call, font=f)
        pill_w = tw + 92 * SS
        pill_x = x0 + bar_w - pill_w - 16 * SS
        d.rounded_rectangle([pill_x, y0 + 11 * SS, pill_x + pill_w, y0 + 55 * SS],
                            radius=11 * SS, fill=(255, 211, 77, 42), outline=(255, 211, 77, 170), width=2 * SS)
        cx, cy = pill_x + 24 * SS, y0 + 33 * SS
        d.ellipse([cx - 11 * SS, cy - 11 * SS, cx + 11 * SS, cy + 11 * SS],
                  fill=TEAM["red"]["main"], outline=(255, 255, 255), width=2 * SS)
        d.text((pill_x + 44 * SS, y0 + 20 * SS), call, font=f, fill=(255, 211, 77))

    def banner_pill(self):
        """Small sub-call pill in the top-left approach corner."""
        sub = self.s.get("bannerSub", "")
        if not sub or self.s.get("winner"):
            return
        d = self.d
        f = font(17)
        tw = d.textlength(sub, font=f)
        d.rounded_rectangle([28 * SS, 90 * SS, 28 * SS + tw + 32 * SS, 124 * SS],
                            radius=10 * SS, fill=(8, 22, 40, 226), outline=(140, 200, 255, 120), width=2 * SS)
        d.text((44 * SS, 97 * SS), sub, font=f, fill=(207, 230, 255))

    def result_panel(self):
        if not self.s.get("winner"):
            return
        d = self.d
        d.rounded_rectangle([44 * SS, 196 * SS, 528 * SS, 464 * SS], radius=20 * SS,
                            fill=(8, 22, 40, 238), outline=TEAM["red"]["main"], width=3 * SS)
        def centered(text, y, size, fill):
            f = font(size)
            d.text(((44 + 528) / 2 * SS - d.textlength(text, font=f) / 2, y * SS), text, font=f, fill=fill)
        centered(self.s.get("banner", "CHAMPIONS!"), 226, 50, TEAM["red"]["main"])
        centered(self.s.get("bannerSub", ""), 304, 36, (255, 255, 255))
        centered("Eight ends · championship decided", 372, 20, (207, 230, 255))
        centered("Press R for a rematch", 406, 20, (207, 230, 255))

    def bottom_strip(self):
        d = self.d
        d.rounded_rectangle([28 * SS, H - 58 * SS, W - 28 * SS, H - 16 * SS],
                            radius=11 * SS, fill=(8, 22, 40, 228))
        d.text((48 * SS, H - 48 * SS), self.s["commentary"], font=font(18, bold=False),
               fill=(234, 244, 255))

    def aim_guide(self):
        d, s = self.d, self.s
        # Thin predicted-curl dotted line with a white halo.
        for p in s.get("predictedPath", []):
            x, y = self.xy(p["x"], p["y"])
            if x < -10 * SS or x > W + 10 * SS:
                continue
            r = 4.2 * SS
            d.ellipse([x - r, y - r, x + r, y + r], fill=(255, 255, 255, 220))
            r = 2.8 * SS
            d.ellipse([x - r, y - r, x + r, y + r], fill=(13, 60, 110, 235))
        rest = s.get("predictedRest")
        if rest:
            x, y = self.xy(rest["x"], rest["y"])
            r = STONE_VISUAL_RADIUS * self.scale
            d.ellipse([x - r, y - r, x + r, y + r], fill=(255, 255, 255, 115))
            for a0 in range(0, 360, 26):
                d.arc([x - r, y - r, x + r, y + r], a0, a0 + 15,
                      fill=TEAM["red"]["main"], width=3 * SS)
            d.ellipse([x - 4 * SS, y - 4 * SS, x + 4 * SS, y + 4 * SS], fill=TEAM["red"]["main"])
            # Label pill clamped on-frame above the ghost — never clipped.
            label = s.get("shotCall", "DRAW")
            f = font(17)
            tw = d.textlength(label, font=f)
            lx = max(16 * SS, min(W - tw - 40 * SS, x - tw / 2 - 12 * SS))
            ly = max(92 * SS, y - r - 62 * SS)
            d.rounded_rectangle([lx, ly, lx + tw + 24 * SS, ly + 30 * SS], radius=9 * SS,
                                fill=(8, 22, 40, 238))
            d.text((lx + 12 * SS, ly + 5 * SS), label, font=f, fill=(255, 255, 255))

    def impact_burst(self):
        if not self.s.get("impact"):
            return
        stones = self.s["stones"]
        delivered = next((x for x in stones if x["id"] == self.s.get("deliveredId")), None)
        if not delivered:
            return
        x, y = self.xy(delivered["x"] + 0.08, delivered["y"] + 0.16)
        for a in range(0, 360, 30):
            rad = math.radians(a)
            r1, r2 = 11 * SS, (22 + (a % 45)) * SS
            self.d.line([(x + math.cos(rad) * r1, y + math.sin(rad) * r1),
                         (x + math.cos(rad) * r2, y + math.sin(rad) * r2)],
                        fill=(255, 190, 40, 240), width=5 * SS)
        self.d.ellipse([x - 8 * SS, y - 8 * SS, x + 8 * SS, y + 8 * SS], fill=(255, 230, 150, 255))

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
            self.sweepers(delivered)
            self.stone(delivered, delivered=True)
        self.impact_burst()
        self.result_panel()
        self.scorebug()
        self.banner_pill()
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
