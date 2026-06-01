const express = require('express');
const pool = require('../db/pool');
const { auth } = require('../middleware/auth');
const router = express.Router();

// ── INVENTORY / STOCK ─────────────────────────────────────────

// Current stock (all products with total qty)
router.get('/stock', auth, async (req, res) => {
  const { search, low_stock } = req.query;
  let query = `SELECT p.id, p.product_name, p.generic_name, p.unit, p.minimum_stock,
    p.sale_rate, p.vat_percent, c.name as category_name, m.name as manufacturer_name,
    COALESCE(STRING_AGG(DISTINCT s.batch_no, ', ' ORDER BY s.batch_no) FILTER (WHERE s.batch_no IS NOT NULL), '') as batches,
    COALESCE(STRING_AGG(DISTINCT s.purchase_rate::text, ', ' ORDER BY s.purchase_rate::text) FILTER (WHERE s.purchase_rate IS NOT NULL), '') as purchase_rates,
    COALESCE(SUM(s.quantity), 0) as total_stock,
    COALESCE(SUM(s.quantity * s.purchase_rate), 0) as stock_value
    FROM products p
    LEFT JOIN categories c ON p.category_id = c.id
    LEFT JOIN manufacturers m ON p.manufacturer_id = m.id
    LEFT JOIN stock s ON p.id = s.product_id AND s.quantity > 0
    WHERE p.is_active = true`;
  const params = [];
  if (search) { params.push(`%${search}%`); query += ` AND (p.product_name ILIKE $${params.length} OR p.generic_name ILIKE $${params.length})`; }
  query += ' GROUP BY p.id, c.name, m.name';
  if (low_stock === 'true') query += ' HAVING COALESCE(SUM(s.quantity), 0) <= p.minimum_stock';
  query += ' ORDER BY p.product_name';
  const result = await pool.query(query, params);
  res.json(result.rows);
});

// Batch-wise stock
router.get('/stock/batches', auth, async (req, res) => {
  const { product_id } = req.query;
  let query = `SELECT s.*, p.product_name, p.unit, p.vat_percent
    FROM stock s JOIN products p ON s.product_id = p.id WHERE s.quantity > 0`;
  const params = [];
  if (product_id) { params.push(product_id); query += ` AND s.product_id = $${params.length}`; }
  query += ' ORDER BY s.expiry_date ASC';
  const result = await pool.query(query, params);
  res.json(result.rows);
});

// Expired stock
router.get('/stock/expired', auth, async (req, res) => {
  const result = await pool.query(
    `SELECT s.*, p.product_name, p.unit FROM stock s JOIN products p ON s.product_id = p.id
     WHERE s.expiry_date < CURRENT_DATE AND s.quantity > 0
     ORDER BY s.expiry_date ASC`
  );
  res.json(result.rows);
});

// Near-expiry stock
router.get('/stock/near-expiry', auth, async (req, res) => {
  const days = parseInt(req.query.days || 90);
  const result = await pool.query(
    `SELECT s.*, p.product_name, p.unit,
     (s.expiry_date - CURRENT_DATE) as days_to_expiry
     FROM stock s JOIN products p ON s.product_id = p.id
     WHERE s.expiry_date >= CURRENT_DATE
     AND s.expiry_date <= CURRENT_DATE + $1 * INTERVAL '1 day'
     AND s.quantity > 0
     ORDER BY s.expiry_date ASC`,
    [days]
  );
  res.json(result.rows);
});

// ── LEDGER ────────────────────────────────────────────────────

// Party ledger
router.get('/ledger/:party_id', auth, async (req, res) => {
  const { from, to } = req.query;
  let query = `SELECT l.*, p.name as party_name FROM ledger l
    JOIN parties p ON l.party_id = p.id WHERE l.party_id = $1`;
  const params = [req.params.party_id];
  if (from) { params.push(from); query += ` AND l.transaction_date >= $${params.length}`; }
  if (to) { params.push(to); query += ` AND l.transaction_date <= $${params.length}`; }
  query += ' ORDER BY l.transaction_date ASC, l.id ASC';
  const result = await pool.query(query, params);

  // Calculate running balance
  let balance = 0;
  const rows = result.rows.map(row => {
    balance += row.debit - row.credit;
    return { ...row, running_balance: balance };
  });
  res.json(rows);
});

