import dotenv from 'dotenv';
import { query, pool } from '../config/db.js';

dotenv.config();

async function audit() {
  const started = Date.now();

  const counts = await query(`
    SELECT
      COUNT(*)::int AS total,
      COUNT(*) FILTER (WHERE main_image LIKE 'data:%')::int AS main_data_urls,
      COUNT(*) FILTER (WHERE hover_image LIKE 'data:%')::int AS hover_data_urls,
      COUNT(*) FILTER (WHERE gallery::text LIKE '%data:%')::int AS gallery_data_urls,
      COALESCE(SUM(LENGTH(main_image)), 0)::bigint AS main_image_chars,
      COALESCE(SUM(LENGTH(COALESCE(hover_image, ''))), 0)::bigint AS hover_image_chars,
      COALESCE(SUM(LENGTH(COALESCE(gallery::text, ''))), 0)::bigint AS gallery_chars,
      COALESCE(AVG(LENGTH(main_image)), 0)::int AS avg_main_chars,
      COALESCE(MAX(LENGTH(main_image)), 0)::int AS max_main_chars
    FROM products
  `);

  const heroes = await query(`
    SELECT
      slot,
      LENGTH(desktop_image) AS desktop_chars,
      LENGTH(COALESCE(mobile_image, '')) AS mobile_chars,
      LEFT(desktop_image, 32) AS desktop_prefix
    FROM hero_images
    ORDER BY slot
  `);

  const indexes = await query(`
    SELECT indexname, indexdef
    FROM pg_indexes
    WHERE tablename IN ('products', 'reviews', 'orders', 'users')
    ORDER BY tablename, indexname
  `);

  console.log(JSON.stringify({
    queryMs: Date.now() - started,
    products: counts.rows[0],
    heroes: heroes.rows,
    indexes: indexes.rows,
  }, null, 2));
}

audit()
  .catch((err) => {
    console.error(err);
    process.exitCode = 1;
  })
  .finally(async () => {
    await pool.end();
  });
