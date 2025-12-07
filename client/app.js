const API = (p, opts) => fetch('http://localhost:3005' + p, { headers: {'Content-Type':'application/json'}, ...opts }).then(async r => {
  if (!r.ok) throw new Error(await r.text());
  return r.json();
});

async function loadTickets() {
  const status = document.getElementById('filter-status').value;
  const priority = document.getElementById('filter-priority').value;
  const q = new URLSearchParams();
  if (status) q.set('status', status);
  if (priority) q.set('priority', priority);
  const rows = await API('/tickets?' + q.toString());
  const el = document.getElementById('tickets');
  el.innerHTML = '';
  rows.forEach(t => {
    const div = document.createElement('div');
    div.className = 'ticket';
    div.innerHTML = `
      <div>
        <strong>#${t.id} ${escapeHtml(t.title)}</strong>
        <div class="meta">${escapeHtml(t.description||'')}</div>
        <div style="margin-top:8px">
          <span class="badge ${t.priority}">${t.priority}</span>
          <span class="badge">${t.status}</span>
          <span class="meta">Reporter: ${escapeHtml(t.reporter||'-')}</span>
          <span class="meta">Assignee: ${escapeHtml(t.assignee||'-')}</span>
        </div>
        <div class="meta">SLA: ${t.sla_deadline ? new Date(t.sla_deadline).toLocaleString() : '-'}</div>
      </div>
      <div style="min-width:220px">
        <select data-id="${t.id}" class="assign">
          <option value="">Assign to...</option>
          <option value="agent1@example.com">agent1@example.com</option>
          <option value="agent2@example.com">agent2@example.com</option>
        </select>
        <select data-id="${t.id}" class="status">
          <option value="new">New</option><option value="open">Open</option><option value="in_progress">In Progress</option><option value="resolved">Resolved</option><option value="closed">Closed</option>
        </select>
        <button data-id="${t.id}" class="delete">Delete</button>
      </div>
    `;
    el.appendChild(div);

    div.querySelector('.assign').value = t.assignee || '';
    div.querySelector('.status').value = t.status;

    div.querySelector('.assign').addEventListener('change', async (e) => {
      const assignee = e.target.value;
      await API('/tickets/' + t.id, { method: 'PUT', body: JSON.stringify({ assignee, actor: 'ui' })});
      await loadTickets();
    });
    div.querySelector('.status').addEventListener('change', async (e) => {
      const status = e.target.value;
      await API('/tickets/' + t.id, { method: 'PUT', body: JSON.stringify({ status, actor: 'ui' })});
      await loadTickets();
    });
    div.querySelector('.delete').addEventListener('click', async () => {
      if (!confirm('Delete ticket?')) return;
      await API('/tickets/' + t.id, { method: 'DELETE', body: JSON.stringify({ actor: 'ui' })});
      await loadTickets();
    });
  });
}

function escapeHtml(s){ if(!s) return ''; return s.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;'); }

document.getElementById('create').addEventListener('click', async () => {
  const title = document.getElementById('title').value.trim();
  if (!title) return alert('Title required');
  const description = document.getElementById('description').value.trim();
  const priority = document.getElementById('priority').value;
  const reporter = document.getElementById('reporter').value.trim();
  await API('/tickets', { method: 'POST', body: JSON.stringify({ title, description, priority, reporter })});
  document.getElementById('title').value = '';
  document.getElementById('description').value = '';
  document.getElementById('reporter').value = '';
  await loadTickets();
});

document.getElementById('refresh').addEventListener('click', loadTickets);
document.getElementById('show-overdue').addEventListener('click', async () => {
  const rows = await API('/sla/overdue');
  const el = document.getElementById('tickets');
  el.innerHTML = '<h3>Overdue tickets</h3>';
  rows.forEach(r => {
    const d = document.createElement('div');
    d.className = 'ticket';
    d.innerHTML = `<div><strong>#${r.id} ${escapeHtml(r.title)}</strong><div class="meta">SLA: ${r.sla_deadline}</div></div>`;
    el.appendChild(d);
  });
});

(async function init(){
  try { await loadTickets(); } catch (e) { alert('Failed to load: ' + e.message); }
})();
