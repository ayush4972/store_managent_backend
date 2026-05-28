const pool = require('./pool');
require('dotenv').config();

async function migrateOpeningBalances() {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await client.query(`
      INSERT INTO ledger (party_id, transaction_date, transaction_type, debit, credit, narration)
      SELECT
        p.id,
        CURRENT_DATE,
        'opening_balance',
        p.opening_balance,
        0,
        'Opening balance: ' || p.name
      FROM parties p
      WHERE COALESCE(p.opening_balance, 0) > 0
        AND NOT EXISTS (
          SELECT 1
          FROM ledger l
          WHERE l.party_id = p.id
            AND l.transaction_type = 'opening_balance'
        )
      RETURNING id
    `);
    await client.query('COMMIT');
    console.log(`✅ Opening balance migration complete. Inserted ${result.rowCount} ledger row(s).`);
  } catch (err) {
    await client.query('ROLLBACK');
    console.error('❌ Opening balance migration failed:', err.message);
    throw err;
  } finally {
    client.release();
    await pool.end();
  }
}

migrateOpeningBalances().catch(() => process.exit(1));
