"""Assemble each cutout rig into the 8 x 9 Codex atlas."""

from functools import lru_cache
from math import cos, pi, sin
from pathlib import Path

from PIL import Image, ImageDraw, ImageFilter

ROOT = Path(__file__).resolve().parent
ROWS = dict(idle=6, run=8, left=8, wave=4, jump=5, sad=8, wait=6, work=6, done=6)
W, H = 192, 208
PAD = 260


@lru_cache(None)
def layer(pet, name, key):
    art = Image.open(ROOT / pet / f"{name}-{key}.webp").convert("RGBA")
    result = Image.new("RGBA", (art.width + 2 * PAD, art.height + 2 * PAD))
    result.paste(art, (PAD, PAD))
    return result


def pose(pet, name, i):
    t = 2 * pi * i / ROWS[name]
    s, c = sin(t), cos(t)
    body = layer(pet, name, "body")
    scene = Image.new("RGBA", body.size)

    def place(key, x=0, y=0, angle=0, pivot=(0, 0)):
        art = layer(pet, name, key)
        if angle:
            art = art.rotate(angle, Image.Resampling.BICUBIC, center=(pivot[0] + PAD, pivot[1] + PAD))
        scene.alpha_composite(art, (round(x), round(y)))

    if pet == "momo":
        height, baseline, center = momo_motion(name, i, place, scene, s, c, t)
    else:
        height, baseline, center = companion_motion(pet, name, i, place, scene, s, c, t)
    w = height * W / H
    scene = scene.crop(
        (
            round(PAD + center - w / 2),
            PAD + baseline + 12 - height,
            round(PAD + center + w / 2),
            PAD + baseline + 12,
        )
    )
    if pet == "lumi" and name not in ("jump", "wave", "run"):
        scene.putalpha(scene.getchannel("A").filter(ImageFilter.MinFilter(7)))
    rim = Image.new("RGBA", scene.size, {"momo": "#ad9bc3", "lumi": "#db9055", "hexo": "#85cbbe"}[pet])
    rim.putalpha(scene.getchannel("A").filter(ImageFilter.MaxFilter(9)).point(lambda a: 0.86 * a))
    rim.alpha_composite(scene)
    pic = rim.resize((W, H), Image.Resampling.LANCZOS)
    pic.putalpha(pic.getchannel("A").point(lambda a: round(a / 17) * 17))
    return pic


def sheet(pet):
    atlas = Image.new("RGBA", (8 * W, len(ROWS) * H))
    for j, (name, count) in enumerate(ROWS.items()):
        for i in range(count):
            frame = (
                atlas.crop((i * W, H, (i + 1) * W, 2 * H)).transpose(Image.Transpose.FLIP_LEFT_RIGHT)
                if name == "left"
                else pose(pet, name, i)
            )
            atlas.paste(frame, (W * i, H * j))
    return atlas


def momo_motion(name, i, place, scene, s, c, t):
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
            (430, 645, 460, 569),
            (292, 638, 400, 578),
            (209, 602, 327, 566),
            (229, 560, 334, 573),
            (268, 568, 365, 574),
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
            place(toe, x - pivot[0], y - pivot[1], [0, -21, -43, 40, 0, -18, -8, 4][j], pivot)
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

    return height, baseline, center


# Source dimensions are independent of the runtime viewport.
FRAMING = {
    "lumi": dict(
        idle=(566, 327, 99),
        run=(700, 335, 135),
        wave=(665, 328, 128),
        jump=(732, 288, 126),
        sad=(546, 328, 120),
        wait=(702, 326, 139),
        work=(552, 340, 108),
        done=(614, 327, 119),
    ),
    "hexo": dict(
        idle=(507, 322, 94),
        run=(648, 319, 137),
        wave=(603, 316, 115),
        jump=(686, 284, 150),
        sad=(574, 322, 101),
        wait=(660, 324, 135),
        work=(455, 327, 105),
        done=(558, 323, 115),
    ),
}


