import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import sharp from 'sharp';
import { query } from '../config/db.js';

export const UPLOAD_DIR = path.resolve(process.cwd(), 'uploads');
export const CACHE_DIR = path.join(UPLOAD_DIR, 'cache');

const FILE_NAME_PATTERN = /^[a-f0-9]{40}\.webp$/i;
const FILE_HASH_PATTERN = /^[a-f0-9]{40}$/i;

export const ensureUploadDirs = (): void => {
  fs.mkdirSync(UPLOAD_DIR, { recursive: true });
  fs.mkdirSync(CACHE_DIR, { recursive: true });
};

export const isDataUrl = (value: unknown): boolean =>
  typeof value === 'string' && value.startsWith('data:image/');

export const isSafeMediaFileName = (value: string): boolean => FILE_NAME_PATTERN.test(value);

export const isSafeMediaHash = (value: string): boolean => FILE_HASH_PATTERN.test(value);

export const toPublicMediaUrl = (value: unknown): string => {
  if (typeof value !== 'string' || !value) return '';
  const match = value.match(/\/api\/media\/(?:file\/([a-f0-9]{40})\.webp|asset\/([a-f0-9]{40}))/i);
  const hash = match?.[1] || match?.[2];
  if (hash) return `/api/media/asset/${hash.toLowerCase()}`;
  return value;
};

const hashBuffer = (buffer: Buffer): string => crypto.createHash('sha1').update(buffer).digest('hex');

const decodeDataUrl = (value: string): Buffer | null => {
  const commaIndex = value.indexOf(',');
  if (commaIndex < 0) return null;
  try {
    return Buffer.from(value.slice(commaIndex + 1), 'base64');
  } catch {
    return null;
  }
};

export type ImageProcessProgress = {
  percent: number;
  stage: string;
};

export type ImageFitMode = 'product' | 'width';

export const PRODUCT_IMAGE_WIDTH = 1200;
export const PRODUCT_IMAGE_HEIGHT = 1500;
const PRODUCT_IMAGE_BACKGROUND = { r: 250, g: 250, b: 250, alpha: 1 };

export const persistImageBuffer = async (
  buffer: Buffer,
  maxWidth = 1600,
  onProgress?: (progress: ImageProcessProgress) => void,
  fit: ImageFitMode = 'product'
): Promise<string> => {
  ensureUploadDirs();
  onProgress?.({ percent: 8, stage: 'Reading image' });

  const image = sharp(buffer, { failOn: 'none' }).rotate();
  const metadata = await image.metadata();
  onProgress?.({ percent: 24, stage: fit === 'product' ? 'Resizing image' : 'Compressing image' });

  let pipeline = sharp(buffer, { failOn: 'none' }).rotate();
  if (fit === 'product') {
    pipeline = pipeline.resize({
      width: PRODUCT_IMAGE_WIDTH,
      height: PRODUCT_IMAGE_HEIGHT,
      fit: 'contain',
      background: PRODUCT_IMAGE_BACKGROUND,
      withoutEnlargement: false,
    });
  } else if (metadata.width && metadata.width > maxWidth) {
    pipeline = pipeline.resize({ width: maxWidth, withoutEnlargement: true });
  }

  const resized = await pipeline.toBuffer();
  onProgress?.({ percent: 52, stage: 'Compressing image' });

  const webpBuffer = await sharp(resized, { failOn: 'none' })
    .webp({ quality: 80, effort: 5 })
    .toBuffer();
  onProgress?.({ percent: 86, stage: 'Converting to WebP' });

  const hash = hashBuffer(webpBuffer);
  const filename = `${hash}.webp`;
  const destination = path.join(UPLOAD_DIR, filename);

  if (!fs.existsSync(destination)) {
    await fs.promises.writeFile(destination, webpBuffer);
  }

  onProgress?.({ percent: 100, stage: 'WebP saved' });
  return `/api/media/asset/${hash}`;
};

export const persistIncomingImage = async (
  value: unknown,
  maxWidth = 1600,
  fit: ImageFitMode = 'product'
): Promise<string> => {
  if (typeof value !== 'string') return '';
  const trimmed = value.trim();
  if (!trimmed) return '';
  if (!isDataUrl(trimmed)) return toPublicMediaUrl(trimmed) || trimmed;

  const buffer = decodeDataUrl(trimmed);
  if (!buffer || buffer.length === 0) return trimmed;
  return persistImageBuffer(buffer, maxWidth, undefined, fit);
};

export const persistIncomingImages = async (
  values: unknown,
  maxWidth = 1600,
  fit: ImageFitMode = 'product'
): Promise<string[]> => {
  if (!Array.isArray(values)) return [];
  const persisted: string[] = [];
  for (const value of values) {
    const next = await persistIncomingImage(value, maxWidth, fit);
    if (next) persisted.push(next);
  }
  return persisted;
};

