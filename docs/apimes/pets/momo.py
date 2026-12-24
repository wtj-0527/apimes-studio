"""Momo's vector rig. Run with Python 3.12, Pillow 13 and resvg-py 0.5."""
from io import BytesIO
from math import cos, pi, sin
from pathlib import Path

from PIL import Image, ImageFilter
from resvg_py import svg_to_bytes

INK = '#100d17'
FUR = 'url(#fur)'
GOLD = 'url(#gold)'
LILAC = '#bf9aff'
W, H = 192, 208
ROWS = dict(idle=6, right=8, left=8, waving=4, jumping=5,
            failed=8, waiting=6, running=6, review=6)


def gradient(name, colors, origin='32%'):
    stops = ''.join(f'<stop offset="{i/(len(colors)-1)}" stop-color="{c}"/>'
                    for i, c in enumerate(colors))
    return f'<radialGradient id="{name}" cx="{origin}" cy="23%" r="80%">{stops}</radialGradient>'


DEFS = (gradient('fur', ['#5c566b', '#393441', '#292432']) +
        gradient('head', ['#696277', '#433d50', '#302b39', '#26212f']) +
        gradient('ear', ['#8057a7', '#503769']) +
        gradient('gold', ['#ffe899', '#ffc851', '#e99724']) +
        gradient('green', ['#86db52', '#42a840']) +
        '<radialGradient id="halo"><stop stop-color="#c699ff"/><stop offset=".55" '
        'stop-color="#9f60ff" stop-opacity=".64"/><stop offset="1" '
        'stop-color="#9955ff" stop-opacity="0"/></radialGradient>')


def group(transform, art):
    return f'<g transform="{transform}">{art}</g>'


def at(x, y, angle, art):
    return group(f'translate({x} {y}) rotate({angle})', art)


def path(d, fill='none', width=3.6, stroke=INK):
    return f'<path d="{d}" fill="{fill}" stroke="{stroke}" stroke-width="{width}"/>'


def oval(x, y, w, h, fill=FUR, width=0, stroke=INK):
    return (f'<ellipse cx="{x}" cy="{y}" rx="{w}" ry="{h}" fill="{fill}" '
            f'stroke-width="{width}" stroke="{stroke}"/>')


def rect(x, y, w, h, r, fill, width=0):
    return (f'<rect x="{x}" y="{y}" width="{w}" height="{h}" rx="{r}" '
            f'fill="{fill}" stroke="{INK}" stroke-width="{width}"/>')


def pair(art):
    return art + group('scale(-1 1)', art)


def head(mood, blink=False):
    sad = mood == 'failed'
    ear = (path('M26 -34 Q40 -60 59 -38 Q92 -8 58 -15 L36 -19Z', FUR)
           if sad else
           path('M14 -39 Q41 -91 50 -74 Q57 -60 56 -15Z', FUR) +
           path('M26 -41 Q43 -73 46 -62 L51 -25Z', 'url(#ear)', 0))
    face = (pair(ear) + oval(0, -2, 60, 50, GOLD, 3.8) +
            path('M-58 4 C-58 -62 58 -62 58 4 C58 59 -58 59 -58 4Z', 'url(#head)', 4))
    cup = at(58, 4, -10, oval(0, 0, 15, 20, FUR, 4) + oval(3, 0, 8, 13, GOLD))
    cheek = (oval(34, 20, 8, 4, '#654154') +
             path('M43 16 L52 15 M43 20 L52 23', 'none', 1.6, '#b4a9be'))
    eye = oval(0, 0, 21, 21, 'url(#halo)')
    if blink or mood in ('review', 'jumping'):
        eye += path('M-8 2 Q0 -10 8 2', 'none', 4.3, LILAC)
    else:
        if sad:
            eye += path('M-8 -10 Q-3 -6 8 -5 Q10 10 0 10 Q-10 10 -8 -10', LILAC, 0)
        elif mood == 'running':
            eye += path('M-8 -5 L7 -11 Q12 8 0 9 Q-8 9 -8 -5', LILAC, 0)
        else:
            eye += oval(0, 0, 8.6, 11, LILAC)
        eye += oval(2, -3, 2.9, 3.2, '#fff')
    mouth = 'M-5 19 Q0 13 5 19' if sad else 'M-5 16 Q0 21 5 16'
    return face + pair(cup + cheek + at(25, 9 if mood == 'running' else 4, 0, eye)) + path(mouth, 'none', 3.5, '#ceb4ff')


def paw(pads=False):
    if pads:
        return (oval(0, 0, 15, 17, FUR, 3.4) + oval(0, 4, 7, 6, '#aa78b8') +
                oval(0, -8, 2.6, 3, '#aa78b8') + pair(oval(7, -5, 2.4, 3, '#aa78b8')))
    return (oval(0, 0, 14, 11, FUR, 3.4) +
            pair(path('M5 10 Q7 6 5 3', 'none', 1.5)))


def limb(d, width=18):
    return path(d, 'none', width+7) + path(d, 'none', width, '#393443')


def rays(size):
    return group(f'scale({size})', ''.join(
        at(0, 0, a, path('M-2 -22 L-4 -34 Q0 -39 4 -34 L2 -22Z', '#ffcb46', 2, '#cc790a'))
        for a in (-32, 0, 32)))


def sign():
    return (path('M0 4V51', 'none', 11) + path('M0 4V51', 'none', 5, '#ffcb46') +
            oval(0, 0, 26, 26, '#fff0a7', 3.8) + oval(0, 0, 21, 21, 'url(#green)') +
            path('M-11 0 L-4 8 L12 -7', 'none', 6, '#fff'))


