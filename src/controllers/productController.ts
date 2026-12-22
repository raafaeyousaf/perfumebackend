import { Request, Response } from 'express';
import { query } from '../config/db.js';
import { getCache, setCache, invalidateCatalogCache } from '../services/cacheService.js';
import { persistIncomingImage, persistIncomingImages, toPublicGallery, toPublicImageUrl } from '../services/mediaService.js';

const CARD_COLUMNS = `
  id, name, slug, brand, tagline, inspiration, category_slug, rating, reviews_count,
  is_best_seller, is_sale, sale_badge, gender, notes, stock_count, main_image, hover_image, sizes
`;

const FULL_COLUMNS = `
  id, name, slug, brand, tagline, description, inspiration, category_slug, rating, reviews_count,
  is_best_seller, is_sale, sale_badge, gender, occasion, season, notes, stock_count,
  main_image, hover_image, gallery, sizes, created_at, updated_at
`;

const toBooleanFlag = (value: unknown): boolean =>
  value === true || value === 'true' || value === 't' || value === 1 || value === '1';

const parseJsonField = (value: unknown, fallback: any) => {
  if (Array.isArray(value) || (value && typeof value === 'object')) return value;
  if (typeof value === 'string') {
    try {
      return JSON.parse(value);
    } catch {
      return fallback;
    }
  }
  return fallback;
};

const normalizeProduct = (row: any, view: 'card' | 'full' = 'full') => {
  const gallery = parseJsonField(row?.gallery, []);
  return {
    ...row,
    is_best_seller: toBooleanFlag(row?.is_best_seller),
    is_sale: toBooleanFlag(row?.is_sale),
    gallery: view === 'full' ? toPublicGallery(gallery, row.id) : undefined,
    sizes: parseJsonField(row?.sizes, []),
    main_image: toPublicImageUrl(row?.main_image, row?.id, 'main'),
    hover_image: toPublicImageUrl(row?.hover_image, row?.id, 'hover'),
  };
};

const sanitizeSizesForSale = (sizes: unknown, isSale: boolean) => {
  const parsed = parseJsonField(sizes, []);
  if (!Array.isArray(parsed)) return [];
  return parsed.map((size: any) => {
    const next = {
      size: size?.size,
      price: Number(size?.price) || 0,
      in_stock: size?.in_stock !== false,
      sku: size?.sku,
    } as Record<string, unknown>;
    if (isSale && size?.original_price) {
      next.original_price = Number(size.original_price);
    }
    return next;
  });
};

const parsePositiveInt = (value: unknown, fallback?: number): number | undefined => {
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed <= 0) return fallback;
  return parsed;
};

