document.addEventListener('DOMContentLoaded', () => {
  const incidentBtns = document.querySelectorAll('.incident-btn');
  const activeSymptomEl = document.getElementById('active-symptom');
  const topologyContainer = document.getElementById('topology-container');
  const btnAutoInvestigate = document.getElementById('btn-auto-investigate');
  const chatFeed = document.getElementById('chat-feed');
  const chatForm = document.getElementById('chat-form');
  const userInput = document.getElementById('user-input');
  const agentStatusText = document.getElementById('agent-status-text');
  const outboxList = document.getElementById('outbox-list');
  const outboxCount = document.getElementById('outbox-count');
  const btnClearOutbox = document.getElementById('btn-clear-outbox');

  const SYMPTOMS = {
    'incident-1': 'Spike in HTTP 504 Gateway Timeouts on /api/v1/checkout. p99 latency jumped from 120ms to over 3,500ms.',
    'incident-2': 'Complete freeze of authentication verification endpoints (/api/v1/auth/verify). Auth service CPU stuck at 100%.',
    'incident-3': 'Transaction aborts and deadlocks on sku_stock table during high throughput spikes.'
  };

  // --- Initial Load ---
  fetchTopology();
  fetchOutbox();

  // --- Incident Switcher ---
  incidentBtns.forEach(btn => {
    btn.addEventListener('click', async () => {
      incidentBtns.forEach(b => b.classList.remove('active'));
      btn.classList.add('active');
      const id = btn.dataset.id;
      activeSymptomEl.textContent = SYMPTOMS[id] || 'Monitoring active metrics...';

      // Tell backend active incident changed
      await fetch('/api/telemetry/incident', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ incidentId: id })
      });
      fetchTopology();
    });
  });

  // --- Fetch Topology ---
  async function fetchTopology() {
    try {
      const res = await fetch('/api/telemetry/topology');
      const data = await res.json();
      renderTopology(data.topology);
    } catch (err) {
      console.error('Failed to load topology:', err);
    }
  }

  function renderTopology(nodes) {
    if (!nodes || nodes.length === 0) return;
    topologyContainer.innerHTML = '';
    nodes.forEach(node => {
      const el = document.createElement('div');
      el.className = 'topo-node';
      if (node.service === 'billing-gateway' || node.service === 'auth-service' || node.service === 'inventory-db') {
        el.classList.add('affected');
      }
      el.innerHTML = `
        <span>${node.service} <small style="color:var(--text-dim);">(${node.type})</small></span>
        <span style="color:var(--accent-cyan); font-size:0.7rem;">${node.dependencies.join(' → ') || 'leaf'}</span>
      `;
      topologyContainer.appendChild(el);
    });
  }

  // --- Fetch Outbox ---
  async function fetchOutbox() {
    try {
      const res = await fetch('/api/outbox');
      const data = await res.json();
      renderOutbox(data.outbox);
    } catch (err) {
      console.error('Failed to load outbox:', err);
    }
  }

  function renderOutbox(emails) {
    if (!emails || emails.length === 0) {
      outboxCount.textContent = '0 Sent';
      outboxList.innerHTML = `
        <div class="empty-state">
          <div class="empty-icon">📨</div>
          <p>No automated incident emails sent yet.</p>
          <span>Run an investigation to see live alert dispatching!</span>
        </div>
      `;
      return;
    }

    outboxCount.textContent = `${emails.length} Sent`;
    outboxList.innerHTML = '';
    emails.forEach(email => {
      const card = document.createElement('div');
      card.className = 'outbox-card';
      card.innerHTML = `
        <div class="outbox-card-header">
          <span class="outbox-to">To: ${email.recipient}</span>
          <span class="outbox-time">${new Date(email.sentAt).toLocaleTimeString()}</span>
        </div>
        <div class="outbox-subject">${email.subject}</div>
        <div class="outbox-summary">${email.highLevelSummary}</div>
        <div class="attachment-badge" title="Click to view error log attachment">
          <span>📎 ${email.attachedLogFileName}</span>
          <span>⬇️ Download</span>
        </div>
      `;

      card.querySelector('.attachment-badge').addEventListener('click', () => {
        const blob = new Blob([email.attachedLogContent], { type: 'text/plain' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = email.attachedLogFileName;
        a.click();
        URL.revokeObjectURL(url);
      });

      outboxList.appendChild(card);
    });
  }

  btnClearOutbox?.addEventListener('click', async () => {
    await fetch('/api/outbox', { method: 'DELETE' });
    fetchOutbox();
  });

  // --- Chat & SSE Agent Investigation ---
  btnAutoInvestigate.addEventListener('click', () => {
    const activeBtn = document.querySelector('.incident-btn.active');
    const id = activeBtn ? activeBtn.dataset.id : 'incident-1';
    const query = `Investigate active ${id} (${activeSymptomEl.textContent}). Systematically query topology, traces, logs, and commit history across services to pinpoint what broke and since when. Once root cause is proven, call send_incident_report_email with the summary and attached error log.`;
    startInvestigation(query, `⚡ Autonomous Investigation triggered for ${id}`);
  });

  chatForm.addEventListener('submit', (e) => {
    e.preventDefault();
    const text = userInput.value.trim();
    if (!text) return;
    userInput.value = '';
    startInvestigation(text, text);
  });

  async function startInvestigation(query, displayPrompt) {
    // Add user message to feed
    appendMessage('user', displayPrompt);

    // Create assistant response container
    const assistantContainer = document.createElement('div');
    assistantContainer.className = 'message message-assistant';
    const bubble = document.createElement('div');
    bubble.className = 'bubble';
    assistantContainer.appendChild(bubble);
    chatFeed.appendChild(assistantContainer);
    scrollToBottom();

    agentStatusText.textContent = 'Agent Reasoning...';
    document.querySelector('.status-dot').classList.add('active');

    let currentStepContainer = null;
    let reasoningContainer = document.createElement('div');
    reasoningContainer.className = 'reasoning-text';
    bubble.appendChild(reasoningContainer);

    try {
      const response = await fetch('/api/agent/investigate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ query })
      });

      if (!response.body) throw new Error('No streaming response body received');

      const reader = response.body.getReader();
      const decoder = new TextDecoder('utf-8');
      let buffer = '';

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;

        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split('\n\n');
        buffer = lines.pop() || '';

        for (const block of lines) {
          if (!block.trim().startsWith('event:')) continue;
          const eventLine = block.split('\n')[0].replace('event: ', '').trim();
          const dataLine = block.split('\n')[1]?.replace('data: ', '').trim();
          if (!dataLine) continue;

          let payload;
          try { payload = JSON.parse(dataLine); } catch (e) { continue; }

          if (eventLine === 'step_start') {
            agentStatusText.textContent = `Step ${payload.step} / ${payload.maxSteps}`;
          } else if (eventLine === 'tool_start') {
            const toolCard = document.createElement('div');
            toolCard.className = 'tool-card expanded';
            toolCard.id = `tool-${payload.id}`;
            toolCard.innerHTML = `
              <div class="tool-header">
                <span class="tool-name-badge">
                  <span>🛠️</span> ${payload.name}()
                </span>
                <span class="tool-toggle">▼ Hide</span>
              </div>
              <div class="tool-body">
                <div class="tool-section-title">Arguments</div>
                <pre class="tool-pre">${JSON.stringify(payload.arguments, null, 2)}</pre>
                <div class="tool-section-title" style="margin-top:0.5rem;">Result</div>
                <pre class="tool-pre output" id="result-${payload.id}">Executing...</pre>
              </div>
            `;
            toolCard.querySelector('.tool-header').addEventListener('click', () => {
              toolCard.classList.toggle('expanded');
              toolCard.querySelector('.tool-toggle').textContent = toolCard.classList.contains('expanded') ? '▼ Hide' : '▶ Show';
            });
            bubble.appendChild(toolCard);
            scrollToBottom();
          } else if (eventLine === 'tool_result') {
            const resultEl = document.getElementById(`result-${payload.id}`);
            if (resultEl) {
              resultEl.textContent = JSON.stringify(payload.result, null, 2);
            }
            if (payload.name === 'send_incident_report_email') {
              fetchOutbox(); // Automatically update live outbox right panel!
            }
          } else if (eventLine === 'reasoning_chunk' || eventLine === 'agent_finish') {
            const text = payload.text || payload.finalReport || '';
            const formatted = formatMarkdown(text);
            const contentBlock = document.createElement('div');
            contentBlock.style.marginTop = '0.8rem';
            contentBlock.innerHTML = formatted;
            bubble.appendChild(contentBlock);
            scrollToBottom();
          }
        }
      }
    } catch (err) {
      const errEl = document.createElement('div');
      errEl.style.color = 'var(--accent-rose)';
      errEl.style.marginTop = '0.5rem';
      errEl.textContent = `Error executing agent loop: ${err.message}`;
      bubble.appendChild(errEl);
    } finally {
      agentStatusText.textContent = 'Ready to Investigate';
      document.querySelector('.status-dot').classList.remove('active');
      fetchOutbox();
      scrollToBottom();
    }
  }

  function appendMessage(role, text) {
    const el = document.createElement('div');
    el.className = `message message-${role}`;
    el.innerHTML = `<div class="bubble">${text}</div>`;
    chatFeed.appendChild(el);
    scrollToBottom();
  }

  function scrollToBottom() {
    chatFeed.scrollTop = chatFeed.scrollHeight;
  }

  function formatMarkdown(text) {
    if (!text) return '';
    return text
      .replace(/### (.*?)\n/g, '<h3>$1</h3>')
      .replace(/#### (.*?)\n/g, '<h4>$1</h4>')
      .replace(/\*\*(.*?)\*\*/g, '<strong>$1</strong>')
      .replace(/`(.*?)`/g, '<code>$1</code>')
      .replace(/\n\n/g, '<br><br>')
      .replace(/\n- (.*?)/g, '<br>• $1');
  }
});