export const toPublicImageUrl = (value: unknown, productId?: number, kind?: string): string => {
  if (typeof value !== 'string' || !value) return '';
  if (isDataUrl(value) && productId && kind) {
    return `/api/media/product/${productId}/${kind}`;
  }
  return toPublicMediaUrl(value);
};

export const toPublicGallery = (gallery: unknown, productId: number): string[] => {
  if (!Array.isArray(gallery)) return [];
  return gallery
    .map((item, index) => {
      if (typeof item !== 'string' || !item) return '';
      if (isDataUrl(item)) return `/api/media/product/${productId}/gallery/${index}`;
      return toPublicMediaUrl(item);
    })
    .filter(Boolean);
};

const resolveLocalFile = (value: string): string | null => {
  const fileMatch = value.match(/\/api\/media\/file\/([a-f0-9]{40}\.webp)$/i);
  const assetMatch = value.match(/\/api\/media\/asset\/([a-f0-9]{40})$/i);
  const filename = fileMatch?.[1] || (assetMatch ? `${assetMatch[1].toLowerCase()}.webp` : '');
  if (!filename) return null;
  const filePath = path.join(UPLOAD_DIR, filename);
  return fs.existsSync(filePath) ? filePath : null;
};

export const ensureOptimizedVariant = async (sourcePath: string, width?: number): Promise<string> => {
  if (!width || width < 80 || width > 2000) return sourcePath;

  ensureUploadDirs();
  const cacheName = `${path.basename(sourcePath, path.extname(sourcePath))}-w${width}.webp`;
  const cachePath = path.join(CACHE_DIR, cacheName);
  if (!fs.existsSync(cachePath)) {
    await sharp(sourcePath)
      .resize({ width, withoutEnlargement: true })
      .webp({ quality: 82, effort: 4 })
      .toFile(cachePath);
  }
  return cachePath;
};

export const materializeImageValue = async (value: string, maxWidth = 1600): Promise<string> => {
  if (isDataUrl(value)) {
    return persistIncomingImage(value, maxWidth, 'product');
  }
  return value;
};

export const resolveImageSource = async (
  value: string,
  maxWidth = 1600
): Promise<{ kind: 'file'; path: string } | { kind: 'redirect'; url: string } | { kind: 'missing' }> => {
  if (!value) return { kind: 'missing' };

  if (isDataUrl(value)) {
    const stored = await persistIncomingImage(value, maxWidth, 'product');
    const local = resolveLocalFile(stored);
    if (local) return { kind: 'file', path: local };
    return { kind: 'missing' };
  }

  const local = resolveLocalFile(value);
  if (local) return { kind: 'file', path: local };

  if (value.startsWith('http://') || value.startsWith('https://') || value.startsWith('/')) {
    return { kind: 'redirect', url: value };
  }

  return { kind: 'missing' };
};

export const migrateStoredImages = async (): Promise<void> => {
  ensureUploadDirs();

  const products = await query(
    `SELECT id, main_image, hover_image, gallery FROM products
     WHERE main_image LIKE 'data:%'
        OR hover_image LIKE 'data:%'
        OR gallery::text LIKE '%data:%'`
  );

  for (const row of products.rows) {
    const mainImage = await persistIncomingImage(row.main_image);
    const hoverImage = row.hover_image ? await persistIncomingImage(row.hover_image) : row.hover_image;
    const gallery = await persistIncomingImages(
      typeof row.gallery === 'string' ? JSON.parse(row.gallery || '[]') : row.gallery || []
    );

    await query(
      `UPDATE products
       SET main_image = $1, hover_image = $2, gallery = $3, updated_at = CURRENT_TIMESTAMP
       WHERE id = $4`,
      [mainImage || row.main_image, hoverImage || row.hover_image, JSON.stringify(gallery), row.id]
    );
  }

  const heroes = await query(`SELECT slot, desktop_image, mobile_image FROM hero_images`);
  for (const row of heroes.rows) {
    const desktop = await persistIncomingImage(row.desktop_image, 2000, 'width');
    const mobile = row.mobile_image ? await persistIncomingImage(row.mobile_image, 1200, 'width') : row.mobile_image;
    if (desktop !== row.desktop_image || mobile !== row.mobile_image) {
      await query(
        `UPDATE hero_images
         SET desktop_image = $1, mobile_image = $2, updated_at = CURRENT_TIMESTAMP
         WHERE slot = $3`,
        [desktop || row.desktop_image, mobile, row.slot]
      );
    }
  }

  if (products.rows.length > 0) {
    console.log(`Migrated stored product images for ${products.rows.length} product(s).`);
  }
};
