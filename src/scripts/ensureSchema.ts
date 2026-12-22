import { query } from '../config/db.js';

const DEFAULT_HERO_IMAGES = [
  {
    slot: 1,
    desktop_image:
      'https://images.unsplash.com/photo-1592945403244-b3fbafd7f539?auto=format&fit=crop&w=2000&q=85',
    mobile_image: null as string | null,
  },
  {
    slot: 2,
    desktop_image:
      'https://images.unsplash.com/photo-1594035910387-fea47794261f?auto=format&fit=crop&w=2000&q=85',
    mobile_image: null as string | null,
  },
  {
    slot: 3,
    desktop_image:
      'https://images.unsplash.com/photo-1547887537-6158d64c35b3?auto=format&fit=crop&w=2000&q=85',
    mobile_image: null as string | null,
  },
];

const addColumnIfMissing = async (table: string, column: string, definition: string) => {
  await query(`
    DO $$
    BEGIN
      IF NOT EXISTS (
        SELECT 1
        FROM information_schema.columns
        WHERE table_schema = 'public'
          AND table_name = '${table}'
          AND column_name = '${column}'
      ) THEN
        ALTER TABLE ${table} ADD COLUMN ${column} ${definition};
      END IF;
    END $$;
  `);
};

export async function ensureSchema(): Promise<void> {
  await query(`
    CREATE TABLE IF NOT EXISTS categories (
      id SERIAL PRIMARY KEY,
      name VARCHAR(100) NOT NULL,
      slug VARCHAR(100) UNIQUE NOT NULL,
      description TEXT,
      display_order INT DEFAULT 0,
      is_nav_visible BOOLEAN DEFAULT true,
      created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
    );
  `);

  await query(`
    CREATE TABLE IF NOT EXISTS users (
      id SERIAL PRIMARY KEY,
      name VARCHAR(100) NOT NULL,
      email VARCHAR(255) UNIQUE NOT NULL,
      password VARCHAR(255) NOT NULL,
      role VARCHAR(50) NOT NULL DEFAULT 'buyer',
      google_id VARCHAR(255),
      created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
    );
  `);

  await query(`
    CREATE TABLE IF NOT EXISTS products (
      id SERIAL PRIMARY KEY,
      name VARCHAR(255) NOT NULL,
      slug VARCHAR(255) UNIQUE NOT NULL,
      brand VARCHAR(100) DEFAULT 'THE PERFUME STORY',
      tagline VARCHAR(255),
      description TEXT,
      inspiration VARCHAR(255),
      category_slug VARCHAR(100) DEFAULT 'unisex',
      rating DECIMAL(3,1) DEFAULT 5.0,
      reviews_count INT DEFAULT 0,
      is_best_seller BOOLEAN NOT NULL DEFAULT false,
      is_sale BOOLEAN DEFAULT false,
      sale_badge VARCHAR(50),
      gender VARCHAR(50) NOT NULL,
      occasion VARCHAR(255),
      season VARCHAR(255),
      notes VARCHAR(255),
      stock_count INT DEFAULT 15,
      main_image TEXT NOT NULL,
      hover_image TEXT,
      gallery JSONB DEFAULT '[]'::jsonb,
      sizes JSONB NOT NULL DEFAULT '[]'::jsonb,
      created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
      updated_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
    );
  `);

  await query(`
    CREATE TABLE IF NOT EXISTS reviews (
      id SERIAL PRIMARY KEY,
      product_id INT REFERENCES products(id) ON DELETE CASCADE,
      author VARCHAR(100) NOT NULL,
      rating INT NOT NULL CHECK (rating >= 1 AND rating <= 5),
      comment TEXT NOT NULL,
      verified BOOLEAN DEFAULT true,
      size_reviewed VARCHAR(50),
      created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
    );
  `);

  await query(`
    CREATE TABLE IF NOT EXISTS orders (
      id SERIAL PRIMARY KEY,
      order_number VARCHAR(50) UNIQUE NOT NULL,
      user_id INT REFERENCES users(id) ON DELETE SET NULL,
      customer_name VARCHAR(150) NOT NULL,
      customer_email VARCHAR(255) NOT NULL,
      customer_phone VARCHAR(50) NOT NULL,
      shipping_address TEXT NOT NULL,
      city VARCHAR(100) NOT NULL,
      postal_code VARCHAR(20),
      order_notes TEXT,
      payment_method VARCHAR(50) DEFAULT 'cod',
      subtotal NUMERIC(10, 2) NOT NULL,
      shipping_fee NUMERIC(10, 2) DEFAULT 0,
      total_amount NUMERIC(10, 2) NOT NULL,
      status VARCHAR(50) DEFAULT 'pending',
      items JSONB NOT NULL DEFAULT '[]'::jsonb,
      created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
      updated_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
    );
  `);

  await query(`CREATE INDEX IF NOT EXISTS idx_orders_user_id ON orders(user_id);`);
  await query(`CREATE INDEX IF NOT EXISTS idx_orders_order_number ON orders(order_number);`);
  await query(`CREATE INDEX IF NOT EXISTS idx_orders_status ON orders(status);`);
  await query(`CREATE INDEX IF NOT EXISTS idx_products_category_slug ON products(category_slug);`);
  await query(`CREATE INDEX IF NOT EXISTS idx_products_gender ON products(gender);`);
  await query(`CREATE INDEX IF NOT EXISTS idx_products_is_best_seller ON products(is_best_seller);`);
  await query(`CREATE INDEX IF NOT EXISTS idx_products_is_sale ON products(is_sale);`);
  await query(`CREATE INDEX IF NOT EXISTS idx_products_slug_lower ON products (LOWER(slug));`);
  await query(`CREATE INDEX IF NOT EXISTS idx_reviews_product_id ON reviews(product_id);`);

  await query(`
    CREATE TABLE IF NOT EXISTS otps (
      id SERIAL PRIMARY KEY,
      email VARCHAR(255) NOT NULL,
      code VARCHAR(10) NOT NULL,
      purpose VARCHAR(50) DEFAULT 'login',
      expires_at TIMESTAMP WITH TIME ZONE NOT NULL,
      created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
    );
  `);
  await query(`CREATE INDEX IF NOT EXISTS idx_otps_email ON otps(LOWER(email));`);

  await query(`
    CREATE TABLE IF NOT EXISTS hero_images (
      slot INTEGER PRIMARY KEY CHECK (slot BETWEEN 1 AND 3),
      desktop_image TEXT NOT NULL,
      mobile_image TEXT,
      updated_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
    );
  `);

  await addColumnIfMissing('users', 'google_id', 'VARCHAR(255)');
  await addColumnIfMissing('products', 'category_slug', `VARCHAR(100) DEFAULT 'unisex'`);
  await addColumnIfMissing('products', 'hover_image', 'TEXT');
  await addColumnIfMissing('products', 'gallery', `JSONB DEFAULT '[]'::jsonb`);
  await addColumnIfMissing('products', 'is_best_seller', 'BOOLEAN NOT NULL DEFAULT false');
  await addColumnIfMissing('hero_images', 'mobile_image', 'TEXT');

  await query(`
    ALTER TABLE products ALTER COLUMN is_best_seller SET DEFAULT false;
  `);

  await query(`
    CREATE UNIQUE INDEX IF NOT EXISTS idx_users_google_id
    ON users (google_id)
    WHERE google_id IS NOT NULL;
  `);

  await query(`
    CREATE TABLE IF NOT EXISTS oauth_states (
      state VARCHAR(64) PRIMARY KEY,
      redirect TEXT,
      expires_at TIMESTAMP WITH TIME ZONE NOT NULL
    );
  `);

  await query(`
    CREATE TABLE IF NOT EXISTS oauth_tickets (
      ticket VARCHAR(64) PRIMARY KEY,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      expires_at TIMESTAMP WITH TIME ZONE NOT NULL
    );
  `);

  for (const hero of DEFAULT_HERO_IMAGES) {
    await query(
      `
      INSERT INTO hero_images (slot, desktop_image, mobile_image)
      VALUES ($1, $2, $3)
      ON CONFLICT (slot) DO NOTHING;
      `,
      [hero.slot, hero.desktop_image, hero.mobile_image]
    );
  }
}

const isDirectRun = Boolean(process.argv[1]?.includes('ensureSchema'));

if (isDirectRun) {
  ensureSchema()
    .then(() => {
      console.log('Schema migration complete. Tables are created or updated.');
      process.exit(0);
    })
    .catch((err) => {
      console.error('Schema migration failed:', err);
      process.exit(1);
    });
}
