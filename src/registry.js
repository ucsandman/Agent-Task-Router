/**
 * Agent Registry — register, unregister, query agents and capabilities
 */
import { queryAll, queryOne, run } from './db.js';
import crypto from 'node:crypto';

export function registerAgent(agent) {
  const id = agent.id || `agent_${crypto.randomUUID().split('-')[0]}`;

  run(`
    INSERT OR REPLACE INTO agents (id, name, endpoint, max_concurrent, metadata, status, last_heartbeat)
    VALUES (?, ?, ?, ?, ?, 'available', datetime('now'))
  `, [id, agent.name, agent.endpoint || null, agent.maxConcurrent || 1, JSON.stringify(agent.metadata || {})]);

  if (agent.capabilities) {
    for (let i = 0; i < agent.capabilities.length; i++) {
      const skill = typeof agent.capabilities[i] === 'string'
        ? agent.capabilities[i]
        : agent.capabilities[i].skill;
      const priority = typeof agent.capabilities[i] === 'object'
        ? (agent.capabilities[i].priority || 0)
        : 0;
      run('INSERT OR REPLACE INTO capabilities (agent_id, skill, priority) VALUES (?, ?, ?)', [id, skill, priority]);
    }
  }

  return getAgent(id);
}

export function getAgent(id) {
  const agent = queryOne('SELECT * FROM agents WHERE id = ?', [id]);
  if (!agent) return null;
  const caps = queryAll('SELECT skill, priority FROM capabilities WHERE agent_id = ?', [id]);
  return { ...agent, capabilities: caps, metadata: JSON.parse(agent.metadata || '{}') };
}

export function listAgents(status) {
  let agents;
  if (status) {
    agents = queryAll('SELECT * FROM agents WHERE status = ?', [status]);
  } else {
    agents = queryAll('SELECT * FROM agents');
  }
  return agents.map(a => {
    const caps = queryAll('SELECT skill, priority FROM capabilities WHERE agent_id = ?', [a.id]);
    return { ...a, capabilities: caps, metadata: JSON.parse(a.metadata || '{}') };
  });
}

export function updateAgentStatus(id, status) {
  run("UPDATE agents SET status = ?, last_heartbeat = datetime('now') WHERE id = ?", [status, id]);
  return getAgent(id);
}

export function heartbeat(id) {
  const result = run("UPDATE agents SET last_heartbeat = datetime('now') WHERE id = ?", [id]);
  if (result.changes === 0) return null;
  return getAgent(id);
}

export function unregisterAgent(id) {
  const agent = getAgent(id);
  if (!agent) return null;
  run('DELETE FROM agents WHERE id = ?', [id]);
  return agent;
}

export function findAgentsBySkill(skill) {
  const agentIds = queryAll('SELECT DISTINCT agent_id FROM capabilities WHERE skill = ?', [skill]).map(r => r.agent_id);
  return agentIds.map(id => getAgent(id)).filter(a => a !== null);
}

export function getAgentMetrics(agentId) {
  return queryAll('SELECT * FROM agent_metrics WHERE agent_id = ?', [agentId]);
}

export function updateMetrics(agentId, skill, success, durationSeconds) {
  const existing = queryOne('SELECT * FROM agent_metrics WHERE agent_id = ? AND skill = ?', [agentId, skill]);

  if (existing) {
    const total = existing.total_tasks + 1;
    const successful = existing.successful_tasks + (success ? 1 : 0);
    const failed = existing.failed_tasks + (success ? 0 : 1);
    const avgDuration = ((existing.avg_duration_seconds * existing.total_tasks) + durationSeconds) / total;
    run(`
      UPDATE agent_metrics SET total_tasks = ?, successful_tasks = ?, failed_tasks = ?, avg_duration_seconds = ?, last_updated = datetime('now')
      WHERE agent_id = ? AND skill = ?
    `, [total, successful, failed, avgDuration, agentId, skill]);
  } else {
    run(`
      INSERT INTO agent_metrics (agent_id, skill, total_tasks, successful_tasks, failed_tasks, avg_duration_seconds)
      VALUES (?, ?, 1, ?, ?, ?)
    `, [agentId, skill, success ? 1 : 0, success ? 0 : 1, durationSeconds]);
  }
}
