const express = require('express');
const cors = require('cors');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const db = require('./db');

const app = express();
const PORT = process.env.PORT || 5000;
const JWT_SECRET = process.env.JWT_SECRET || 'local-development-only-secret';
const frontendUrl = process.env.FRONTEND_URL;

app.use(cors({
  origin: frontendUrl || true,
  credentials: true
}));
app.use(express.json());

// Health Check Endpoint
app.get('/api/health', (req, res) => {
  res.json({ status: 'ok', message: 'Grand Horizon SQLite Database API Server Running' });
});

// =========================================================================
// 1. AUTHENTICATION & REGISTRATION ENDPOINTS
// =========================================================================

// POST /api/auth/register
app.post('/api/auth/register', (req, res) => {
  try {
    const { name, email, password, phone, unit, role } = req.body;

    if (!name || !email || !password || !unit) {
      return res.status(400).json({ error: 'Name, email, password, and unit are required fields.' });
    }

    const existingUser = db.prepare('SELECT id FROM users WHERE email = ?').get(email.toLowerCase().trim());
    if (existingUser) {
      return res.status(400).json({ error: 'An account with this email address already exists.' });
    }

    const passwordHash = bcrypt.hashSync(password, 10);
    const userRole = role === 'Admin' ? 'Admin' : 'Resident';

    const insertUser = db.prepare(`
      INSERT INTO users (name, email, password, phone, unit, role)
      VALUES (?, ?, ?, ?, ?, ?)
    `);

    const result = insertUser.run(
      name.trim(),
      email.toLowerCase().trim(),
      passwordHash,
      phone || '+91 98290 00000',
      unit.trim(),
      userRole
    );

    const newUserId = result.lastInsertRowid;

    // Create Initial Maintenance Bill for the New Resident
    const breakdownStandard = JSON.stringify([
      { item: 'Flat Maintenance Charge', amount: 2400 },
      { item: 'Water & Sewerage Usage', amount: 450 },
      { item: 'Clubhouse & Amenities Fee', amount: 350 },
      { item: 'Sinking & Reserve Fund', amount: 300 }
    ]);

    db.prepare(`
      INSERT INTO maintenance_bills (user_id, unit, month, due_date, total_amount, breakdown_json, status, delay_days, fine_amount)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(newUserId, unit.trim(), 'September 2026', '2026-09-10', 3500, breakdownStandard, 'PENDING', 0, 0);

    const userProfile = {
      id: newUserId,
      name: name.trim(),
      email: email.toLowerCase().trim(),
      phone: phone || '+91 98290 00000',
      unit: unit.trim(),
      role: userRole
    };

    const token = jwt.sign({ userId: newUserId, role: userRole }, JWT_SECRET, { expiresIn: '7d' });
    res.cookie('society_token', token, {
      httpOnly: true,
      secure: process.env.NODE_ENV === 'production',
      sameSite: process.env.NODE_ENV === 'production' ? 'none' : 'lax',
      maxAge: 7 * 24 * 60 * 60 * 1000,
      path: '/'
    });

    res.status(201).json({
      message: 'Registration successful! Resident account created in SQLite database.',
      user: userProfile
    });
  } catch (err) {
    console.error('Registration Error:', err);
    res.status(500).json({ error: 'Server error creating user in SQLite database.' });
  }
});

// POST /api/auth/login
app.post('/api/auth/login', (req, res) => {
  try {
    const { email, password } = req.body;

    if (!email || !password) {
      return res.status(400).json({ error: 'Please enter both email and password.' });
    }

    const user = db.prepare('SELECT * FROM users WHERE email = ?').get(email.toLowerCase().trim());
    if (!user) {
      return res.status(401).json({ error: 'Invalid email address or password.' });
    }

    const isMatch = bcrypt.compareSync(password, user.password);
    if (!isMatch) {
      return res.status(401).json({ error: 'Invalid email address or password.' });
    }

    const userProfile = {
      id: user.id,
      name: user.name,
      email: user.email,
      phone: user.phone,
      unit: user.unit,
      role: user.role
    };

    const token = jwt.sign({ userId: user.id, role: user.role }, JWT_SECRET, { expiresIn: '7d' });
    res.cookie('society_token', token, {
      httpOnly: true,
      secure: process.env.NODE_ENV === 'production',
      sameSite: process.env.NODE_ENV === 'production' ? 'none' : 'lax',
      maxAge: 7 * 24 * 60 * 60 * 1000,
      path: '/'
    });

    res.json({
      message: 'Login successful!',
      user: userProfile
    });
  } catch (err) {
    console.error('Login Error:', err);
    res.status(500).json({ error: 'Server authentication error.' });
  }
});

// =========================================================================
// 2. MAINTENANCE BILLING & USER SPECIFIC DUES API
// =========================================================================

// GET /api/maintenance/my-bill?userId=X
app.get('/api/maintenance/my-bill', (req, res) => {
  try {
    const userId = req.query.userId;
    if (!userId) {
      return res.status(400).json({ error: 'User ID required' });
    }

    let bill = db.prepare('SELECT * FROM maintenance_bills WHERE user_id = ? ORDER BY id DESC LIMIT 1').get(userId);

    if (!bill) {
      const user = db.prepare('SELECT * FROM users WHERE id = ?').get(userId);
      const unitStr = user ? user.unit : 'Block B - 402';
      const breakdownStandard = JSON.stringify([
        { item: 'Flat Maintenance Charge', amount: 2400 },
        { item: 'Water & Sewerage Usage', amount: 450 },
        { item: 'Clubhouse & Amenities Fee', amount: 350 },
        { item: 'Sinking & Reserve Fund', amount: 300 }
      ]);

      db.prepare(`
        INSERT INTO maintenance_bills (user_id, unit, month, due_date, total_amount, breakdown_json, status, delay_days, fine_amount)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(userId, unitStr, 'September 2026', '2026-09-10', 3500, breakdownStandard, 'PENDING', 0, 0);

      bill = db.prepare('SELECT * FROM maintenance_bills WHERE user_id = ? ORDER BY id DESC LIMIT 1').get(userId);
    }

    const payments = db.prepare('SELECT * FROM payment_transactions WHERE user_id = ? ORDER BY date DESC').all(userId);

    const rawBreakdown = JSON.parse(bill.breakdown_json || '[]');
    let breakdownList = [...rawBreakdown];
    let computedStatus = bill.status;
    let computedDelayDays = bill.delay_days || 0;
    let computedFineAmount = bill.fine_amount || 0;
    let computedTotalAmount = bill.total_amount;

    // Dynamic due days calculation if bill is unpaid
    if (bill.status !== 'PAID' && bill.due_date) {
      const today = new Date();
      const dueParts = bill.due_date.split('-'); // YYYY-MM-DD
      const dueDate = new Date(parseInt(dueParts[0]), parseInt(dueParts[1]) - 1, parseInt(dueParts[2]));
      
      const todayMidnight = new Date(today.getFullYear(), today.getMonth(), today.getDate());
      const dueMidnight = new Date(dueDate.getFullYear(), dueDate.getMonth(), dueDate.getDate());
      
      const diffMs = todayMidnight.getTime() - dueMidnight.getTime();
      const calcDays = Math.floor(diffMs / (1000 * 60 * 60 * 24));

      if (calcDays > 0) {
        computedStatus = 'DELAYED';
        computedDelayDays = calcDays;
        computedFineAmount = bill.fine_amount > 0 ? bill.fine_amount : 350;

        // Base breakdown without fine
        const baseItems = rawBreakdown.filter(i => 
          !i.item.toLowerCase().includes('late') && 
          !i.item.toLowerCase().includes('penalty') && 
          !i.item.toLowerCase().includes('fine')
        );
        const baseSum = baseItems.reduce((acc, curr) => acc + (curr.amount || 0), 0);
        computedTotalAmount = baseSum + computedFineAmount;

        breakdownList = [
          ...baseItems,
          { item: 'Late Payment Penalty (Overdue Fee)', amount: computedFineAmount }
        ];
      } else {
        computedStatus = 'PENDING';
        computedDelayDays = 0;
        computedFineAmount = 0;
        
        const baseItems = rawBreakdown.filter(i => 
          !i.item.toLowerCase().includes('late') && 
          !i.item.toLowerCase().includes('penalty') && 
          !i.item.toLowerCase().includes('fine')
        );
        breakdownList = baseItems;
        computedTotalAmount = baseItems.reduce((acc, curr) => acc + (curr.amount || 0), 0);
      }
    }

    res.json({
      currentBill: {
        id: bill.id,
        month: bill.month,
        dueDate: bill.due_date,
        unit: bill.unit,
        status: computedStatus, // 'PAID' | 'PENDING' | 'DELAYED'
        breakdown: breakdownList,
        totalAmount: computedTotalAmount,
        paidAt: bill.paid_at,
        method: bill.method,
        receiptNo: bill.receipt_no,
        receiptStatus: bill.receipt_status || 'PENDING_APPROVAL',
        delayDays: computedDelayDays,
        fineAmount: computedFineAmount
      },
      payments
    });
  } catch (err) {
    console.error('Fetch Bill Error:', err);
    res.status(500).json({ error: 'Failed to fetch user maintenance bill' });
  }
});

