require('dotenv').config();
const express = require('express');
const bodyParser = require('body-parser');
const cors = require('cors');
const sqlite3 = require('sqlite3').verbose();
const nodemailer = require('nodemailer');

const PORT = process.env.PORT || 3005;
const DB_PATH = './tickets.db';

const app = express();
app.use(cors());
app.use(bodyParser.json());


const db = new sqlite3.Database(DB_PATH);


const SLA_HOURS = {
  urgent: 1,
  high: 4,
  medium: 24,
  low: 72
};


let transporter = null;
if (process.env.SMTP_HOST) {
  transporter = nodemailer.createTransport({
    host: process.env.SMTP_HOST,
    port: Number(process.env.SMTP_PORT) || 587,
    secure: false,
    auth: process.env.SMTP_USER
      ? { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS }
      : undefined
  });
}


function calcSlaDeadline(priority) {
  const hours = SLA_HOURS[priority] || SLA_HOURS['medium'];
  const d = new Date();
  d.setHours(d.getHours() + hours);
  return d.toISOString();
}


async function sendEmail(to, subject, text) {
  if (!transporter) {
    console.log('Email not configured. Skipping sendEmail:', subject);
    return;
  }
  const mail = {
    from: process.env.EMAIL_FROM || `IT Support <no-reply@localhost>`,
    to,
    subject,
    text
  };
  try {
    const info = await transporter.sendMail(mail);
    console.log('Email sent:', info.messageId);
  } catch (e) {
    console.error('Failed to send email:', e.message);
  }
}




app.get('/ping', (req, res) => res.json({ ok: true }));


app.get('/tickets', (req, res) => {
  const { status, assignee, priority, overdue } = req.query;
  let sql = 'SELECT * FROM tickets';
  const conditions = [];
  const params = [];

  if (status) { conditions.push('status = ?'); params.push(status); }
  if (assignee) { conditions.push('assignee = ?'); params.push(assignee); }
  if (priority) { conditions.push('priority = ?'); params.push(priority); }
  if (overdue === 'true') { conditions.push("(sla_deadline IS NOT NULL AND sla_deadline < datetime('now'))"); }

  if (conditions.length) sql += ' WHERE ' + conditions.join(' AND ');
  sql += ' ORDER BY created_at DESC';

  db.all(sql, params, (err, rows) => {
    if (err) return res.status(500).json({ error: err.message });
    res.json(rows);
  });
});


app.get('/tickets/:id', (req, res) => {
  db.get('SELECT * FROM tickets WHERE id = ?', [req.params.id], (err, row) => {
    if (err) return res.status(500).json({ error: err.message });
    if (!row) return res.status(404).json({ error: 'not found' });
    db.all('SELECT * FROM ticket_logs WHERE ticket_id = ? ORDER BY created_at DESC', [req.params.id], (e, logs) => {
      if (e) return res.status(500).json({ error: e.message });
      row.logs = logs;
      res.json(row);
    });
  });
});


app.post('/tickets', (req, res) => {
  const { title, description, priority='medium', reporter } = req.body;
  if (!title) return res.status(400).json({ error: 'title required' });

  const sla_deadline = calcSlaDeadline(priority);
  const stmt = db.prepare('INSERT INTO tickets (title, description, priority, reporter, sla_deadline) VALUES (?, ?, ?, ?, ?)');
  stmt.run(title, description || null, priority, reporter || null, sla_deadline, function(err) {
    if (err) return res.status(500).json({ error: err.message });
    const id = this.lastID;
    db.get('SELECT * FROM tickets WHERE id = ?', [id], (e, row) => {
      if (e) return res.status(500).json({ error: e.message });
      
      db.run('INSERT INTO ticket_logs (ticket_id, action, actor, message) VALUES (?,?,?,?)', [id, 'created', reporter||'system', `Created with priority ${priority}`]);
      res.status(201).json(row);
    });
  });
});


app.put('/tickets/:id', (req, res) => {
  const id = req.params.id;
  const fields = [];
  const params = [];

  const allowed = ['title','description','priority','status','assignee','reporter'];
  allowed.forEach(k => {
    if (req.body[k] !== undefined) {
      fields.push(`${k} = ?`); params.push(req.body[k]);
    }
  });

  if (!fields.length) return res.status(400).json({ error: 'no fields' });

  
  if (req.body.priority) {
    const newDeadline = calcSlaDeadline(req.body.priority);
    fields.push('sla_deadline = ?'); params.push(newDeadline);
  }

  params.push(id);
  const sql = `UPDATE tickets SET ${fields.join(', ')}, updated_at = CURRENT_TIMESTAMP WHERE id = ?`;
  db.run(sql, params, function(err) {
    if (err) return res.status(500).json({ error: err.message });
    if (this.changes === 0) return res.status(404).json({ error: 'not found' });
    db.get('SELECT * FROM tickets WHERE id = ?', [id], (e, row) => {
      if (e) return res.status(500).json({ error: e.message });
      
      const actor = req.body.actor || 'system';
      db.run('INSERT INTO ticket_logs (ticket_id, action, actor, message) VALUES (?,?,?,?)', [id, 'updated', actor, JSON.stringify(req.body)]);
      // send email if assignee set or status changed
      if (req.body.assignee && transporter) {
        sendEmail(req.body.assignee, `Ticket #${id} assigned to you`, `You have been assigned ticket #${id}: ${row.title}`);
      }
      if (req.body.status && transporter) {
        sendEmail(row.reporter || '', `Ticket #${id} status changed`, `Ticket #${id} status changed to ${req.body.status}`);
      }
      res.json(row);
    });
  });
});


app.delete('/tickets/:id', (req, res) => {
  const id = req.params.id;
  db.run('DELETE FROM tickets WHERE id = ?', [id], function(err) {
    if (err) return res.status(500).json({ error: err.message });
    if (this.changes === 0) return res.status(404).json({ error: 'not found' });
    db.run('INSERT INTO ticket_logs (ticket_id, action, actor, message) VALUES (?,?,?,?)', [id, 'deleted', req.body.actor||'system', 'Deleted']);
    res.json({ id: Number(id) });
  });
});


app.get('/sla/overdue', (req, res) => {
  const sql = "SELECT * FROM tickets WHERE sla_deadline IS NOT NULL AND sla_deadline < datetime('now') ORDER BY sla_deadline ASC";
  db.all(sql, [], (err, rows) => {
    if (err) return res.status(500).json({ error: err.message });
    res.json(rows);
  });
});


if (transporter) {
  setInterval(() => {
    db.all("SELECT * FROM tickets WHERE sla_deadline IS NOT NULL AND sla_deadline < datetime('now')", [], (err, rows) => {
      if (err) return console.error('SLA check error', err);
      rows.forEach(ticket => {
        if (ticket.reporter) {
          sendEmail(ticket.reporter, `Ticket #${ticket.id} SLA overdue`, `Your ticket "${ticket.title}" is overdue since ${ticket.sla_deadline}`);
        }
      });
    });
  }, 10 * 60 * 1000);
}

app.listen(PORT, () => console.log(`Ticketing server running on http://localhost:${PORT}`));
