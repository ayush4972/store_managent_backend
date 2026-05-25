-- ============================================================
-- AYUSH & ASHISH MEDICINE DISTRIBUTORS
-- Complete Database Schema
-- ============================================================

-- Enable UUID extension
CREATE EXTENSION IF NOT EXISTS "uuid-ossp";

-- ============================================================
-- 1. USERS / SECURITY
-- ============================================================
CREATE TABLE IF NOT EXISTS users (
  id SERIAL PRIMARY KEY,
  name VARCHAR(100) NOT NULL,
  email VARCHAR(100) UNIQUE NOT NULL,
  password VARCHAR(255) NOT NULL,
  role VARCHAR(20) NOT NULL DEFAULT 'staff' CHECK (role IN ('admin', 'staff')),
  is_active BOOLEAN DEFAULT true,
  created_at TIMESTAMP DEFAULT NOW(),
  updated_at TIMESTAMP DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS activity_log (
  id SERIAL PRIMARY KEY,
  user_id INTEGER REFERENCES users(id),
  action VARCHAR(100) NOT NULL,
  module VARCHAR(50),
  description TEXT,
  ip_address VARCHAR(50),
  created_at TIMESTAMP DEFAULT NOW()
);

-- ============================================================
-- 2. COMPANY SETUP
-- ============================================================
CREATE TABLE IF NOT EXISTS company (
  id SERIAL PRIMARY KEY,
  name VARCHAR(200) NOT NULL,
  pan_vat VARCHAR(50),
  address TEXT,
  city VARCHAR(100),
  phone VARCHAR(50),
  email VARCHAR(100),
  logo_url TEXT,
  fiscal_year_start DATE,
  updated_at TIMESTAMP DEFAULT NOW()
);

-- ============================================================
-- 3. PARTY MASTER (Customers & Suppliers)
-- ============================================================
CREATE TABLE IF NOT EXISTS parties (
  id SERIAL PRIMARY KEY,
  party_type VARCHAR(20) NOT NULL CHECK (party_type IN ('customer', 'supplier', 'both')),
  name VARCHAR(200) NOT NULL,
  address TEXT,
  city VARCHAR(100),
  mobile VARCHAR(20),
  email VARCHAR(100),
  pan_vat VARCHAR(50),
  credit_days INTEGER DEFAULT 0,
  credit_limit NUMERIC(12,2) DEFAULT 0,
  opening_balance NUMERIC(12,2) DEFAULT 0,
  opening_balance_type VARCHAR(10) DEFAULT 'debit' CHECK (opening_balance_type IN ('debit', 'credit')),
  is_active BOOLEAN DEFAULT true,
  created_at TIMESTAMP DEFAULT NOW(),
  updated_at TIMESTAMP DEFAULT NOW()
);

-- ============================================================
-- 4. PRODUCT MASTER
-- ============================================================
CREATE TABLE IF NOT EXISTS categories (
  id SERIAL PRIMARY KEY,
  name VARCHAR(100) NOT NULL UNIQUE,
  description TEXT,
  created_at TIMESTAMP DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS manufacturers (
  id SERIAL PRIMARY KEY,
  name VARCHAR(200) NOT NULL UNIQUE,
  country VARCHAR(100),
  created_at TIMESTAMP DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS products (
  id SERIAL PRIMARY KEY,
  product_name VARCHAR(200) NOT NULL,
  generic_name VARCHAR(200),
  manufacturer_id INTEGER REFERENCES manufacturers(id),
  category_id INTEGER REFERENCES categories(id),
  unit VARCHAR(20) NOT NULL CHECK (unit IN ('Box', 'Strip', 'Pcs', 'Bottle', 'Vial', 'Tube', 'Sachet')),
  purchase_rate NUMERIC(10,2) NOT NULL DEFAULT 0,
  sale_rate NUMERIC(10,2) NOT NULL DEFAULT 0,
  mrp NUMERIC(10,2) DEFAULT 0,
  vat_percent NUMERIC(5,2) DEFAULT 0,
  minimum_stock INTEGER DEFAULT 0,
  barcode VARCHAR(100),
  hsn_code VARCHAR(20),
  is_active BOOLEAN DEFAULT true,
  created_at TIMESTAMP DEFAULT NOW(),
  updated_at TIMESTAMP DEFAULT NOW()
);

-- ============================================================
-- 5. STOCK / INVENTORY (Batch-wise)
-- ============================================================
CREATE TABLE IF NOT EXISTS stock (
  id SERIAL PRIMARY KEY,
  product_id INTEGER REFERENCES products(id) NOT NULL,
  batch_no VARCHAR(50) NOT NULL,
  mfg_date DATE,
  expiry_date DATE NOT NULL,
  purchase_rate NUMERIC(10,2) NOT NULL,
  sale_rate NUMERIC(10,2) NOT NULL,
  mrp NUMERIC(10,2),
  quantity INTEGER NOT NULL DEFAULT 0,
  reserved_qty INTEGER DEFAULT 0,
  created_at TIMESTAMP DEFAULT NOW(),
  updated_at TIMESTAMP DEFAULT NOW(),
  UNIQUE(product_id, batch_no)
);

-- ============================================================
-- 6. PURCHASE MODULE
-- ============================================================
CREATE TABLE IF NOT EXISTS purchases (
  id SERIAL PRIMARY KEY,
  bill_no VARCHAR(50) UNIQUE NOT NULL,
  supplier_id INTEGER REFERENCES parties(id) NOT NULL,
  purchase_date DATE NOT NULL DEFAULT CURRENT_DATE,
  subtotal NUMERIC(12,2) NOT NULL DEFAULT 0,
  discount_amount NUMERIC(12,2) DEFAULT 0,
  vat_amount NUMERIC(12,2) DEFAULT 0,
  total_amount NUMERIC(12,2) NOT NULL DEFAULT 0,
  paid_amount NUMERIC(12,2) DEFAULT 0,
  payment_mode VARCHAR(20) DEFAULT 'credit' CHECK (payment_mode IN ('cash', 'bank', 'credit')),
  notes TEXT,
  created_by INTEGER REFERENCES users(id),
  created_at TIMESTAMP DEFAULT NOW(),
  updated_at TIMESTAMP DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS purchase_items (
  id SERIAL PRIMARY KEY,
  purchase_id INTEGER REFERENCES purchases(id) ON DELETE CASCADE NOT NULL,
  product_id INTEGER REFERENCES products(id) NOT NULL,
  batch_no VARCHAR(50) NOT NULL,
  mfg_date DATE,
  expiry_date DATE NOT NULL,
  quantity INTEGER NOT NULL,
  free_qty INTEGER DEFAULT 0,
  purchase_rate NUMERIC(10,2) NOT NULL,
  sale_rate NUMERIC(10,2) NOT NULL,
  mrp NUMERIC(10,2),
  vat_percent NUMERIC(5,2) DEFAULT 0,
  vat_amount NUMERIC(10,2) DEFAULT 0,
  discount_percent NUMERIC(5,2) DEFAULT 0,
  discount_amount NUMERIC(10,2) DEFAULT 0,
  total_amount NUMERIC(12,2) NOT NULL
);

-- ============================================================
-- 7. SALES MODULE
-- ============================================================
CREATE TABLE IF NOT EXISTS sales (
  id SERIAL PRIMARY KEY,
  bill_no VARCHAR(50) UNIQUE NOT NULL,
  customer_id INTEGER REFERENCES parties(id),
  customer_name VARCHAR(200),  -- for walk-in customers without party record
  sale_date DATE NOT NULL DEFAULT CURRENT_DATE,
  subtotal NUMERIC(12,2) NOT NULL DEFAULT 0,
  discount_amount NUMERIC(12,2) DEFAULT 0,
  vat_amount NUMERIC(12,2) DEFAULT 0,
  total_amount NUMERIC(12,2) NOT NULL DEFAULT 0,
  paid_amount NUMERIC(12,2) DEFAULT 0,
  payment_mode VARCHAR(20) DEFAULT 'cash' CHECK (payment_mode IN ('cash', 'bank', 'credit')),
  bill_type VARCHAR(20) DEFAULT 'tax_invoice' CHECK (bill_type IN ('tax_invoice', 'delivery_challan')),
  notes TEXT,
  created_by INTEGER REFERENCES users(id),
  created_at TIMESTAMP DEFAULT NOW(),
  updated_at TIMESTAMP DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS sale_items (
  id SERIAL PRIMARY KEY,
  sale_id INTEGER REFERENCES sales(id) ON DELETE CASCADE NOT NULL,
  product_id INTEGER REFERENCES products(id) NOT NULL,
  stock_id INTEGER REFERENCES stock(id) NOT NULL,
  batch_no VARCHAR(50) NOT NULL,
  expiry_date DATE NOT NULL,
  quantity INTEGER NOT NULL,
  sale_rate NUMERIC(10,2) NOT NULL,
  mrp NUMERIC(10,2),
  vat_percent NUMERIC(5,2) DEFAULT 0,
  vat_amount NUMERIC(10,2) DEFAULT 0,
  discount_percent NUMERIC(5,2) DEFAULT 0,
  discount_amount NUMERIC(10,2) DEFAULT 0,
  total_amount NUMERIC(12,2) NOT NULL
);

-- ============================================================
-- 8. LEDGER (Auto-generated from purchases, sales, payments)
-- ============================================================
CREATE TABLE IF NOT EXISTS ledger (
  id SERIAL PRIMARY KEY,
  party_id INTEGER REFERENCES parties(id) NOT NULL,
  transaction_date DATE NOT NULL DEFAULT CURRENT_DATE,
  transaction_type VARCHAR(30) NOT NULL CHECK (transaction_type IN (
    'purchase', 'sale', 'payment', 'receipt', 'opening_balance', 'adjustment'
  )),
  reference_id INTEGER,        -- purchase_id or sale_id or payment_id
  reference_no VARCHAR(50),    -- bill number
  debit NUMERIC(12,2) DEFAULT 0,
  credit NUMERIC(12,2) DEFAULT 0,
  balance NUMERIC(12,2) DEFAULT 0,
  narration TEXT,
  created_at TIMESTAMP DEFAULT NOW()
);

-- ============================================================
-- 9. PAYMENTS & RECEIPTS
-- ============================================================
CREATE TABLE IF NOT EXISTS payments (
  id SERIAL PRIMARY KEY,
  payment_type VARCHAR(10) NOT NULL CHECK (payment_type IN ('payment', 'receipt')),
  party_id INTEGER REFERENCES parties(id) NOT NULL,
  payment_date DATE NOT NULL DEFAULT CURRENT_DATE,
  amount NUMERIC(12,2) NOT NULL,
  payment_mode VARCHAR(20) NOT NULL CHECK (payment_mode IN ('cash', 'bank', 'cheque', 'online')),
  reference_no VARCHAR(100),   -- cheque no / transaction id
  remarks TEXT,
  created_by INTEGER REFERENCES users(id),
  created_at TIMESTAMP DEFAULT NOW()
);

-- ============================================================
-- 10. EXPENSES MODULE
-- ============================================================
CREATE TABLE IF NOT EXISTS expense_categories (
  id SERIAL PRIMARY KEY,
  name VARCHAR(100) NOT NULL UNIQUE,
  description TEXT
);

CREATE TABLE IF NOT EXISTS expenses (
  id SERIAL PRIMARY KEY,
  category_id INTEGER REFERENCES expense_categories(id) NOT NULL,
  expense_date DATE NOT NULL DEFAULT CURRENT_DATE,
  amount NUMERIC(12,2) NOT NULL,
  payment_mode VARCHAR(20) DEFAULT 'cash' CHECK (payment_mode IN ('cash', 'bank')),
  description TEXT,
  created_by INTEGER REFERENCES users(id),
  created_at TIMESTAMP DEFAULT NOW()
);

-- ============================================================
-- 11. INDEXES FOR PERFORMANCE
-- ============================================================
CREATE INDEX IF NOT EXISTS idx_stock_product ON stock(product_id);
CREATE INDEX IF NOT EXISTS idx_stock_expiry ON stock(expiry_date);
CREATE INDEX IF NOT EXISTS idx_purchases_supplier ON purchases(supplier_id);
CREATE INDEX IF NOT EXISTS idx_purchases_date ON purchases(purchase_date);
CREATE INDEX IF NOT EXISTS idx_sales_customer ON sales(customer_id);
CREATE INDEX IF NOT EXISTS idx_sales_date ON sales(sale_date);
CREATE INDEX IF NOT EXISTS idx_ledger_party ON ledger(party_id);
CREATE INDEX IF NOT EXISTS idx_ledger_date ON ledger(transaction_date);
CREATE INDEX IF NOT EXISTS idx_expenses_date ON expenses(expense_date);

-- ============================================================
-- 12. SEED: DEFAULT DATA
-- ============================================================

-- Default expense categories
INSERT INTO expense_categories (name) VALUES
  ('Staff Salary'),
  ('House Rent'),
  ('Electricity'),
  ('Transport'),
  ('Internet'),
  ('Office Expense'),
  ('Miscellaneous')
ON CONFLICT (name) DO NOTHING;

-- Default medicine categories
INSERT INTO categories (name) VALUES
  ('Antibiotics'),
  ('Analgesics'),
  ('Antacids'),
  ('Vitamins & Supplements'),
  ('Antidiabetic'),
  ('Antihypertensive'),
  ('Antifungal'),
  ('Antihistamine'),
  ('Cardiovascular'),
  ('Dermatology'),
  ('Eye & Ear Drops'),
  ('Gastrointestinal'),
  ('Respiratory'),
  ('Surgical Items'),
  ('Syrup'),
  ('Injection'),
  ('Other')
ON CONFLICT (name) DO NOTHING;