export const getProducts = async (req: Request, res: Response): Promise<void> => {
  try {
    const { gender, category, is_best_seller, is_sale, search, sort, season, view, limit, offset } = req.query;
    const listView = view === 'full' ? 'full' : 'card';
    const cacheKey = `products:${req.originalUrl}`;
    const cached = getCache<{ success: boolean; count: number; data: unknown[] }>(cacheKey);
    if (cached) {
      res.setHeader('Cache-Control', 'no-cache');
      res.json(cached);
      return;
    }

    let sql = `SELECT ${listView === 'full' ? FULL_COLUMNS : CARD_COLUMNS} FROM products WHERE 1=1`;
    const params: any[] = [];
    let paramIndex = 1;

    if (season && typeof season === 'string') {
      sql += ` AND (LOWER(season) LIKE $${paramIndex} OR LOWER(notes) LIKE $${paramIndex} OR LOWER(COALESCE(description, '')) LIKE $${paramIndex})`;
      params.push(`%${season.toLowerCase()}%`);
      paramIndex++;
    }

    if (category && typeof category === 'string') {
      const catLower = category.toLowerCase().trim();
      if (catLower === 'catalog' || catLower === 'all') {
        // Catalog shows all items
      } else if (catLower === 'sale') {
        sql += ` AND is_sale = true`;
      } else if (catLower === 'for-men' || catLower === 'men') {
        sql += ` AND (LOWER(category_slug) = 'for-men' OR LOWER(gender) = 'men' OR LOWER(gender) = 'unisex')`;
      } else if (catLower === 'for-women' || catLower === 'women') {
        sql += ` AND (LOWER(category_slug) = 'for-women' OR LOWER(gender) = 'women' OR LOWER(gender) = 'unisex')`;
      } else if (catLower === 'unisex') {
        sql += ` AND (LOWER(category_slug) = 'unisex' OR LOWER(gender) = 'unisex')`;
      } else if (['fall', 'summer', 'spring', 'winter'].includes(catLower)) {
        sql += ` AND (LOWER(season) LIKE $${paramIndex} OR LOWER(notes) LIKE $${paramIndex} OR LOWER(COALESCE(description, '')) LIKE $${paramIndex})`;
        params.push(`%${catLower}%`);
        paramIndex++;
      } else {
        sql += ` AND (LOWER(category_slug) = LOWER($${paramIndex}) OR LOWER(slug) LIKE $${paramIndex})`;
        params.push(catLower);
        paramIndex++;
      }
    }

    if (gender && typeof gender === 'string') {
      sql += ` AND LOWER(gender) = LOWER($${paramIndex++})`;
      params.push(gender);
    }

    if (is_best_seller === 'true') {
      sql += ` AND is_best_seller = true`;
    }

    if (is_sale === 'true') {
      sql += ` AND is_sale = true`;
    }

    if (search && typeof search === 'string') {
      sql += ` AND (LOWER(name) LIKE $${paramIndex} OR LOWER(COALESCE(notes, '')) LIKE $${paramIndex} OR LOWER(COALESCE(inspiration, '')) LIKE $${paramIndex})`;
      params.push(`%${search.toLowerCase()}%`);
      paramIndex++;
    }

    if (sort === 'price_asc') {
      sql += ` ORDER BY (sizes->0->>'price')::numeric ASC`;
    } else if (sort === 'price_desc') {
      sql += ` ORDER BY (sizes->0->>'price')::numeric DESC`;
    } else if (sort === 'rating') {
      sql += ` ORDER BY rating DESC, reviews_count DESC`;
    } else {
      sql += ` ORDER BY id ASC`;
    }

    const parsedLimit = parsePositiveInt(limit);
    const parsedOffset = Number(offset);
    if (parsedLimit) {
      sql += ` LIMIT $${paramIndex++}`;
      params.push(Math.min(parsedLimit, 200));
      if (Number.isInteger(parsedOffset) && parsedOffset > 0) {
        sql += ` OFFSET $${paramIndex++}`;
        params.push(parsedOffset);
      }
    }

    const result = await query(sql, params);
    const payload = {
      success: true,
      count: result.rows.length,
      data: result.rows.map((row) => normalizeProduct(row, listView)),
    };
    setCache(cacheKey, payload, 15000);
    res.setHeader('Cache-Control', 'no-cache');
    res.json(payload);
  } catch (error: any) {
    console.error('Error fetching products:', error);
    res.status(500).json({
      success: false,
      message: 'Failed to fetch products',
      error: error.message,
    });
  }
};

