/**
 * HTTP API server — lightweight, no framework dependencies
 */
import http from 'node:http';
import { getDb } from './db.js';
import { registerAgent, getAgent, listAgents, updateAgentStatus, heartbeat, unregisterAgent, getAgentMetrics } from './registry.js';
import { submitTask, getTask, listTasks, completeTask, routePending, checkTimeouts, getRoutingLog } from './router.js';

const PORT = process.env.PORT || 4747;

function parseBody(req) {
  return new Promise((resolve, reject) => {
    let data = '';
    req.on('data', chunk => { data += chunk; });
    req.on('end', () => {
      try {
        resolve(data ? JSON.parse(data) : {});
      } catch {
        reject(new Error('Invalid JSON'));
      }
    });
    req.on('error', reject);
  });
}

function json(res, data, status = 200) {
  res.writeHead(status, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(data, null, 2));
}

function parseUrl(url) {
  const [path, query] = url.split('?');
  const params = Object.fromEntries(new URLSearchParams(query || ''));
  const segments = path.split('/').filter(Boolean);
  return { path, segments, params };
}

const server = http.createServer(async (req, res) => {
  const { segments, params } = parseUrl(req.url);
  const method = req.method;

  try {
    // --- Health ---
    if (segments[0] === 'health') {
      return json(res, { status: 'ok', version: '0.1.0' });
    }

    // --- Agents ---
    if (segments[0] === 'agents') {
      // POST /agents — register
      if (method === 'POST' && segments.length === 1) {
        const body = await parseBody(req);
        const agent = registerAgent(body);
        return json(res, agent, 201);
      }

      // GET /agents — list
      if (method === 'GET' && segments.length === 1) {
        const agents = listAgents(params.status);
        return json(res, agents);
      }

      // GET /agents/:id
      if (method === 'GET' && segments.length === 2) {
        const agent = getAgent(segments[1]);
        if (!agent) return json(res, { error: 'Agent not found' }, 404);
        return json(res, agent);
      }

      // PATCH /agents/:id/status
      if (method === 'PATCH' && segments.length === 3 && segments[2] === 'status') {
        const body = await parseBody(req);
        const agent = updateAgentStatus(segments[1], body.status);
        if (!agent) return json(res, { error: 'Agent not found' }, 404);
        return json(res, agent);
      }

      // POST /agents/:id/heartbeat
      if (method === 'POST' && segments.length === 3 && segments[2] === 'heartbeat') {
        const agent = heartbeat(segments[1]);
        if (!agent) return json(res, { error: 'Agent not found' }, 404);
        return json(res, agent);
      }

      // GET /agents/:id/metrics
      if (method === 'GET' && segments.length === 3 && segments[2] === 'metrics') {
        const metrics = getAgentMetrics(segments[1]);
        return json(res, metrics);
      }

      // DELETE /agents/:id
      if (method === 'DELETE' && segments.length === 2) {
        const agent = unregisterAgent(segments[1]);
        if (!agent) return json(res, { error: 'Agent not found' }, 404);
        return json(res, { deleted: true, agent });
      }
    }

    // --- Tasks ---
    if (segments[0] === 'tasks') {
      // POST /tasks — submit
      if (method === 'POST' && segments.length === 1) {
        const body = await parseBody(req);
        const result = submitTask(body);
        return json(res, result, 201);
      }

      // GET /tasks — list
      if (method === 'GET' && segments.length === 1) {
        const tasks = listTasks({
          status: params.status,
          assignedTo: params.assigned_to,
          limit: parseInt(params.limit) || 50,
        });
        return json(res, tasks);
      }

      // GET /tasks/:id
      if (method === 'GET' && segments.length === 2) {
        const task = getTask(segments[1]);
        if (!task) return json(res, { error: 'Task not found' }, 404);
        return json(res, task);
      }

      // POST /tasks/:id/complete
      if (method === 'POST' && segments.length === 3 && segments[2] === 'complete') {
        const body = await parseBody(req);
        const result = completeTask(segments[1], body);
        return json(res, result);
      }

      // GET /tasks/:id/log
      if (method === 'GET' && segments.length === 3 && segments[2] === 'log') {
        const log = getRoutingLog(segments[1]);
        return json(res, log);
      }
    }

    // --- Router operations ---
    if (segments[0] === 'router') {
      // POST /router/route-pending — batch route all pending tasks
      if (method === 'POST' && segments[1] === 'route-pending') {
        const results = routePending();
        return json(res, { routed: results.length, results });
      }

      // POST /router/check-timeouts — check and handle timed out tasks
      if (method === 'POST' && segments[1] === 'check-timeouts') {
        const results = checkTimeouts();
        return json(res, { checked: results.length, results });
      }

      // GET /router/stats
      if (method === 'GET' && segments[1] === 'stats') {
        const db = getDb();
        const stats = {
          agents: {
            total: db.prepare('SELECT COUNT(*) as c FROM agents').get().c,
            available: db.prepare("SELECT COUNT(*) as c FROM agents WHERE status = 'available'").get().c,
            busy: db.prepare("SELECT COUNT(*) as c FROM agents WHERE status = 'busy'").get().c,
          },
          tasks: {
            total: db.prepare('SELECT COUNT(*) as c FROM tasks').get().c,
            pending: db.prepare("SELECT COUNT(*) as c FROM tasks WHERE status = 'pending'").get().c,
            assigned: db.prepare("SELECT COUNT(*) as c FROM tasks WHERE status = 'assigned'").get().c,
            completed: db.prepare("SELECT COUNT(*) as c FROM tasks WHERE status = 'completed'").get().c,
            failed: db.prepare("SELECT COUNT(*) as c FROM tasks WHERE status = 'failed'").get().c,
            escalated: db.prepare("SELECT COUNT(*) as c FROM tasks WHERE status = 'escalated'").get().c,
          },
          routing: {
            total_decisions: db.prepare('SELECT COUNT(*) as c FROM routing_log').get().c,
          },
        };
        return json(res, stats);
      }
    }

    // 404
    json(res, { error: 'Not found', method, path: req.url }, 404);
  } catch (err) {
    console.error('Request error:', err);
    json(res, { error: err.message }, 400);
  }
});

// Initialize DB on startup
getDb();

server.listen(PORT, () => {
  console.log(`Agent Task Router running on http://localhost:${PORT}`);
  console.log('Endpoints:');
  console.log('  POST   /agents              Register agent');
  console.log('  GET    /agents              List agents');
  console.log('  GET    /agents/:id          Get agent');
  console.log('  DELETE /agents/:id          Unregister agent');
  console.log('  POST   /tasks              Submit task');
  console.log('  GET    /tasks              List tasks');
  console.log('  POST   /tasks/:id/complete  Complete task');
  console.log('  GET    /router/stats       Router statistics');
});
