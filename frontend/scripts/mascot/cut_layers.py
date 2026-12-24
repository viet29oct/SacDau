"""Tách ảnh mascot trong public/images/mascot/ thành các lớp để CSS cử động.

Chạy: python cut_layers.py   (cách cài và cách thêm tư thế: README.md cùng thư mục)
Toạ độ trong file là (x, y) trên ảnh gốc: 320x320, riêng hero 420x498.
"""
from pathlib import Path
from typing import NamedTuple

import cv2
import numpy as np

FRONTEND = Path(__file__).resolve().parents[2]
SRC = FRONTEND / 'public' / 'images' / 'mascot'
OUT = FRONTEND / 'src' / 'components' / 'mascot' / 'rig'
SIZE = 320
QUALITY = 95


class Arm(NamedTuple):
    """Tay bên trái ảnh. Tay bên phải thì lật ảnh rồi cắt như tay trái.

    `last_col` là cột cuối của tay, cột kế là khử răng cưa, sau đó là thân (mép thân thẳng đứng).
    `top`, `bottom` là mép trên và mép dưới của tay tại cột đó: (hàng, độ dốc). Tay được nối thêm vào
    trong thân theo hai đường này, để lúc cử động phần lòi ra vẫn liền mép.
    """

    last_col: int
    rows: tuple
    top: tuple
    bottom: tuple


HELLO_ARM = Arm(88, (95, 176), (137.5, 0.55), (169.5, 0.45))
OOPS_ARM = Arm(87, (125, 188), (144.2, -0.8), (178.6, -0.7))
ARM_TUCK = 15

# Mỗi vùng vá là một elip: tâm và bán trục
HELLO_EYES = [((129, 105), (18, 20)), ((190.5, 105), (18, 20))]
HELLO_MOUTH = ((160, 125), (25, 16))
FOUND_EYES = [((126.5, 96), (18, 15)), ((193, 96), (18, 15))]

# Mắt nhắm mượn của ảnh sleepy
CLOSED_EYES = [((128.5, 100), (18, 13)), ((191, 100), (18, 13))]
CLOSED_EYE_DROP = 4  # mi trên sụp xuống nên vạch nhắm nằm thấp hơn tâm mắt mở

# Khung các vạch pin của thinking: (x0, y0, x1, y1). Vạch trên cùng bị tay che nửa trái
THINKING_OFF = [(134, 146, 203, 168), (117, 168, 203, 191)]
THINKING_ON = [(118, 193, 203, 239)]
GLOW = np.array([96, 255, 216])  # BGR, xanh chanh của vạch pin lúc sáng nhất
HELLO_BARS = (110, 148, 210, 245)

# Tay hero nằm đè lên thân: viền tay đi theo chiều kim đồng hồ, phần ngoài thân lấy rộng ra
HERO_ARM = [
    (-5, 140), (80, 140), (84, 194), (88.5, 198), (91, 199.2), (94, 199.5), (98, 199.4), (100.5, 200.4), (103.2, 203),
    (105.8, 206), (108, 210), (109.5, 214), (110, 219), (109.8, 226), (109, 231), (107.8, 235), (106.4, 239),
    (104.8, 243), (102.8, 247), (100.4, 250.6), (97.8, 253.2), (94.5, 253.9), (91, 252.8), (87.5, 251), (85, 249.8),
    (82.5, 248.9), (80, 250), (-5, 262),
]
HERO_HIDDEN = (190, 266)  # hàng thân bị tay che, chừa thêm vài hàng ở mỗi đầu


def read(name):
    # imdecode thay vì imread: imread trên Windows không mở được đường dẫn có dấu
    data = np.fromfile(SRC / f'{name}.webp', dtype=np.uint8)
    return cv2.imdecode(data, cv2.IMREAD_UNCHANGED).astype(np.float64)


def write(name, image):
    ok, data = cv2.imencode('.webp', np.clip(np.rint(image), 0, 255).astype(np.uint8), [cv2.IMWRITE_WEBP_QUALITY, QUALITY])
    if not ok:
        raise RuntimeError(f'Không ghi được {name}')
    path = OUT / f'{name}.webp'
    path.write_bytes(data.tobytes())
    print(f'{path.relative_to(FRONTEND).as_posix()}  {path.stat().st_size / 1024:.1f} KB')