def keyboard(t):
    keys = ''.join(rect(-46+16*i, j*10, 13, 7, 2, '#fff5df' if i != t else '#ffbd45')
                   for j in range(2) for i in range(6))
    return (rect(-54, -3, 108, 26, 6, '#2a2431', 3.5) +
            rect(-52, -5, 104, 24, 6, '#605967', 2) + keys)


def pose(row, frame):
    phase = 2*pi*frame/ROWS[row]
    s, c = sin(phase), cos(phase)
    run, jump = row == 'right', row == 'jumping'
    sit = row in ('idle', 'running', 'failed', 'waving')
    lift = [0, 13, 22, 13, 0][frame] if jump else 0
    bob = -5*s*s if run else 2*s
    y = 102 if sit else 98
    angle = {'idle': -10+3*s, 'waiting': -11+2*c, 'review': -7+3*s,
             'waving': -7+3*c, 'right': 7+2*c, 'failed': 4*s}.get(row, 0)
    if row == 'running':
        y, bob = 116, 3*cos(2*phase)
    if row == 'failed':
        y, bob = 123, 3*c
    if jump:
        y, bob = 114, 2*c
    if run:
        y = 96
    x = 14 if run else -9 if row in ('review', 'waiting', 'waving') else 0
    art = limb(f'M-26 177 C-85 189 -87 {128+6*s} -64 {133+6*s} Q-57 {134+6*s} -57 {139+6*s}', 14)
    if run:
        art = limb(f'M-22 161 Q-61 165 -65 {126+12*s} Q-66 {118+12*s} -74 {121+12*s}', 14)
    if not sit:
        for k in (-1, 1):
            px = k*(5+32*c if run else 21)
            py = 188-(max(0, k*s)*18 if run else 5*lift/26)
            art += limb(f'M{k*16} 157 L{px} {py-2}', 21) + at(px, py, k*10 if jump else 0, paw())
    art += oval(0, 156+bob, 38, 39 if sit else 30, FUR, 3.8)
    if row == 'idle' or row == 'waving':
        art += pair(at(40, 180, 24, paw(True)))
        if row == 'idle':
            art += pair(path('M27 153 Q26 176 23 188 L5 188 Q6 168 1 160', FUR, 2.5) + at(14, 188, 0, paw()))
        else:
            art += at(-13, 187, 0, paw())
    if row == 'failed':
        art += pair(at(39, 186, 0, paw()) + at(16, 186, 0, paw()))
    if run or jump:
        for k in (-1, 1):
            px = k*(30-18*c if run else 48+lift*.8)
            py = 150+k*10*s if run else 159-lift*.6
            art += limb(f'M{k*19} 139 L{px} {py}') + at(px, py, -k*25, paw())
    collar = (path('M-36 32 Q0 55 36 32', 'none', 10) +
              path('M-36 32 Q0 55 36 32', 'none', 5, '#8451cb') +
              path('M0 43L9 48V58L0 63L-9 58V48Z', GOLD, 2.5) +
              oval(0, 53, 5, 5, '#ffe88c'))
    art += at(x, y+bob, angle, collar + head(row, frame == 3 and row == 'idle'))
    if row in ('waving', 'waiting'):
        wait = row == 'waiting'
        pivot = 127 if wait else 149
        length = 61 if wait else 46
        arm = limb(f'M0 0 V{-length}') + at(0, -length, 0, paw(True))
        if wait:
            arm += at(0, -length, 0, rays(.9+.12*c))
            art += at(-24, 144+bob, -35, paw())
        art += at(31, pivot, 21+(5 if wait else 19)*s, arm)
    if row == 'review':
        art += at(52, 112+6*s, 13+6*c, sign())
        art += limb(f'M-25 141 Q-12 174 32 {150+6*s}') + at(39, 149+6*s, 34, paw())
    if row == 'failed':
        art += at(0, 39-6*c, -6*s,
                  path('M-22 9 L-5 -20 Q0 -28 5 -20 L22 9 Q26 17 18 17 H-18 Q-26 17 -22 9Z', GOLD, 3.8) +
                  path('M0 -9 V2', 'none', 5) + oval(0, 9, 2.6, 2.6, INK))
    if row == 'running':
        art += at(2, 176, 0, keyboard(1 if s >= 0 else 4))
        for k in (-1, 1):
            art += at(k*25, 166+k*6*s, k*5, paw())
            if k*s > .5:
                art += at(k*39, 174, k*64, rays(.72))
    return at(96, -lift, 0, art)


def render(art):
    svg = (f'<svg xmlns="http://www.w3.org/2000/svg" width="{W*3}" height="{H*3}" '
           f'viewBox="0 0 {W} {H}" stroke-linejoin="round" stroke-linecap="round">'
           f'<defs>{DEFS}</defs>{art}</svg>')
    pic = Image.open(BytesIO(svg_to_bytes(svg_string=svg))).convert('RGBA')
    rim = Image.new('RGBA', pic.size, '#baa8dc')
    rim.putalpha(pic.getchannel('A').filter(ImageFilter.MaxFilter(9)).point(lambda a: a*.85))
    rim.alpha_composite(pic)
    frame = rim.resize((W, H), Image.Resampling.LANCZOS)
    frame.putalpha(frame.getchannel('A').point(lambda a: round(a/17)*17))
    return frame


def sheet():
    result = Image.new('RGBA', (8*W, len(ROWS)*H))
    for j, (name, count) in enumerate(ROWS.items()):
        for i in range(count):
            pic = (result.crop((i*W, H, (i+1)*W, 2*H)).transpose(Image.Transpose.FLIP_LEFT_RIGHT)
                   if name == 'left' else render(pose(name, i)))
            result.paste(pic, (W*i, H*j))
    return result


if __name__ == '__main__':
    sheet().save(Path(__file__).resolve().parents[3] / 'resources/apimes-pets/apimes-momo.webp',
                 quality=83, method=6)
