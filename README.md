# 💊 Ayush & Ashish Medicine Distributors — Backend API

Complete backend for the medicine distribution management system.

---

## Tech Stack
- **Runtime**: Node.js
- **Framework**: Express.js
- **Database**: PostgreSQL
- **Auth**: JWT tokens
- **Hosting**: Railway.app

---

## Local Development

### 1. Install dependencies
```bash
npm install
```

### 2. Setup environment
```bash
cp .env.example .env
# Edit .env with your local PostgreSQL credentials
```

### 3. Initialize database
```bash
npm run db:init
```

### 4. Start server
```bash
npm run dev     # development (auto-reload)
npm start       # production
```

Server runs at: `http://localhost:3000`

---

## Deploy to Railway (Step-by-Step)

### Step 1: Create Railway account
Go to [railway.app](https://railway.app) → Sign up with GitHub

### Step 2: Upload code to GitHub
```bash
git init
git add .
git commit -m "Initial backend"
# Create repo on github.com, then:
git remote add origin https://github.com/YOUR_USERNAME/ayush-backend.git
git push -u origin main
```

### Step 3: Create Railway project
1. Go to railway.app → "New Project"
2. Click "Deploy from GitHub repo"
3. Select your `ayush-backend` repo

### Step 4: Add PostgreSQL database
1. In Railway project → "New Service" → "PostgreSQL"
2. Railway auto-creates the database

### Step 5: Set environment variables
In Railway → your backend service → "Variables", add:
```
JWT_SECRET=some_long_random_string_here_at_least_32_chars
ADMIN_EMAIL=admin@ayushashish.com
ADMIN_PASSWORD=YourStrongPassword123
NODE_ENV=production
```
`DATABASE_URL` is automatically set by Railway — don't add it manually.

### Step 6: Initialize the database
In Railway → your backend service → "Shell":
```bash
npm run db:init
```

### Step 7: Get your API URL
Railway gives you a URL like: `https://ayush-backend-production.up.railway.app`

---

## API Endpoints

### Auth
| Method | Endpoint | Description |
|--------|----------|-------------|
| POST | `/api/auth/login` | Login (returns JWT token) |
| GET | `/api/auth/me` | Get current user |
| GET | `/api/auth/users` | List all users (admin) |
| POST | `/api/auth/users` | Create user (admin) |

### Master Setup
| Method | Endpoint | Description |
|--------|----------|-------------|
| GET/PUT | `/api/master/company` | Company info |
| GET/POST | `/api/master/parties` | Customers & Suppliers |
| GET/POST | `/api/master/products` | Product master |
| GET/POST | `/api/master/categories` | Medicine categories |
| GET/POST | `/api/master/manufacturers` | Manufacturers |

### Purchase
| Method | Endpoint | Description |
|--------|----------|-------------|
| GET | `/api/purchases` | List purchases |
| POST | `/api/purchases` | New purchase (auto-updates stock + ledger) |
| GET | `/api/purchases/:id` | Purchase detail with items |
| GET | `/api/purchases/meta/next-bill-no` | Get next bill number |

### Sales
| Method | Endpoint | Description |
|--------|----------|-------------|
| GET | `/api/sales` | List sales |
| POST | `/api/sales` | New sale (validates stock/expiry, deducts stock) |
| GET | `/api/sales/:id` | Sale detail with items |
| GET | `/api/sales/meta/next-bill-no` | Get next bill number |
| GET | `/api/sales/stock/available/:product_id` | Available batches for a product |

### Inventory
| Method | Endpoint | Description |
|--------|----------|-------------|
| GET | `/api/stock` | Current stock |
| GET | `/api/stock/batches` | Batch-wise stock |
| GET | `/api/stock/expired` | Expired items |
| GET | `/api/stock/near-expiry?days=30` | Near-expiry (30/60/90 days) |

### Ledger
| Method | Endpoint | Description |
|--------|----------|-------------|
| GET | `/api/ledger` | Outstanding balances |
| GET | `/api/ledger/:party_id` | Party ledger with running balance |

### Payments & Receipts
| Method | Endpoint | Description |
|--------|----------|-------------|
| GET | `/api/payments` | List payments/receipts |
| POST | `/api/payments` | Record payment or receipt |

### Expenses
| Method | Endpoint | Description |
|--------|----------|-------------|
| GET | `/api/expenses` | List expenses |
| POST | `/api/expenses` | Add expense |
| GET | `/api/expenses/categories` | Expense categories |

### Reports & Dashboard
| Method | Endpoint | Description |
|--------|----------|-------------|
| GET | `/api/dashboard` | Dashboard summary |
| GET | `/api/vat?from=&to=` | VAT report |
| GET | `/api/profit-loss?from=&to=` | Profit & Loss |

---

## How to use the API (Example)

### Login
```bash
curl -X POST https://your-api.railway.app/api/auth/login \
  -H "Content-Type: application/json" \
  -d '{"email":"admin@ayushashish.com","password":"Admin@123"}'
```

### Use token in requests
```bash
curl https://your-api.railway.app/api/master/products \
  -H "Authorization: Bearer YOUR_TOKEN_HERE"
```

---

## Database Tables
- `users` — Admin and staff accounts
- `company` — Company info
- `parties` — Customers and suppliers
- `products` — Medicine product master
- `categories` — Medicine categories
- `manufacturers` — Drug manufacturers
- `stock` — Batch-wise inventory
- `purchases` + `purchase_items` — Purchase bills
- `sales` + `sale_items` — Sales invoices
- `ledger` — Auto-generated double-entry ledger
- `payments` — Payments and receipts
- `expenses` — Business expenses
- `expense_categories` — Expense types
- `activity_log` — User activity tracking