def ellipse(patch, feather=3.0):
    """Mặt nạ elip 0..1, mờ dần ở `feather` px ngoài cùng."""
    (cx, cy), (ax, ay) = patch
    y, x = np.mgrid[:SIZE, :SIZE]
    return np.clip((1 - np.hypot((x - cx) / ax, (y - cy) / ay)) * min(ax, ay) / feather, 0, 1)


def skin(image, patch):
    """Da nếu không có mắt/miệng, nối từ mép trên xuống mép dưới của elip.

    Nối theo từng cột vì các vệt sáng trên thân chạy dọc.
    """
    mask = ellipse(patch) > 0
    cols = np.flatnonzero(mask.any(axis=0))
    ends = np.array([np.flatnonzero(mask[:, x])[[0, -1]] for x in cols])
    top = np.array([image[y - 2 : y + 1, x, :3].mean(axis=0) for x, y in zip(cols, ends[:, 0])])
    bottom = np.array([image[y : y + 3, x, :3].mean(axis=0) for x, y in zip(cols, ends[:, 1])])
    # Mỗi cột lấy mẫu riêng nên lệch nhau chút ít, làm mượt ngang cho khỏi thành sọc
    top, bottom = (cv2.GaussianBlur(v[None], (0, 0), 1.2)[0] for v in (top, bottom))

    out = image[..., :3].copy()
    for x, (y0, y1), a, b in zip(cols, ends, top, bottom):
        t = np.linspace(0, 1, y1 - y0 + 1)[:, None]
        out[y0 : y1 + 1, x] = a * (1 - t) + b * t
    return out


def cut_arm(image, spec):
    """Tay nằm sau thân, nối thêm một đoạn khuất trong thân để cử động không hở."""
    arm = np.zeros_like(image)
    rows = slice(*spec.rows)
    arm[rows, : spec.last_col + 1] = image[rows, : spec.last_col + 1]
    arm[arm[..., 3] < 8] = 0

    y = np.arange(image.shape[0])
    for step in range(1, ARM_TUCK + 1):
        top, bottom = (at + slope * step for at, slope in (spec.top, spec.bottom))
        # Màu lấy đối xứng qua cột cuối để vân sáng tối chạy tiếp, không thành sọc ngang
        mirror = spec.last_col + 1 - step
        solid = np.flatnonzero(arm[:, mirror, 3] > 250)
        pick = np.interp(y, [top, bottom], [solid[0] + 1, solid[-1] - 1])
        for c in range(3):
            arm[:, spec.last_col + step, c] = np.interp(pick, y, image[:, mirror, c])
        arm[:, spec.last_col + step, 3] = 255 * np.clip(np.minimum(y - top + 0.5, bottom - y + 0.5), 0, 1)
    return arm


def without_arm(image, spec):
    body = image.copy()
    y0, y1 = spec.rows
    body[y0:y1, : spec.last_col + 1] = 0
    # Đoạn mép bị tay che: độ trong suốt nối từ trên xuống dưới, màu lấy của cột thân ngay cạnh
    edge = spec.last_col + 1
    top, bottom = int(spec.top[0]) - 4, int(spec.bottom[0]) + 4
    body[top : bottom + 1, edge, 3] = np.linspace(image[top, edge, 3], image[bottom, edge, 3], bottom - top + 1)
    body[top : bottom + 1, edge, :3] = body[top : bottom + 1, edge + 1, :3]
    return body


def without_patch(image, patch):
    out = image.copy()
    m = ellipse(patch)[..., None]
    out[..., :3] = image[..., :3] * (1 - m) + skin(image, patch) * m
    return out


def cut_patches(image, patches):
    out = image.copy()
    # Rộng hơn chỗ vá trên thân một chút để phủ kín viền của nó
    out[..., 3] = 255 * np.max([ellipse((center, (ax + 3, ay + 3))) for center, (ax, ay) in patches], axis=0)
    return out


