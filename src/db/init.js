const fs = require('fs');
const path = require('path');
const bcrypt = require('bcryptjs');
const pool = require('./pool');
require('dotenv').config();

async function initDatabase() {
  const client = await pool.connect();
  try {
    console.log('🔄 Initializing database...');

    // Run schema
    const schema = fs.readFileSync(path.join(__dirname, 'schema.sql'), 'utf8');
    await client.query(schema);
    console.log('✅ Schema created');

    // Create default admin user
    const adminEmail = process.env.ADMIN_EMAIL || 'admin@ayushashish.com';
    const adminPassword = process.env.ADMIN_PASSWORD || 'Admin@123';
    const hash = await bcrypt.hash(adminPassword, 10);

    await client.query(`
      INSERT INTO users (name, email, password, role)
      VALUES ($1, $2, $3, 'admin')
      ON CONFLICT (email) DO NOTHING
    `, ['Administrator', adminEmail, hash]);
    console.log(`✅ Admin user ready: ${adminEmail}`);

    // Insert default company
    const existing = await client.query('SELECT id FROM company LIMIT 1');
    if (existing.rows.length === 0) {
      await client.query(`
        INSERT INTO company (name, address, city, phone)
        VALUES ('Ayush & Ashish Medicine Distributors', 'Nepalgunj', 'Banke', '')
      `);
      console.log('✅ Default company created');
    }

    console.log('\n🎉 Database initialized successfully!');
  } catch (err) {
    console.error('❌ Error initializing database:', err.message);
    throw err;
  } finally {
    client.release();
    await pool.end();
  }
}

initDatabase();