// POST /api/maintenance/pay
app.post('/api/maintenance/pay', (req, res) => {
  try {
    const { userId, method, txnRecord } = req.body;

    if (!userId || !txnRecord) {
      return res.status(400).json({ error: 'Missing payment details' });
    }

    const receiptStatus = 'PENDING_APPROVAL';

    // Update maintenance bill status to PAID with receipt_status = 'PENDING_APPROVAL'
    db.prepare(`
      UPDATE maintenance_bills
      SET status = 'PAID', paid_at = ?, method = ?, receipt_no = ?, receipt_status = ?
      WHERE user_id = ? AND month = ?
    `).run(
      txnRecord.date,
      txnRecord.method,
      txnRecord.receiptNo,
      receiptStatus,
      userId,
      txnRecord.month
    );

    // Insert Transaction
    db.prepare(`
      INSERT INTO payment_transactions (id, user_id, unit, month, amount, date, status, method, receipt_no, receipt_status)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      txnRecord.id,
      userId,
      txnRecord.unit,
      txnRecord.month,
      txnRecord.amount,
      txnRecord.date,
      'PAID',
      txnRecord.method,
      txnRecord.receiptNo,
      receiptStatus
    );

    res.json({
      message: 'Payment processed and recorded! Receipt pending admin approval.',
      txnRecord: {
        ...txnRecord,
        receipt_status: receiptStatus
      }
    });
  } catch (err) {
    console.error('Payment Processing Error:', err);
    res.status(500).json({ error: 'Failed to process payment in database' });
  }
});

// POST /api/maintenance/reset-demo
app.post('/api/maintenance/reset-demo', (req, res) => {
  try {
    const { userId } = req.body;

    db.prepare(`
      UPDATE maintenance_bills
      SET status = 'PENDING', paid_at = NULL, method = NULL, receipt_no = NULL, receipt_status = 'PENDING_APPROVAL'
      WHERE user_id = ?
    `).run(userId);

    db.prepare(`
      DELETE FROM payment_transactions WHERE user_id = ? AND id LIKE 'TXN-%'
    `).run(userId);

    res.json({ message: 'Demo payment status reset back to PENDING.' });
  } catch (err) {
    res.status(500).json({ error: 'Failed to reset demo payment' });
  }
});

// POST /api/admin/approve-receipt (Admin approves resident receipt request)
app.post('/api/admin/approve-receipt', (req, res) => {
  try {
    const { userId, txnId, billId } = req.body;

    if (userId) {
      db.prepare(`UPDATE maintenance_bills SET receipt_status = 'APPROVED' WHERE user_id = ?`).run(userId);
      db.prepare(`UPDATE payment_transactions SET receipt_status = 'APPROVED' WHERE user_id = ?`).run(userId);
    } else if (txnId) {
      db.prepare(`UPDATE payment_transactions SET receipt_status = 'APPROVED' WHERE id = ?`).run(txnId);
    } else if (billId) {
      db.prepare(`UPDATE maintenance_bills SET receipt_status = 'APPROVED' WHERE id = ?`).run(billId);
    } else {
      return res.status(400).json({ error: 'Missing userId, txnId, or billId' });
    }

    res.json({ message: 'Receipt approved successfully! Resident can now view and download the official receipt.' });
  } catch (err) {
    console.error('Approve Receipt Error:', err);
    res.status(500).json({ error: 'Failed to approve receipt' });
  }
});

// GET /api/admin/units-maintenance (Returns all flats: GIVEN / PAID vs DELAYED vs PENDING with receipt status)
app.get('/api/admin/units-maintenance', (req, res) => {
  try {
    const rows = db.prepare(`
      SELECT 
        u.id as user_id,
        u.name as resident_name,
        u.unit,
        u.phone,
        mb.id as bill_id,
        mb.month,
        mb.due_date,
        mb.total_amount,
        mb.status,
        mb.paid_at,
        mb.method,
        mb.receipt_no,
        COALESCE(mb.receipt_status, 'PENDING_APPROVAL') as receipt_status,
        mb.delay_days,
        mb.fine_amount,
        (SELECT pt.id FROM payment_transactions pt WHERE pt.user_id = u.id ORDER BY pt.date DESC LIMIT 1) as latest_txn_id
      FROM users u
      LEFT JOIN maintenance_bills mb ON u.id = mb.user_id
      ORDER BY u.unit ASC
    `).all();

    res.json({ units: rows });
  } catch (err) {
    console.error('Admin Fetch Error:', err);
    res.status(500).json({ error: 'Failed to fetch admin summary' });
  }
});

// GET /api/admin/maintenance-export (Download Excel/CSV of all resident payment records)
app.get('/api/admin/maintenance-export', (req, res) => {
  try {
    const rows = db.prepare(`
      SELECT 
        u.name as resident_name,
        u.unit as flat_number,
        u.phone,
        mb.month,
        mb.due_date,
        mb.total_amount,
        mb.status,
        mb.paid_at,
        mb.method,
        mb.receipt_no,
        COALESCE(mb.receipt_status, 'PENDING_APPROVAL') as receipt_status
      FROM users u
      LEFT JOIN maintenance_bills mb ON u.id = mb.user_id
      ORDER BY u.unit ASC
    `).all();

    // Helper to escape CSV values
    const esc = (val) => {
      if (val === null || val === undefined) return '""';
      const str = String(val).replace(/"/g, '""');
      return `"${str}"`;
    };

    const headers = [
      'Resident Name',
      'Flat Number (Unit)',
      'Phone',
      'Billing Month',
      'Due Date',
      'Status (Paid/Pending/Delayed)',
      'Amount Paid (INR)',
      'Amount Pending (INR)',
      'Date of Payment Made',
      'Payment Method',
      'Receipt Status',
      'Receipt Number'
    ];

    const csvRows = rows.map((r) => {
      const isPaid = r.status === 'PAID';
      const amountPaid = isPaid ? r.total_amount : 0;
      const amountPending = isPaid ? 0 : r.total_amount;
      const receiptStatusLabel = isPaid 
        ? (r.receipt_status === 'APPROVED' ? 'Approved & Available' : 'Pending Admin Approval')
        : 'Not Generated';

      return [
        esc(r.resident_name),
        esc(r.flat_number),
        esc(r.phone),
        esc(r.month),
        esc(r.due_date),
        esc(r.status),
        amountPaid,
        amountPending,
        esc(r.paid_at || 'N/A'),
        esc(r.method || 'N/A'),
        esc(receiptStatusLabel),
        esc(r.receipt_no || 'N/A')
      ].join(',');
    });

    // Add UTF-8 BOM so Microsoft Excel correctly displays currency and characters
    const bom = '\uFEFF';
    const csvContent = bom + [headers.join(','), ...csvRows].join('\r\n');

    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="Grand_Horizon_Maintenance_${new Date().toISOString().slice(0, 10)}.csv"`);
    res.status(200).send(csvContent);
  } catch (err) {
    console.error('Export Error:', err);
    res.status(500).json({ error: 'Failed to generate Excel export' });
  }
});

