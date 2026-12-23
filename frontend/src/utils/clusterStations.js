const overlaps = (a, b, gap) =>
  Math.abs(a.x - b.x) < (a.w + b.w) / 2 + gap && Math.abs(a.y - b.y) < (a.h + b.h) / 2 + gap;

function merge(a, b, size) {
  const items = [...a.items, ...b.items];
  return {
    items,
    x: items.reduce((sum, i) => sum + i.x, 0) / items.length,
    y: items.reduce((sum, i) => sum + i.y, 0) / items.length,
    w: size.w,
    h: size.h,
  };
}

function findOverlap(groups, gap) {
  for (let i = 0; i < groups.length; i++) {
    for (let j = i + 1; j < groups.length; j++) {
      if (overlaps(groups[i], groups[j], gap)) return [i, j];
    }
  }
  return null;
}

// Gộp các ghim đè nhau. items: [{ id, x, y, w, h }], toạ độ px của tâm ghim ở mức zoom hiện tại.
// clusterSize: { w, h } của ghim gộp. Trả về [{ ids, x, y }], nhóm 1 phần tử là ghim lẻ
export function clusterStations(items, clusterSize, gap = 4) {
  // Danh sách trạm đổi thứ tự theo tình trạng cổng, không xếp theo id thì cụm nhảy chỗ mỗi lần cổng đổi
  const groups = [...items]
    .sort((a, b) => a.id - b.id)
    .map((i) => ({ items: [i], x: i.x, y: i.y, w: i.w, h: i.h }));
  // Gộp xong hộp to ra và tâm dời đi nên phải dò lại từ đầu
  for (let pair = findOverlap(groups, gap); pair; pair = findOverlap(groups, gap)) {
    const [i, j] = pair;
    groups[i] = merge(groups[i], groups[j], clusterSize);
    groups.splice(j, 1);
  }
  return groups.map((g) => ({ ids: g.items.map((i) => i.id), x: g.x, y: g.y }));
}