export const getProductBySlugOrId = async (req: Request, res: Response): Promise<void> => {
  try {
    const { identifier } = req.params;
    const cleanId = (identifier || '').trim();
    const cacheKey = `product:${cleanId.toLowerCase()}`;
    const cached = getCache(cacheKey);
    if (cached) {
      res.setHeader('Cache-Control', 'no-cache');
      res.json(cached);
      return;
    }

    let sql = `SELECT ${FULL_COLUMNS} FROM products WHERE LOWER(slug) = LOWER($1) OR LOWER(REPLACE(name, ' ', '-')) = LOWER($1)`;
    let params: any[] = [cleanId];

    if (/^\d+$/.test(cleanId)) {
      sql = `SELECT ${FULL_COLUMNS} FROM products WHERE id = $1 OR LOWER(slug) = LOWER($2)`;
      params = [parseInt(cleanId, 10), cleanId];
    }

    const productResult = await query(sql, params);

    if (productResult.rows.length === 0) {
      res.status(404).json({
        success: false,
        message: 'Product not found',
      });
      return;
    }

    const product = normalizeProduct(productResult.rows[0], 'full');

    const reviewsResult = await query(
      `SELECT id, product_id, author, rating, comment, verified, size_reviewed, created_at
       FROM reviews WHERE product_id = $1 ORDER BY created_at DESC`,
      [product.id]
    );

    product.reviews = reviewsResult.rows;

    const payload = {
      success: true,
      data: product,
    };
    setCache(cacheKey, payload, 15000);
    setCache(`product:${String(product.id)}`, payload, 15000);
    if (product.slug) setCache(`product:${String(product.slug).toLowerCase()}`, payload, 15000);
    res.setHeader('Cache-Control', 'no-cache');
    res.json(payload);
  } catch (error: any) {
    console.error('Error fetching product detail:', error);
    res.status(500).json({
      success: false,
      message: 'Failed to fetch product detail',
      error: error.message,
    });
  }
};

export const createProduct = async (req: Request, res: Response): Promise<void> => {
  try {
    const {
      name,
      slug,
      brand = 'THE PERFUME STORY',
      tagline,
      description,
      inspiration,
      category_slug = 'unisex',
      rating = 5.0,
      reviews_count = 0,
      is_best_seller = false,
      is_sale = false,
      sale_badge,
      gender,
      occasion,
      season,
      notes,
      stock_count = 15,
      main_image,
      hover_image,
      gallery = [],
      sizes = [],
    } = req.body;

    if (!name || !gender || !main_image) {
      res.status(400).json({
        success: false,
        message: 'Name, gender, and main_image are required',
      });
      return;
    }

    let finalSlug =
      slug ||
      name
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '');

    const existingSlug = await query('SELECT id FROM products WHERE slug = $1', [finalSlug]);
    if (existingSlug.rows.length > 0) {
      finalSlug = `${finalSlug}-${Date.now().toString().slice(-4)}`;
    }

    const storedMainImage = await persistIncomingImage(main_image);
    const storedHoverImage = await persistIncomingImage(hover_image || main_image);
    const storedGallery = await persistIncomingImages(gallery);

    const insertSql = `
      INSERT INTO products (
        name, slug, brand, tagline, description, inspiration, category_slug, rating, reviews_count,
        is_best_seller, is_sale, sale_badge, gender, occasion, season, notes, stock_count,
        main_image, hover_image, gallery, sizes
      ) VALUES (
        $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19, $20, $21
      ) RETURNING ${FULL_COLUMNS};
    `;

    const result = await query(insertSql, [
      name,
      finalSlug,
      brand,
      tagline,
      description,
      inspiration,
      category_slug,
      rating,
      reviews_count,
      toBooleanFlag(is_best_seller),
      toBooleanFlag(is_sale),
      toBooleanFlag(is_sale) ? sale_badge : null,
      gender,
      occasion,
      season,
      notes,
      stock_count,
      storedMainImage,
      storedHoverImage || storedMainImage,
      JSON.stringify(storedGallery),
      JSON.stringify(sanitizeSizesForSale(sizes, toBooleanFlag(is_sale))),
    ]);

    invalidateCatalogCache();

    res.status(201).json({
      success: true,
      message: 'Product created successfully',
      data: normalizeProduct(result.rows[0], 'full'),
    });
  } catch (error: any) {
    console.error('Error creating product:', error);
    res.status(500).json({
      success: false,
      message: 'Failed to create product',
      error: error.message,
    });
  }
};

