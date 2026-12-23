"""Tách ảnh mascot trong public/images/mascot/ thành các lớp để CSS cử động.

Chạy: python cut_layers.py   (cách cài và cách thêm tư thế: README.md cùng thư mục)
Toạ độ trong file là (x, y) trên ảnh gốc 320x320.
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

    write('thinking-glow', cut_glow(thinking, THINKING_OFF, THINKING_ON))

    write('found-body', without_patch(without_patch(found, FOUND_EYES[0]), FOUND_EYES[1]))
    write('found-eyes', cut_patches(found, FOUND_EYES))

    flipped = oops[:, ::-1]
    write('oops-arm-left', cut_arm(oops, OOPS_ARM))
    write('oops-arm-right', cut_arm(flipped, OOPS_ARM)[:, ::-1])
    write('oops-body', without_arm(without_arm(oops, OOPS_ARM)[:, ::-1], OOPS_ARM)[:, ::-1])

    for name, image in (('thinking', thinking), ('found', found), ('oops', oops), ('sleepy', sleepy)):
        print_inset(name, image, hello)


if __name__ == '__main__':
    main()
