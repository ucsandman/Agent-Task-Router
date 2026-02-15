/**
 * Core Router — submit tasks, dispatch to agents, handle lifecycle
 */
import { queryAll, queryOne, run } from './db.js';
import { listAgents, updateMetrics } from './registry.js';
import { findBestMatch } from './matcher.js';
import crypto from 'node:crypto';

export function submitTask(task) {
  const id = task.id || `task_${crypto.randomUUID().split('-')[0]}`;

  run(`
    INSERT INTO tasks (id, title, description, required_skills, urgency, timeout_seconds, max_retries, source, callback_url, metadata)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `, [
    id,
    task.title,
    task.description || '',
    JSON.stringify(task.requiredSkills || []),
    task.urgency || 'normal',
    task.timeoutSeconds || 3600,
    task.maxRetries ?? 2,
    task.source || 'api',
    task.callbackUrl || null,
    JSON.stringify(task.metadata || {}),
  ]);

  return routeTask(id);
}

export function routeTask(taskId) {
  const task = queryOne('SELECT * FROM tasks WHERE id = ?', [taskId]);
  if (!task) throw new Error(`Task not found: ${taskId}`);
  if (task.status !== 'pending') {
    return { task: formatTask(task), routing: { status: 'already_routed', assigned_to: task.assigned_to } };
  }

  const candidates = listAgents();
  const match = findBestMatch(task, candidates);

  if (!match) {
    logRouting(taskId, 'none', 'rejected', 0, 'No matching agent available');
    return { task: getTask(taskId), routing: { status: 'pending', reason: 'No matching agent available' } };
  }

  run("UPDATE tasks SET status = 'assigned', assigned_to = ?, assigned_at = datetime('now') WHERE id = ?", [match.agent.id, taskId]);
  run('UPDATE agents SET current_load = current_load + 1 WHERE id = ?', [match.agent.id]);
  logRouting(taskId, match.agent.id, 'assigned', match.score, match.reasons.join('; '));

  const updatedTask = getTask(taskId);

  if (match.agent.endpoint) {
    dispatchToAgent(match.agent, updatedTask).catch(err => {
      console.error(`Dispatch to ${match.agent.id} failed:`, err.message);
    });
  }

  return {
    task: updatedTask,
    routing: {
      status: 'assigned',
      agent_id: match.agent.id,
      agent_name: match.agent.name,
      score: match.score,
      reasons: match.reasons,
    },
  };
}

export function completeTask(taskId, { success, result, error } = {}) {
  const task = queryOne('SELECT * FROM tasks WHERE id = ?', [taskId]);
  if (!task) throw new Error(`Task not found: ${taskId}`);

  const status = success !== false ? 'completed' : 'failed';

  run('UPDATE tasks SET status = ?, result = ?, error = ?, completed_at = datetime(\'now\') WHERE id = ?',
    [status, result || null, error || null, taskId]);

  if (task.assigned_to) {
    run('UPDATE agents SET current_load = MAX(0, current_load - 1) WHERE id = ?', [task.assigned_to]);

    const assignedAt = new Date(task.assigned_at);
    const duration = (Date.now() - assignedAt.getTime()) / 1000;
    const skills = JSON.parse(task.required_skills || '[]');
    for (const skill of skills) {
      updateMetrics(task.assigned_to, skill, success !== false, duration);
    }

    logRouting(taskId, task.assigned_to, status, null, success !== false ? 'Task completed' : (error || 'Task failed'));
  }

  if (status === 'failed' && task.retry_count < task.max_retries) {
    run("UPDATE tasks SET status = 'pending', assigned_to = NULL, retry_count = retry_count + 1 WHERE id = ?", [taskId]);
    return routeTask(taskId);
  }

  if (status === 'failed') {
    run("UPDATE tasks SET status = 'escalated' WHERE id = ?", [taskId]);
    return { task: getTask(taskId), routing: { status: 'escalated', reason: 'Max retries exceeded' } };
  }

  const updatedTask = getTask(taskId);

  if (task.callback_url) {
    fireCallback(task.callback_url, updatedTask).catch(err => {
      console.error(`Callback failed for task ${taskId}:`, err.message);
    });
  }

  return { task: updatedTask, routing: { status: 'completed' } };
}

export function getTask(taskId) {
  const task = queryOne('SELECT * FROM tasks WHERE id = ?', [taskId]);
  return task ? formatTask(task) : null;
}

export function listTasks({ status, assignedTo, limit = 50 } = {}) {
  let sql = 'SELECT * FROM tasks WHERE 1=1';
  const params = [];

  if (status) { sql += ' AND status = ?'; params.push(status); }
  if (assignedTo) { sql += ' AND assigned_to = ?'; params.push(assignedTo); }

  sql += ' ORDER BY submitted_at DESC LIMIT ?';
  params.push(limit);

  return queryAll(sql, params).map(formatTask);
}

export function routePending() {
  const pending = queryAll("SELECT id FROM tasks WHERE status = 'pending' ORDER BY urgency DESC, submitted_at ASC");
  return pending.map(({ id }) => routeTask(id));
}

export function checkTimeouts() {
  const timedOut = queryAll(`
    SELECT * FROM tasks
    WHERE status IN ('assigned', 'in_progress')
    AND datetime(assigned_at, '+' || timeout_seconds || ' seconds') < datetime('now')
  `);

  const results = [];
  for (const task of timedOut) {
    if (task.assigned_to) {
      run('UPDATE agents SET current_load = MAX(0, current_load - 1) WHERE id = ?', [task.assigned_to]);
      logRouting(task.id, task.assigned_to, 'timeout', null, 'Task timed out');
    }

    if (task.retry_count < task.max_retries) {
      run("UPDATE tasks SET status = 'pending', assigned_to = NULL, retry_count = retry_count + 1 WHERE id = ?", [task.id]);
      results.push(routeTask(task.id));
    } else {
      run("UPDATE tasks SET status = 'escalated', error = 'Timed out after max retries' WHERE id = ?", [task.id]);
      results.push({ task: getTask(task.id), routing: { status: 'escalated', reason: 'Timed out after max retries' } });
    }
  }

  return results;
}

export function getRoutingLog(taskId) {
  return queryAll('SELECT * FROM routing_log WHERE task_id = ? ORDER BY created_at ASC', [taskId]);
}

// --- Helpers ---

function formatTask(task) {
  return {
    ...task,
    required_skills: JSON.parse(task.required_skills || '[]'),
    metadata: JSON.parse(task.metadata || '{}'),
  };
}

function logRouting(taskId, agentId, decision, score, reason) {
  run('INSERT INTO routing_log (task_id, agent_id, decision, score, reason) VALUES (?, ?, ?, ?, ?)',
    [taskId, agentId, decision, score, reason]);
}

async function dispatchToAgent(agent, task) {
  if (!agent.endpoint) return;
  const response = await fetch(agent.endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ event: 'task.assigned', task }),
  });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
}

async function fireCallback(url, task) {
  try {
    await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ event: `task.${task.status}`, task }),
    });
  } catch (err) {
    console.error(`Callback to ${url} failed:`, err.message);
  }
}