export const updateProduct = async (req: Request, res: Response): Promise<void> => {
  try {
    const { id } = req.params;
    const updates = req.body;

    const fields: string[] = [];
    const values: any[] = [];
    let idx = 1;

    for (const [key, val] of Object.entries(updates)) {
      if (
        [
          'name',
          'brand',
          'tagline',
          'description',
          'inspiration',
          'category_slug',
          'rating',
          'reviews_count',
          'is_best_seller',
          'is_sale',
          'sale_badge',
          'gender',
          'occasion',
          'season',
          'notes',
          'stock_count',
          'main_image',
          'hover_image',
        ].includes(key)
      ) {
        fields.push(`${key} = $${idx++}`);
        const nextValue =
          key === 'main_image' || key === 'hover_image'
            ? await persistIncomingImage(val)
            : key === 'is_best_seller' || key === 'is_sale'
            ? toBooleanFlag(val)
            : key === 'sale_badge' &&
              ((updates.is_sale !== undefined && !toBooleanFlag(updates.is_sale)) || val === '' || val == null)
            ? null
            : val;
        values.push(nextValue);
      } else if (key === 'sizes') {
        fields.push(`${key} = $${idx++}`);
        const saleEnabled =
          updates.is_sale !== undefined ? toBooleanFlag(updates.is_sale) : true;
        values.push(JSON.stringify(sanitizeSizesForSale(val, saleEnabled)));
      } else if (key === 'gallery') {
        fields.push(`${key} = $${idx++}`);
        values.push(JSON.stringify(await persistIncomingImages(val)));
      }
    }

    if (fields.length === 0) {
      res.status(400).json({ success: false, message: 'No valid fields provided to update' });
      return;
    }

    fields.push(`updated_at = CURRENT_TIMESTAMP`);
    values.push(parseInt(id, 10));

    const sql = `UPDATE products SET ${fields.join(', ')} WHERE id = $${idx} RETURNING ${FULL_COLUMNS}`;
    const result = await query(sql, values);

    if (result.rows.length === 0) {
      res.status(404).json({ success: false, message: 'Product not found' });
      return;
    }

    invalidateCatalogCache();

    res.json({
      success: true,
      message: 'Product updated successfully',
      data: normalizeProduct(result.rows[0], 'full'),
    });
  } catch (error: any) {
    console.error('Error updating product:', error);
    res.status(500).json({ success: false, message: 'Failed to update product', error: error.message });
  }
};

export const deleteProduct = async (req: Request, res: Response): Promise<void> => {
  try {
    const { id } = req.params;
    const result = await query(`DELETE FROM products WHERE id = $1 RETURNING id`, [parseInt(id, 10)]);

    if (result.rows.length === 0) {
      res.status(404).json({ success: false, message: 'Product not found' });
      return;
    }

    invalidateCatalogCache();

    res.json({ success: true, message: 'Product deleted successfully', id });
  } catch (error: any) {
    console.error('Error deleting product:', error);
    res.status(500).json({ success: false, message: 'Failed to delete product', error: error.message });
  }
};

export const addReview = async (req: Request, res: Response): Promise<void> => {
  try {
    const { productId } = req.params;
    const { author, rating, comment, size_reviewed } = req.body;

    if (!author || !rating || !comment) {
      res.status(400).json({ success: false, message: 'Author, rating, and comment are required' });
      return;
    }

    const insertSql = `
      INSERT INTO reviews (product_id, author, rating, comment, verified, size_reviewed)
      VALUES ($1, $2, $3, $4, false, $5) RETURNING *;
    `;
    const result = await query(insertSql, [
      parseInt(productId, 10),
      author,
      rating,
      comment,
      size_reviewed || '55 ml',
    ]);

    await query(
      `UPDATE products
       SET reviews_count = (SELECT COUNT(*) FROM reviews WHERE product_id = $1),
           rating = (SELECT COALESCE(ROUND(AVG(rating)::numeric, 1), 5) FROM reviews WHERE product_id = $1)
       WHERE id = $1`,
      [parseInt(productId, 10)]
    );

    invalidateCatalogCache();

    res.status(201).json({
      success: true,
      message: 'Review added successfully',
      data: result.rows[0],
    });
  } catch (error: any) {
    console.error('Error adding review:', error);
    res.status(500).json({ success: false, message: 'Failed to add review', error: error.message });
  }
};
