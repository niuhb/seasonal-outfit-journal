export const maxPhotoBytes = 350 * 1024;

export function fileDataURL(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
}

export async function compressPhoto(file) {
  const url = URL.createObjectURL(file);
  try {
    const image = new Image();
    image.src = url;
    await image.decode();
    const canvas = document.createElement('canvas');
    const context = canvas.getContext('2d');
    for (const [size, quality] of [[1440, 0.8], [1100, 0.72], [800, 0.64], [500, 0.55]]) {
      const ratio = Math.min(1, size / Math.max(image.naturalWidth, image.naturalHeight));
      canvas.width = Math.max(1, Math.round(image.naturalWidth * ratio));
      canvas.height = Math.max(1, Math.round(image.naturalHeight * ratio));
      context.fillStyle = '#fff';
      context.fillRect(0, 0, canvas.width, canvas.height);
      context.drawImage(image, 0, 0, canvas.width, canvas.height);
      const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/jpeg', quality));
      if (blob && blob.size <= maxPhotoBytes) return blob;
    }
    throw new Error('照片无法压缩');
  } finally {
    URL.revokeObjectURL(url);
  }
}

export function photoFromDataURL(value) {
  if (typeof value !== 'string' || value.length > Math.ceil(maxPhotoBytes / 3) * 4 + 24
    || !/^data:image\/jpeg;base64,[a-zA-Z0-9+/]+=*$/.test(value)) {
    throw new Error('备份中的照片格式无效');
  }
  const bytes = Uint8Array.from(atob(value.slice(23)), char => char.charCodeAt(0));
  if (bytes.length > maxPhotoBytes || bytes[0] !== 255 || bytes[1] !== 216 || bytes[2] !== 255) {
    throw new Error('备份中的照片格式无效');
  }
  return new Blob([bytes], { type: 'image/jpeg' });
}