def companion_motion(pet, name, i, place, scene, s, c, t):
    toy = pet == "lumi"
    h, y, x = FRAMING[pet][name]
    if name == "run":
        stride(toy, i, place, scene, t)
    elif name == "jump":
        lift = round(h * [0, 0.15, 0.226, 0.15, 0][i])
        place("body", y=-lift)
        a = [14, 3, -12, 3, 14][i]
        place("left", y=-lift, angle=a, pivot=(179, 364) if toy else (251, 387))
        place("right", y=-lift, angle=-a, pivot=(351, 346) if toy else (405, 378))
    else:
        place("body")
        if name == "idle":
            place("head", y=5 * s, angle=3 * s, pivot=(196, 457))
        elif name == "sad":
            place("head", y=3 * s, angle=1.6 * s, pivot=(224, 570) if toy else (200, 517))
            place("alert", y=-15 * c, angle=-4 * s, pivot=(262, 240) if toy else (214, 220))
        elif name == "wave":
            place("arm", angle=-12 + 12 * c, pivot=(376, 352) if toy else (347, 401))
        elif name == "wait":
            reach = 1 - c
            place("arm", angle=-6 * reach, pivot=(326, 330) if toy else (309, 348))
            place("rays", x=9 * reach, y=7 * s, angle=-7 * reach, pivot=(398, 152))
        elif name == "work":
            for k, side in [(-1, "left"), (1, "right")]:
                place(side, y=5 - max(0, k * s) * 23)
                if not toy and k * s < 0.01:
                    place(side + "Spark", x=3 * k * c)
        elif name == "done":
            place("sign", y=2 * s, angle=4 * s, pivot=(329, 375) if toy else (349, 404))
    return h, 2 * y + 10, 2 * x


def stride(toy, i, place, scene, t):
    bob = round(-12 * cos(2 * t))
    for offset in (4, 0):
        if not offset:
            place("body", y=bob)
        j = (i + offset) % 8
        foot_x = [208, 188, 158, 107, 62, 69, 91, 175][j]
        foot_y = [301, 311, 311, 309, 293, 283, 284, 266][j]
        if not toy:
            foot_y -= 14
        front = j in (0, 1, 2, 7)
        kx = foot_x + (-16 if front else 16)
        ky = foot_y - 10
        hip = (136, 254 + bob / 2) if toy else (149, 249 + bob / 2)
        knee = (hip[0] * 0.45 + kx * 0.55 + 17, min(ky - 10, hip[1] + 16))
        path = []
        for step in range(21):
            u = step / 20
            path.append(
                tuple(
                    round(PAD + 2 * ((1 - u) ** 2 * a + 2 * (1 - u) * u * b + u * u * d))
                    for a, b, d in zip(hip, knee, (kx, ky))
                )
            )
        brush = ImageDraw.Draw(scene)
        if toy:
            shades = [
                (90, "#cb7330"),
                (78, "#da813d"),
                (66, "#e68e44"),
                (54, "#ec974c"),
                (36, "#f29f54"),
            ]
            pivot = (397, 600) if front else (111, 584)
        else:
            shades = [(85, "#041e2c"), (68, "#a8efc8" if not offset else "#87dbba")]
            pivot = (429, 563) if front else (151, 556)
        for width, color in shades:
            brush.line(path, color, width=width, joint="curve")
            for x, y in (path[0], path[-1]):
                r = width // 2
                brush.ellipse((x - r, y - r, x + r, y + r), color)
        place(
            "front" if front else "back",
            x=foot_x * 2 - pivot[0],
            y=foot_y * 2 - pivot[1],
            angle=[0, -12, -27, 24, 0, -9, -14, 8][j],
            pivot=pivot,
        )


if __name__ == "__main__":
    for pet in ("momo", "lumi", "hexo"):
        sheet(pet).save(
            ROOT.parents[2] / f"resources/apimes-pets/apimes-{pet}.webp", quality=91, method=6
        )
        layer.cache_clear()