// =========================================================================
// 3. NOTICES & GALLERY ENDPOINTS
// =========================================================================

// GET /api/notices
app.get('/api/notices', (req, res) => {
  try {
    const notices = db.prepare('SELECT * FROM notices ORDER BY date DESC').all();
    res.json(notices);
  } catch (err) {
    res.status(500).json({ error: 'Failed to fetch notices' });
  }
});

// POST /api/notices
app.post('/api/notices', (req, res) => {
  try {
    const { title, category, content, author, date, pinned, important } = req.body;
    const id = 'n_' + Date.now();

    db.prepare(`
      INSERT INTO notices (id, title, category, content, author, date, pinned, important)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `).run(id, title, category, content, author, date || new Date().toISOString().split('T')[0], pinned ? 1 : 0, important ? 1 : 0);

    const newNotice = db.prepare('SELECT * FROM notices WHERE id = ?').get(id);
    res.status(201).json(newNotice);
  } catch (err) {
    res.status(500).json({ error: 'Failed to create notice' });
  }
});

// GET /api/gallery
app.get('/api/gallery', (req, res) => {
  try {
    const items = db.prepare('SELECT * FROM gallery ORDER BY date DESC').all();
    const formatted = items.map(item => ({
      id: item.id,
      title: item.title,
      category: item.category,
      imageUrl: item.image_url,
      uploadedBy: item.uploaded_by,
      date: item.date,
      likes: item.likes
    }));
    res.json(formatted);
  } catch (err) {
    res.status(500).json({ error: 'Failed to fetch gallery' });
  }
});

// POST /api/gallery
app.post('/api/gallery', (req, res) => {
  try {
    const { title, category, imageUrl, uploadedBy, date } = req.body;
    const id = 'g_' + Date.now() + '_' + Math.floor(Math.random() * 1000);

    db.prepare(`
      INSERT INTO gallery (id, title, category, image_url, uploaded_by, date, likes)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `).run(id, title, category, imageUrl, uploadedBy || 'Resident', date || new Date().toISOString().split('T')[0], 1);

    res.status(201).json({ id, title, category, imageUrl, uploadedBy, date, likes: 1 });
  } catch (err) {
    res.status(500).json({ error: 'Failed to save photo' });
  }
});

if (require.main === module) {
  app.listen(PORT, () => {
    console.log(`Grand Horizon API running on port ${PORT}`);
  });
}

module.exports = app;