// Outstanding (all parties with balance)
router.get('/ledger', auth, async (req, res) => {
  const { type } = req.query;
  let query = `SELECT p.id, p.name, p.party_type, p.mobile,
    COALESCE(SUM(l.debit) - SUM(l.credit), 0) as balance
    FROM parties p LEFT JOIN ledger l ON p.id = l.party_id
    WHERE p.is_active = true`;
  if (type) query += ` AND (p.party_type = '${type}' OR p.party_type = 'both')`;
  query += ' GROUP BY p.id HAVING COALESCE(SUM(l.debit) - SUM(l.credit), 0) != 0 ORDER BY p.name';
  const result = await pool.query(query);
  res.json(result.rows);
});

// ── PAYMENTS & RECEIPTS ───────────────────────────────────────

router.get('/payments', auth, async (req, res) => {
  const { type, party_id, from, to } = req.query;
  let query = `SELECT pa.*, p.name as party_name FROM payments pa
    JOIN parties p ON pa.party_id = p.id WHERE 1=1`;
  const params = [];
  if (type) { params.push(type); query += ` AND pa.payment_type = $${params.length}`; }
  if (party_id) { params.push(party_id); query += ` AND pa.party_id = $${params.length}`; }
  if (from) { params.push(from); query += ` AND pa.payment_date >= $${params.length}`; }
  if (to) { params.push(to); query += ` AND pa.payment_date <= $${params.length}`; }
  query += ' ORDER BY pa.payment_date DESC, pa.id DESC';
  const result = await pool.query(query, params);
  res.json(result.rows);
});

router.post('/payments', auth, async (req, res) => {
  const { payment_type, party_id, payment_date, amount, payment_mode, reference_no, remarks } = req.body;
  if (!payment_type || !party_id || !amount) return res.status(400).json({ error: 'payment_type, party_id and amount required' });

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await client.query(
      `INSERT INTO payments (payment_type, party_id, payment_date, amount, payment_mode, reference_no, remarks, created_by)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING *`,
      [payment_type, party_id, payment_date || new Date(), amount, payment_mode, reference_no, remarks, req.user.id]
    );
    const payment = result.rows[0];

    // Update ledger
    const isReceipt = payment_type === 'receipt';
    await client.query(
      `INSERT INTO ledger (party_id, transaction_date, transaction_type, reference_id, debit, credit, narration)
       VALUES ($1,$2,$3,$4,$5,$6,$7)`,
      [party_id, payment_date || new Date(), payment_type, payment.id,
       isReceipt ? 0 : amount, isReceipt ? amount : 0,
       `${isReceipt ? 'Receipt' : 'Payment'}: ${remarks || ''}`]
    );

    await client.query('COMMIT');
    res.status(201).json(payment);
  } catch (err) {
    await client.query('ROLLBACK');
    res.status(500).json({ error: err.message });
  } finally {
    client.release();
  }
});

// ── EXPENSES ──────────────────────────────────────────────────

router.get('/expenses/categories', auth, async (req, res) => {
  const result = await pool.query('SELECT * FROM expense_categories ORDER BY name');
  res.json(result.rows);
});

router.get('/expenses', auth, async (req, res) => {
  const { from, to, category_id } = req.query;
  let query = `SELECT e.*, ec.name as category_name FROM expenses e
    JOIN expense_categories ec ON e.category_id = ec.id WHERE 1=1`;
  const params = [];
  if (from) { params.push(from); query += ` AND e.expense_date >= $${params.length}`; }
  if (to) { params.push(to); query += ` AND e.expense_date <= $${params.length}`; }
  if (category_id) { params.push(category_id); query += ` AND e.category_id = $${params.length}`; }
  query += ' ORDER BY e.expense_date DESC';
  const result = await pool.query(query, params);
  res.json(result.rows);
});

router.post('/expenses', auth, async (req, res) => {
  const { category_id, expense_date, amount, payment_mode, description } = req.body;
  if (!category_id || !amount) return res.status(400).json({ error: 'category_id and amount required' });
  const result = await pool.query(
    `INSERT INTO expenses (category_id, expense_date, amount, payment_mode, description, created_by)
     VALUES ($1,$2,$3,$4,$5,$6) RETURNING *`,
    [category_id, expense_date || new Date(), amount, payment_mode || 'cash', description, req.user.id]
  );
  res.status(201).json(result.rows[0]);
});

// ── VAT REPORTS ───────────────────────────────────────────────

