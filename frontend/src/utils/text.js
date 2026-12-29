// Bỏ dấu để gõ "binh" cũng ra "Bình"
export const plain = (text) => text.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/gi, 'd').toLowerCase();
