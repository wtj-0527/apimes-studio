"""Assemble Momo's cutout rig into the 8 x 9 Codex atlas."""

from functools import lru_cache
from math import cos, pi, sin
from pathlib import Path

from PIL import Image, ImageDraw, ImageFilter

ROOT = Path(__file__).resolve().parent
ROWS = dict(idle=6, run=8, left=8, wave=4, jump=5, sad=8, wait=6, work=6, done=6)
W, H = 192, 208
PAD = 260


@lru_cache(None)
def layer(name, key):
    art = Image.open(ROOT / "momo" / f"{name}-{key}.webp").convert("RGBA")
    result = Image.new("RGBA", (art.width + 2 * PAD, art.height + 2 * PAD))
    result.paste(art, (PAD, PAD))
    return result


def pose(name, i):
    t = 2 * pi * i / ROWS[name]
    s, c = sin(t), cos(t)
    body = layer(name, "body")
    scene = Image.new("RGBA", body.size)

    def place(key, x=0, y=0, angle=0, pivot=(0, 0)):
        art = layer(name, key)
        if angle:
            art = art.rotate(angle, Image.Resampling.BICUBIC, center=(pivot[0] + PAD, pivot[1] + PAD))
        scene.alpha_composite(art, (round(x), round(y)))

    height, baseline, center = 600, 655, 211
    if name == "idle":
        place("body")
        place("blink" if i == 3 else "head", y=5 * s, angle=3 * s, pivot=(226, 465))
        height = 594
    elif name == "run":
        height, baseline, center = 764, 732, 390
        bob = round(-17 * cos(2 * t))

        def leg(points, near):
            path = []
            for tick in range(21):
                u = tick / 20
                weights = [(1 - u) ** 2, 2 * u * (1 - u), u**2]
                path.append(
                    tuple(
                        round(PAD + sum(w * v for w, v in zip(weights, axis))) for axis in zip(*points)
                    )
                )
            brush = ImageDraw.Draw(scene)
            for size, color in [
                (108, "#100d16"),
                (86, "#302b38" if near else "#292430"),
                (70, "#332e3b" if near else "#2b2633"),
                (55, "#36313e" if near else "#2d2835"),
            ]:
                brush.line(path, color, width=size, joint="curve")
                for x, y in (path[0], path[-1]):
                    r = size // 2
                    brush.ellipse((x - r, y - r, x + r, y + r), color)

        # Hip, knee and ankle. Contact travels backwards while the other paw lifts.
        steps = [
            (559, 622, 481, 550),
            (507, 646, 454, 566),
            (405, 645, 444, 569),
            (292, 638, 400, 578),
            (209, 602, 327, 566),
            (251, 555, 376, 562),
            (383, 553, 450, 523),
            (511, 553, 481, 514),
        ]
        for offset in (4, 0):
            j = (i + offset) % 8
            x, y, knee_x, knee_y = steps[j]
            if not offset:
                place("body", y=bob)
            toe = "near" if j in (0, 1, 2, 7) else "far"
            pivot = (561, 606) if toe == "near" else (198, 602)
            ankle = x + (-31 if toe == "near" else 26)
            leg([(391, 531 + bob), (knee_x, knee_y), (ankle, y)], not offset)
            place(toe, x - pivot[0], y - pivot[1], [0, -21, -43, 40, 0, -18, -32, 4][j], pivot)
    elif name == "wave":
        height, baseline, center = 658, 665, 288
        place("body")
        place("arm", angle=-14 + 14 * c, pivot=(357, 411))
    elif name == "jump":
        height, baseline, center = 868, 648, 312
        lift = [0, 108, 197, 108, 0][i]
        place("body", y=-lift)
        spread = [18, 2, -16, 2, 18][i]
        place("left", y=-lift, angle=spread, pivot=(223, 401))
        place("right", x=-8, y=-lift, angle=-spread, pivot=(414, 401))
    elif name == "sad":
        height, baseline, center = 584, 657, 232
        place("body")
        place("head", y=4 * s, angle=2 * s, pivot=(238, 541))
        place("alert", y=-16 * c, angle=-5 * s, pivot=(230, 204))
    elif name == "wait":
        height, baseline, center = 683, 659, 258
        reach = 1 - c
        brush = ImageDraw.Draw(scene)
        for width, color in [(68, "#110e16"), (45, "#2d2835")]:
            brush.line(
                [
                    (PAD + 281, PAD + 384),
                    (PAD + 315, PAD + 323),
                    (PAD + 335 + round(7 * reach), PAD + 294 - round(53 * reach)),
                ],
                color,
                width,
                joint="curve",
            )
        place("body")
        place("arm", x=19 * reach, y=-62 * reach, angle=8 * reach, pivot=(308, 362))
        place("rays", x=8 * reach, y=8 * s - 48 * reach, angle=-5 * s - 42 * reach, pivot=(358, 215))
    elif name == "work":
        height, baseline, center = 525, 665, 213
        place("body")
        for k, side in [(-1, "left"), (1, "right")]:
            place(side, y=-max(0, k * s) * 26 + 7)
            if k * s < 0.01:
                place(side + "Spark", x=4 * k * c)
    elif name == "done":
        height, baseline, center = 608, 661, 211
        place("body")
        place("sign", y=7 * s, angle=6 * s, pivot=(251, 491))

    w = height * W / H
    scene = scene.crop(
        (
            round(PAD + center - w / 2),
            PAD + baseline + 12 - height,
            round(PAD + center + w / 2),
            PAD + baseline + 12,
        )
    )
    rim = Image.new("RGBA", scene.size, "#ad9bc3")
    rim.putalpha(scene.getchannel("A").filter(ImageFilter.MaxFilter(9)).point(lambda a: 0.86 * a))
    rim.alpha_composite(scene)
    pic = rim.resize((W, H), Image.Resampling.LANCZOS)
    pic.putalpha(pic.getchannel("A").point(lambda a: round(a / 17) * 17))
    return pic


def sheet():
    atlas = Image.new("RGBA", (8 * W, len(ROWS) * H))
    for j, (name, count) in enumerate(ROWS.items()):
        for i in range(count):
            frame = (
                atlas.crop((i * W, H, (i + 1) * W, 2 * H)).transpose(Image.Transpose.FLIP_LEFT_RIGHT)
                if name == "left"
                else pose(name, i)
            )
            atlas.paste(frame, (W * i, H * j))
    return atlas


if __name__ == "__main__":
    sheet().save(ROOT.parents[2] / "resources/apimes-pets/apimes-momo.webp", quality=91, method=6)
