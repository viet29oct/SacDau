"""Tách ảnh mascot trong public/images/mascot/ thành các lớp để CSS cử động.

Chạy: python cut_layers.py   (cách cài và cách thêm tư thế: README.md cùng thư mục)
Toạ độ trong file là (x, y) trên ảnh gốc 320x320.
"""
from pathlib import Path

import cv2
import numpy as np

FRONTEND = Path(__file__).resolve().parents[2]
SRC = FRONTEND / 'public' / 'images' / 'mascot'
OUT = FRONTEND / 'src' / 'components' / 'mascot' / 'rig'
SIZE = 320
QUALITY = 95

# Mép trái thân là đường thẳng đứng: cột 90 trở đi là thân, 89 là cột khử răng cưa, 88 trở lại là tay
ARM_LAST_COL = 88
ARM_ROWS = (95, 176)
# Mép trên và mép dưới của tay tại cột 88: (hàng, độ dốc). Tay được nối thêm vào trong thân theo hai
# đường này, để lúc xoay quanh vai (90, 154) phần lòi ra vẫn liền mép
ARM_TOP = (137.5, 0.55)
ARM_BOTTOM = (169.5, 0.45)
ARM_TUCK = 15

# Mỗi vùng vá là một elip: tâm và bán trục
EYES = [((129, 105), (18, 20)), ((190.5, 105), (18, 20))]
MOUTH = ((160, 125), (25, 16))

# Mắt nhắm mượn của ảnh sleepy
CLOSED_EYES = [((128.5, 100), (18, 13)), ((191, 100), (18, 13))]
CLOSED_EYE_DROP = 4  # mi trên sụp xuống nên vạch nhắm nằm thấp hơn tâm mắt mở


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


def cut_arm(image):
    """Tay nằm sau thân, nối thêm một đoạn khuất trong thân để xoay không hở."""
    arm = np.zeros_like(image)
    rows = slice(*ARM_ROWS)
    arm[rows, : ARM_LAST_COL + 1] = image[rows, : ARM_LAST_COL + 1]
    arm[arm[..., 3] < 8] = 0

    y = np.arange(image.shape[0])
    for step in range(1, ARM_TUCK + 1):
        top, bottom = (at + slope * step for at, slope in (ARM_TOP, ARM_BOTTOM))
        # Màu lấy đối xứng qua cột 88 để vân sáng tối chạy tiếp, không thành sọc ngang
        mirror = ARM_LAST_COL + 1 - step
        solid = np.flatnonzero(arm[:, mirror, 3] > 250)
        pick = np.interp(y, [top, bottom], [solid[0] + 1, solid[-1] - 1])
        for c in range(3):
            arm[:, ARM_LAST_COL + step, c] = np.interp(pick, y, image[:, mirror, c])
        arm[:, ARM_LAST_COL + step, 3] = 255 * np.clip(np.minimum(y - top + 0.5, bottom - y + 0.5), 0, 1)
    return arm


def cut_body(image):
    body = image.copy()
    y0, y1 = ARM_ROWS
    body[y0:y1, : ARM_LAST_COL + 1] = 0
    # Đoạn mép bị tay che: độ trong suốt nối từ trên xuống dưới, màu lấy của cột thân ngay cạnh
    edge = ARM_LAST_COL + 1
    top, bottom = int(ARM_TOP[0]) - 4, int(ARM_BOTTOM[0]) + 4
    body[top : bottom + 1, edge, 3] = np.linspace(image[top, edge, 3], image[bottom, edge, 3], bottom - top + 1)
    body[top : bottom + 1, edge, :3] = body[top : bottom + 1, edge + 1, :3]

    m = ellipse(MOUTH)[..., None]
    body[..., :3] = body[..., :3] * (1 - m) + skin(image, MOUTH) * m
    return body


def cut_mouth(image):
    mouth = image.copy()
    # Rộng hơn chỗ vá trên thân một chút để phủ kín viền của nó
    center, (ax, ay) = MOUTH
    mouth[..., 3] = 255 * ellipse((center, (ax + 3, ay + 3)))
    return mouth


def cut_blink(image, sleepy):
    """Da vá lên mắt mở, cộng thêm nét và bóng của mắt nhắm bên ảnh sleepy."""
    # Hai ảnh vẽ khác cỡ: so bề ngang thân ở hàng 90
    width = lambda im: np.ptp(np.flatnonzero(im[90, :, 3] > 127))
    scale = width(image) / width(sleepy)
    blink = np.zeros_like(image)
    for eye, closed in zip(EYES, CLOSED_EYES):
        line = (sleepy[..., :3] - skin(sleepy, closed)) * ellipse(closed)[..., None]
        dx = eye[0][0] - scale * closed[0][0]
        dy = eye[0][1] + CLOSED_EYE_DROP - scale * closed[0][1]
        line = cv2.warpAffine(line, np.array([[scale, 0, dx], [0, scale, dy]]), (SIZE, SIZE), flags=cv2.INTER_LINEAR)
        m = ellipse(eye)
        on = m > 0
        blink[on, :3] = (skin(image, eye) + line)[on]
        blink[on, 3] = 255 * m[on]
    return blink


def main():
    OUT.mkdir(parents=True, exist_ok=True)
    hello = read('hello')
    write('hello-arm', cut_arm(hello))
    write('hello-body', cut_body(hello))
    write('hello-mouth', cut_mouth(hello))
    write('hello-blink', cut_blink(hello, read('sleepy')))


if __name__ == '__main__':
    main()