def cut_blink(image, sleepy):
    """Da vá lên mắt mở, cộng thêm nét và bóng của mắt nhắm bên ảnh sleepy."""
    # Hai ảnh vẽ khác cỡ: so bề ngang thân ở hàng 90
    width = lambda im: np.ptp(np.flatnonzero(im[90, :, 3] > 127))
    scale = width(image) / width(sleepy)
    blink = np.zeros_like(image)
    for eye, closed in zip(HELLO_EYES, CLOSED_EYES):
        line = (sleepy[..., :3] - skin(sleepy, closed)) * ellipse(closed)[..., None]
        dx = eye[0][0] - scale * closed[0][0]
        dy = eye[0][1] + CLOSED_EYE_DROP - scale * closed[0][1]
        line = cv2.warpAffine(line, np.array([[scale, 0, dx], [0, scale, dy]]), (SIZE, SIZE), flags=cv2.INTER_LINEAR)
        m = ellipse(eye)
        on = m > 0
        blink[on, :3] = (skin(image, eye) + line)[on]
        blink[on, 3] = 255 * m[on]
    return blink


def cut_glow(image, off, on):
    """Cả 4 vạch pin lúc sáng, chừa phần bị tay che. CSS đổi độ trong suốt để thành nhịp sáng."""
    ramp = lambda v, lo, hi: np.clip((v - lo) / (hi - lo), 0, 1)
    color = image[..., :3]
    light, chroma, red = color.max(axis=2), np.ptp(color, axis=2), color[..., 2]
    glow = np.zeros_like(image)
    # Vạch tắt màu xám, còn tay và khung đậm màu hoặc tối hơn. Vạch sáng thì chỉ nó có nhiều đỏ.
    # `full` là độ sáng của vạch chỗ không bị bóng tay, chia cho nó để giữ vân bóng
    for boxes, mask, full in (
        (off, ramp(-chroma, -56, -44) * ramp(light, 92, 112), 165),
        (on, ramp(red, 80, 150), 240),
    ):
        mask = cv2.GaussianBlur(mask, (0, 0), 0.6)  # mép chỗ tay che khỏi răng cưa
        for x0, y0, x1, y1 in boxes:
            area = np.s_[y0:y1, x0:x1]
            glow[area][..., :3] = np.minimum(GLOW * np.clip(light / full, 0.6, 1.05)[..., None], 255)[area]
            glow[area][..., 3] = 255 * mask[area]
    return glow


def cut_shine(image, box):
    """Vạch pin vốn đã sáng: lớp này trắng hơn và có quầng, để nhịp sáng nhìn ra được."""
    x0, y0, x1, y1 = box
    bars = np.zeros(image.shape[:2])
    bars[y0:y1, x0:x1] = np.clip((image[y0:y1, x0:x1, 2] - 80) / 70, 0, 1)
    bars = cv2.GaussianBlur(bars, (0, 0), 0.6)
    halo = np.clip(cv2.GaussianBlur(bars, (0, 0), 9) * 1.5, 0, 1) * 0.8
    alpha = np.maximum(bars, halo)
    white = image[..., :3] + (255 - image[..., :3]) * 0.45
    shine = np.zeros_like(image)
    shine[..., :3] = GLOW * (1 - bars[..., None]) + white * bars[..., None]
    shine[..., 3] = 255 * alpha
    shine[alpha < 0.02] = 0
    return shine


def polygon(points, shape):
    """Mặt nạ đa giác 0..1, mép khử răng cưa."""
    mask = np.zeros(shape, np.uint8)
    cv2.fillPoly(mask, [np.rint(np.array(points) * 16).astype(np.int32)], 255, cv2.LINE_AA, 4)
    return mask / 255


