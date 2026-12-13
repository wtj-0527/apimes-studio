"""APIMes fork layer: draws APIMes Studio's bundled pets (resources/apimes-pets) as pixel art.

Momo is the APIMes cat (black, purple headphones, gold hex pendant), Lumi her white twin and Hexo
a hexagon robot. Each is a 48x56 canvas scaled 5x, 32 frames at 90 ms (bob, blink, tail, glow).
Run with Pillow: python3 docs/apimes/pets/generate-apimes-pets.py [out dir]
"""
import math
from PIL import Image, ImageDraw

W, H, S = 48, 56, 5
T = (0, 0, 0, 0)

def hexc(h, a=255):
    h = h.lstrip('#'); return (int(h[0:2],16), int(h[2:4],16), int(h[4:6],16), a)

def outline(img, color):
    px = img.load(); out = img.copy(); po = out.load()
    for y in range(H):
        for x in range(W):
            if px[x, y][3] == 0:
                for dx, dy in ((1,0),(-1,0),(0,1),(0,-1)):
                    nx, ny = x+dx, y+dy
                    if 0 <= nx < W and 0 <= ny < H and px[nx, ny][3] > 0 and px[nx, ny] != color:
                        po[x, y] = color; break
    return out

def cat_frame(t, pal, blink=False, tail=0.0, bob=0):
    im = Image.new('RGBA', (W, H), T); d = ImageDraw.Draw(im)
    oy = bob
    # tail: curls up on the right, outside the body
    for i in range(14):
        u = i / 13
        x = 32 + 11 * math.sin(u * 1.7) + tail * u * u * 3
        y = 52 - 20 * u
        r = 2.4 - 0.6 * u
        d.ellipse((x-r, y+oy-r, x+r, y+oy+r), fill=pal['tip'] if i >= 12 else pal['body2'])
    # body (chibi: small)
    d.ellipse((14, 32+oy, 34, 55+oy), fill=pal['body'])
    d.ellipse((19, 36+oy, 29, 50+oy), fill=pal['belly'])
    d.ellipse((15, 50+oy, 22, 55+oy), fill=pal['paw']); d.ellipse((26, 50+oy, 33, 55+oy), fill=pal['paw'])
    d.line((18, 51+oy, 18, 54+oy), fill=pal['body']); d.line((30, 51+oy, 30, 54+oy), fill=pal['body'])
    # headphone band behind the head
    # head, with the headphone band behind it
    d.arc((7, 3+oy, 41, 43+oy), 200, 340, fill=pal['band'], width=3)
    d.ellipse((9, 10+oy, 39, 36+oy), fill=pal['body'])
    d.point([(16, 14+oy), (17, 13+oy), (18, 13+oy)], fill=pal['shine'])
    d.polygon([(10, 19+oy), (12, 2+oy), (21, 12+oy)], fill=pal['body'])
    d.polygon([(27, 12+oy), (36, 2+oy), (38, 19+oy)], fill=pal['body'])
    d.polygon([(13, 15+oy), (13, 6+oy), (18, 12+oy)], fill=pal['inear'])
    d.polygon([(30, 12+oy), (35, 6+oy), (35, 15+oy)], fill=pal['inear'])
    # ear cups
    glow = pal['glow'] if (t // 4) % 2 == 0 else pal['glow2']
    d.rounded_rectangle((4, 18+oy, 11, 30+oy), 2, fill=pal['cup'])
    d.rounded_rectangle((37, 18+oy, 44, 30+oy), 2, fill=pal['cup'])
    d.line((5, 21+oy, 5, 27+oy), fill=glow); d.line((43, 21+oy, 43, 27+oy), fill=glow)
    d.point([(8, 23+oy), (40, 23+oy)], fill=pal['gold'])
    # eyes
    if blink:
        d.line((15, 24+oy, 21, 24+oy), fill=pal['eye']); d.line((27, 24+oy, 33, 24+oy), fill=pal['eye'])
    else:
        for x0 in (15, 27):
            d.ellipse((x0, 20+oy, x0+6, 27+oy), fill=pal['eye'])
            d.ellipse((x0+1, 21+oy, x0+5, 26+oy), fill=pal['eye2'])
            d.line((x0+3, 21+oy, x0+3, 26+oy), fill=pal['pupil'])
            d.point([(x0+4, 22+oy), (x0+5, 22+oy)], fill=(255, 255, 255, 255))
    # nose + mouth + whiskers
    d.point([(23, 29+oy), (24, 29+oy)], fill=pal['nose'])
    d.point([(22, 31+oy), (23, 30+oy), (24, 30+oy), (25, 31+oy)], fill=pal['mouth'])
    d.line((12, 29+oy, 16, 30+oy), fill=pal['whisker']); d.line((32, 30+oy, 36, 29+oy), fill=pal['whisker'])
    # collar + gold hex pendant
    d.line((17, 35+oy, 31, 35+oy), fill=pal['collar'], width=2)
    cx, cy = 24, 39+oy
    hexpts = [(cx + 3.2*math.cos(math.radians(a)), cy + 3.2*math.sin(math.radians(a))) for a in range(30, 390, 60)]
    d.polygon(hexpts, fill=pal['gold']); d.point((cx, cy), fill=pal['gold2'])
    if (t % 16) in (0, 1, 2):
        d.point([(cx+1, cy-2), (cx+2, cy-1)], fill=(255, 250, 220, 255))
    return outline(im, pal['rim'])

BLACK = dict(body=hexc('231c33'), body2=hexc('2b2240'), shine=hexc('3a3052'), eye2=hexc('c4b5fd'), belly=hexc('241d33'), paw=hexc('2a2240'), tip=hexc('2a2240'),
             inear=hexc('7c3aed'), band=hexc('3b2a5c'), cup=hexc('5b21b6'), glow=hexc('c4b5fd'),
             glow2=hexc('8b5cf6'), gold=hexc('f5b301'), gold2=hexc('b07a00'), eye=hexc('a78bfa'),
             pupil=hexc('1e1033'), nose=hexc('e9a1c7'), mouth=hexc('0e0a16'), whisker=hexc('6d5a99'),
             collar=hexc('2e1a52'), rim=hexc('8b5cf6'))

WHITE = dict(BLACK, body=hexc('ece8f4'), body2=hexc('ddd6ea'), belly=hexc('ffffff'), paw=hexc('f6f3fb'),
             tip=hexc('c4b5fd'), shine=hexc('ffffff'), inear=hexc('f0a6c8'), band=hexc('b07a00'),
             cup=hexc('f5b301'), glow=hexc('fff3c4'), glow2=hexc('fcd34d'), gold=hexc('7c3aed'),
             gold2=hexc('5b21b6'), eye=hexc('7c3aed'), eye2=hexc('a78bfa'), pupil=hexc('1e1033'),
             mouth=hexc('6b5a80'), whisker=hexc('b9aecb'), collar=hexc('7c3aed'), rim=hexc('6d28d9'))

def robot_frame(t, blink=False, tail=0.0, bob=0):
    im = Image.new('RGBA', (W, H), T); d = ImageDraw.Draw(im)
    oy = bob
    gold, gold2, gold3 = hexc('f5b301'), hexc('c98a00'), hexc('ffd75e')
    vis, eye, eye2 = hexc('1e1033'), hexc('a78bfa'), hexc('e9ddff')
    steel, steel2 = hexc('3b2f55'), hexc('2a2140')
    # antenna with a pulsing tip
    d.line((24, 4+oy, 24, 9+oy), fill=steel)
    tipc = hexc('c4b5fd') if (t // 4) % 2 == 0 else hexc('8b5cf6')
    d.ellipse((22, 1+oy, 26, 5+oy), fill=tipc)
    # hexagon head
    cx, cy, r = 24, 22+oy, 15
    pts = [(cx + r*math.cos(math.radians(a)), cy + r*0.9*math.sin(math.radians(a))) for a in range(0, 360, 60)]
    d.polygon(pts, fill=gold)
    inner = [(cx + (r-3)*math.cos(math.radians(a)), cy + (r-3)*0.9*math.sin(math.radians(a))) for a in range(0, 360, 60)]
    d.polygon(inner, fill=gold3)
    # visor
    d.rounded_rectangle((13, 17+oy, 35, 27+oy), 4, fill=vis)
    if blink:
        d.line((17, 22+oy, 21, 22+oy), fill=eye); d.line((27, 22+oy, 31, 22+oy), fill=eye)
    else:
        for x0 in (17, 27):
            d.rounded_rectangle((x0, 19+oy, x0+4, 25+oy), 1, fill=eye)
            d.point([(x0+1, 20+oy), (x0+2, 20+oy)], fill=eye2)
    # scanning glint across the visor
    gx = 14 + (t * 2) % 30
    if gx < 35:
        d.line((gx, 18+oy, gx, 26+oy), fill=hexc('5b4b80'))
    d.point([(22, 29+oy), (23, 30+oy), (24, 30+oy), (25, 29+oy)], fill=gold2)
    # body
    d.rounded_rectangle((15, 37+oy, 33, 51+oy), 3, fill=steel)
    d.rounded_rectangle((18, 40+oy, 30, 48+oy), 2, fill=steel2)
    hx, hy = 24, 44+oy
    hp = [(hx + 3*math.cos(math.radians(a)), hy + 3*math.sin(math.radians(a))) for a in range(30, 390, 60)]
    d.polygon(hp, fill=gold if (t // 8) % 2 else gold3)
    # arms: right one waves
    d.rounded_rectangle((10, 39+oy, 14, 48+oy), 2, fill=steel)
    wave = int(round(3 * math.sin(t / 32 * 4 * math.pi)))
    d.rounded_rectangle((34, 36+oy-abs(wave), 38, 45+oy-abs(wave)), 2, fill=steel)
    d.ellipse((34+wave//2, 33+oy-abs(wave), 39+wave//2, 37+oy-abs(wave)), fill=gold)
    # legs
    d.rounded_rectangle((17, 51+oy, 22, 55), 1, fill=steel2); d.rounded_rectangle((26, 51+oy, 31, 55), 1, fill=steel2)
    return outline(im, hexc('8b5cf6'))

def animate(frame_fn, n=32):
    frames = []
    for t in range(n):
        bob = 1 if (t // 8) % 2 else 0
        blink = t in (20, 21)
        tail = math.sin(t / n * 2 * math.pi) * 1.0
        f = frame_fn(t, blink=blink, tail=tail, bob=bob)
        frames.append(f.resize((W*S, H*S), Image.NEAREST))
    return frames

def save(frames, path, ms=90):
    frames[0].save(path, save_all=True, append_images=frames[1:], duration=ms, loop=0, lossless=True)

if __name__ == '__main__':
    import sys
    OUT = sys.argv[1] if len(sys.argv) > 1 else 'resources/apimes-pets'
    sets = {
        'apimes-momo': lambda t, **k: cat_frame(t, BLACK, **k),
        'apimes-lumi': lambda t, **k: cat_frame(t, WHITE, **k),
        'apimes-hexo': robot_frame,
    }
    sheet = Image.new('RGBA', ((W*S+20)*3, H*S), (24, 24, 27, 255))
    for i, (name, fn) in enumerate(sets.items()):
        fr = animate(fn)
        save(fr, f'{OUT}/{name}.webp')
        sheet.alpha_composite(fr[0], (i*(W*S+20), 0))
    sheet.save(f'{OUT}/preview.png')