router.get('/vat', auth, async (req, res) => {
  const { from, to } = req.query;
  const params = [from || '2024-01-01', to || new Date().toISOString().split('T')[0]];

  const purchaseVat = await pool.query(
    `SELECT COUNT(*) as bills, SUM(subtotal) as taxable_amount, SUM(vat_amount) as vat_amount, SUM(total_amount) as total
     FROM purchases WHERE purchase_date BETWEEN $1 AND $2`, params
  );
  const salesVat = await pool.query(
    `SELECT COUNT(*) as bills, SUM(subtotal) as taxable_amount, SUM(vat_amount) as vat_amount, SUM(total_amount) as total
     FROM sales WHERE sale_date BETWEEN $1 AND $2`, params
  );

  res.json({
    period: { from: params[0], to: params[1] },
    purchase_vat: purchaseVat.rows[0],
    sales_vat: salesVat.rows[0],
    net_vat_payable: (salesVat.rows[0].vat_amount || 0) - (purchaseVat.rows[0].vat_amount || 0)
  });
});

// ── DASHBOARD ─────────────────────────────────────────────────

router.get('/dashboard', auth, async (req, res) => {
  const today = new Date().toISOString().split('T')[0];
  const [todaySales, todayPurchases, stockValue, receivable, payable, monthExpense, expiryAlerts, lowStock] = await Promise.all([
    pool.query(`SELECT COALESCE(SUM(total_amount),0) as total, COUNT(*) as count FROM sales WHERE sale_date = $1`, [today]),
    pool.query(`SELECT COALESCE(SUM(total_amount),0) as total, COUNT(*) as count FROM purchases WHERE purchase_date = $1`, [today]),
    pool.query(`SELECT COALESCE(SUM(s.quantity * s.purchase_rate), 0) as value FROM stock s WHERE s.quantity > 0`),
    pool.query(`SELECT COALESCE(SUM(balance), 0) as total FROM (
      SELECT SUM(l.debit) - SUM(l.credit) as balance
      FROM ledger l JOIN parties p ON l.party_id = p.id
      WHERE p.party_type IN ('customer','both')
      GROUP BY p.id
      HAVING SUM(l.debit) - SUM(l.credit) > 0
    ) balances`),
    pool.query(`SELECT COALESCE(SUM(balance), 0) as total FROM (
      SELECT SUM(l.debit) - SUM(l.credit) as balance
      FROM ledger l JOIN parties p ON l.party_id = p.id
      WHERE p.party_type IN ('supplier','both')
      GROUP BY p.id
      HAVING SUM(l.debit) - SUM(l.credit) > 0
    ) balances`),
    pool.query(`SELECT COALESCE(SUM(amount),0) as total FROM expenses WHERE DATE_TRUNC('month', expense_date) = DATE_TRUNC('month', CURRENT_DATE)`),
    pool.query(`SELECT COUNT(*) as count FROM stock WHERE expiry_date <= CURRENT_DATE + 30 AND expiry_date >= CURRENT_DATE AND quantity > 0`),
    pool.query(`SELECT COUNT(*) as count FROM products p WHERE p.is_active = true AND p.minimum_stock > 0 AND (SELECT COALESCE(SUM(quantity),0) FROM stock s WHERE s.product_id = p.id) <= p.minimum_stock`),
  ]);

  res.json({
    today_sales: todaySales.rows[0],
    today_purchases: todayPurchases.rows[0],
    stock_value: stockValue.rows[0].value,
    receivable: receivable.rows[0].total,
    payable: payable.rows[0].total,
    month_expense: monthExpense.rows[0].total,
    expiry_alerts_30days: expiryAlerts.rows[0].count,
    low_stock_count: lowStock.rows[0].count,
  });
});

// ── PROFIT & LOSS ─────────────────────────────────────────────

router.get('/profit-loss', auth, async (req, res) => {
  const from = req.query.from || new Date(new Date().getFullYear(), 0, 1).toISOString().split('T')[0];
  const to = req.query.to || new Date().toISOString().split('T')[0];

  const sales = await pool.query(
    `SELECT SUM(si.quantity * si.sale_rate) as revenue,
     SUM(si.quantity * st.purchase_rate) as cost_of_goods
     FROM sale_items si
     JOIN sales s ON si.sale_id = s.id
     JOIN stock st ON si.stock_id = st.id
     WHERE s.sale_date BETWEEN $1 AND $2`, [from, to]
  );
  const expenses = await pool.query(
    `SELECT SUM(amount) as total FROM expenses WHERE expense_date BETWEEN $1 AND $2`, [from, to]
  );

  const revenue = parseFloat(sales.rows[0].revenue || 0);
  const cogs = parseFloat(sales.rows[0].cost_of_goods || 0);
  const gross_profit = revenue - cogs;
  const total_expenses = parseFloat(expenses.rows[0].total || 0);
  const net_profit = gross_profit - total_expenses;

  res.json({ period: { from, to }, revenue, cogs, gross_profit, total_expenses, net_profit });
});

module.exports = router;