def cut_front_arm(image, outline, hidden):
    """Tay nằm trước thân: cắt theo viền, rồi vẽ lại phần thân bị che. Trả về (tay, thân)."""
    mask = polygon(outline, image.shape[:2])
    arm = image.copy()
    arm[..., 3] *= mask
    arm[arm[..., 3] < 2] = 0

    # Thân nghiêng: mép trái là đường thẳng, đo ở các hàng trên và dưới tay
    y0, y1 = hidden
    alpha = image[..., 3] / 255
    rows = np.r_[y0 - 40 : y0 - 6, y1 : y1 + 30]
    from_x = 70  # bỏ qua bàn tay ở bên trái
    first = np.array([from_x + np.argmax(alpha[y, from_x:] > 0.98) for y in rows])
    slope, at0 = np.polyfit(rows, first - alpha[rows, first - 1], 1)
    edge = lambda y: at0 + slope * y

    # Vân thân chạy dọc theo mép nên nối màu theo phương nghiêng đó, từ trên tay xuống dưới tay
    u = np.arange(-3, 60)

    def sample(ys):
        lines = [[np.interp(edge(y) + u, np.arange(image.shape[1]), image[y, :, c]) for c in range(3)] for y in ys]
        color = np.mean(lines, axis=0).T
        solid = u >= 1
        color[~solid] = color[solid][0]  # ngoài mép thân thì lặp lại màu ở mép
        return color

    top, bottom = sample(range(y0 - 5, y0)), sample(range(y1, y1 + 5))
    skin = image.copy()
    for y in range(y0, y1):
        t = (y - y0 + 0.5) / (y1 - y0)
        line = top * (1 - t) + bottom * t
        x = np.arange(image.shape[1])
        for c in range(3):
            skin[y, :, c] = np.interp(x - edge(y), u, line[:, c])
        skin[y, :, 3] = 255 * np.clip(x - edge(y) + 1, 0, 1)

    # Vá rộng hơn tay một chút để lấy luôn viền sáng và bóng của tay in trên thân
    wide = cv2.dilate((mask > 0).astype(np.uint8), cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (13, 13))).astype(np.float64)
    wide = cv2.GaussianBlur(wide, (0, 0), 2)
    wide[mask > 0] = 1
    wide[:y0] = wide[y1:] = 0
    inside = edge(np.arange(image.shape[0]))[:, None] - 2 <= np.arange(image.shape[1])[None]
    body = image * (1 - wide[..., None]) + skin * wide[..., None]
    body[(mask > 0) & ~inside] = 0
    return arm, body


def print_inset(name, image, hello):
    """Các ảnh vẽ khác cỡ và lệch nhau. In ra `inset` để đầu và chân trùng với hello (dùng trong mascot.css)."""

    def frame(im):
        green = (im[..., 3] > 127) & (np.ptp(im[..., :3], axis=2) > 40)  # bỏ bóng dưới đất
        rows, cols = np.flatnonzero(green.any(axis=1)), np.flatnonzero(im[90, :, 3] > 127)
        return rows[0], rows[-1] + 1, (cols[0] + cols[-1] + 1) / 2

    (top, foot, mid), (to_top, to_foot, to_mid) = frame(image), frame(hello)
    scale = (to_foot - to_top) / (foot - top)
    x, y = to_mid - scale * mid, to_top - scale * top
    box = (y, SIZE - x - scale * SIZE, SIZE - y - scale * SIZE, x)
    print(f"{name}: inset {' '.join(f'{v / SIZE:.1%}' for v in box)}, chân ở {foot / SIZE:.1%}")


def main():
    OUT.mkdir(parents=True, exist_ok=True)
    hello, thinking, found, oops, sleepy = map(read, ('hello', 'thinking', 'found', 'oops', 'sleepy'))

    write('hello-arm', cut_arm(hello, HELLO_ARM))
    write('hello-body', without_patch(without_arm(hello, HELLO_ARM), HELLO_MOUTH))
    write('hello-mouth', cut_patches(hello, [HELLO_MOUTH]))
    write('hello-blink', cut_blink(hello, sleepy))
    write('hello-glow', cut_shine(hello, HELLO_BARS))

    write('thinking-glow', cut_glow(thinking, THINKING_OFF, THINKING_ON))

    write('found-body', without_patch(without_patch(found, FOUND_EYES[0]), FOUND_EYES[1]))
    write('found-eyes', cut_patches(found, FOUND_EYES))

    flipped = oops[:, ::-1]
    write('oops-arm-left', cut_arm(oops, OOPS_ARM))
    write('oops-arm-right', cut_arm(flipped, OOPS_ARM)[:, ::-1])
    write('oops-body', without_arm(without_arm(oops, OOPS_ARM)[:, ::-1], OOPS_ARM)[:, ::-1])

    arm, body = cut_front_arm(read('landing/hero'), HERO_ARM, HERO_HIDDEN)
    write('hero-arm', arm)
    write('hero-body', body)

    for name, image in (('thinking', thinking), ('found', found), ('oops', oops), ('sleepy', sleepy)):
        print_inset(name, image, hello)


if __name__ == '__main__':
    main()
