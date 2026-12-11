export const productImageTypes = ['image/jpeg', 'image/png', 'image/webp'];
export function validateProductImage(file: { type: string; size: number }) {
  if (!productImageTypes.includes(file.type)) throw new Error('Choose a JPG, PNG or WebP image.');
  if (file.size <= 0 || file.size > 2 * 1024 * 1024) throw new Error('Choose an image up to 2 MB.');
}
export function productImageExtension(type: string) {
  return type === 'image/jpeg' ? 'jpg' : type === 'image/png' ? 'png' : 'webp';
}
